import Stripe from "stripe";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const PRINCIPAL = "cfam_baralho";
const BUMPS = ["cfam_bump_empresarial", "cfam_bump_kitclinico", "cfam_bump_genograma", "cfam_bump_combo"];
const OFERTAS = { up1: "cfam_up1", dw1: "cfam_dw1", dw2: "cfam_dw2", back: "cfam_baralho_back" };
const ETAPAS = { up1: "upsell1", dw1: "downsell1", dw2: "downsell2", back: "backredirect" };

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

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json" },
});

export default async (req) => {
  if (req.method === "GET") {
    try {
      return json(200, { publishableKey: process.env.STRIPE_PUBLISHABLE_KEY, produtos: await precos() });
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

  try {
    const tabela = await precos();
    const itens = [principal, ...bumps];
    const total = itens.reduce((s, id) => s + tabela[id].valor, 0);

    const existentes = await stripe.customers.list({ email, limit: 1 });
    const cliente = existentes.data[0]
      ? existentes.data[0]
      : await stripe.customers.create({ email, name: nome || undefined, phone: telefone || undefined });

    const campos = {
      amount: total,
      customer: cliente.id,
      receipt_email: email,
      description: itens.map((id) => tabela[id].nome).join(" + "),
      metadata: {
        funil: "CFAM",
        etapa: oferta ? ETAPAS[oferta] : "principal",
        produtos: itens.join(","),
        email,
        nome,
        telefone,
        utm: String(dados.utm || "").slice(0, 450),
        lead: lead ? "1" : "",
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
        if (valido) pi = await stripe.paymentIntents.update(ant.id, campos);
      } catch (e) { pi = null; }
    }
    if (!pi) {
      pi = await stripe.paymentIntents.create({
        ...campos,
        currency: "eur",
        // mesmos métodos do checkout (Apple Pay / Google Pay vêm pelo "card")
        payment_method_types: ["card", "mb_way", "multibanco"],
      });
    }

    if (lead) return json(200, { pi: pi.id });
    return json(200, { clientSecret: pi.client_secret, total, pi: pi.id });
  } catch (e) {
    console.error(e);
    return json(500, { erro: "Não foi possível iniciar o pagamento. Tenta novamente." });
  }
};

export const config = { path: "/api/pagamento" };
