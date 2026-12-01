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

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(400, { erro: "Indica um e-mail válido." });
  if (nome.length < 2) return json(400, { erro: "Indica o teu nome." });

  try {
    const tabela = await precos();
    const itens = [principal, ...bumps];
    const total = itens.reduce((s, id) => s + tabela[id].valor, 0);

    const existentes = await stripe.customers.list({ email, limit: 1 });
    const cliente = existentes.data[0]
      ? existentes.data[0]
      : await stripe.customers.create({ email, name: nome, phone: telefone || undefined });

    const pi = await stripe.paymentIntents.create({
      amount: total,
      currency: "eur",
      customer: cliente.id,
      // mesmos métodos do checkout (Apple Pay / Google Pay vêm pelo "card")
      payment_method_types: ["card", "mb_way", "multibanco"],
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
      },
    });

    return json(200, { clientSecret: pi.client_secret, total });
  } catch (e) {
    console.error(e);
    return json(500, { erro: "Não foi possível iniciar o pagamento. Tenta novamente." });
  }
};

export const config = { path: "/api/pagamento" };
