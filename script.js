/* =========================================================
   QISSA FILMS — script.js
   Vanilla JS + GSAP + ScrollTrigger + Lenis
   ========================================================= */
(() => {
  'use strict';

  /* ---------- CONFIG ----------
     Written into index.html (#qissa-config) by the admin panel from content.json.
     Edit content in /admin, not here. These defaults only apply if that block is missing. */
  const DEFAULTS = {
    whatsapp: '923111014486',
    messages: { general: "Hi Qissa Films! 🎬 We're getting married on ____ in ____ and we'd love our wedding to feel like a movie. Can we talk?" },
    tiers: {},
    seq: { dir: 'assets/seq', count: 113 },
    features: { loader: true, smoothScroll: true, cursor: true, grain: true, letterbox: true, dust: true, floatingWhatsapp: true }
  };
  const CONFIG = (() => {
    try {
      const el = document.getElementById('qissa-config');
      const c = el ? JSON.parse(el.textContent) : {};
      return {
        ...DEFAULTS, ...c,
        messages: { ...DEFAULTS.messages, ...(c.messages || {}) },
        seq: { ...DEFAULTS.seq, ...(c.seq || {}) },
        features: { ...DEFAULTS.features, ...(c.features || {}) }
      };
    } catch (err) { return DEFAULTS; }
  })();
  CONFIG.seq.path = (i) => (CONFIG.seq.urls ? CONFIG.seq.urls[i] : `${CONFIG.seq.dir}/f${String(i).padStart(3, '0')}.webp`);
  const FEAT = CONFIG.features;

  /* ---------- helpers ---------- */
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];
  const root = document.documentElement;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const isMobile = () => innerWidth < 768;
  const hasGSAP = typeof window.gsap !== 'undefined' && typeof window.ScrollTrigger !== 'undefined';
  const motion = hasGSAP && !reduceMotion;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const safe = (name, fn) => { try { fn(); } catch (err) { console.warn(`[qissa] ${name} failed`, err); } };
  const preview = root.hasAttribute('data-preview'); // running inside the admin panel's live preview
  // true when a text colour is dark (used to switch the nav to dark ink)
  const darkText = (hex) => {
    let h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (!/^[0-9a-f]{6}$/i.test(h)) return true;
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    return (0.299 * r + 0.587 * g + 0.114 * b) < 140;
  };

  if (motion) root.classList.add('motion');
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  if (!location.hash) window.scrollTo(0, 0);

  let lenis = null;
  const tierSel = {}; // selected tier index per ticket key

  if (hasGSAP) {
    gsap.registerPlugin(ScrollTrigger);
    ScrollTrigger.config({ ignoreMobileResize: true });
  }

  /* ---------- split text ---------- */
  function splitChars(el) {
    if (!el) return [];
    if (el.dataset.splitDone) return $$('.c', el);
    const label = el.textContent.replace(/\s+/g, ' ').trim();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((node) => {
      const frag = document.createDocumentFragment();
      node.textContent.split(/(\s+)/).forEach((part) => {
        if (!part) return;
        if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(' ')); return; }
        const w = document.createElement('span');
        w.className = 'w';
        w.setAttribute('aria-hidden', 'true');
        [...part].forEach((ch) => {
          const c = document.createElement('span');
          c.className = 'c';
          c.textContent = ch;
          w.appendChild(c);
        });
        frag.appendChild(w);
      });
      node.parentNode.replaceChild(frag, node);
    });
    el.setAttribute('aria-label', label);
    el.dataset.splitDone = '1';
    return $$('.c', el);
  }

  function splitWords(el) {
    if (!el) return [];
    const label = el.textContent.replace(/\s+/g, ' ').trim();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((node) => {
      const frag = document.createDocumentFragment();
      node.textContent.split(/(\s+)/).forEach((part) => {
        if (!part) return;
        if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(' ')); return; }
        const w = document.createElement('span');
        w.className = 'w';
        w.setAttribute('aria-hidden', 'true');
        w.textContent = part;
        frag.appendChild(w);
      });
      node.parentNode.replaceChild(frag, node);
    });
    el.setAttribute('aria-label', label);
    return $$('.w', el);
  }

  /* ---------- WhatsApp links ---------- */
  function waHref(key) {
    let msg = CONFIG.messages[key] || CONFIG.messages.general || '';
    const tiers = CONFIG.tiers[key];
    if (tiers && tiers.length) {
      const t = tiers[tierSel[key] || 0] || tiers[0];
      msg = msg.split('{tier}').join(t.label).split('{price}').join(t.price);
    }
    return `https://wa.me/${CONFIG.whatsapp}` + (msg ? `?text=${encodeURIComponent(msg)}` : '');
  }
  function initWhatsApp() {
    $$('[data-wa]').forEach((a) => {
      a.href = waHref(a.dataset.wa);
      a.target = '_blank';
      a.rel = 'noopener';
    });
  }

  /* ---------- Lenis smooth scroll ---------- */
  function initLenis() {
    if (!motion || !FEAT.smoothScroll || typeof window.Lenis === 'undefined') return;
    lenis = new Lenis({ lerp: 0.09, smoothWheel: true, syncTouch: false, wheelMultiplier: 1 });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add((t) => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
  }

  function scrollToTarget(target) {
    if (lenis) lenis.scrollTo(target, { duration: 1.6, easing: (t) => 1 - Math.pow(1 - t, 4) });
    else if (typeof target === 'number') window.scrollTo({ top: target, behavior: reduceMotion ? 'auto' : 'smooth' });
    else target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  function initAnchors() {
    $$('a[href^="#"]').forEach((a) => {
      a.addEventListener('click', (e) => {
        const id = a.getAttribute('href');
        if (id === '#' || id === '#main') return;
        const el = id === '#top' ? 0 : $(id);
        if (el === null) return;
        e.preventDefault();
        closeMenu();
        scrollToTarget(el);
      });
    });
  }

  /* ---------- Preloader: 3 · 2 · 1 film leader ---------- */
  function heroIntro() {
    gsap.fromTo('.hero__card .titlecard', { scale: 0.88, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 1.2, ease: 'expo.out' });
    gsap.fromTo('.hero__hint', { autoAlpha: 0 }, { autoAlpha: 1, duration: 1, delay: 0.5 });
  }

  async function runLoader() {
    const loader = $('.loader');
    if (!loader || preview) {
      if (loader) loader.remove();
      if (motion) heroIntro();
      return;
    }
    if (!motion) { loader.remove(); return; }
    lenis && lenis.stop();
    const num = $('.loader__num');
    const sweep = $('.loader__sweep');
    const heroImg = $('.hero__img');
    const imgReady = new Promise((r) => {
      if (!heroImg || heroImg.complete) return r();
      heroImg.addEventListener('load', r, { once: true });
      heroImg.addEventListener('error', r, { once: true });
    });
    const fontsReady = document.fonts ? document.fonts.ready : Promise.resolve();
    const assetsReady = Promise.race([Promise.all([imgReady, fontsReady]), wait(3500)]);

    const tl = gsap.timeline();
    [3, 2, 1].forEach((n) => {
      tl.call(() => { num.textContent = n; })
        .fromTo(sweep, { '--a': '0deg' }, { '--a': '360deg', duration: 0.42, ease: 'none' });
    });
    await Promise.all([tl.then(), assetsReady]);
    await gsap.to(loader, { clipPath: 'inset(0% 0% 100% 0%)', duration: 0.95, ease: 'power4.inOut' }).then();
    loader.remove();
    lenis && lenis.start();
    heroIntro();
  }

  /* =========================================================
     SCENE 1 — THE CURTAIN RISES (procedural canvas sequence)
     ========================================================= */
  const FOLD = [[0, '#2c0606'], [0.28, '#6c1212'], [0.5, '#ad231b'], [0.62, '#c1392b'], [0.78, '#771414'], [1, '#2c0606']];

  function drawPanel(ctx, x0, w, H, p, t, mirror) {
    const N = 14;
    const weights = [];
    let sum = 0;
    const ripple = Math.sin(p * Math.PI);
    for (let i = 0; i < N; i++) {
      let wt = 1 + 0.28 * Math.sin(i * 2.17 + 0.6) + 0.08 * Math.sin(t * 0.8 + i * 0.9) + 0.42 * ripple * Math.sin(p * 9 + i * 1.3);
      wt = Math.max(0.25, wt);
      weights.push(wt);
      sum += wt;
    }
    let acc = 0;
    for (let i = 0; i < N; i++) {
      const fw = (w * weights[i]) / sum;
      const fx = mirror ? x0 + w - acc - fw : x0 + acc;
      acc += fw;
      const g = ctx.createLinearGradient(fx, 0, fx + fw, 0);
      for (const [o, c] of FOLD) g.addColorStop(o, c);
      ctx.fillStyle = g;
      ctx.fillRect(fx - 0.5, 0, fw + 1, H);
    }
    const v = ctx.createLinearGradient(0, 0, 0, H);
    v.addColorStop(0, 'rgba(8,1,1,.55)');
    v.addColorStop(0.22, 'rgba(8,1,1,0)');
    v.addColorStop(0.78, 'rgba(8,1,1,0)');
    v.addColorStop(1, 'rgba(8,1,1,.7)');
    ctx.fillStyle = v;
    ctx.fillRect(x0, 0, w, H);
    ctx.fillStyle = 'rgba(217,162,58,.8)';
    ctx.fillRect(x0, H - 12, w, 3);
    if (p > 0.01) {
      const edge = mirror ? x0 : x0 + w;
      const sw = 70;
      const s = ctx.createLinearGradient(edge, 0, mirror ? edge - sw : edge + sw, 0);
      s.addColorStop(0, 'rgba(0,0,0,.55)');
      s.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = s;
      ctx.fillRect(mirror ? edge - sw : edge, 0, sw, H);
    }
  }

  function drawValance(ctx, W, h) {
    const n = Math.max(8, Math.round(W / 70));
    const fw = W / n;
    for (let i = 0; i < n; i++) {
      const g = ctx.createLinearGradient(i * fw, 0, (i + 1) * fw, 0);
      g.addColorStop(0, '#370707');
      g.addColorStop(0.5, '#981e18');
      g.addColorStop(1, '#370707');
      ctx.fillStyle = g;
      ctx.fillRect(i * fw - 0.5, 0, fw + 1, h);
    }
    const top = ctx.createLinearGradient(0, 0, 0, h);
    top.addColorStop(0, 'rgba(0,0,0,.5)');
    top.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = top;
    ctx.fillRect(0, 0, W, h);

    const sh = ctx.createLinearGradient(0, h, 0, h + 60);
    sh.addColorStop(0, 'rgba(0,0,0,.4)');
    sh.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sh;
    ctx.fillRect(0, h, W, 60);

    const count = Math.max(4, Math.round(W / 170));
    const sc = W / count;
    const depth = Math.min(sc * 0.3, 46);
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let k = 0; k < count; k++) ctx.quadraticCurveTo(k * sc + sc / 2, h + depth * 2, (k + 1) * sc, h);
    ctx.closePath();
    const lobe = ctx.createLinearGradient(0, h, 0, h + depth);
    lobe.addColorStop(0, '#7a1612');
    lobe.addColorStop(1, '#4a0b09');
    ctx.fillStyle = lobe;
    ctx.fill();

    ctx.strokeStyle = '#D9A23A';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let k = 0; k < count; k++) ctx.quadraticCurveTo(k * sc + sc / 2, h + depth * 2, (k + 1) * sc, h);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(217,162,58,.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h - 9);
    ctx.lineTo(W, h - 9);
    ctx.stroke();

    ctx.fillStyle = '#D9A23A';
    for (let k = 1; k < count; k++) {
      const x = k * sc;
      ctx.beginPath();
      ctx.moveTo(x - 2.5, h);
      ctx.lineTo(x + 2.5, h);
      ctx.lineTo(x + 1.2, h + 16);
      ctx.lineTo(x - 1.2, h + 16);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, h + 19, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawCurtain(ctx, W, H, p, t) {
    ctx.clearRect(0, 0, W, H);
    const minW = W * (W < 768 ? 0.045 : 0.06);
    const half = W / 2 + 1;
    const pw = half + (minW - half) * p;
    drawPanel(ctx, 0, pw, H, p, t, false);
    drawPanel(ctx, W - pw, pw, H, p, t, true);
    if (p < 0.98) {
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      const g = ctx.createRadialGradient(W / 2, H * 0.56, 0, W / 2, H * 0.56, Math.max(W, H) * 0.55);
      g.addColorStop(0, `rgba(255,196,150,${0.3 * (1 - p)})`);
      g.addColorStop(0.6, `rgba(255,170,120,${0.07 * (1 - p)})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
    drawValance(ctx, W, Math.max(50, Math.min(H * 0.1, 104)));
  }

  function initHero() {
    const hero = $('.hero');
    const canvas = $('.hero__curtain');
    if (!hero) return;
    const chars = motion ? splitChars($('.hero__title')) : [];
    if (!motion || !canvas) return;

    const ctx = canvas.getContext('2d');
    const state = { p: 0 };
    let W = 0, H = 0, time = 0, visible = true, last = -1;

    const draw = () => drawCurtain(ctx, W, H, state.p, time);
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, isMobile() ? 1.25 : 1.5);
      W = hero.clientWidth;
      H = hero.clientHeight;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw();
    };
    resize();
    let rT;
    addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(resize, 150); });

    // gentle idle breathing of the fabric (≈30fps, only while visible)
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(hero);
    gsap.ticker.add((t) => {
      if (!visible) return;
      if (t - last < 1 / 30) return;
      last = t;
      time = t;
      draw();
    });

    gsap.set(chars, { yPercent: 115, rotate: 6 });
    gsap.set(['.hero__eyebrow', '.hero__sub', '.hero__ctas'], { autoAlpha: 0, y: 26 });

    const tl = gsap.timeline({
      defaults: { ease: 'none' },
      scrollTrigger: {
        trigger: hero,
        start: 'top top',
        end: () => '+=' + Math.round(innerHeight * (isMobile() ? 1.3 : 2.1)),
        pin: true,
        scrub: 0.6,
        anticipatePin: 1,
        invalidateOnRefresh: true,
        refreshPriority: 10
      }
    });
    tl.to('.hero__card', { autoAlpha: 0, scale: 0.9, duration: 0.1 }, 0)
      .to(state, { p: 1, duration: 0.55, ease: 'power2.inOut', onUpdate: draw }, 0.04)
      .fromTo('.hero__img', { scale: 1.18 }, { scale: 1, duration: 0.8, ease: 'power2.out' }, 0.04)
      .to('.hero__eyebrow', { autoAlpha: 1, y: 0, duration: 0.12 }, 0.42)
      .to(chars, { yPercent: 0, rotate: 0, duration: 0.3, stagger: 0.008, ease: 'power3.out' }, 0.45)
      .to(['.hero__sub', '.hero__ctas'], { autoAlpha: 1, y: 0, duration: 0.15, stagger: 0.05 }, 0.72)
      .to({}, { duration: 0.12 });
  }

  /* ---------- Stats marquee + counters ---------- */
  function initStats() {
    const sec = $('.stats');
    const track = $('.stats__track');
    if (!sec || !track) return;
    if (!motion) { sec.classList.add('stats--static'); return; }

    let x = 0, half = 0, skew = 0, visible = false;
    const measure = () => { half = track.scrollWidth / 2; };
    measure();
    addEventListener('resize', measure);
    document.fonts && document.fonts.ready.then(measure);
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(sec);

    gsap.ticker.add((t, dt) => {
      if (!visible || !half) return;
      const v = lenis ? lenis.velocity : 0;
      const speed = 70 + Math.min(Math.abs(v) * 16, 700);
      x -= (speed * dt) / 1000;
      if (x <= -half) x += half;
      const targetSkew = Math.max(-8, Math.min(8, v * 0.5));
      skew += (targetSkew - skew) * 0.12;
      track.style.transform = `translate3d(${x.toFixed(2)}px,0,0) skewX(${(-skew).toFixed(2)}deg)`;
    });

    $$('[data-count]', sec).forEach((el) => {
      const raw = el.dataset.count;
      const suffix = el.dataset.suffix || '';
      const st = { trigger: sec, start: 'top 85%', once: true };
      if (raw.includes('-')) {
        const [a, b] = raw.split('-').map(Number);
        const o = { a: 0, b: 0 };
        gsap.to(o, { a, b, duration: 1.6, ease: 'power2.out', scrollTrigger: st, onUpdate: () => { el.textContent = `${Math.round(o.a)}–${Math.round(o.b)}`; } });
      } else {
        const o = { v: 0 };
        gsap.to(o, { v: Number(raw), duration: 1.6, ease: 'power2.out', scrollTrigger: st, onUpdate: () => { el.textContent = Math.round(o.v) + suffix; } });
      }
    });
  }

  /* ---------- Mission manifesto ---------- */
  function initMission() {
    if (!motion || !$('.mission')) return;
    const words = splitWords($('.manifesto'));
    gsap.fromTo(words, { opacity: 0.12 }, {
      opacity: 1, stagger: 0.1, ease: 'none',
      scrollTrigger: { trigger: '.manifesto', start: 'top 80%', end: 'bottom 45%', scrub: true }
    });
    gsap.fromTo('.mission__urdu', { xPercent: -50, yPercent: -62 }, {
      xPercent: -50, yPercent: -38, ease: 'none',
      scrollTrigger: { trigger: '.mission', start: 'top bottom', end: 'bottom top', scrub: true }
    });
  }

  /* ---------- Act dividers (whip-pan wipe) ---------- */
  function initActs() {
    if (!motion) return;
    $$('.act').forEach((act) => {
      const chars = splitChars($('.titlecard__big', act));
      gsap.timeline({ scrollTrigger: { trigger: act, start: 'top 85%', end: 'top 15%', scrub: 0.6 } })
        .fromTo($('.act__wipe', act), { scaleX: 1 }, { scaleX: 0, duration: 0.5, ease: 'power3.inOut' }, 0)
        .fromTo($('.titlecard', act), { skewX: -12, xPercent: -16, autoAlpha: 0 }, { skewX: 0, xPercent: 0, autoAlpha: 1, duration: 0.5, ease: 'power3.out' }, 0.15)
        .fromTo(chars, { yPercent: 115 }, { yPercent: 0, stagger: 0.03, duration: 0.4, ease: 'power3.out' }, 0.25);
    });
  }

  /* ---------- Pillars: stacking cards ---------- */
  function initPillars() {
    if (!motion) return;
    const cards = $$('.pillar');
    cards.forEach((card, i) => {
      if (i < cards.length - 1) {
        gsap.to(card, {
          scale: 0.92, '--dim': 0.3, ease: 'none',
          scrollTrigger: {
            trigger: cards[i + 1],
            start: 'top bottom',
            end: () => `top ${Math.round(innerHeight * (isMobile() ? 0.09 : 0.12) + (i + 1) * (isMobile() ? 14 : 26))}px`,
            scrub: true,
            invalidateOnRefresh: true
          }
        });
      }
      gsap.fromTo($('.pillar__text', card).children, { y: 40, autoAlpha: 0 }, {
        y: 0, autoAlpha: 1, duration: 1, stagger: 0.08, ease: 'expo.out',
        scrollTrigger: { trigger: card, start: 'top 75%', once: true }
      });
    });
    const arm = $('.clap-arm');
    if (arm) {
      gsap.timeline({ scrollTrigger: { trigger: arm.closest('.pillar'), start: 'top 65%', once: true } })
        .fromTo(arm, { rotation: -16, svgOrigin: '80 118' }, { rotation: -30, duration: 0.35, ease: 'power2.out' })
        .to(arm, { rotation: 0, duration: 0.18, ease: 'power4.in' })
        .to(arm, { rotation: -16, duration: 0.7, ease: 'back.out(2)' }, '+=0.25');
    }
  }

  /* ---------- Story: pinned chapters ---------- */
  function initStory(mm) {
    const sec = $('.story');
    if (!sec) return;
    const chapters = $$('.chapter', sec);
    const navSpans = $$('.story__nav span', sec);
    const bar = $('.story__bar b', sec);
    const nav = $('.nav');

    if (!motion || !chapters.length) return;

    mm.add('(min-width: 768px)', () => {
      const cards = chapters.map((c) => $('.chapter__card', c));
      const imgs = chapters.map((c) => $('.chapter__img', c));
      const pics = imgs.map((f) => $('img', f));
      const switchAt = chapters.map((_, i) => (i === 0 ? 0 : 0.3 + (i - 1) * 1.3 + 0.45));
      gsap.set(sec, { backgroundColor: chapters[0].dataset.bg, color: chapters[0].dataset.fg });
      gsap.set(cards.slice(1), { autoAlpha: 0 });
      gsap.set(imgs.slice(1), { autoAlpha: 0 });

      const tl = gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: {
          trigger: sec,
          start: 'top top',
          end: () => '+=' + Math.round(innerHeight * chapters.length * 0.95),
          pin: true,
          scrub: 0.8,
          invalidateOnRefresh: true,
          refreshPriority: 8,
          onUpdate: (self) => {
            if (bar) bar.style.transform = `scaleX(${self.progress})`;
            // a chapter counts as active from the midpoint of its transition
            const now = tl.time();
            let idx = 0;
            switchAt.forEach((t, i) => { if (now >= t) idx = i; });
            navSpans.forEach((s, i) => s.classList.toggle('is-active', i === idx));
            if (self.isActive) nav.classList.toggle('nav--ink', darkText(chapters[idx].dataset.fg));
          }
        }
      });
      tl.addLabel('c0', 0);
      chapters.forEach((ch, i) => {
        if (i === 0) return;
        const s = 0.3 + (i - 1) * 1.3;
        tl.to(cards[i - 1], { xPercent: -22, skewX: 5, autoAlpha: 0, duration: 0.45, ease: 'power2.in' }, s)
          .to(imgs[i - 1], { xPercent: -14, autoAlpha: 0, duration: 0.45, ease: 'power2.in' }, s)
          .to(sec, { backgroundColor: ch.dataset.bg, color: ch.dataset.fg, duration: 0.9, ease: 'power1.inOut' }, s)
          .fromTo(cards[i], { xPercent: 22, skewX: -5, autoAlpha: 0 }, { xPercent: 0, skewX: 0, autoAlpha: 1, duration: 0.5, ease: 'power2.out' }, s + 0.4)
          .fromTo(imgs[i], { xPercent: 10, autoAlpha: 0 }, { xPercent: 0, autoAlpha: 1, duration: 0.5, ease: 'power3.out' }, s + 0.4)
          .fromTo(pics[i], { clipPath: 'inset(0% 0% 0% 100%)', scale: 1.15 }, { clipPath: 'inset(0% 0% 0% 0%)', scale: 1, duration: 0.6, ease: 'power3.out' }, s + 0.45)
          .addLabel('c' + i, s + 0.95);
      });
      tl.to({}, { duration: 0.45 });

      return () => {
        gsap.set([sec, ...cards, ...imgs, ...pics], { clearProps: 'all' });
      };
    });

    mm.add('(max-width: 767px)', () => {
      chapters.forEach((ch) => {
        gsap.fromTo(ch.querySelectorAll('.chapter__img, .chapter__card'), { y: 50, autoAlpha: 0 }, {
          y: 0, autoAlpha: 1, duration: 1.1, stagger: 0.12, ease: 'expo.out',
          scrollTrigger: { trigger: ch, start: 'top 75%', once: true }
        });
      });
    });
  }

  /* =========================================================
     SCENE 2 — THE PROJECTION ROOM (image-sequence scrubbing)
     ========================================================= */
  function initShowing(mm) {
    const sec = $('.showing');
    if (!sec) return;
    const screen = $('.screen', sec);
    const canvas = $('.screen__seq', sec);
    const video = $('.screen__video', sec);
    const ctx = canvas.getContext('2d');
    const N = CONFIG.seq.count;
    const frames = new Array(N);
    let target = 0, drawn = null, started = false;
    const seqMode = () => motion && innerWidth >= 768;

    function nearest(i) {
      if (frames[i]) return frames[i];
      for (let d = 1; d < N; d++) {
        if (frames[i - d]) return frames[i - d];
        if (frames[i + d]) return frames[i + d];
      }
      return null;
    }
    function render(force) {
      const img = nearest(target);
      if (!img || (!force && img === drawn)) return;
      drawn = img;
      const cw = canvas.width, ch = canvas.height;
      const s = Math.max(cw / img.naturalWidth, ch / img.naturalHeight);
      const w = img.naturalWidth * s, h = img.naturalHeight * s;
      ctx.drawImage(img, (cw - w) / 2, (ch - h) / 2, w, h);
    }
    function sizeCanvas() {
      const r = screen.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
      render(true);
    }
    function load() {
      if (started) return;
      started = true;
      const order = [];
      const seen = new Set();
      [8, 4, 2, 1].forEach((step) => { for (let i = 0; i < N; i += step) if (!seen.has(i)) { seen.add(i); order.push(i); } });
      let k = 0;
      const next = () => {
        if (k >= order.length) return;
        const i = order[k++];
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => { frames[i] = img; if (Math.abs(i - target) <= 8) render(true); next(); };
        img.onerror = next;
        img.src = CONFIG.seq.path(i);
      };
      for (let c = 0; c < 6; c++) next();
    }

    // preload when near; play/pause the mobile loop when visible
    new IntersectionObserver(([e]) => { if (e.isIntersecting && seqMode()) load(); }, { rootMargin: '150% 0px 150% 0px' }).observe(sec);
    new IntersectionObserver(([e]) => {
      if (seqMode() || reduceMotion) return;
      if (e.isIntersecting) video.play().catch(() => {});
      else video.pause();
    }, { threshold: 0.25 }).observe(screen);

    if (!motion) return;

    mm.add('(min-width: 768px)', () => {
      sizeCanvas();
      let rT;
      const onResize = () => { clearTimeout(rT); rT = setTimeout(sizeCanvas, 150); };
      addEventListener('resize', onResize);
      const st = { f: 0 };
      const tl = gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: {
          trigger: sec,
          start: 'top top',
          end: () => '+=' + Math.round(innerHeight * 2),
          pin: true,
          scrub: 0.5,
          invalidateOnRefresh: true,
          refreshPriority: 7,
          onEnter: load,
          onEnterBack: load
        }
      });
      tl.to(st, { f: Math.max(0, N - 1), duration: 1, onUpdate: () => { target = Math.round(st.f); render(); } }, 0)
        .fromTo(canvas, { clipPath: 'inset(0% 0% 0% 0%)' }, { clipPath: 'inset(12.8% 0% 12.8% 0%)', duration: 0.35, ease: 'power2.inOut' }, 0.05)
        .fromTo('.showing__beam', { opacity: 0.3 }, { opacity: 0.85, duration: 0.4 }, 0);
      const bars = $$('.bars span');
      if (bars.length) {
        tl.fromTo(bars, { scaleY: 0 }, { scaleY: 1, duration: 0.14 }, 0)
          .to(bars, { scaleY: 0, duration: 0.12 }, 0.88);
      }
      return () => {
        removeEventListener('resize', onResize);
        gsap.set([...bars, canvas], { clearProps: 'all' });
      };
    });
  }

  function initDust() {
    const c = $('.showing__dust');
    if (!c || !motion || !FEAT.dust) return;
    const ctx = c.getContext('2d');
    let W = 0, H = 0, parts = [], visible = false;
    const size = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      W = c.clientWidth; H = c.clientHeight;
      c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      parts = Array.from({ length: W < 768 ? 22 : 46 }, () => ({
        x: Math.random(), y: Math.random(), r: Math.random() * 1.6 + 0.4,
        vx: (Math.random() - 0.5) * 0.012, vy: (Math.random() - 0.5) * 0.01 - 0.004,
        a: Math.random() * 0.5 + 0.2, ph: Math.random() * 6.28
      }));
    };
    size();
    addEventListener('resize', size);
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (!visible) ctx.clearRect(0, 0, W, H); }).observe(c);
    gsap.ticker.add((t, dt) => {
      if (!visible) return;
      ctx.clearRect(0, 0, W, H);
      const s = dt / 1000;
      for (const p of parts) {
        p.x += p.vx * s; p.y += p.vy * s;
        if (p.y < 0) p.y = 1; if (p.y > 1) p.y = 0;
        if (p.x < 0) p.x = 1; if (p.x > 1) p.x = 0;
        const l = 0.46 - 0.36 * p.y, r = 0.54 + 0.36 * p.y;
        if (p.x < l || p.x > r) continue;
        const fl = 0.6 + 0.4 * Math.sin(t * 2 + p.ph);
        ctx.fillStyle = `rgba(255,236,205,${(p.a * fl).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x * W, p.y * H, p.r, 0, 6.283);
        ctx.fill();
      }
    });
  }

  /* ---------- Film strip: horizontal scroll ---------- */
  function initStrip(mm) {
    const sec = $('.strip');
    const track = $('.strip__track');
    if (!sec || !track || !motion) return;
    mm.add('(min-width: 768px)', () => {
      const dist = () => Math.max(0, track.scrollWidth - root.clientWidth);
      gsap.to(track, {
        x: () => -dist(),
        ease: 'none',
        scrollTrigger: {
          trigger: sec,
          start: 'top top',
          end: () => '+=' + Math.round(dist() * 0.8),
          pin: true,
          scrub: 0.8,
          invalidateOnRefresh: true,
          refreshPriority: 6
        }
      });
      return () => gsap.set(track, { clearProps: 'all' });
    });
  }

  /* ---------- Tickets: tilt + tier toggle ---------- */
  function rollPrice(el, text) {
    const html = [...text].map((ch) => `<span>${ch}</span>`).join('');
    if (!motion || !el.children.length) { el.innerHTML = html; return; }
    gsap.to(el.children, {
      yPercent: -110, autoAlpha: 0, duration: 0.22, stagger: 0.02, ease: 'power2.in',
      onComplete: () => {
        el.innerHTML = html;
        gsap.from(el.children, { yPercent: 110, autoAlpha: 0, duration: 0.45, stagger: 0.035, ease: 'power3.out' });
      }
    });
  }

  function initTickets() {
    $$('.price-roll').forEach((el) => {
      el.innerHTML = [...el.textContent.trim()].map((ch) => `<span>${ch}</span>`).join('');
    });

    // each ticket with options (e.g. 1 event / 2 events / full wedding) has its own toggle
    $$('.tiers').forEach((group) => {
      const key = group.dataset.key;
      const ticket = group.closest('.ticket') || document;
      const priceEl = $('.price-roll', ticket);
      const tierLabel = $('.tier-label', ticket);
      const all = $$('button', group);
      all.forEach((btn, i) => {
        btn.addEventListener('click', () => {
          if (btn.getAttribute('aria-checked') === 'true') return;
          all.forEach((b) => b.setAttribute('aria-checked', String(b === btn)));
          tierSel[key] = Number(btn.dataset.tier) || 0;
          const t = (CONFIG.tiers[key] || [])[tierSel[key]];
          if (!t) return;
          if (tierLabel) tierLabel.textContent = t.label;
          if (priceEl) rollPrice(priceEl, t.price);
          $$(`[data-wa="${key}"]`).forEach((a) => { a.href = waHref(key); });
        });
        btn.addEventListener('keydown', (e) => {
          if (!['ArrowRight', 'ArrowLeft'].includes(e.key)) return;
          e.preventDefault();
          const n = all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length];
          n.focus();
          n.click();
        });
      });
    });

    if (!motion || !finePointer) return;
    $$('[data-tilt]').forEach((card) => {
      gsap.set(card, { transformPerspective: 1000 });
      const rx = gsap.quickTo(card, 'rotationX', { duration: 0.6, ease: 'power3' });
      const ry = gsap.quickTo(card, 'rotationY', { duration: 0.6, ease: 'power3' });
      card.addEventListener('pointermove', (e) => {
        const r = card.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5;
        const py = (e.clientY - r.top) / r.height - 0.5;
        ry(px * 9);
        rx(-py * 9);
        card.style.setProperty('--mx', `${(px + 0.5) * 100}%`);
        card.style.setProperty('--my', `${(py + 0.5) * 100}%`);
      });
      card.addEventListener('pointerleave', () => { rx(0); ry(0); });
    });
  }

  /* =========================================================
     SCENE 3 — THE END CREDITS
     ========================================================= */
  function initCredits() {
    const sec = $('.credits');
    if (!sec || !motion) return;
    const roll = $('.credits__roll', sec);
    const fin = $('.credits__final', sec);
    const chars = splitChars($('.credits__title', sec));
    const tl = gsap.timeline({
      defaults: { ease: 'none' },
      scrollTrigger: {
        trigger: sec,
        start: 'top top',
        end: () => '+=' + Math.round(roll.offsetHeight + innerHeight * (isMobile() ? 0.7 : 1)),
        pin: true,
        scrub: 0.6,
        invalidateOnRefresh: true,
        refreshPriority: 5,
        onToggle: (s) => document.body.classList.toggle('in-credits', s.isActive)
      }
    });
    tl.to(roll, { y: () => -(roll.offsetHeight + innerHeight), duration: 1 }, 0)
      .to(roll, { autoAlpha: 0, duration: 0.1 }, 0.84)
      .fromTo(fin, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.06 }, 0.88)
      .fromTo(chars, { yPercent: 115 }, { yPercent: 0, duration: 0.14, stagger: 0.006, ease: 'power3.out' }, 0.89)
      .fromTo('.admit', { y: 140, rotation: -5, scale: 0.9, autoAlpha: 0 }, { y: 0, rotation: 0, scale: 1, autoAlpha: 1, duration: 0.16, ease: 'back.out(1.5)' }, 0.94)
      .to({}, { duration: 0.14 });
  }

  /* ---------- Generic reveals ---------- */
  function initReveals() {
    if (!motion) return;
    $$('[data-split]').forEach((el) => {
      if (el.closest('.hero') || el.closest('.act')) return;
      const chars = splitChars(el);
      gsap.fromTo(chars, { yPercent: 115 }, {
        yPercent: 0, duration: 1.15, stagger: 0.025, ease: 'expo.out',
        scrollTrigger: { trigger: el, start: 'top 88%', once: true }
      });
    });
    $$('[data-reveal]').forEach((el) => {
      const sibs = $$(':scope > [data-reveal]', el.parentElement);
      const idx = Math.max(0, sibs.indexOf(el));
      gsap.fromTo(el, { y: 44, autoAlpha: 0 }, {
        y: 0, autoAlpha: 1, duration: 1.15, delay: idx * 0.1, ease: 'expo.out',
        scrollTrigger: { trigger: el, start: 'top 90%', once: true }
      });
    });
  }

  /* ---------- Nav: hide on scroll, colour by section ---------- */
  function initNav() {
    const nav = $('.nav');
    if (!nav) return;
    let lastY = 0;
    const onScroll = (y) => {
      const down = y > lastY + 2;
      const up = y < lastY - 2;
      if (down && y > innerHeight * 0.6 && !document.body.classList.contains('menu-open')) nav.classList.add('nav--hidden');
      else if (up || y < 80) nav.classList.remove('nav--hidden');
      lastY = y;
    };
    if (lenis) lenis.on('scroll', (e) => onScroll(e.scroll));
    else addEventListener('scroll', () => onScroll(scrollY), { passive: true });

    if (!hasGSAP) return;
    $$('[data-bg]').forEach((sec) => {
      if (sec.classList.contains('story') && motion && !isMobile()) return; // story handles itself
      ScrollTrigger.create({
        trigger: sec,
        start: 'top 40px',
        end: 'bottom 40px',
        onToggle: (self) => { if (self.isActive) nav.classList.toggle('nav--ink', sec.dataset.bg === 'light'); }
      });
    });
  }

  /* ---------- Mobile menu ---------- */
  function openMenu() {
    document.body.classList.add('menu-open');
    $('.nav__burger').setAttribute('aria-expanded', 'true');
    lenis && lenis.stop();
  }
  function closeMenu() {
    if (!document.body.classList.contains('menu-open')) return;
    document.body.classList.remove('menu-open');
    $('.nav__burger').setAttribute('aria-expanded', 'false');
    lenis && lenis.start();
  }
  function initMenu() {
    const burger = $('.nav__burger');
    if (!burger) return;
    burger.addEventListener('click', () => (document.body.classList.contains('menu-open') ? closeMenu() : openMenu()));
    $$('.menu a').forEach((a) => a.addEventListener('click', () => closeMenu()));
    addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  }

  /* ---------- Progress bar + floating WhatsApp ---------- */
  function initChrome() {
    const float = $('.wa-float');
    const bar = $('.progress span');
    if (!hasGSAP) { float && float.classList.add('is-visible'); return; }
    ScrollTrigger.create({ start: 0, end: 'max', onUpdate: (s) => { if (bar) bar.style.transform = `scaleX(${s.progress.toFixed(4)})`; } });
    // the floating button appears once the opening scene is over (the section after the hero)
    const hero = $('.hero');
    const afterHero = (hero && hero.nextElementSibling) || $('.footer');
    if (float && afterHero) {
      ScrollTrigger.create({
        trigger: afterHero, start: 'top 50%',
        onEnter: () => float.classList.add('is-visible'),
        onLeaveBack: () => float.classList.remove('is-visible')
      });
    }
    // the footer has its own WhatsApp link, so the floating button steps aside there
    if ($('.footer')) ScrollTrigger.create({ trigger: '.footer', start: 'top 85%', onToggle: (s) => document.body.classList.toggle('in-footer', s.isActive) });
  }

  /* ---------- Custom cursor + magnetic buttons ---------- */
  function initCursor() {
    if (!motion || !finePointer || !FEAT.cursor || !$('.cursor')) return;
    const cursor = $('.cursor');
    const dot = $('.cursor__dot');
    const ring = $('.cursor__ring');
    const label = $('.cursor__label');
    root.classList.add('has-cursor');
    gsap.set([dot, ring], { x: innerWidth / 2, y: innerHeight / 2 });
    const xd = gsap.quickTo(dot, 'x', { duration: 0.12, ease: 'power3' });
    const yd = gsap.quickTo(dot, 'y', { duration: 0.12, ease: 'power3' });
    const xr = gsap.quickTo(ring, 'x', { duration: 0.5, ease: 'power3' });
    const yr = gsap.quickTo(ring, 'y', { duration: 0.5, ease: 'power3' });
    addEventListener('pointermove', (e) => {
      xd(e.clientX); yd(e.clientY); xr(e.clientX); yr(e.clientY);
      cursor.classList.remove('is-hidden');
    }, { passive: true });
    document.addEventListener('pointerleave', () => cursor.classList.add('is-hidden'));
    document.addEventListener('pointerover', (e) => {
      const t = e.target.closest('[data-cursor], a, button, [role="button"]');
      cursor.classList.remove('is-link', 'is-label');
      if (!t) return;
      const kind = t.dataset.cursor;
      if (kind) {
        label.textContent = kind === 'play' ? 'Play' : kind === 'book' ? 'Book' : kind;
        cursor.classList.add('is-label');
      } else {
        cursor.classList.add('is-link');
      }
    });
  }

  function initMagnetic() {
    if (!motion || !finePointer) return;
    $$('.magnetic').forEach((el) => {
      const xTo = gsap.quickTo(el, 'x', { duration: 0.5, ease: 'power3' });
      const yTo = gsap.quickTo(el, 'y', { duration: 0.5, ease: 'power3' });
      el.addEventListener('pointermove', (e) => {
        const r = el.getBoundingClientRect();
        xTo((e.clientX - (r.left + r.width / 2)) * 0.32);
        yTo((e.clientY - (r.top + r.height / 2)) * 0.32);
      });
      el.addEventListener('pointerleave', () => {
        gsap.to(el, { x: 0, y: 0, duration: 0.9, ease: 'elastic.out(1, 0.4)', overwrite: true });
      });
    });
  }

  /* ---------- Film lightbox ---------- */
  function initLightbox() {
    const lb = $('.lightbox');
    if (!lb) return;
    const video = $('video', lb);
    const close = $('.lightbox__close', lb);
    let lastFocus = null;

    const open = () => {
      lastFocus = document.activeElement;
      lb.hidden = false;
      requestAnimationFrame(() => lb.classList.add('is-open'));
      lenis && lenis.stop();
      document.body.style.overflow = 'hidden';
      close.focus();
      const p = video.play();
      if (p && p.catch) p.catch(() => {});
    };
    const shut = () => {
      if (lb.hidden) return;
      lb.classList.remove('is-open');
      video.pause();
      lenis && lenis.start();
      document.body.style.overflow = '';
      setTimeout(() => { lb.hidden = true; }, 450);
      lastFocus && lastFocus.focus && lastFocus.focus();
    };

    $$('[data-film]').forEach((el) => {
      el.addEventListener('click', open);
      if (el.getAttribute('role') === 'button') {
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
        });
      }
    });
    close.addEventListener('click', shut);
    lb.addEventListener('click', (e) => { if (e.target === lb) shut(); });
    addEventListener('keydown', (e) => {
      if (lb.hidden) return;
      if (e.key === 'Escape') shut();
      if (e.key === 'Tab') {
        const items = [close, video];
        const idx = items.indexOf(document.activeElement);
        e.preventDefault();
        items[(idx + (e.shiftKey ? items.length - 1 : 1)) % items.length].focus();
      }
    });
  }

  /* ---------- Admin live preview hooks ---------- */
  function initPreviewHooks() {
    if (!preview) return;
    const ready = new Promise((r) => {
      if (document.readyState === 'complete') r();
      else addEventListener('load', r, { once: true });
    })
      .then(() => (document.fonts ? document.fonts.ready : null))
      .then(() => { if (hasGSAP) ScrollTrigger.refresh(); });
    const go = (y) => {
      if (lenis) lenis.scrollTo(y, { immediate: true, force: true });
      else window.scrollTo(0, y);
      if (hasGSAP) ScrollTrigger.update();
    };
    const curY = () => (lenis ? lenis.scroll : window.scrollY);
    const targetY = (sel) => {
      if (sel === 'top') return 0;
      if (sel === 'hero-open') {
        // the curtain fully raised, headline showing
        const st = hasGSAP && ScrollTrigger.getAll().find((t) => t.trigger === $('.hero') && t.pin);
        return st ? st.start + (st.end - st.start) * 0.94 : 0;
      }
      const el = $(sel);
      if (!el) return null;
      const box = el.parentElement && el.parentElement.classList.contains('pin-spacer') ? el.parentElement : el;
      return box.getBoundingClientRect().top + curY();
    };
    // jump, then keep following the target for a moment: the layout can still
    // shift while images and pinned sections settle (stops if someone scrolls)
    let jump = 0;
    const follow = (target) => {
      const y = target();
      if (y == null) return;
      go(y);
      const id = ++jump;
      let last = curY();
      [400, 1000, 2000].forEach((ms) => setTimeout(() => {
        if (id !== jump || Math.abs(curY() - last) > 4) return;
        const y2 = target();
        if (y2 != null && Math.abs(y2 - last) > 4) { go(y2); last = curY(); }
      }, ms));
    };
    window.__qissa = {
      ready,
      scrollY: curY,
      scrollTo: (y) => ready.then(() => follow(() => y)),
      scrollToSection: (sel) => ready.then(() => follow(() => targetY(sel)))
    };
  }

  /* ---------- Boot ---------- */
  function boot() {
    safe('whatsapp', initWhatsApp);
    safe('menu', initMenu);
    safe('lightbox', initLightbox);
    safe('tickets', initTickets);

    if (!hasGSAP) {
      // libraries failed to load: the page still works as a static, readable site
      $('.loader') && $('.loader').remove();
      $('.stats') && $('.stats').classList.add('stats--static');
      safe('nav', initNav);
      safe('chrome', initChrome);
      safe('showing', () => initShowing(null));
      safe('preview', initPreviewHooks);
      return;
    }

    const mm = gsap.matchMedia();
    safe('lenis', initLenis);
    safe('anchors', initAnchors);

    // ScrollTriggers created in page order (pins first, top to bottom)
    safe('hero', initHero);
    safe('stats', initStats);
    safe('mission', initMission);
    safe('acts', initActs);
    safe('pillars', initPillars);
    safe('story', () => initStory(mm));
    safe('showing', () => initShowing(mm));
    safe('dust', initDust);
    safe('strip', () => initStrip(mm));
    safe('credits', initCredits);
    safe('reveals', initReveals);
    safe('nav', initNav);
    safe('chrome', initChrome);
    safe('cursor', initCursor);
    safe('magnetic', initMagnetic);
    safe('preview', initPreviewHooks);

    if (document.fonts) document.fonts.ready.then(() => ScrollTrigger.refresh());
    addEventListener('load', () => ScrollTrigger.refresh());

    runLoader().catch(() => { const l = $('.loader'); l && l.remove(); lenis && lenis.start(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
