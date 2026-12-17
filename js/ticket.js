/* Teste de ticket do CFAM Portugal (9 € / 12 € / 19,90 €).
   Cada campanha leva ?t=9, ?t=12 ou ?t=19 no link. O ticket fica guardado neste navegador,
   para a pessoa ver sempre o mesmo preço (página de vendas → back-redirect → checkout).
   Sem ?t no link e sem ticket guardado: 19,90 € (o preço normal). */
(function () {
  var TICKETS = {
    '9':  { front: 900,  back: 500 },
    '12': { front: 1200, back: 700 },
    '19': { front: 1990, back: 900 }
  };
  var t = new URLSearchParams(location.search).get('t');
  try {
    if (TICKETS[t]) localStorage.setItem('cfam_t', t);
    else t = localStorage.getItem('cfam_t');
  } catch (e) {}
  if (!TICKETS[t]) t = '19';
  function eur(c) { return (c % 100 ? (c / 100).toFixed(2).replace('.', ',') : String(c / 100)) + ' €'; }
  window.CFAM_TICKET = { t: t, front: TICKETS[t].front, back: TICKETS[t].back, eur: eur };
})();
