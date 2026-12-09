import Stripe from "stripe";
import { getStore } from "@netlify/blobs";

/**
 * Teste A/B/C do checkout.
 *
 * POST /api/ab  {ck, vid}  → regista a visita (um registo por visitante, por dia, por variante).
 * GET  /api/ab?desde=AAAA-MM-DD&ate=AAAA-MM-DD  → relatório por variante (só números, sem dados
 *      pessoais): visitas, leads (preencheu o e-mail), tentativas (clicou em pagar), pagos,
 *      Multibanco por pagar, e as taxas. Datas no fuso de Lisboa; sem datas = hoje.
 *
 * Visitas ficam no Netlify Blobs (loja "ab-checkout"); o resto vem dos pagamentos do Stripe,
 * que levam a variante em metadata.ck.
 */

const VARIANTES = ["A", "B", "C", "D"];
const diaLisboa = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon" }).format(d);
const json = (status, body) => new Response(JSON.stringify(body, null, 2), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

function dias(desde, ate) {
  const out = [];
  const d = new Date(desde + "T12:00:00Z");
  const fim = new Date(ate + "T12:00:00Z");
  while (d <= fim && out.length < 62) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}

async function contarVisitas(store, lista) {
  const out = Object.fromEntries(VARIANTES.map((v) => [v, 0]));
  for (const dia of lista) {
    for (const v of VARIANTES) {
      const { blobs } = await store.list({ prefix: `${dia}/${v}/` });
      out[v] += blobs.length;
    }
  }
  return out;
}

async function pagamentos(desde, ate) {
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  // margem de 1 dia nas pontas; o filtro fino é pela data de Lisboa
  const gte = Math.floor(new Date(desde + "T00:00:00Z").getTime() / 1000) - 86400;
  const lte = Math.floor(new Date(ate + "T23:59:59Z").getTime() / 1000) + 86400;
  const out = [];
  for await (const pi of stripe.paymentIntents.list({ created: { gte, lte }, limit: 100 })) {
    const m = pi.metadata || {};
    if (m.funil !== "CFAM" || m.etapa !== "principal" || !VARIANTES.includes(m.ck)) continue;
    const dia = diaLisboa(new Date(pi.created * 1000));
    if (dia < desde || dia > ate) continue;
    out.push(pi);
  }
  return out;
}

export default async (req) => {
  const store = getStore("ab-checkout");

  if (req.method === "POST") {
    let d = {};
    try { d = JSON.parse(await req.text()); } catch {}
    const ck = String(d.ck || "");
    const vid = String(d.vid || "").replace(/[^a-z0-9-]/gi, "").slice(0, 64) || crypto.randomUUID();
    if (!VARIANTES.includes(ck)) return json(400, { erro: "variante inválida" });
    await store.set(`${diaLisboa(new Date())}/${ck}/${vid}`, "1");
    return json(200, { ok: true });
  }

  if (req.method !== "GET") return json(405, { erro: "Método não permitido" });

  const u = new URL(req.url);
  const hoje = diaLisboa(new Date());
  const ok = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
  const desde = ok(u.searchParams.get("desde")) ? u.searchParams.get("desde") : hoje;
  const ate = ok(u.searchParams.get("ate")) ? u.searchParams.get("ate") : desde > hoje ? desde : hoje;

  try {
    const [visitas, pis] = await Promise.all([contarVisitas(store, dias(desde, ate)), pagamentos(desde, ate)]);
    const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
    const variantes = {};
    for (const v of VARIANTES) {
      const da = pis.filter((p) => p.metadata.ck === v);
      const leads = da.length; // todos os pagamentos criados (lead e/ou tentativa)
      const tentativas = da.filter((p) => p.metadata.lead !== "1").length;
      const pagos = da.filter((p) => p.status === "succeeded");
      const mbPendentes = da.filter((p) => p.status === "requires_action" && p.next_action?.type === "multibanco_display_details").length;
      const receita = pagos.reduce((s, p) => s + p.amount, 0) / 100;
      variantes[v] = {
        visitas: visitas[v],
        leads,
        tentativas,
        pagos: pagos.length,
        multibanco_por_pagar: mbPendentes,
        receita_eur: receita,
        taxa_lead: pct(leads, visitas[v]),
        taxa_tentativa: pct(tentativas, visitas[v]),
        taxa_compra: pct(pagos.length, visitas[v]),
        ticket_medio_eur: pagos.length ? Math.round((receita / pagos.length) * 100) / 100 : null,
      };
    }
    return json(200, { desde, ate, fuso: "Europe/Lisbon", variantes });
  } catch (e) {
    console.error(e);
    return json(500, { erro: "Não consegui montar o relatório." });
  }
};

export const config = { path: "/api/ab" };
