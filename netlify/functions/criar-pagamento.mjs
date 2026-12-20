import Stripe from "stripe";

// Métodos de pagamento do checkout (Apple Pay e Google Pay vêm pelo "card"). Têm de bater com o checkout/index.html.
const METODOS = ["card", "mb_way", "paypal"]; // 20/12: Multibanco removido (≈50% das referências expiravam)

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const PRINCIPAL = "cfam_baralho";
const BUMPS = ["cfam_bump_empresarial", "cfam_bump_kitclinico", "cfam_bump_genograma", "cfam_bump_combo"];
const OFERTAS = { up1: "cfam_up1", dw1: "cfam_dw1", dw2: "cfam_dw2", back: "cfam_baralho_back" };
const ETAPAS = { up1: "upsell1", dw1: "downsell1", dw2: "downsell2", back: "backredirect" };

// Teste de ticket (7 € / 9 € / 10 € / 12 € / 19,90 €): o front e o back-redirect usam preços próprios no Stripe
// (lookup_key cfam_baralho_t9, cfam_baralho_back_t9, ...). Os produtos são os mesmos, por isso o app libera o acesso igual.
// "19" (ou nada) = preço normal do produto (19,90 € / back 9 €).
const TICKETS = ["7", "9", "10", "12", "19"];
const ticketDe = (v) => (TICKETS.includes(String(v)) ? String(v) : "19");
let cacheTicket = null;
async function precosTicket(t) {
  if (t === "19") return {};
  if (!cacheTicket) {
    const chaves = ["7", "9", "10", "12"].flatMap((x) => [`${PRINCIPAL}_t${x}`, `${OFERTAS.back}_t${x}`]);
    const lista = await stripe.prices.list({ lookup_keys: chaves, active: true, limit: 20 });
    cacheTicket = Object.fromEntries(lista.data.map((p) => [p.lookup_key, p.unit_amount]));
  }
  const out = {};
  for (const id of [PRINCIPAL, OFERTAS.back]) {
    const v = cacheTicket[`${id}_t${t}`];
    if (Number.isInteger(v)) out[id] = v;
  }
  return out;
}
async function precosComTicket(t) {
  const base = await precos();
  const extra = await precosTicket(t);
  const out = { ...base };
  for (const [id, valor] of Object.entries(extra)) out[id] = { ...base[id], valor };
  return out;
}

let cachePrecos = null;
async function precos() {
  if (cachePrecos) return cachePrecos;
  const ids = [PRINCIPAL, ...BUMPS, ...Object.values(OFERTAS)];
  const out = {};
  for (const id of ids) {
    const p = await stripe.products.retrieve(id, { expand: ["default_price"] });
    out[id] = { nome: p.name, valor: p.default_price.unit_amount, moeda: p.default_price.currency };
  }
  cachePrecos = out;
  return out;
}

