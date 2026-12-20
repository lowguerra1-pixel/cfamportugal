/*
 * Núcleo dos checkouts B e C do teste A/B/C (só o front, 19 €). O A é checkout/index.html.
 * Faz o mesmo que o A: Stripe (cartão, MB WAY, Multibanco), captura do lead, dados para a API de
 * Conversões, pixel (InitiateCheckout / AddPaymentInfo), visita do teste e envio para /up/.
 *
 * Uso: CFAM.iniciar({ck:'B', bumps:[...ids], el:{...}}) depois de o HTML estar na página.
 * Elementos esperados (ids): form, email, nome, (tel opcional), pagamento, btn, erro, total,
 * (linhas e bumps opcionais).
 */
(function () {
  const DEPOIS_DO_FRONT = '/up/';
  const PRINCIPAL = {id: 'cfam_baralho', nome: 'Baralho da Constelação Familiar', valor: 1900};
  const TODOS_BUMPS = {
    cfam_bump_empresarial: {nome: 'Constelação Empresarial e Profissional', desc: '60 cartas do sistema organizacional + 4 tiragens prontas.', img: '/images/checkout/bump-empresarial.webp', valor: 390},
    cfam_bump_kitclinico: {nome: 'Kit Clínico da Consteladora', desc: 'Fichas e modelos para atender e cobrar como profissional.', img: '/images/checkout/bump-kitclinico.webp', valor: 390},
    cfam_bump_genograma: {nome: 'Genograma Vivo + Diário do Campo 90 Dias', desc: 'Mapa preenchível de 4 gerações + 90 dias de registo.', img: '/images/checkout/bump-genograma.webp', valor: 390},
    cfam_bump_combo: {nome: 'Leva também todos os extras do Baralho', desc: 'Todos os extras do Baralho da Constelação Familiar num único combo, com desconto.', img: '/images/checkout/bump-combo.webp', valor: 936},
  };
  const eur = c => (c / 100).toFixed(2).replace('.', ',') + ' €';
  const $ = id => document.getElementById(id);
  const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function lerCookie(k) { const m = document.cookie.match(new RegExp('(?:^|; )' + k + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; }
  function gravarCookie(k, v, dias) { document.cookie = k + '=' + v + '; Max-Age=' + dias * 86400 + '; Path=/; SameSite=Lax; Secure'; }
  function queryRetorno() { const q = new URLSearchParams(location.search); ['payment_intent', 'payment_intent_client_secret', 'redirect_status', 'ck'].forEach(k => q.delete(k)); const t = q.toString(); return t ? '?' + t : ''; }

  // fbp, fbc (do anúncio) e ID do visitante, para a API de Conversões (igual ao checkout A)
  function dadosNavegador() {
    const agora = Date.now();
    let vid = lerCookie('_cfam_vid');
    if (!/^[a-z0-9-]{8,64}$/i.test(vid)) { vid = (crypto.randomUUID ? crypto.randomUUID() : agora.toString(36) + Math.random().toString(36).slice(2)); gravarCookie('_cfam_vid', vid, 365); }
    let fbp = lerCookie('_fbp');
    if (!/^fb\.\d\.\d+\.\d+$/.test(fbp)) { fbp = 'fb.1.' + agora + '.' + Math.floor(1e9 + Math.random() * 9e9); gravarCookie('_fbp', fbp, 90); }
    let fbc = lerCookie('_fbc');
    let fbclid = new URLSearchParams(location.search).get('fbclid');
    if (!fbclid) try { fbclid = new URLSearchParams(new URL(document.referrer).search).get('fbclid'); } catch (e) {}
    if (fbclid && !fbc.endsWith('.' + fbclid)) { fbc = 'fb.1.' + agora + '.' + fbclid; gravarCookie('_fbc', fbc, 90); }
    return {fbp, fbc, vid, url: location.href};
  }

  function iniciar(cfg) {
    const CK = cfg.ck;
    window.CFAM_CK = CK;
    gravarCookie('_cfam_ck', CK, 60);
    const BUMPS = (cfg.bumps || []).map(id => ({id, ...TODOS_BUMPS[id]}));
    const sel = new Set();
    const NAV = dadosNavegador();
    const utm = () => { const q = new URLSearchParams(location.search); q.delete('ck'); return q.toString(); };
    const telDigitos = () => ($('tel') ? $('tel').value.replace(/\D/g, '') : '');
    const telefone = () => { let d = telDigitos(); if (d.length === 12 && d.startsWith('351')) d = d.slice(3); return d.length === 9 ? '+351' + d : ''; };

    function total() { return PRINCIPAL.valor + BUMPS.filter(b => sel.has(b.id)).reduce((s, b) => s + b.valor, 0); }
    function render() {
      if ($('linhas')) $('linhas').innerHTML = [PRINCIPAL, ...BUMPS.filter(b => sel.has(b.id))].map(i => `<div class="l"><span>${i.nome}</span><span>${eur(i.valor)}</span></div>`).join('');
      if ($('total')) $('total').textContent = eur(total());
      document.querySelectorAll('[data-preco-total]').forEach(e => { e.textContent = eur(total()); });
      document.querySelectorAll('[data-preco]').forEach(e => { e.textContent = eur(PRINCIPAL.valor); });
      if (window.elements) window.elements.update({amount: total()});
    }

    if ($('bumps')) BUMPS.forEach(b => {
      const el = document.createElement('label');
      el.className = 'bump';
      el.innerHTML = `<input type="checkbox"><img src="${b.img}" alt=""><span class="bt"><b>${b.nome}</b><small>${b.desc}</small></span><span class="bp">+ ${eur(b.valor)}</span>`;
      const cb = el.querySelector('input');
      cb.addEventListener('change', () => { cb.checked ? sel.add(b.id) : sel.delete(b.id); el.classList.toggle('on', cb.checked); render(); });
      $('bumps').appendChild(el);
    });
    render();

    if (window.fbq) fbq('track', 'InitiateCheckout', {value: PRINCIPAL.valor / 100, currency: 'EUR', content_name: PRINCIPAL.nome, checkout_variant: CK});
    try { navigator.sendBeacon('/api/ab', JSON.stringify({ck: CK, vid: NAV.vid})); } catch (e) {}

    let stripe = null;
    const montarPagamento = async () => {
      try {
        const r = await fetch('/api/pagamento');
        if (!r.ok) throw 0;
        const c = await r.json();
        if (c.produtos) {
          if (c.produtos[PRINCIPAL.id]) PRINCIPAL.valor = c.produtos[PRINCIPAL.id].valor;
          BUMPS.forEach(b => { if (c.produtos[b.id]) b.valor = c.produtos[b.id].valor; });
          render();
        }
        stripe = Stripe(c.publishableKey, {locale: 'pt'});
        window.elements = stripe.elements({
          mode: 'payment', amount: total(), currency: 'eur',
          paymentMethodTypes: ['card', 'mb_way', 'multibanco', 'paypal'],
          fonts: [{cssSrc: 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&display=swap'}],
          appearance: {theme: 'stripe', variables: {colorPrimary: '#49305F', fontFamily: 'DM Sans, sans-serif', borderRadius: '8px', colorText: '#212529'}}
        });
        const pagEl = window.elements.create('payment', {
          layout: {type: 'accordion', defaultCollapsed: false, radios: true, spacedAccordionItems: false, visibleAccordionItemsCount: 0},
          paymentMethodOrder: ['mb_way', 'apple_pay', 'google_pay', 'paypal', 'card', 'multibanco'],
          wallets: {applePay: 'auto', googlePay: 'auto', link: 'never'} // sem Stripe Link: quem tem conta Link via o cartão salvo e o MB WAY ficava escondido
        });
        pagEl.mount('#pagamento');
        if ($('tel')) {
          let ultimo = '';
          const copiar = () => { const t = telefone(); if (t && t !== ultimo) { ultimo = t; pagEl.update({defaultValues: {billingDetails: {phone: t}}}); } };
          $('tel').addEventListener('input', copiar); pagEl.on('ready', copiar);
        }
      } catch (e) {
        $('pagamento').innerHTML = '<div class="demo">📱 MB WAY · 💳 Cartão · 🏧 Multibanco<br><small>Pré-visualização: aqui aparece o pagamento seguro do Stripe.</small></div>';
      }
    };
    // o C monta o pagamento só no passo 2; o B logo à entrada
    if (cfg.pagamentoNaEntrada !== false) montarPagamento();

    // captura do lead (pagamento pendente no Stripe, nada é cobrado) — igual ao A
    let leadPI = null, leadChave = '', leadFila = Promise.resolve(), tentouPagar = false;
    function capturarLead() {
      if (tentouPagar) return leadFila;
      const email = $('email').value.trim().toLowerCase(), nome = $('nome').value.trim(), tel = telefone();
      if (!EMAIL_OK.test(email)) return leadFila;
      const chave = [email, nome, tel].join('|');
      if (chave === leadChave) return leadFila;
      leadChave = chave;
      leadFila = leadFila.then(async () => {
        try {
          const r = await fetch('/api/pagamento', {method: 'POST', headers: {'Content-Type': 'application/json'}, keepalive: true,
            body: JSON.stringify({...NAV, ck: CK, lead: true, pi: leadPI || undefined, email, nome, telefone: tel, bumps: [...sel], utm: utm()})});
          const d = await r.json();
          if (r.ok && d.pi) leadPI = d.pi;
        } catch (e) {}
      });
      return leadFila;
    }
    ['email', 'nome', 'tel'].forEach(id => { if ($(id)) $(id).addEventListener('change', capturarLead); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') capturarLead(); });

    function validarDados() {
      $('erro').textContent = '';
      const email = $('email').value.trim(), nome = $('nome').value.trim();
      if (!EMAIL_OK.test(email)) { $('erro').textContent = 'Indica um e-mail válido.'; $('email').focus(); return false; }
      if (nome.length < 2) { $('erro').textContent = 'Indica o teu nome.'; $('nome').focus(); return false; }
      return true;
    }

    async function pagar() {
      if (!validarDados()) return;
      if (!stripe) { $('erro').textContent = 'Pré-visualização: o pagamento ainda não está ligado.'; return; }
      const email = $('email').value.trim(), nome = $('nome').value.trim(), tel = telefone();
      const btn = $('btn'), textoBtn = btn.innerHTML;
      btn.disabled = true; btn.textContent = 'A processar…';
      try {
        const {error: errSubmit} = await window.elements.submit();
        if (errSubmit) throw errSubmit;
        if (window.fbq) fbq('track', 'AddPaymentInfo', {value: total() / 100, currency: 'EUR', checkout_variant: CK});
        await leadFila.catch(() => {});
        tentouPagar = true; const piLead = leadPI; leadPI = null;
        const r = await fetch('/api/pagamento', {method: 'POST', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({...NAV, ck: CK, pi: piLead || undefined, email, nome, telefone: tel, bumps: [...sel], utm: utm()})});
        const d = await r.json();
        if (!r.ok) throw new Error(d.erro);
        try { localStorage.setItem('cfam_comprador', JSON.stringify({email, nome, tel: tel.replace('+351', '')})); } catch (e) {}
        const {error} = await stripe.confirmPayment({
          elements: window.elements, clientSecret: d.clientSecret,
          confirmParams: {return_url: location.origin + DEPOIS_DO_FRONT + queryRetorno(),
            payment_method_data: {billing_details: {name: nome, email, phone: tel || undefined}}}
        });
        if (error) throw error;
      } catch (err) {
        $('erro').textContent = err.message || 'Não foi possível concluir o pagamento. Tenta novamente.';
        btn.disabled = false; btn.innerHTML = textoBtn;
      }
    }

    $('form').addEventListener('submit', e => { e.preventDefault(); pagar(); });
    return {validarDados, capturarLead, montarPagamento, render};
  }

  window.CFAM = {iniciar, eur};
})();
