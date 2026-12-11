/* =========================================================
   QISSA FILMS — page renderer
   content.json + admin/template.html  →  index.html
   Shared by the admin panel (live preview + publishing) and
   the local build script, so both always produce the same page.
   ========================================================= */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QissaRender = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- text helpers ---------- */
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ESC[c]);

  // The one formatting rule editors use: *words* → italic.
  // Line breaks become <br>, and a spaced " · " becomes the styled divider dot.
  function rich(v) {
    return esc(v)
      .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
      .replace(/ · /g, ' <i>·</i> ')
      .replace(/\r?\n/g, '<br>');
  }
  const plain = (v) => String(v == null ? '' : v).replace(/\*/g, '').replace(/\s+/g, ' ').trim();
  const pad = (n, w) => String(n).padStart(w, '0');
  const ROMAN = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  function roman(n) {
    let out = '';
    for (const [v, s] of ROMAN) while (n >= v) { out += s; n -= v; }
    return out;
  }

  /* ---------- tiny mustache-style template engine ----------
     {{path}}      escaped value          {{{path}}}   raw HTML
     {{~path}}     rich text (*italic*)   {{.}}        current item
     {{#path}}…{{/path}}  list loop / show if truthy
     {{^path}}…{{/path}}  show if empty or false
     inside loops: @index @num @num2 @num3 @roman @first @last */
  const TAG = /\{\{(\{?)([#^/~]?)\s*([^{}\s]+)\s*\}\}(\}?)/g;

  function parse(tpl) {
    const top = { children: [] };
    const stack = [top];
    let last = 0;
    let m;
    TAG.lastIndex = 0;
    while ((m = TAG.exec(tpl))) {
      const cur = stack[stack.length - 1];
      if (m.index > last) cur.children.push({ t: 'text', v: tpl.slice(last, m.index) });
      last = TAG.lastIndex;
      const triple = m[1];
      const sigil = m[2];
      const name = m[3];
      if (triple) { cur.children.push({ t: 'raw', name }); continue; }
      if (sigil === '#' || sigil === '^') {
        const node = { t: 'section', name, inv: sigil === '^', children: [] };
        cur.children.push(node);
        stack.push(node);
        continue;
      }
      if (sigil === '/') {
        const open = stack.pop();
        if (!open || open.name !== name) throw new Error('Template error: unexpected {{/' + name + '}}');
        continue;
      }
      cur.children.push({ t: sigil === '~' ? 'rich' : 'var', name });
    }
    if (stack.length > 1) throw new Error('Template error: {{#' + stack[stack.length - 1].name + '}} is never closed');
    top.children.push({ t: 'text', v: tpl.slice(last) });
    return top.children;
  }

  function lookup(stack, name) {
    if (name === '.') return stack[stack.length - 1].v;
    const parts = name.split('.');
    for (let i = stack.length - 1; i >= 0; i--) {
      const f = stack[i];
      let val;
      if (f.meta && Object.prototype.hasOwnProperty.call(f.meta, parts[0])) val = f.meta[parts[0]];
      else if (f.v != null && typeof f.v === 'object' && Object.prototype.hasOwnProperty.call(f.v, parts[0])) val = f.v[parts[0]];
      else continue;
      for (let j = 1; j < parts.length; j++) {
        if (val == null) return undefined;
        val = val[parts[j]];
      }
      return val;
    }
    return undefined;
  }

  const loopMeta = (i, len) => ({
    '@index': i, '@num': i + 1, '@num2': pad(i + 1, 2), '@num3': pad(i + 1, 3),
    '@roman': roman(i + 1), '@first': i === 0, '@last': i === len - 1
  });

  function run(nodes, stack, out) {
    for (const n of nodes) {
      if (n.t === 'text') out.push(n.v);
      else if (n.t === 'var') out.push(esc(lookup(stack, n.name)));
      else if (n.t === 'rich') out.push(rich(lookup(stack, n.name)));
      else if (n.t === 'raw') { const v = lookup(stack, n.name); out.push(v == null ? '' : String(v)); }
      else {
        const v = lookup(stack, n.name);
        const empty = !v || (Array.isArray(v) && v.length === 0);
        if (n.inv) { if (empty) run(n.children, stack, out); continue; }
        if (empty) continue;
        if (Array.isArray(v)) {
          v.forEach((item, i) => {
            stack.push({ v: item, meta: loopMeta(i, v.length) });
            run(n.children, stack, out);
            stack.pop();
          });
        } else if (typeof v === 'object') {
          stack.push({ v });
          run(n.children, stack, out);
          stack.pop();
        } else run(n.children, stack, out);
      }
    }
  }

  function renderTemplate(tpl, view) {
    const out = [];
    run(parse(tpl), [{ v: view }], out);
    return out.join('');
  }

  /* ---------- colour helpers ---------- */
  const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
  function luminance(hex) {
    let h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (!/^[0-9a-f]{6}$/i.test(h)) return 1;
    const ch = [0, 2, 4].map((i) => {
      const c = parseInt(h.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  }
  const contrast = (a, b) => {
    const la = luminance(a), lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };

  /* ---------- content → view ---------- */
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const digits = (s) => String(s || '').replace(/\D/g, '');
  const ensureSlash = (u) => (String(u || '').endsWith('/') ? String(u || '') : String(u || '') + '/');
  function absUrl(path, base) {
    if (!path) return '';
    if (/^https?:\/\//i.test(path)) return path;
    return ensureSlash(base) + String(path).replace(/^\/+/, '');
  }
  function remap(node, map) {
    if (Array.isArray(node)) node.forEach((v, i) => { if (typeof v === 'string' && map[v]) node[i] = map[v]; else if (v && typeof v === 'object') remap(v, map); });
    else if (node && typeof node === 'object') Object.keys(node).forEach((k) => {
      const v = node[k];
      if (typeof v === 'string' && map[v]) node[k] = map[v];
      else if (v && typeof v === 'object') remap(v, map);
    });
  }
  function image(im) {
    if (!im) return { src: '', width: 1600, height: 900, alt: '', hasSm: false };
    im.hasSm = !!im.srcSm;
    im.width = im.width || 1600;
    im.height = im.height || 900;
    if (im.hasSm) {
      im.smWidth = im.smWidth || 900;
      im.smHeight = im.smHeight || Math.round((im.height * im.smWidth) / im.width);
    }
    im.alt = im.alt || '';
    return im;
  }

  const ART = ['clapper', 'chairs', 'camera'];
  const PILLAR_COLOURS = ['mustard', 'blush', 'velvet'];

  function buildView(content, opts) {
    opts = opts || {};
    const c = clone(content);
    if (opts.assetMap) remap(c, opts.assetMap);
    const T = c.theme || {};
    const S = c.sections || {};
    const v = c;

    v.year = opts.year || new Date().getFullYear();
    v.build = opts.build || (c.meta && c.meta.build) || '1';
    v.preview = !!opts.preview;
    v.previewBase = opts.base || '';
    v.siteUrl = ensureSlash(c.site.url);
    v.shareImageUrl = absUrl(c.site.shareImage, v.siteUrl);
    v.brandUpper = String(c.brand.name || '').toUpperCase();
    v.urduFontText = encodeURIComponent([...new Set([...String(c.brand.urdu || '')])].join(''));
    v.waBase = 'https://wa.me/' + digits(c.contact.whatsapp);
    v.themeCss = ':root{' + Object.keys(T)
      .filter((k) => /^[a-z]+$/.test(k) && HEX.test(T[k]))
      .map((k) => '--' + k + ':' + T[k]).join(';') + '}';
    if (!HEX.test(c.site.themeColor || '')) c.site.themeColor = T.red || '#C8281E';

    image(c.hero.image);
    c.hero.line2 = c.hero.line2 || '';

    c.stats.items = (c.stats.items || []).filter((it) => it && (it.value || it.text));
    c.stats.items.forEach((it) => {
      const val = String(it.value || '').trim();
      let m;
      it.count = '';
      it.suffix = '';
      if ((m = val.match(/^(\d+)\s*[–-]\s*(\d+)$/))) it.count = m[1] + '-' + m[2];
      else if ((m = val.match(/^(\d+)(%|\+)?$/))) { it.count = m[1]; it.suffix = m[2] || ''; }
    });

    c.mission.meanings = (c.mission.meanings || []).filter(Boolean);
    v.act2.aria = plain(c.act2.small + ': ' + c.act2.big);
    v.act3.aria = plain(c.act3.small + ': ' + c.act3.big);

    c.pillars.items.forEach((p) => {
      if (!ART.includes(p.art)) p.art = 'clapper';
      if (!PILLAR_COLOURS.includes(p.color)) p.color = 'mustard';
      p.isClapper = p.art === 'clapper';
      p.isChairs = p.art === 'chairs';
      p.isCamera = p.art === 'camera';
    });

    const ink = HEX.test(T.ink) ? T.ink : '#14100D';
    const ivory = HEX.test(T.ivory) ? T.ivory : '#F5EDE0';
    c.story.kicker = c.story.kicker || 'Chapter';
    c.story.chapters.forEach((ch) => {
      image(ch.image);
      if (!HEX.test(ch.bg || '')) ch.bg = ivory;
      ch.fg = contrast(ch.bg, ink) >= contrast(ch.bg, ivory) ? ink : ivory;
    });

    c.showing.loop = c.showing.loop || {};
    c.showing.loop.src = c.showing.loop.src || '';
    c.showing.loop.poster = c.showing.loop.poster || c.film.poster || '';
    v.filmAria = plain(c.showing.title) + ', full film';
    c.film.closeLabel = c.film.closeLabel || 'Close';

    c.strip.sceneLabel = c.strip.sceneLabel || 'Scene';
    c.strip.frames.forEach((f) => image(f.image));
    v.stripEndNum = pad(c.strip.frames.length + 1, 2);

    c.packages.ticketWord = c.packages.ticketWord || 'Ticket';
    c.packages.tickets.forEach((t, i) => {
      t.key = 't' + i;
      t.cls = t.style === 'red' ? ' ticket--red' : t.style === 'blush' ? ' ticket--blush' : '';
      t.btnCls = t.style === 'red' ? 'btn--ivory' : t.style === 'blush' ? 'btn--ink' : 'btn--red';
      t.badge = t.badge || '';
      t.priceLabel = t.priceLabel || '';
      t.features = (t.features || []).filter(Boolean);
      t.tiers = (t.tiers || []).filter((x) => x && (x.label || x.price));
      t.hasTiers = t.tiers.length > 0;
      t.tiers.forEach((x, j) => { x.checked = j === 0 ? 'true' : 'false'; x.button = x.button || x.label; });
      t.tier0 = t.tiers[0] || { label: '', price: '' };
      t.tiersLabel = t.tiersLabel || 'Choose an option';
    });

    v.showCta2 = !!S.showing;

    // settings that script.js reads at runtime
    const messages = { general: c.contact.generalMessage };
    const tiers = {};
    c.packages.tickets.forEach((t) => {
      messages[t.key] = t.message || c.contact.generalMessage;
      if (t.hasTiers) tiers[t.key] = t.tiers.map((x) => ({ label: x.label, price: x.price }));
    });
    const cfg = {
      whatsapp: digits(c.contact.whatsapp),
      messages,
      tiers,
      seq: { dir: c.showing.seq.dir, count: Number(c.showing.seq.count) || 0 },
      features: c.features || {}
    };
    if (opts.seqUrls) cfg.seq.urls = opts.seqUrls;
    v.configJson = JSON.stringify(cfg).replace(/</g, '\\u003c');
    return v;
  }

  function render(template, content, opts) {
    return renderTemplate(template, buildView(content, opts));
  }

  return { render, renderTemplate, buildView, parse, esc, rich, plain, luminance, contrast };
});