const json = (status, body, cookies = []) => {
  const headers = new Headers({ "Content-Type": "application/json" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(JSON.stringify(body), { status, headers });
};

// Dados do navegador para a API de Conversões da Meta (o app envia o Purchase com eles).
const FBP = /^fb\.\d\.\d+\.\d+$/;
const FBC = /^fb\.\d\.\d+\.[\w-]{10,400}$/;
const VID = /^[a-z0-9-]{8,64}$/i;
function navegador(req, dados) {
  const h = (k) => req.headers.get(k) || "";
  const ip = (h("x-nf-client-connection-ip") || h("x-forwarded-for").split(",")[0]).trim();
  const fbp = String(dados.fbp || "");
  const fbc = String(dados.fbc || "");
  const vid = String(dados.vid || "");
  let url = "";
  try { const u = new URL(String(dados.url || "")); url = u.origin + u.pathname; } catch {}
  return {
    fbp: FBP.test(fbp) ? fbp : "",
    fbc: FBC.test(fbc) ? fbc : "",
    vid: VID.test(vid) ? vid : "",
    ip: /^[0-9a-f.:]{3,45}$/i.test(ip) ? ip : "",
    ua: h("user-agent").slice(0, 490),
    url: url.slice(0, 200),
  };
}
// Regrava os cookies pelo servidor: no Safari/iPhone, cookies criados por script duram só 7 dias.
function cookiesPrimeiraParte(nav) {
  const c = (k, v, dias) => `${k}=${v}; Max-Age=${dias * 86400}; Path=/; Secure; SameSite=Lax`;
  const out = [];
  if (nav.fbp) out.push(c("_fbp", nav.fbp, 90));
  if (nav.fbc) out.push(c("_fbc", nav.fbc, 90));
  if (nav.vid) out.push(c("_cfam_vid", nav.vid, 365));
  return out;
}

export default async (req) => {
  if (req.method === "GET") {
    try {
      const t = ticketDe(new URL(req.url).searchParams.get("t"));
      return json(200, { publishableKey: process.env.STRIPE_PUBLISHABLE_KEY, ticket: t, produtos: await precosComTicket(t) });
    } catch (e) {
      return json(500, { erro: "Não foi possível carregar os produtos." });
    }
  }
  if (req.method !== "POST") return json(405, { erro: "Método não permitido" });

  let dados;
  try { dados = await req.json(); } catch { return json(400, { erro: "Pedido inválido" }); }

  const email = String(dados.email || "").trim().toLowerCase();
  const nome = String(dados.nome || "").trim().slice(0, 120);
  const telefone = String(dados.telefone || "").trim().slice(0, 30);
  const oferta = Object.hasOwn(OFERTAS, dados.oferta) ? dados.oferta : null;
  const principal = oferta ? OFERTAS[oferta] : PRINCIPAL;
  const comBumps = !oferta || oferta === "back";
  const bumps = comBumps && Array.isArray(dados.bumps) ? [...new Set(dados.bumps)].filter((b) => BUMPS.includes(b)) : [];

  // lead = a pessoa preencheu o e-mail mas ainda não clicou em pagar. Cria (ou atualiza) um pagamento
  // pendente com os dados dela, para a recuperação a alcançar se desistir. Nada é cobrado.
  const lead = dados.lead === true && (!oferta || oferta === "back");
  const piAnterior = /^pi_[A-Za-z0-9]+$/.test(String(dados.pi || "")) ? String(dados.pi) : null;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(400, { erro: "Indica um e-mail válido." });
  if (!lead && nome.length < 2) return json(400, { erro: "Indica o teu nome." });

  const nav = navegador(req, dados);

  try {
    const ticket = ticketDe(dados.t);
    const tabela = await precosComTicket(ticket);
    const itens = [principal, ...bumps];
    const subtotal = itens.reduce((s, id) => s + tabela[id].valor, 0);
    // MB WAY: 5% de desconto no total (o checkout mostra o mesmo valor quando o MB WAY está escolhido)
    const mbway = String(dados.metodo || "") === "mb_way";
    const desconto = mbway ? Math.round(subtotal * 0.05) : 0;
    const total = subtotal - desconto;

    const existentes = await stripe.customers.list({ email, limit: 1 });
    const cliente = existentes.data[0]
      ? existentes.data[0]
      : await stripe.customers.create({ email, name: nome || undefined, phone: telefone || undefined });

    const campos = {
      amount: total,
      customer: cliente.id,
      receipt_email: email,
      description: itens.map((id) => tabela[id].nome).join(" + ") + (desconto ? " (−5% MB WAY)" : ""),
      metadata: {
        funil: "CFAM",
        ticket: ticket === "19" ? "" : `t${ticket}`,
        etapa: oferta ? ETAPAS[oferta] : "principal",
        produtos: itens.join(","),
        email,
        nome,
        telefone,
        utm: String(dados.utm || "").slice(0, 450),
        lead: lead ? "1" : "",
        ck: /^[ABCD]$/.test(String(dados.ck || "")) ? String(dados.ck) : "",
        metodo: mbway ? "mb_way" : String(dados.metodo || "").slice(0, 20),
        desconto_mbway: desconto ? String(desconto) : "",
        ...nav,
      },
    };

    // Reaproveita o pagamento criado na captura do lead (um só pagamento por visita no Stripe).
    // Só serve se ainda for um lead deste funil, sem tentativa de pagamento, criado há menos de 24 h.
    let pi = null;
    if (piAnterior) {
      try {
        const ant = await stripe.paymentIntents.retrieve(piAnterior);
        const valido = ant.metadata?.funil === "CFAM" && ant.metadata?.lead === "1" &&
          ant.status === "requires_payment_method" && !ant.last_payment_error &&
          Date.now() / 1000 - ant.created < 24 * 3600;
        if (valido) pi = await stripe.paymentIntents.update(ant.id, { ...campos, payment_method_types: METODOS });
      } catch (e) { pi = null; }
    }
    if (!pi) {
      pi = await stripe.paymentIntents.create({
        ...campos,
        currency: "eur",
        // mesmos métodos do checkout (Apple Pay / Google Pay vêm pelo "card")
        payment_method_types: METODOS,
      });
    }

    const cookies = cookiesPrimeiraParte(nav);
    if (lead) return json(200, { pi: pi.id }, cookies);
    return json(200, { clientSecret: pi.client_secret, total, pi: pi.id }, cookies);
  } catch (e) {
    console.error(e);
    return json(500, { erro: "Não foi possível iniciar o pagamento. Tenta novamente." });
  }
};

export const config = { path: "/api/pagamento" };
