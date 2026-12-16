/* USEF — page behaviour */
(() => {
  /* ===== Settings you will want to change ===== */
  const REGISTER_URL = '';                                   // put the real registration link here
  const DEADLINE = new Date('2027-01-03T23:59:59+05:00');    // Tashkent time

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const { Runner } = window.USEF;

  /* ----- Registration links ----- */
  if (REGISTER_URL) $$('.js-register, #registerLink').forEach(a => {
    a.href = REGISTER_URL; a.target = '_blank'; a.rel = 'noopener';
  });

  /* ----- Generative backgrounds ----- */
  const hero = $('.hero');
  const heroFx = Runner.add($('#fxHero'), 'Contours', { color: '#e9f5ea', majorAlpha: 0.55, minorAlpha: 0.2 }, hero);
  Runner.add($('#fxHalftone'), 'Halftone', { color: '#c9bfa9' });
  Runner.add($('#fxCollage'), 'Contours', { color: '#ffffff', scale: 0.004, step: 0.08, majorAlpha: 0.7, minorAlpha: 0.3, cell: 10 });
  Runner.add($('#fxBand'), 'Contours', { color: '#ffffff', scale: 0.0016, majorAlpha: 0.35, minorAlpha: 0.12, speed: 0.03 }, $('.band'));
  Runner.add($('#fxPrizes'), 'Contours', { color: '#b6ff3b', scale: 0.0018, majorAlpha: 0.35, minorAlpha: 0.1, speed: 0.03 }, $('.prizes'));
  Runner.add($('#fxCta'), 'Flow', { color: '#ffffff' }, $('.cta'));
  $$('.track').forEach(t => Runner.add($('canvas', t), $('canvas', t).dataset.fx, { color: '#ffffff' }, t));

  /* ----- Hero reticle: shows the terrain value under the cursor ----- */
  const ret = $('#reticle'), retTxt = $('#reticleTxt');
  if (matchMedia('(pointer: fine)').matches) {
    hero.addEventListener('pointermove', e => {
      const r = hero.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      ret.style.transform = `translate(${x}px, ${y}px)`;
      ret.classList.add('on');
      const z = heroFx.sample(x, y);
      retTxt.textContent = `X ${String(Math.round(x)).padStart(4, '0')}  Y ${String(Math.round(y)).padStart(4, '0')}  Z ${z >= 0 ? '+' : ''}${z.toFixed(3)}`;
    });
    hero.addEventListener('pointerleave', () => ret.classList.remove('on'));
  }

  /* ----- Header: theme + current section ----- */
  const hdr = $('#hdr'), hdrSection = $('#hdrSection');
  const sections = $$('[data-label]').filter(s => s.tagName === 'SECTION');
  const mid = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    hdr.dataset.theme = e.target.dataset.theme || 'dark';
    hdrSection.textContent = e.target.dataset.label;
  }), { rootMargin: '-82px 0px -80% 0px' });
  sections.forEach(s => mid.observe(s));
  // track sub-labels
  const trackObs = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) hdrSection.textContent = 'YO‘NALISHLAR · ' + e.target.dataset.label;
  }), { rootMargin: '-82px 0px -80% 0px' });
  $$('.track').forEach(t => trackObs.observe(t));
  addEventListener('scroll', () => hdr.classList.toggle('is-scrolled', scrollY > 40), { passive: true });

  /* ----- Mobile menu ----- */
  const btn = $('#menuBtn'), mnav = $('#mnav');
  const setMenu = open => {
    btn.setAttribute('aria-expanded', open); mnav.hidden = !open;
    document.body.classList.toggle('menu-open', open);
  };
  btn.addEventListener('click', () => setMenu(mnav.hidden));
  $$('a', mnav).forEach(a => a.addEventListener('click', () => setMenu(false)));
  addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });

  /* ----- Countdown ----- */
  const pad = n => String(n).padStart(2, '0');
  const big = $('[data-countdown="big"]');
  const inlines = $$('[data-countdown="inline"]');
  function tick() {
    let ms = Math.max(0, DEADLINE - Date.now());
    const d = Math.floor(ms / 864e5); ms -= d * 864e5;
    const h = Math.floor(ms / 36e5); ms -= h * 36e5;
    const m = Math.floor(ms / 6e4); ms -= m * 6e4;
    const s = Math.floor(ms / 1e3);
    if (big) {
      $('[data-u="d"]', big).textContent = pad(d); $('[data-u="h"]', big).textContent = pad(h);
      $('[data-u="m"]', big).textContent = pad(m); $('[data-u="s"]', big).textContent = pad(s);
    }
    const txt = DEADLINE - Date.now() > 0 ? `${d} KUN  ${pad(h)}:${pad(m)}:${pad(s)}` : 'QABUL YAKUNLANDI';
    inlines.forEach(el => el.textContent = txt);
  }
  tick(); setInterval(tick, 1000);

  /* ----- Timeline status ----- */
  const today = new Date(); today.setHours(0, 0, 0, 0);
  $$('.stages li').forEach(li => {
    const from = new Date(li.dataset.from + 'T00:00:00'), to = new Date(li.dataset.to + 'T23:59:59');
    if (today > to) li.classList.add('is-past');
    else if (today >= from) li.classList.add('is-now');
  });

  /* ----- Reveal + count-up ----- */
  const fmt = (n, el) => el.dataset.format === 'space' ? n.toLocaleString('fr-FR').replace(/ | /g, ' ') : String(n);
  const reveal = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    const el = e.target;
    reveal.unobserve(el);
    el.classList.add('in');
    if (el.dataset.count) {
      const end = +el.dataset.count, t0 = performance.now(), dur = 1400;
      const f = now => {
        const k = Math.min(1, (now - t0) / dur), v = Math.round(end * (1 - Math.pow(1 - k, 3)));
        el.textContent = fmt(v, el);
        if (k < 1) requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    }
  }), { threshold: 0.25 });
  $$('[data-reveal], [data-count], .score, .stats__big, .stages').forEach(el => reveal.observe(el));

  /* ----- Judging tabs ----- */
  const tabs = $$('.tabs [role=tab]');
  tabs.forEach(t => t.addEventListener('click', () => {
    tabs.forEach(x => {
      const on = x === t;
      x.setAttribute('aria-selected', on);
      const panel = $('#' + x.getAttribute('aria-controls'));
      panel.hidden = !on;
      if (on) { panel.classList.remove('in'); requestAnimationFrame(() => requestAnimationFrame(() => panel.classList.add('in'))); }
    });
  }));

  /* ----- FAQ: one open at a time ----- */
  $$('.qa details').forEach(d => d.addEventListener('toggle', () => {
    if (d.open) $$('.qa details').forEach(o => { if (o !== d) o.open = false; });
  }));
})();
