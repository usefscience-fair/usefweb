/* USEF — page behaviour */
import { hasSession } from '../app/session-hint.js';

(() => {
  /* ===== Settings you will want to change ===== */
  const DEADLINE = new Date('2027-01-08T23:59:59+05:00');    // Tashkent time

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const { Runner } = window.USEF;

  /* ----- Registration links: signed-in visitors go straight to their cabinet ----- */
  if (hasSession()) {
    $$('.js-register, #registerLink').forEach(a => { a.href = '/kabinet/'; });
    const cta = $('.hdr__cta');
    if (cta) cta.firstChild.textContent = 'KABINET ';
  }

  /* ----- Generative backgrounds ----- */
  const hero = $('.hero');
  const heroFx = Runner.add($('#fxHero'), 'Contours', { color: '#fbe3d2', majorAlpha: 0.32, minorAlpha: 0.1 }, hero);
  Runner.add($('#fxCollage'), 'Contours', { color: '#ffffff', scale: 0.004, step: 0.08, majorAlpha: 0.7, minorAlpha: 0.3, cell: 10, static: true });
  Runner.add($('#fxPrizes'), 'Contours', { color: '#de8939', scale: 0.0018, majorAlpha: 0.35, minorAlpha: 0.1, speed: 0.03 }, $('.prizes'));
  Runner.add($('#fxCta'), 'Flow', { color: '#ffffff' }, $('.cta'));
  const panels = $$('.track');
  panels.forEach(t => { t.pat = Runner.add($('canvas', t), $('canvas', t).dataset.fx, { color: '#ffffff' }, t); });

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
  const tracksSec = $('#tracks');
  let current = null;
  const setLabel = () => {
    if (!current) return;
    const on = current === tracksSec && $('.track.is-on');
    hdrSection.textContent = on ? 'YO‘NALISHLAR · ' + on.dataset.label : current.dataset.label;
  };
  const mid = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    current = e.target;
    hdr.dataset.theme = current.dataset.theme || 'dark';
    setLabel();
  }), { rootMargin: '-82px 0px -80% 0px' });
  sections.forEach(s => mid.observe(s));

  /* ----- Tracks: one stage, six tabs ----- */
  const tTabs = $$('.tracks__tabs [role=tab]');
  function showTrack(i, focus) {
    tTabs.forEach((b, j) => {
      const on = j === i;
      b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1;
      panels[j].classList.toggle('is-on', on);
      panels[j].inert = !on;
      panels[j].pat.paused = !on;
    });
    if (focus) { tTabs[i].focus(); tTabs[i].scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    setLabel();
  }
  tTabs.forEach((b, i) => {
    b.addEventListener('click', () => showTrack(i));
    b.addEventListener('keydown', e => {
      const n = tTabs.length;
      const k = { ArrowRight: i + 1, ArrowLeft: i - 1 + n, Home: n, End: n - 1 + n }[e.key];
      if (k === undefined) return;
      e.preventDefault(); showTrack(k % n, true);
    });
  });
  showTrack(0);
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
  // The page itself holds the real numbers (for robots and no-JS); start the count from zero here.
  $$('[data-count]').forEach(el => { el.textContent = '0'; });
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

  /* ----- Rules: open on desktop, folded on phones ----- */
  const reqD = $('#reqD');
  if (reqD && matchMedia('(min-width: 901px)').matches) reqD.open = true;

  /* ----- Phone register bar: hidden over the hero and the final call to action ----- */
  const mbar = $('#mbar');
  if (mbar) {
    const seen = new Map();
    const io = new IntersectionObserver(es => {
      es.forEach(e => seen.set(e.target, e.isIntersecting));
      const on = ![...seen.values()].some(Boolean);
      mbar.classList.toggle('on', on);
      mbar.tabIndex = on ? 0 : -1;
      mbar.setAttribute('aria-hidden', !on);
    });
    [hero, $('#register')].forEach(el => { seen.set(el, true); io.observe(el); });
  }

  /* ----- FAQ: one open at a time ----- */
  $$('.qa details').forEach(d => d.addEventListener('toggle', () => {
    if (d.open) $$('.qa details').forEach(o => { if (o !== d) o.open = false; });
  }));
})();
