/* Teste de ticket do CFAM Portugal (7 € / 9 € / 10 € / 12 € / 19,90 €).
   Cada campanha leva [T7], [T9], [T10], [T12] ou [T19] no nome (vem no utm_campaign) ou ?t=9 / ?t=12 / ?t=19 no link. O ticket fica guardado neste navegador,
   para a pessoa ver sempre o mesmo preço (página de vendas → back-redirect → checkout).
   Sem ?t no link e sem ticket guardado: 19,90 € (o preço normal). */
(function () {
  var TICKETS = {
    '7':  { front: 700,  back: 400 },
    '9':  { front: 900,  back: 500 },
    '10': { front: 1000, back: 500 },
    '12': { front: 1200, back: 700 },
    '19': { front: 1990, back: 900 }
  };
  var q = new URLSearchParams(location.search);
  var t = q.get('t');
  // Também lê o ticket do nome da campanha (utm_campaign = "{{campaign.name}}|id"), ex.: "... [T9] ...".
  // Assim as campanhas do teste usam os mesmos anúncios e só o nome muda.
  if (!TICKETS[t]) { var m = /\[T(7|9|10|12|19)\]/i.exec(q.get('utm_campaign') || ''); if (m) t = m[1]; }
  try {
    if (TICKETS[t]) localStorage.setItem('cfam_t', t);
    else t = localStorage.getItem('cfam_t');
  } catch (e) {}
  if (!TICKETS[t]) t = '19';
  function eur(c) { return (c % 100 ? (c / 100).toFixed(2).replace('.', ',') : String(c / 100)) + ' €'; }
  window.CFAM_TICKET = { t: t, front: TICKETS[t].front, back: TICKETS[t].back, eur: eur };
})();
