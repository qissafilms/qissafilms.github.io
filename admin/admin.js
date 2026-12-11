/* =========================================================
   QISSA FILMS — Studio (admin panel)
   Edits content.json, renders index.html with render.js, and
   publishes both (plus any new photos/films) to GitHub in one commit.
   ========================================================= */
(() => {
  'use strict';

  const R = window.QissaRender;
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];

  /* ---------- tiny DOM builder ---------- */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    let value;
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v;
        else if (k === 'value') value = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, v);
      }
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    if (value !== undefined) el.value = value;
    return el;
  }

  /* ---------- environment ---------- */
  const qs = new URLSearchParams(location.search);
  // ?mock=1 talks to a local imitation of GitHub (for testing on this computer only)
  const MOCK = qs.has('mock') && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const API = MOCK ? location.origin + '/mock-api' : 'https://api.github.com';
  const SITE = new URL('../', location.href).href;
  const KEY = { token: 'qissa.studio.token', draft: 'qissa.studio.draft', device: 'qissa.studio.device' };
  const MAX_VIDEO = 50 * 1024 * 1024; // GitHub rejects much larger single uploads
  const WARN_VIDEO = 25 * 1024 * 1024;

  const tokenStore = {
    get() { try { return sessionStorage.getItem(KEY.token) || localStorage.getItem(KEY.token); } catch (e) { return null; } },
    remembered() { try { return !!localStorage.getItem(KEY.token); } catch (e) { return false; } },
    set(t, remember) {
      try {
        this.clear();
        (remember ? localStorage : sessionStorage).setItem(KEY.token, t);
      } catch (e) { /* storage blocked: stay signed in for this page only */ }
    },
    clear() { try { sessionStorage.removeItem(KEY.token); localStorage.removeItem(KEY.token); } catch (e) {} }
  };
  const prefs = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };

  /* ---------- state ---------- */
  const S = {
    mode: 'out',            // out | explore | in
    token: null,
    repo: null,             // { owner, repo, branch }
    template: '',
    published: null,        // content.json as it is live
    contentSha: null,       // blob sha of content.json on GitHub when loaded
    content: null,          // the working copy being edited
    pending: new Map(),     // path -> { blob, url, size, done }
    undo: [],
    redo: [],
    section: 'home',
    device: prefs.get(KEY.device, innerWidth < 820 ? 'phone' : 'desktop'),
    open: new Set(),        // expanded list items
    publishing: false
  };

  /* ---------- helpers ---------- */
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const getPath = (o, p) => p.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
  function setPath(o, p, v) {
    const ks = p.split('.');
    let x = o;
    for (let i = 0; i < ks.length - 1; i++) {
      if (x[ks[i]] == null || typeof x[ks[i]] !== 'object') x[ks[i]] = {};
      x = x[ks[i]];
    }
    x[ks[ks.length - 1]] = v;
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const slug = (s) => String(s || 'file').toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'file';
  const mb = (n) => (n / 1048576).toFixed(n > 10485760 ? 0 : 1) + ' MB';
  const pad3 = (n) => String(n).padStart(3, '0');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const noMeta = (c) => { const x = clone(c); delete x.meta; return x; };
  function ago(date) {
    if (!date) return '';
    const s = Math.round((Date.now() - new Date(date).getTime()) / 1000);
    if (s < 45) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    const d = Math.round(s / 86400);
    return d === 1 ? 'yesterday' : d + ' days ago';
  }
  function assetUrl(p) {
    if (!p) return '';
    if (S.pending.has(p)) return S.pending.get(p).url;
    if (/^(https?:|blob:|data:)/.test(p)) return p;
    return SITE + p;
  }
  function toast(msg, kind) {
    const t = h('div', { class: 'toast' + (kind ? ' toast--' + kind : ''), text: msg });
    $('#toasts').append(t);
    setTimeout(() => t.remove(), kind === 'err' ? 7000 : 3800);
  }
  function busy(btn, on, label) {
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = label || 'Working…'; btn.disabled = true; }
    else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
  }

  /* ---------- modal ---------- */
  function modal(title, body, { wide = false, onClose } = {}) {
    const m = $('#modal');
    $('#modalTitle').textContent = title;
    const b = $('#modalBody');
    b.replaceChildren(...[].concat(body));
    $('.modal__box', m).classList.toggle('modal__box--wide', wide);
    m.hidden = false;
    m._onClose = onClose;
    setTimeout(() => { const f = $('button, input, a', b); f && f.focus(); }, 30);
    return b;
  }
  function closeModal() {
    const m = $('#modal');
    if (m.hidden || S.publishing) return;
    m.hidden = true;
    const cb = m._onClose;
    m._onClose = null;
    cb && cb();
  }
  function confirmBox(title, text, okLabel = 'Continue', danger = false) {
    return new Promise((resolve) => {
      let answered = false;
      const done = (v) => { answered = true; closeModal(); resolve(v); };
      modal(title, [
        h('p', { class: 'muted', html: text }),
        h('div', { class: 'modal__foot' },
          h('button', { class: 'btn btn--ghost', type: 'button', text: 'Cancel', onclick: () => done(false) }),
          h('button', { class: 'btn ' + (danger ? 'btn--danger' : 'btn--red'), type: 'button', text: okLabel, onclick: () => done(true) }))
      ], { onClose: () => { if (!answered) resolve(false); } });
    });
  }

  /* =========================================================
     GITHUB
     ========================================================= */
  async function gh(path, { method = 'GET', body, raw } = {}) {
    const headers = { Accept: 'application/vnd.github+json' };
    if (S.token) headers.Authorization = 'Bearer ' + S.token;
    else if (MOCK) headers.Authorization = 'Bearer mock';
    if (body) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    } catch (e) {
      const err = new Error('Could not reach GitHub. Check your internet connection and try again.');
      err.network = true;
      throw err;
    }
    if (!res.ok) {
      let data = {};
      try { data = await res.json(); } catch (e) {}
      const err = new Error(data.message || 'GitHub error ' + res.status);
      err.status = res.status;
      err.retryAfter = Number(res.headers.get('retry-after')) || 0;
      throw err;
    }
    if (res.status === 204) return null;
    return raw ? res.text() : res.json();
  }
  const repoPath = () => `/repos/${S.repo.owner}/${S.repo.repo}`;
  const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');
  function b64ToText(b64) {
    const bin = atob(String(b64 || '').replace(/\s/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  async function readRepoFile(path, ref) {
    const d = await gh(`${repoPath()}/contents/${encPath(path)}?ref=${encodeURIComponent(ref || S.repo.branch)}`);
    return { sha: d.sha, text: b64ToText(d.content) };
  }
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] || '');
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }
  function explainError(err) {
    if (err.network) return err.message;
    if (err.status === 401) return 'GitHub didn\'t accept that key. Check you copied all of it (it starts with github_pat_) and that it hasn\'t expired.';
    if (err.status === 404) return `That key can't see your website's files. When making the key, choose “Only select repositories” and pick ${S.repo ? S.repo.repo : 'your site'}.`;
    if (err.status === 403 && /personal access token|not accessible/i.test(err.message)) return 'Your key can read the site but not change it. On GitHub, edit the key and set Contents to “Read and write”.';
    if (err.status === 403 || err.status === 429) return 'GitHub is asking us to slow down. Wait a minute and try again.';
    return err.message || 'Something went wrong.';
  }

  function detectRepo(content) {
    const g = (content && content.github) || {};
    let owner = g.owner;
    let repo = g.repo;
    const host = location.hostname;
    if (host.endsWith('.github.io')) {
      owner = host.split('.')[0];
      const first = location.pathname.split('/').filter(Boolean)[0];
      repo = first && first !== 'admin' ? first : host;
    }
    return { owner: owner || 'qissafilms', repo: repo || 'qissafilms.github.io', branch: g.branch || 'main' };
  }

  /* =========================================================
     LOAD / SIGN IN
     ========================================================= */
  async function fetchText(url) {
    const res = await fetch(url + (url.includes('?') ? '&' : '?') + '_=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error(url + ' (' + res.status + ')');
    return res.text();
  }

  async function signIn(token) {
    S.token = token;
    const info = await gh(repoPath());
    if (info.permissions && info.permissions.push === false) {
      const e = new Error('Your key can read the site but not change it. On GitHub, edit the key and set Contents to “Read and write”.');
      e.status = 403;
      throw e;
    }
    S.mode = 'in';
    await loadFromGitHub();
  }

  async function loadFromGitHub() {
    const [c, t] = await Promise.all([readRepoFile('content.json'), readRepoFile('admin/template.html')]);
    const remote = JSON.parse(c.text);
    const hadEdits = S.content && S.published && JSON.stringify(noMeta(S.content)) !== JSON.stringify(noMeta(S.published));
    S.contentSha = c.sha;
    S.template = t.text;
    S.published = remote;
    if (!hadEdits) {
      S.content = clone(remote);
      S.undo = [];
      S.redo = [];
      snapBase();
    } else {
      S.content.meta = clone(remote.meta || {});
    }
  }

  function showGate(error) {
    $('#shell').hidden = true;
    $('#gate').hidden = false;
    const e = $('#signinError');
    e.hidden = !error;
    e.textContent = error || '';
    $('#ownerName').textContent = S.repo.owner;
    $('#repoName').textContent = S.repo.repo;
    $('#exploreBtn').textContent = S.mode === 'explore' ? 'Back to editing' : 'Look around first (no publishing)';
    setTimeout(() => $('#tokenInput').focus(), 50);
  }

  function showStudio() {
    $('#gate').hidden = true;
    $('#shell').hidden = false;
    buildSide();
    go(S.section, true);
    updateStatus();
    fitDevice();
    renderPreview();
    checkDraft();
  }

  function bindGate() {
    const link = $('#tokenLink');
    const u = new URL('https://github.com/settings/personal-access-tokens/new');
    u.searchParams.set('name', 'Qissa Films Studio');
    u.searchParams.set('description', 'Lets the website admin panel publish changes to ' + S.repo.repo);
    u.searchParams.set('target_name', S.repo.owner);
    u.searchParams.set('expires_in', '366');
    u.searchParams.set('contents', 'write');
    link.href = u.href;

    $('#signin').addEventListener('submit', async (e) => {
      e.preventDefault();
      const token = $('#tokenInput').value.trim();
      if (!token) return;
      const btn = $('#signinBtn');
      busy(btn, true, 'Checking your key…');
      $('#signinError').hidden = true;
      try {
        await signIn(token);
        tokenStore.set(token, $('#rememberInput').checked);
        $('#tokenInput').value = '';
        showStudio();
        toast('Signed in. Your changes publish straight to ' + S.repo.repo + '.', 'ok');
      } catch (err) {
        S.token = null;
        if (S.mode !== 'explore') S.mode = 'out';
        $('#signinError').textContent = explainError(err);
        $('#signinError').hidden = false;
      }
      busy(btn, false);
    });
    $('#exploreBtn').addEventListener('click', () => {
      if (S.mode !== 'in') S.mode = 'explore';
      showStudio();
    });
  }

  /* =========================================================
     CHANGES, UNDO, DRAFTS
     ========================================================= */
  let groupT = null;
  let baseSnap = null;
  function snapBase() { baseSnap = JSON.stringify(S.content); }
  function flushGroup() { if (groupT) { clearTimeout(groupT); groupT = null; snapBase(); } }

  function changed() {
    if (!groupT) {
      S.undo.push(baseSnap);
      if (S.undo.length > 120) S.undo.shift();
      S.redo = [];
    }
    clearTimeout(groupT);
    groupT = setTimeout(() => { groupT = null; snapBase(); }, 700);
    afterChange();
  }
  function afterChange() {
    updateStatus();
    schedulePreview();
    saveDraft();
    updateSideDots();
  }
  function undo() {
    flushGroup();
    if (!S.undo.length) return;
    S.redo.push(JSON.stringify(S.content));
    S.content = JSON.parse(S.undo.pop());
    snapBase();
    afterChange();
    rerender();
  }
  function redo() {
    flushGroup();
    if (!S.redo.length) return;
    S.undo.push(JSON.stringify(S.content));
    S.content = JSON.parse(S.redo.pop());
    snapBase();
    afterChange();
    rerender();
  }

  let draftT = null;
  function saveDraft() {
    clearTimeout(draftT);
    draftT = setTimeout(() => {
      try {
        if (isDirty()) localStorage.setItem(KEY.draft, JSON.stringify({ content: S.content, base: S.contentSha, at: Date.now() }));
        else localStorage.removeItem(KEY.draft);
      } catch (e) {}
    }, 600);
  }
  function readDraft() { try { return JSON.parse(localStorage.getItem(KEY.draft) || 'null'); } catch (e) { return null; } }
  function clearDraft() { try { localStorage.removeItem(KEY.draft); } catch (e) {} }
  let draftChecked = false;
  function checkDraft() {
    if (draftChecked) return;
    draftChecked = true;
    const d = readDraft();
    if (!d || !d.content) return;
    if (JSON.stringify(noMeta(d.content)) === JSON.stringify(noMeta(S.published))) { clearDraft(); return; }
    const newer = d.base && S.contentSha && d.base !== S.contentSha;
    modal('Unpublished changes', [
      h('p', { class: 'muted', text: `You have edits from ${ago(d.at)} that were never published.` + (newer ? ' The site has been updated since then; if you keep them, Publish will ask before replacing that newer version.' : '') + ' New photos or videos you added then need to be added again.' }),
      h('div', { class: 'modal__foot' },
        h('button', { class: 'btn btn--ghost', type: 'button', text: 'Discard them', onclick: () => { clearDraft(); closeModal(); } }),
        h('button', { class: 'btn btn--red', type: 'button', text: 'Keep editing them', onclick: () => {
          S.undo.push(JSON.stringify(S.content));
          S.content = d.content;
          S.content.meta = clone(S.published.meta || {});
          if (newer) S.contentSha = d.base; // so Publish asks before replacing the newer version
          snapBase();
          closeModal();
          afterChange();
          rerender();
        } }))
    ]);
  }

  function referencedUploads() {
    const json = JSON.stringify(S.content);
    const dir = S.content.showing && S.content.showing.seq ? S.content.showing.seq.dir : '';
    return [...S.pending.entries()]
      .filter(([p, v]) => !v.done && (json.includes('"' + p + '"') || (dir && p.startsWith(dir + '/'))))
      .map(([p]) => p);
  }
  const isDirty = () => !!S.published && (JSON.stringify(noMeta(S.content)) !== JSON.stringify(noMeta(S.published)) || referencedUploads().length > 0);
  function sectionDirty(sec) {
    if (!S.published || !sec.keys || !sec.keys.length) return false;
    return sec.keys.some((k) => JSON.stringify(getPath(S.content, k)) !== JSON.stringify(getPath(S.published, k)));
  }

  function updateStatus() {
    const pill = $('#statusPill');
    const dirty = isDirty();
    pill.className = 'pill';
    if (S.mode === 'explore') { pill.classList.add('pill--explore'); pill.textContent = dirty ? 'Look-around mode · edits not live' : 'Look-around mode · sign in to publish'; }
    else if (dirty) { pill.classList.add('pill--dirty'); pill.textContent = '● Unpublished changes'; }
    else {
      pill.classList.add('pill--live');
      const at = S.published && S.published.meta && S.published.meta.publishedAt;
      pill.textContent = '✓ Live' + (at ? ' · updated ' + ago(at) : '');
    }
    $('#undoBtn').disabled = !S.undo.length;
    $('#redoBtn').disabled = !S.redo.length;
    $('#publishBtn').textContent = S.mode === 'in' ? 'Publish' : 'Sign in to publish';
  }

  /* =========================================================
     MEDIA
     ========================================================= */
  function addPending(path, blob) {
    const old = S.pending.get(path);
    if (old) URL.revokeObjectURL(old.url);
    S.pending.set(path, { blob, url: URL.createObjectURL(blob), size: blob.size, done: false });
  }
  function pickFile(accept) {
    return new Promise((resolve) => {
      const i = h('input', { type: 'file', accept, style: { display: 'none' } });
      document.body.append(i);
      i.addEventListener('change', () => { resolve(i.files[0] || null); i.remove(); });
      i.click();
    });
  }
  const toBlob = (canvas, type, q) => new Promise((r) => canvas.toBlob(r, type, q));
  async function encode(canvas, q = 0.82) {
    let b = await toBlob(canvas, 'image/webp', q);
    if (!b || b.type !== 'image/webp') b = await toBlob(canvas, 'image/jpeg', 0.86);
    return b;
  }
  function drawTo(src, w, hgt, crop) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = hgt;
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    if (crop) x.drawImage(src, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, hgt);
    else x.drawImage(src, 0, 0, w, hgt);
    return c;
  }
  async function loadBitmap(file) {
    if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|gif|avif|heic)$/i.test(file.name)) throw new Error('Please choose a photo (JPG, PNG or WebP).');
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { /* fall back */ }
    }
    const img = new Image();
    img.src = URL.createObjectURL(file);
    try { await img.decode(); } catch (e) { throw new Error('This photo format isn\'t supported by your browser. Try a JPG or PNG.'); }
    return img;
  }
  const dims = (b) => ({ w: b.width || b.naturalWidth, h: b.height || b.naturalHeight });

  async function uploadImage(file, { small = true, maxW = 1800, smW = 900 } = {}) {
    const bmp = await loadBitmap(file);
    const { w: sw, h: sh } = dims(bmp);
    const base = `assets/uploads/${slug(file.name)}-${uid()}`;
    const w = Math.min(maxW, sw);
    const ht = Math.round((sh * w) / sw);
    const big = await encode(drawTo(bmp, w, ht));
    const ext = big.type === 'image/webp' ? 'webp' : 'jpg';
    const img = { src: `${base}.${ext}`, width: w, height: ht };
    addPending(img.src, big);
    if (small && w > smW * 1.25) {
      const h2 = Math.round((sh * smW) / sw);
      const sm = await encode(drawTo(bmp, smW, h2));
      img.srcSm = `${base}-sm.${sm.type === 'image/webp' ? 'webp' : 'jpg'}`;
      img.smWidth = smW;
      img.smHeight = h2;
      addPending(img.srcSm, sm);
    }
    return img;
  }
  async function uploadShareImage(file) {
    const bmp = await loadBitmap(file);
    const { w: sw, h: sh } = dims(bmp);
    const W = 1200, H = 630;
    const s = Math.max(W / sw, H / sh);
    const cw = W / s, ch = H / s;
    const canvas = drawTo(bmp, W, H, { sx: (sw - cw) / 2, sy: (sh - ch) / 2, sw: cw, sh: ch });
    const blob = await toBlob(canvas, 'image/jpeg', 0.86);
    const path = `assets/uploads/share-${uid()}.jpg`;
    addPending(path, blob);
    return path;
  }
  function uploadVideo(file, kind) {
    if (!/\.mp4$/i.test(file.name) && file.type !== 'video/mp4') throw new Error('Please choose an MP4 video. Export it as MP4 (H.264) from your editing app.');
    if (file.size > MAX_VIDEO) throw new Error(`This video is ${mb(file.size)}. The limit is 50 MB. Export a smaller version: 1080p at about 6 Mbps looks great on the web.`);
    const path = `assets/video/${kind}-${uid()}.mp4`;
    addPending(path, file);
    if (file.size > WARN_VIDEO) toast(`Heads up: this video is ${mb(file.size)}, so it will take a while to publish and to load for visitors.`);
    return path;
  }
  function onceEvent(el, ev, ms = 15000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('The video took too long to load.')), ms);
      el.addEventListener(ev, () => { clearTimeout(t); resolve(); }, { once: true });
      el.addEventListener('error', () => { clearTimeout(t); reject(new Error('This video can\'t be read by your browser. Use an MP4 (H.264) file.')); }, { once: true });
    });
  }
  async function openVideo(src) {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.crossOrigin = 'anonymous';
    v.src = src;
    await onceEvent(v, 'loadeddata', 30000);
    return v;
  }
  async function seek(v, t) {
    if (Math.abs(v.currentTime - t) < 0.001) return;
    const p = onceEvent(v, 'seeked', 15000);
    v.currentTime = t;
    await p;
  }
  async function capturePoster(src, at = 0.15) {
    const v = await openVideo(src);
    await seek(v, Math.max(0, Math.min(v.duration - 0.1, v.duration * at)));
    const w = Math.min(1600, v.videoWidth);
    const ht = Math.round((v.videoHeight * w) / v.videoWidth);
    const blob = await toBlob(drawTo(v, w, ht), 'image/jpeg', 0.85);
    const path = `assets/video/poster-${uid()}.jpg`;
    addPending(path, blob);
    v.removeAttribute('src');
    v.load();
    return path;
  }
  async function generateFrames(src, { start, end, count, onProgress }) {
    const v = await openVideo(src);
    const dur = v.duration;
    const s = Math.max(0, Math.min(start, dur));
    const e = Math.max(s + 0.2, Math.min(end, dur));
    const w = Math.min(1280, v.videoWidth);
    const ht = Math.round((v.videoHeight * w) / v.videoWidth);
    const canvas = drawTo(v, w, ht);
    const ctx = canvas.getContext('2d');
    const out = [];
    for (let i = 0; i < count; i++) {
      const t = s + ((e - s) * i) / Math.max(1, count - 1);
      await seek(v, Math.min(t, dur - 0.04));
      ctx.drawImage(v, 0, 0, w, ht);
      out.push(await encode(canvas, 0.62));
      onProgress && onProgress(i + 1, count);
    }
    v.removeAttribute('src');
    v.load();
    return out;
  }
  const assetMap = () => {
    const m = {};
    S.pending.forEach((v, p) => { m[p] = v.url; });
    return m;
  };
  function seqUrls() {
    const seq = S.content.showing && S.content.showing.seq;
    if (!seq || !S.pending.has(`${seq.dir}/f000.webp`)) return null;
    return Array.from({ length: seq.count }, (_, i) => assetUrl(`${seq.dir}/f${pad3(i)}.webp`));
  }

  /* ---------- photo library ---------- */
  const IMG_RE = /\.(webp|jpe?g|png|gif|avif)$/i;
  async function openLibrary(onPick) {
    const body = modal('Your photos', [h('p', { class: 'muted', text: 'Loading…' })], { wide: true });
    const paths = new Set();
    (function scan(o) {
      if (Array.isArray(o)) o.forEach(scan);
      else if (o && typeof o === 'object') Object.values(o).forEach(scan);
      else if (typeof o === 'string' && IMG_RE.test(o) && !/^https?:/.test(o)) paths.add(o);
    })([S.content, S.published]);
    S.pending.forEach((v, p) => { if (IMG_RE.test(p)) paths.add(p); });
    if (S.mode === 'in') {
      try {
        const tree = await gh(`${repoPath()}/git/trees/${encodeURIComponent(S.repo.branch)}?recursive=1`);
        (tree.tree || []).forEach((t) => { if (t.type === 'blob' && IMG_RE.test(t.path) && t.path.startsWith('assets/') && !/^assets\/seq/.test(t.path) && !/favicon/.test(t.path)) paths.add(t.path); });
      } catch (e) { /* show what we know */ }
    }
    const all = [...paths];
    const main = all.filter((p) => !/-sm\.(webp|jpe?g)$/i.test(p) && !/^assets\/seq/.test(p)).sort();
    const grid = h('div', { class: 'grid-lib' }, main.map((p) => h('button', {
      class: 'lib-item', type: 'button', title: p,
      onclick: async () => {
        const img = await describeImage(p, all);
        closeModal();
        onPick(img);
      }
    }, h('img', { src: assetUrl(p), loading: 'lazy', alt: '' }), h('span', { text: p.split('/').pop() }))));
    body.replaceChildren(h('p', { class: 'muted', text: 'Pick a photo that is already on your site, or close this and upload a new one.' }), grid);
  }
  function imageSize(url) {
    return new Promise((resolve) => {
      const i = new Image();
      i.onload = () => resolve({ w: i.naturalWidth, h: i.naturalHeight });
      i.onerror = () => resolve({ w: 1600, h: 900 });
      i.src = url;
    });
  }
  async function describeImage(p, all) {
    const big = await imageSize(assetUrl(p));
    const img = { src: p, width: big.w, height: big.h };
    const smPath = p.replace(/\.(webp|jpe?g|png)$/i, '-sm.$1');
    if (all.includes(smPath)) {
      const sm = await imageSize(assetUrl(smPath));
      Object.assign(img, { srcSm: smPath, smWidth: sm.w, smHeight: sm.h });
    }
    return img;
  }

  /* =========================================================
     LIVE PREVIEW
     ========================================================= */
  const frames = { front: null, back: null };
  let pvT = null;
  let pvBusy = false;
  let pvAgain = false;
  let pvGoto = null; // a jump requested while a new preview was loading
  function schedulePreview(delay = 450) {
    clearTimeout(pvT);
    pvT = setTimeout(renderPreview, delay);
  }
  function loadFrame(frame, html) {
    return new Promise((resolve) => {
      const done = () => { frame.removeEventListener('load', done); resolve(); };
      frame.addEventListener('load', done);
      frame.srcdoc = html;
      setTimeout(done, 9000);
    });
  }
  function previewVisible() {
    const p = $('#preview');
    return p && getComputedStyle(p).display !== 'none';
  }
  async function renderPreview() {
    clearTimeout(pvT);
    pvT = null;
    if (!S.content || !S.template) return;
    if (!previewVisible()) { pvAgain = false; return; }
    if (pvBusy) { pvAgain = true; return; }
    pvBusy = true;
    $('#previewNote').textContent = 'Updating…';
    const front = frames.front;
    const back = frames.back;
    try {
      let y = 0;
      try { y = front.contentWindow.__qissa ? front.contentWindow.__qissa.scrollY() : 0; } catch (e) {}
      const html = R.render(S.template, S.content, { preview: true, base: SITE, build: 'preview', assetMap: assetMap(), seqUrls: seqUrls() });
      await loadFrame(back, html);
      try {
        const q = back.contentWindow.__qissa;
        if (q) {
          await Promise.race([q.ready, sleep(4000)]);
          const go = pvGoto;
          pvGoto = null;
          if (go) await q.scrollToSection(go);
          else if (y) await q.scrollTo(y);
        }
      } catch (e) {}
      back.classList.remove('is-back');
      front.classList.add('is-back');
      frames.front = back;
      frames.back = front;
      setTimeout(() => { if (frames.back === front) front.srcdoc = '<!doctype html><title>-</title>'; }, 500);
      $('#previewNote').textContent = 'Live preview';
    } catch (e) {
      console.warn(e);
      $('#previewNote').textContent = 'Preview error: ' + e.message;
    }
    pvBusy = false;
    if (pvAgain) { pvAgain = false; renderPreview(); }
  }
  function previewGoto(sel) {
    if (!sel) return;
    if (pvBusy || pvT) pvGoto = sel;
    try {
      const q = frames.front.contentWindow.__qissa;
      if (q) q.scrollToSection(sel);
    } catch (e) {}
  }
  function fitDevice() {
    const stage = $('#stage');
    const dev = $('#device');
    if (!stage || !stage.clientWidth) return;
    const W = stage.clientWidth;
    const H = stage.clientHeight;
    if (S.device === 'phone') {
      const dw = 390, dh = 844;
      const s = Math.min((W - 40) / dw, (H - 36) / dh, 1);
      dev.style.width = dw + 'px';
      dev.style.height = dh + 'px';
      dev.style.transform = `translateX(-50%) scale(${s})`;
      dev.classList.add('is-phone');
    } else {
      // a laptop-shaped screen: 1280 wide, 720–1000 tall, scaled to fit
      const dw = 1280;
      let s = W / dw;
      const dh = Math.max(720, Math.min(1000, H / s));
      s = Math.min(s, H / dh);
      dev.style.width = dw + 'px';
      dev.style.height = dh + 'px';
      dev.style.transform = `translateX(-50%) scale(${s})`;
      dev.classList.remove('is-phone');
    }
    $$('[data-device]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.device === S.device)));
  }

  /* =========================================================
     FORM FIELDS
     ========================================================= */
  let fid = 0;
  const nid = () => 'f' + ++fid;
  const ITALIC_HELP = 'Put <code>*stars*</code> around words to make them <em>italic</em>.';

  function wrap(f, control, id, extra) {
    return h('div', { class: 'field' },
      f.label ? h('label', { class: 'field__label', for: id, text: f.label }) : null,
      control,
      f.help ? h('span', { class: 'field__help', html: f.help }) : null,
      extra || null);
  }
  function autoGrow(t) {
    const fit = () => { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight + 2, 420) + 'px'; };
    t.addEventListener('input', fit);
    requestAnimationFrame(fit);
  }

  const FIELDS = {
    text(f, ctx) {
      const id = nid();
      const el = h('input', { class: 'input', id, type: 'text', value: getPath(ctx, f.k) ?? '', placeholder: f.placeholder, dir: f.dir, spellcheck: f.dir ? 'false' : null });
      el.addEventListener('input', () => { setPath(ctx, f.k, el.value); changed(); });
      return wrap(f, el, id);
    },
    phone(f, ctx) {
      const id = nid();
      const warn = h('span', { class: 'field__warn' });
      const el = h('input', { class: 'input', id, type: 'tel', inputmode: 'numeric', value: getPath(ctx, f.k) ?? '', placeholder: '923001234567' });
      const check = () => {
        const d = el.value.replace(/\D/g, '');
        const msg = !d ? 'Required.' : d.startsWith('0') ? 'Start with the country code (92 for Pakistan), not 0.' : d.length < 10 || d.length > 15 ? 'This doesn\'t look like a full international number.' : '';
        warn.textContent = msg;
        el.closest('.field') && el.closest('.field').classList.toggle('field--warn', !!msg);
      };
      el.addEventListener('input', () => { setPath(ctx, f.k, el.value.replace(/[^\d]/g, '')); changed(); check(); });
      el.addEventListener('blur', () => { el.value = el.value.replace(/[^\d]/g, ''); });
      const out = wrap(f, el, id, warn);
      requestAnimationFrame(check);
      return out;
    },
    textarea(f, ctx) {
      const id = nid();
      const el = h('textarea', { class: 'textarea', id, rows: f.rows || 3, value: getPath(ctx, f.k) ?? '', placeholder: f.placeholder });
      el.addEventListener('input', () => { setPath(ctx, f.k, el.value); changed(); });
      autoGrow(el);
      return wrap(f, el, id);
    },
    rich(f, ctx) {
      const id = nid();
      const multi = !!f.lines;
      const el = h('textarea', { class: 'textarea', id, rows: f.rows || (multi ? 3 : 2), value: getPath(ctx, f.k) ?? '' });
      el.addEventListener('input', () => {
        if (!multi && /\n/.test(el.value)) el.value = el.value.replace(/\n+/g, ' ');
        setPath(ctx, f.k, el.value);
        changed();
      });
      autoGrow(el);
      const help = [f.help, ITALIC_HELP, multi ? 'Press Enter for a new line.' : ''].filter(Boolean).join(' ');
      return wrap({ ...f, help }, el, id);
    },
    number(f, ctx) {
      const id = nid();
      const el = h('input', { class: 'input', id, type: 'number', min: f.min, max: f.max, step: f.step || 1, value: getPath(ctx, f.k) ?? '' });
      el.addEventListener('input', () => { const n = Number(el.value); if (!Number.isNaN(n)) { setPath(ctx, f.k, n); changed(); } });
      return wrap(f, el, id);
    },
    select(f, ctx) {
      const id = nid();
      const el = h('select', { class: 'select', id }, f.options.map(([v, t]) => h('option', { value: v, text: t })));
      el.value = getPath(ctx, f.k) ?? f.options[0][0];
      el.addEventListener('change', () => { setPath(ctx, f.k, el.value); changed(); if (f.rerender) rerender(); });
      return wrap(f, el, id);
    },
    toggle(f, ctx) {
      const input = h('input', { type: 'checkbox', 'aria-label': f.label });
      input.checked = !!getPath(ctx, f.k);
      input.addEventListener('change', () => {
        setPath(ctx, f.k, input.checked);
        changed();
        buildSide();
        if (f.rerender) rerender();
      });
      return h('div', { class: 'switchrow' },
        h('div', { class: 'switchrow__text' }, h('b', { text: f.label }), f.help ? h('span', { html: f.help }) : null),
        h('label', { class: 'switch' }, input, h('i')));
    },
    color(f, ctx) {
      const id = nid();
      const val = getPath(ctx, f.k) || '#000000';
      const picker = h('input', { type: 'color', id, value: /^#[0-9a-f]{6}$/i.test(val) ? val : '#000000', 'aria-label': f.label });
      const hex = h('input', { class: 'input', type: 'text', value: val, maxlength: 7, spellcheck: 'false', 'aria-label': f.label + ' (hex code)' });
      const sw = h('div', { class: 'swatches' });
      const set = (v, from) => {
        if (!/^#[0-9a-f]{6}$/i.test(v)) return;
        v = v.toUpperCase();
        setPath(ctx, f.k, v);
        if (from !== 'picker') picker.value = v;
        if (from !== 'hex') hex.value = v;
        $$('.swatch', sw).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
        changed();
      };
      picker.addEventListener('input', () => set(picker.value, 'picker'));
      hex.addEventListener('input', () => set(hex.value.startsWith('#') ? hex.value : '#' + hex.value, 'hex'));
      if (f.swatches) {
        Object.entries(S.content.theme || {}).forEach(([name, v]) => {
          sw.append(h('button', { class: 'swatch', type: 'button', title: THEME_NAMES[name] ? THEME_NAMES[name][0] : name, 'data-v': String(v).toUpperCase(), 'aria-pressed': String(String(v).toUpperCase() === String(val).toUpperCase()), style: { background: v }, onclick: () => set(String(v)) }));
        });
      }
      return wrap(f, h('div', { class: 'color' }, picker, hex, sw), id);
    },
    image(f, ctx) {
      const val = getPath(ctx, f.k);
      const im = f.asPath ? { src: val || '' } : val || {};
      const thumb = h('div', { class: 'media__thumb', style: { backgroundImage: im.src ? `url("${assetUrl(im.src)}")` : 'none' } },
        S.pending.has(im.src) ? h('span', { class: 'media__badge', text: 'New' }) : null);
      const apply = (next) => {
        if (f.asPath) setPath(ctx, f.k, next.src || next);
        else setPath(ctx, f.k, { ...next, alt: (getPath(ctx, f.k) || {}).alt || '' });
        changed();
        rerender();
      };
      const up = h('button', {
        class: 'btn btn--quiet btn--sm', type: 'button', text: 'Upload new photo',
        onclick: async () => {
          const file = await pickFile('image/*');
          if (!file) return;
          busy(up, true, 'Preparing photo…');
          try {
            if (f.share) apply(await uploadShareImage(file));
            else if (f.asPath) apply((await uploadImage(file, { small: false, maxW: f.maxW || 1600 })).src);
            else apply(await uploadImage(file, { small: f.small !== false, maxW: f.maxW || 1800 }));
            toast('Photo added. Publish to make it live.', 'ok');
          } catch (e) { toast(e.message, 'err'); busy(up, false); }
        }
      });
      const lib = f.share ? null : h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Choose from site', onclick: () => openLibrary((img) => apply(f.asPath ? img.src : img)) });
      const alt = f.asPath || f.noAlt ? null : FIELDS.text({ k: f.k + '.alt', label: 'Describe the photo', help: 'Read out by screen readers and used by Google. One sentence is perfect.' }, ctx);
      return h('div', { class: 'field' },
        f.label ? h('span', { class: 'field__label', text: f.label }) : null,
        h('div', { class: 'media' }, thumb, h('div', { class: 'media__side' }, h('div', { class: 'media__btns' }, up, lib), h('span', { class: 'media__path', text: im.src || 'No photo yet' }), alt)),
        f.help ? h('span', { class: 'field__help', html: f.help }) : null);
    },
    video(f, ctx) {
      const src = getPath(ctx, f.k) || '';
      const poster = f.posterKey ? getPath(ctx, f.posterKey) : '';
      const thumb = h('div', { class: 'media__thumb' },
        src ? h('video', { src: assetUrl(src), poster: poster ? assetUrl(poster) : null, muted: true, preload: 'metadata', playsinline: true, controls: true }) : null,
        S.pending.has(src) ? h('span', { class: 'media__badge', text: 'New' }) : null);
      const up = h('button', {
        class: 'btn btn--quiet btn--sm', type: 'button', text: src ? 'Replace video' : 'Upload video',
        onclick: async () => {
          const file = await pickFile('video/mp4,.mp4');
          if (!file) return;
          busy(up, true, 'Preparing video…');
          try {
            const path = uploadVideo(file, f.kind || 'video');
            setPath(ctx, f.k, path);
            if (f.posterKey) {
              try { setPath(ctx, f.posterKey, await capturePoster(assetUrl(path))); } catch (e) { /* keep old poster */ }
            }
            changed();
            rerender();
            toast('Video added. Publish to make it live.', 'ok');
          } catch (e) { toast(e.message, 'err'); busy(up, false); }
        }
      });
      const clear = f.optional && src ? h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Remove', onclick: () => { setPath(ctx, f.k, ''); changed(); rerender(); } }) : null;
      return h('div', { class: 'field' },
        f.label ? h('span', { class: 'field__label', text: f.label }) : null,
        h('div', { class: 'media' }, thumb, h('div', { class: 'media__side' }, h('div', { class: 'media__btns' }, up, clear), h('span', { class: 'media__path', text: src || 'No video' }))),
        f.help ? h('span', { class: 'field__help', html: f.help }) : null);
    },
    strings(f, ctx, scope) {
      let arr = getPath(ctx, f.k);
      if (!Array.isArray(arr)) { arr = []; setPath(ctx, f.k, arr); }
      const box = h('div', { class: 'strings' });
      arr.forEach((val, i) => {
        const input = h('input', { class: 'input', type: 'text', value: val, 'aria-label': `${f.label || 'Line'} ${i + 1}` });
        input.addEventListener('input', () => { arr[i] = input.value; changed(); });
        box.append(h('div', { class: 'strings__row' }, input,
          h('button', { class: 'icon-btn', type: 'button', title: 'Move up', 'aria-label': 'Move up', disabled: i === 0, html: '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg>', onclick: () => { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; changed(); rerender(); } }),
          h('button', { class: 'icon-btn', type: 'button', title: 'Move down', 'aria-label': 'Move down', disabled: i === arr.length - 1, html: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>', onclick: () => { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; changed(); rerender(); } }),
          h('button', { class: 'icon-btn icon-btn--danger', type: 'button', title: 'Delete', 'aria-label': 'Delete', html: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>', onclick: () => { arr.splice(i, 1); changed(); rerender(); } })));
      });
      const add = h('button', { class: 'btn btn--quiet btn--sm list__add', type: 'button', text: '+ ' + (f.addLabel || 'Add line'), onclick: () => { arr.push(''); changed(); rerender(() => { const ins = $$('.input', box.isConnected ? box : document); }); } });
      return h('div', { class: 'field' }, f.label ? h('span', { class: 'field__label', text: f.label }) : null, box, add, f.help ? h('span', { class: 'field__help', html: f.help }) : null);
    },
    list(f, ctx, scope) {
      let arr = getPath(ctx, f.k);
      if (!Array.isArray(arr)) { arr = []; setPath(ctx, f.k, arr); }
      const lid = (scope || '') + '/' + f.k;
      const box = h('div', { class: 'list' });
      const swapOpen = (a, b) => {
        const A = S.open.has(lid + ':' + a), B = S.open.has(lid + ':' + b);
        S.open[A ? 'add' : 'delete'](lid + ':' + b);
        S.open[B ? 'add' : 'delete'](lid + ':' + a);
      };
      arr.forEach((item, i) => {
        const key = lid + ':' + i;
        const label = h('span', { class: 'item__label', text: f.itemLabel ? f.itemLabel(item, i) : 'Item ' + (i + 1) });
        const el = h('div', { class: 'item' + (S.open.has(key) ? ' is-open' : '') });
        const head = h('div', {
          class: 'item__head', role: 'button', tabindex: '0', 'aria-expanded': String(S.open.has(key)),
          onclick: (e) => {
            if (e.target.closest('button')) return;
            const open = !el.classList.contains('is-open');
            el.classList.toggle('is-open', open);
            head.setAttribute('aria-expanded', String(open));
            S.open[open ? 'add' : 'delete'](key);
          },
          onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === head) { e.preventDefault(); head.click(); } }
        },
        h('span', { class: 'item__num', text: String(i + 1).padStart(2, '0') }),
        label,
        h('button', { class: 'icon-btn', type: 'button', title: 'Move up', 'aria-label': 'Move up', disabled: i === 0, html: '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg>', onclick: () => { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; swapOpen(i - 1, i); changed(); rerender(); } }),
        h('button', { class: 'icon-btn', type: 'button', title: 'Move down', 'aria-label': 'Move down', disabled: i === arr.length - 1, html: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>', onclick: () => { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; swapOpen(i + 1, i); changed(); rerender(); } }),
        f.max && arr.length >= f.max ? null : h('button', { class: 'icon-btn hide-sm', type: 'button', title: 'Duplicate', 'aria-label': 'Duplicate', html: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>', onclick: () => { arr.splice(i + 1, 0, clone(item)); S.open.add(lid + ':' + (i + 1)); changed(); rerender(); } }),
        h('button', {
          class: 'icon-btn icon-btn--danger', type: 'button', title: 'Delete', 'aria-label': 'Delete', disabled: arr.length <= (f.min || 0),
          html: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
          onclick: async () => {
            const name = f.itemLabel ? f.itemLabel(item, i) : 'this item';
            if (!(await confirmBox('Delete?', `Remove “${R.esc(name)}”? You can undo this.`, 'Delete', true))) return;
            arr.splice(i, 1);
            for (let j = i; j < arr.length + 1; j++) { S.open[S.open.has(lid + ':' + (j + 1)) ? 'add' : 'delete'](lid + ':' + j); }
            changed();
            rerender();
          }
        }),
        h('span', { class: 'item__chev', html: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>' }));
        const body = h('div', { class: 'item__body' }, renderFields(f.fields, item, key));
        if (f.itemLabel) body.addEventListener('input', () => { label.textContent = f.itemLabel(item, i); });
        el.append(head, body);
        box.append(el);
      });
      const add = f.max && arr.length >= f.max ? h('p', { class: 'field__help', text: `That's the maximum of ${f.max}.` }) : h('button', {
        class: 'btn btn--quiet btn--sm list__add', type: 'button', text: '+ ' + (f.addLabel || 'Add'),
        onclick: () => { arr.push(f.make ? f.make(arr) : {}); S.open.add(lid + ':' + (arr.length - 1)); changed(); rerender(); }
      });
      return h('div', { class: 'field' }, f.label ? h('span', { class: 'field__label', text: f.label }) : null, f.help ? h('span', { class: 'field__help', html: f.help, style: { margin: '0 0 .6rem' } }) : null, box, add);
    },
    custom(f, ctx, scope) { return f.render(ctx, scope); }
  };

  function renderFields(fields, ctx, scope) {
    return fields.map((f) => {
      if (f.row) return h('div', { class: 'field__row' }, renderFields(f.row, ctx, scope));
      if (f.when && !f.when(ctx)) return null;
      const fn = FIELDS[f.type || 'text'];
      return fn(f, ctx, scope);
    });
  }

  /* =========================================================
     SECTIONS (the admin's pages)
     ========================================================= */
  const THEME_NAMES = {
    red: ['Cinema red', 'Buttons, highlights, the opening curtain colour accents'],
    velvet: ['Velvet red', 'Dark red cards, the last story chapter, the third act'],
    ivory: ['Ivory', 'Light backgrounds and light text'],
    paper: ['Paper', 'Ticket and card paper tone'],
    ink: ['Ink', 'Dark text and dark backgrounds'],
    night: ['Night', 'The darkest backgrounds (film strip, footer)'],
    mustard: ['Mustard', 'Act II card, highlights on dark'],
    blush: ['Blush pink', 'Soft pink cards and tickets'],
    teak: ['Teak brown', 'Small warm details']
  };
  const ORIGINAL_THEME = { velvet: '#8E1B1B', red: '#C8281E', ivory: '#F5EDE0', paper: '#EBDFCB', ink: '#14100D', mustard: '#D9A23A', blush: '#E9BBA8', teak: '#6E3B22', night: '#0C0A09' };
  const SECTION_NAMES = {
    stats: 'Numbers strip', mission: 'The idea', act2: 'Act II card', pillars: 'The craft (3 cards)', story: 'Origin story',
    showing: 'Now showing (film)', strip: 'Film strip', act3: 'Act III card', packages: 'Packages & prices', steps: 'How booking works', credits: 'End credits'
  };

  const SECTIONS = [
    { id: 'home', group: 'Studio', title: 'Dashboard', ico: '◎', keys: [], render: renderHome },
    {
      id: 'brand', group: 'Studio', title: 'Brand & contact', ico: '✆', keys: ['brand', 'contact'], sel: '.footer',
      lead: 'Your name, WhatsApp number and the message clients send you. These appear all over the site.',
      cards: [
        { title: 'Brand', fields: [
          { k: 'brand.name', label: 'Business name' },
          { k: 'brand.urdu', label: 'Name in Urdu', dir: 'rtl', help: 'Used in the logo, the giant background lettering and the footer.' },
          { k: 'brand.tagline', label: 'Tagline', help: 'Shown in the footer.' }
        ] },
        { title: 'WhatsApp bookings', fields: [
          { k: 'contact.whatsapp', type: 'phone', label: 'WhatsApp number', help: 'Full international number, digits only: country code first, no + or spaces. Example: <code>923111014486</code>' },
          { k: 'contact.whatsappDisplay', label: 'Number as written on the site', help: 'How it reads in the footer, e.g. +92 311 1014486.' },
          { k: 'contact.generalMessage', type: 'textarea', label: 'Pre-written WhatsApp message', help: 'Filled in when someone taps a general “Book on WhatsApp” button. Each package has its own message under Packages & prices.' }
        ] },
        { title: 'Instagram & location', fields: [
          { k: 'contact.instagramUrl', label: 'Instagram link', placeholder: 'https://www.instagram.com/yourname/', help: 'Leave empty to hide Instagram from the footer.' },
          { k: 'contact.instagramHandle', label: 'Instagram name as shown', placeholder: '@yourname' },
          { k: 'contact.location', type: 'textarea', rows: 2, label: 'Where you work' }
        ] }
      ]
    },
    {
      id: 'hero', group: 'Your page, top to bottom', title: 'Opening scene', ico: '①', keys: ['hero', 'loader'], sel: 'hero-open',
      lead: 'The first screen: the red curtain rises to reveal your photo and headline.',
      cards: [
        { title: 'Photo behind the curtain', sel: 'hero-open', fields: [{ k: 'hero.image', type: 'image', help: 'Landscape (16:9) works best, with the couple in the middle: the curtain frames the centre.' }] },
        { title: 'Card on the curtain', sel: 'top', fields: [
          { row: [{ k: 'hero.cardSmall', label: 'Small line' }, { k: 'hero.cardBig', label: 'Big word' }] },
          { k: 'hero.hint', label: 'Hint under the card' }
        ] },
        { title: 'Headline', sel: 'hero-open', fields: [
          { k: 'hero.eyebrow', type: 'rich', label: 'Small line above', help: 'Separate parts with “ · ” (space, dot, space).' },
          { k: 'hero.line1', type: 'rich', label: 'Headline, first line' },
          { k: 'hero.line2', type: 'rich', label: 'Headline, second line' },
          { k: 'hero.sub', type: 'rich', label: 'Sentence under the headline' }
        ] },
        { title: 'Buttons', sel: 'hero-open', fields: [
          { k: 'hero.cta', label: 'WhatsApp button' },
          { k: 'hero.cta2', label: 'Second button', help: 'Scrolls down to your film. Hidden when “Now showing” is switched off.' }
        ] },
        { title: 'Countdown', sel: 'top', fields: [{ k: 'loader.caption', label: 'Words under the 3 · 2 · 1 countdown', help: 'The countdown plays while the site loads. Switch it off under Colours & effects.' }] }
      ]
    },
    {
      id: 'stats', title: 'Numbers strip', ico: '②', keys: ['stats'], toggle: 'stats', sel: '.stats',
      lead: 'The scrolling ticker under the opening scene. Plain numbers (24, 100%, 3–5) count up as they appear.',
      cards: [{ title: 'Numbers', fields: [{ k: 'stats.label', label: 'Description for screen readers', help: 'Not shown on screen. Read aloud to blind visitors before the numbers.' }, {
        k: 'stats.items', type: 'list', min: 1, max: 12, addLabel: 'Add number',
        itemLabel: (it) => `${it.value || '—'}  ${it.text || ''}`, make: () => ({ value: '10', text: 'something worth counting' }),
        fields: [{ row: [{ k: 'value', label: 'Number or symbol', placeholder: '24' }, { k: 'text', label: 'Words after it' }] }]
      }] }]
    },
    {
      id: 'mission', title: 'The idea', ico: '③', keys: ['mission'], toggle: 'mission', sel: '.mission',
      lead: 'Your manifesto and the dictionary-style definition of “qissa”.',
      cards: [
        { title: 'Manifesto', fields: [
          { k: 'mission.label', type: 'rich', label: 'Label' },
          { k: 'mission.manifesto', type: 'rich', label: 'Big statement', rows: 3, help: 'Lights up word by word as visitors scroll.' },
          { k: 'mission.line', type: 'rich', label: 'Mission line' }
        ] },
        { title: 'Definition card', fields: [
          { row: [{ k: 'mission.word', label: 'Word', help: 'With dots to show how to say it.' }, { k: 'mission.pos', label: 'Type of word' }] },
          { k: 'mission.meanings', type: 'strings', label: 'Meanings', addLabel: 'Add meaning' }
        ] }
      ]
    },
    {
      id: 'acts', title: 'Act title cards', ico: '④', keys: ['act2', 'act3'], sel: '.act--mustard',
      lead: 'The two full-screen title cards that divide the page, like acts in a film.',
      cards: [
        { title: 'Act II (before the craft cards)', sel: '.act--mustard', fields: [
          { k: 'sections.act2', type: 'toggle', label: 'Show this card' },
          { row: [{ k: 'act2.small', label: 'Small line' }, { k: 'act2.big', label: 'Big title' }] }
        ] },
        { title: 'Act III (before the packages)', sel: '.act--velvet', fields: [
          { k: 'sections.act3', type: 'toggle', label: 'Show this card' },
          { row: [{ k: 'act3.small', label: 'Small line' }, { k: 'act3.big', label: 'Big title' }] }
        ] }
      ]
    },
    {
      id: 'craft', title: 'The craft', ico: '⑤', keys: ['pillars'], toggle: 'pillars', sel: '.pillars',
      lead: 'The stacking cards explaining how you work. Each card has an illustration and a colour.',
      cards: [
        { title: 'Heading', fields: [{ k: 'pillars.label', type: 'rich', label: 'Label' }, { k: 'pillars.title', type: 'rich', label: 'Title' }] },
        { title: 'Cards', fields: [{
          k: 'pillars.items', type: 'list', min: 1, max: 6, addLabel: 'Add card',
          itemLabel: (it) => it.title || 'Untitled card',
          make: (arr) => ({ scene: `Scene ${String(arr.length + 1).padStart(2, '0')} · `, title: 'New card', text: '', art: 'camera', color: 'mustard' }),
          fields: [
            { k: 'scene', label: 'Small line', help: 'e.g. Scene 01 · Before the day' },
            { k: 'title', label: 'Title' },
            { k: 'text', type: 'rich', label: 'Text', rows: 3 },
            { row: [
              { k: 'art', type: 'select', label: 'Illustration', options: [['clapper', 'Clapperboard'], ['chairs', 'Two chairs & lamp'], ['camera', 'Film camera']] },
              { k: 'color', type: 'select', label: 'Card colour', options: [['mustard', 'Mustard'], ['blush', 'Blush pink'], ['velvet', 'Velvet red']] }
            ] }
          ]
        }] }
      ]
    },
    {
      id: 'story', title: 'Origin story', ico: '⑥', keys: ['story'], toggle: 'story', sel: '.story',
      lead: 'Chapters that change colour as visitors scroll. Text colour switches between dark and light automatically.',
      cards: [
        { title: 'Heading', fields: [{ row: [{ k: 'story.label', type: 'text', label: 'Label' }, { k: 'story.kicker', label: 'Word before the number', help: 'e.g. Chapter' }] }] },
        { title: 'Chapters', fields: [{
          k: 'story.chapters', type: 'list', min: 1, max: 8, addLabel: 'Add chapter',
          itemLabel: (it) => it.title || 'Untitled chapter',
          make: () => ({ title: 'New chapter', text: '', bg: '#F5EDE0', image: { src: 'assets/img/still-1.webp', width: 1800, height: 1013, alt: '' } }),
          fields: [
            { k: 'title', label: 'Title' },
            { k: 'text', type: 'rich', label: 'Text', rows: 3 },
            { k: 'image', type: 'image', label: 'Photo', small: false },
            { k: 'bg', type: 'color', label: 'Background colour', swatches: true }
          ]
        }] }
      ]
    },
    {
      id: 'film', title: 'Now showing & film', ico: '⑦', keys: ['showing', 'film'], toggle: 'showing', sel: '.showing',
      lead: 'The projection-room scene: frames of your film play as visitors scroll, then they can watch the full film.',
      cards: [
        { title: 'Headline', fields: [
          { k: 'showing.label', type: 'rich', label: 'Label' },
          { k: 'showing.title', type: 'rich', label: 'Film title' },
          { k: 'showing.meta', type: 'rich', label: 'Line under the screen' },
          { k: 'showing.playLabel', label: 'Play button' }
        ] },
        { title: 'The full film', note: 'Plays in a pop-up when visitors tap Play or any film-strip photo. MP4 only, up to 50 MB.', fields: [
          { k: 'film.src', type: 'video', kind: 'film', posterKey: 'film.poster', help: 'A cover image is captured from the video automatically. You can replace it below.' },
          { k: 'film.poster', type: 'image', asPath: true, label: 'Cover image', maxW: 1600 },
          { k: 'film.caption', type: 'rich', label: 'Caption under the film' }
        ] },
        { title: 'Scroll frames', note: 'On computers, the screen shows still frames from your film that move as visitors scroll.', fields: [
          { type: 'custom', render: () => framesTool() },
          { k: 'showing.seqAlt', type: 'textarea', rows: 2, label: 'Describe what the frames show', help: 'Read out by screen readers.' }
        ] },
        { title: 'Phone clip', note: 'Phones play this short muted loop instead of the scroll frames. Keep it under 10 seconds and about 2 MB.', fields: [
          { k: 'showing.loop.src', type: 'video', kind: 'loop', posterKey: 'showing.loop.poster', optional: true },
          { k: 'showing.loop.poster', type: 'image', asPath: true, label: 'Cover image', maxW: 1280 },
          { k: 'showing.loop.alt', label: 'Describe the clip' }
        ] }
      ]
    },
    {
      id: 'strip', title: 'Film strip', ico: '⑧', keys: ['strip'], toggle: 'strip', sel: '.strip',
      lead: 'The sideways-scrolling row of stills. Tapping any of them plays your film.',
      cards: [
        { title: 'Heading', fields: [
          { k: 'strip.label', type: 'rich', label: 'Label' },
          { k: 'strip.title', type: 'rich', label: 'Title' },
          { k: 'strip.note', type: 'rich', label: 'Note on the right' },
          { k: 'strip.sceneLabel', label: 'Word before each number', help: 'e.g. Scene' }
        ] },
        { title: 'Stills', fields: [{
          k: 'strip.frames', type: 'list', min: 1, max: 20, addLabel: 'Add still',
          itemLabel: (it) => it.title || 'Untitled still',
          make: () => ({ title: 'New scene', image: { src: 'assets/img/still-1.webp', width: 1800, height: 1013, srcSm: 'assets/img/still-1-sm.webp', smWidth: 900, smHeight: 506, alt: '' } }),
          fields: [{ k: 'title', label: 'Scene name' }, { k: 'image', type: 'image', label: 'Photo' }]
        }] },
        { title: 'Last card', fields: [{ k: 'strip.endTitle', type: 'rich', label: 'Title' }, { k: 'strip.endCta', label: 'Button text' }] }
      ]
    },
    {
      id: 'packages', title: 'Packages & prices', ico: '⑨', keys: ['packages', 'steps'], toggle: 'packages', sel: '.packages',
      lead: 'Your tickets. A package can have one price, or options (like 1 event / 2 events) that visitors switch between.',
      cards: [
        { title: 'Heading', fields: [
          { k: 'packages.label', type: 'rich', label: 'Label' },
          { k: 'packages.title', type: 'rich', label: 'Title' },
          { k: 'packages.lead', type: 'rich', label: 'Intro sentence' },
          { row: [{ k: 'packages.currency', label: 'Currency', placeholder: 'PKR' }, { k: 'packages.ticketWord', label: 'Word before each number', help: 'e.g. Ticket (shows as Ticket 01)' }] },
          { k: 'packages.stubLabel', label: 'Ticket stub text', help: 'e.g. Admit two' }
        ] },
        { title: 'Packages', fields: [{
          k: 'packages.tickets', type: 'list', min: 1, max: 6, addLabel: 'Add package',
          itemLabel: (t) => `${t.name || 'Package'} · ${t.tiers && t.tiers.length ? t.tiers.length + ' options' : (t.price || '')}`,
          make: () => ({ name: 'New Package', title: 'Package title', desc: '', style: 'ivory', badge: '', features: ['What is included'], priceLabel: 'From', price: '0', tiersLabel: '', tiers: [], button: 'Book now', message: 'Hi! 🎬 I\'m interested in your package. Our date is ____ in ____.' }),
          fields: [
            { row: [{ k: 'name', label: 'Package name', help: 'Shown after “Ticket 01 ·”' }, { k: 'title', label: 'Title' }] },
            { k: 'desc', type: 'rich', label: 'Short description' },
            { row: [
              { k: 'style', type: 'select', label: 'Ticket colour', options: [['ivory', 'Ivory'], ['red', 'Velvet red'], ['blush', 'Blush pink']] },
              { k: 'badge', label: 'Corner badge', placeholder: 'e.g. Most popular', help: 'Leave empty for none.' }
            ] },
            { k: 'features', type: 'strings', label: 'What\'s included', addLabel: 'Add item' },
            { row: [{ k: 'priceLabel', label: 'Word before price', placeholder: 'From' }, { k: 'price', label: 'Price', placeholder: '50,000' }], },
            { k: 'tiers', type: 'list', label: 'Options (optional)', help: 'Add options to show a switch, e.g. 1 event / 2 events / Full wedding. When there are options, the price above is not used.', max: 6, addLabel: 'Add option',
              itemLabel: (o) => `${o.button || o.label || 'Option'} · ${o.price || ''}`,
              make: () => ({ button: 'Option', label: 'Option', price: '0' }),
              fields: [{ row: [{ k: 'button', label: 'Switch label', placeholder: '1 event' }, { k: 'label', label: 'Label by the price', placeholder: 'Single event' }] }, { k: 'price', label: 'Price', placeholder: '75,000' }] },
            { k: 'tiersLabel', label: 'Options description (for screen readers)', placeholder: 'Choose how many events', when: (t) => t.tiers && t.tiers.length },
            { k: 'button', label: 'Button text' },
            { k: 'message', type: 'textarea', label: 'WhatsApp message for this package', help: 'With options, <code>{tier}</code> and <code>{price}</code> are replaced by the option the client picked.' }
          ]
        }] },
        { title: 'How booking works', sel: '.steps', fields: [
          { k: 'sections.steps', type: 'toggle', label: 'Show the booking steps' },
          { k: 'steps.items', type: 'list', min: 1, max: 6, addLabel: 'Add step', itemLabel: (s) => s.title || 'Step',
            make: () => ({ title: 'New step', text: '' }),
            fields: [{ k: 'title', label: 'Title' }, { k: 'text', type: 'rich', label: 'Text' }] }
        ] }
      ]
    },
    {
      id: 'credits', title: 'End credits', ico: '⑩', keys: ['credits'], toggle: 'credits', sel: '.credits',
      lead: 'The rolling film credits, ending with the big booking ticket.',
      cards: [
        { title: 'Credits', fields: [
          { k: 'credits.intro', label: 'Opening line' },
          { k: 'credits.items', type: 'list', min: 1, max: 14, addLabel: 'Add credit', itemLabel: (c) => `${c.role || ''} — ${c.name || ''}`,
            make: () => ({ role: 'Role', name: 'Name' }),
            fields: [{ row: [{ k: 'role', label: 'Role' }, { k: 'name', type: 'rich', label: 'Name' }] }] }
        ] },
        { title: 'Final ticket', fields: [
          { k: 'credits.title', type: 'rich', label: 'Big title' },
          { k: 'credits.admitKicker', type: 'rich', label: 'Ticket top line' },
          { k: 'credits.admitTitle', type: 'rich', lines: true, label: 'Ticket title' },
          { k: 'credits.button', label: 'Button text' },
          { k: 'credits.note', type: 'rich', label: 'Small note' },
          { k: 'credits.stub', label: 'Ticket number' }
        ] }
      ]
    },
    {
      id: 'nav', group: 'Site-wide', title: 'Menu & footer', ico: '☰', keys: ['nav', 'footer'], sel: '.footer',
      lead: 'Labels in the top menu, the phone menu and the footer.',
      cards: [
        { title: 'Menu', fields: [
          { row: [{ k: 'nav.films', label: 'Films link' }, { k: 'nav.story', label: 'Story link' }] },
          { row: [{ k: 'nav.packages', label: 'Packages link' }, { k: 'nav.book', label: 'Booking link' }] },
          { row: [{ k: 'nav.menuStory', label: 'Story link (phone menu)' }, { k: 'nav.menuLabel', label: 'Phone menu heading' }] },
          { k: 'nav.cta', label: 'WhatsApp button (menu & floating)' }
        ] },
        { title: 'Footer', fields: [
          { row: [{ k: 'footer.navLabel', label: 'Links heading' }, { k: 'footer.contactLabel', label: 'Contact heading' }] },
          { row: [{ k: 'footer.locationLabel', label: 'Location heading' }, { k: 'footer.backToTop', label: 'Back-to-top link' }] },
          { k: 'film.closeLabel', label: 'Close button on the film pop-up' }
        ] }
      ]
    },
    {
      id: 'look', title: 'Colours & effects', ico: '◐', keys: ['theme', 'features'], sel: null,
      lead: 'The palette used across the whole site, and the cinematic effects.',
      cards: [
        { title: 'Colours', fields: [{ type: 'custom', render: () => themeEditor() }] },
        { title: 'Effects', fields: [
          { k: 'features.loader', type: 'toggle', label: '3 · 2 · 1 countdown', help: 'Plays while the site loads.' },
          { k: 'features.smoothScroll', type: 'toggle', label: 'Smooth scrolling' },
          { k: 'features.cursor', type: 'toggle', label: 'Custom cursor', help: 'Computers only.' },
          { k: 'features.grain', type: 'toggle', label: 'Film grain texture' },
          { k: 'features.letterbox', type: 'toggle', label: 'Cinema black bars', help: 'Slide in during “Now showing”.' },
          { k: 'features.dust', type: 'toggle', label: 'Dust in the projector beam' },
          { k: 'features.floatingWhatsapp', type: 'toggle', label: 'Floating WhatsApp button' }
        ] }
      ]
    },
    {
      id: 'seo', title: 'Sharing & Google', ico: '⌕', keys: ['site'], sel: null,
      lead: 'What Google shows, and the preview card when your link is shared on WhatsApp, Instagram or Facebook.',
      cards: [
        { title: 'Google', fields: [
          { k: 'site.title', label: 'Page title', help: 'The blue link in Google results and the browser tab. About 50–60 characters.' },
          { k: 'site.description', type: 'textarea', rows: 3, label: 'Description', help: 'The grey text under the link in Google. About 150 characters.' }
        ] },
        { title: 'Share preview', fields: [
          { type: 'custom', render: () => sharePreview() },
          { k: 'site.shareTitle', label: 'Title' },
          { k: 'site.shareDescription', type: 'textarea', rows: 2, label: 'Description' },
          { k: 'site.shareImage', type: 'image', asPath: true, share: true, label: 'Image', help: 'Cropped to 1200 × 630 automatically. WhatsApp can take a day to show a new image for a link it has seen before.' }
        ] },
        { title: 'Advanced', fields: [
          { k: 'site.themeColor', type: 'color', label: 'Browser bar colour on phones', swatches: true },
          { k: 'site.url', label: 'Website address', help: 'Change this only when you connect your own domain (e.g. https://qissafilms.com/).' }
        ] }
      ]
    }
  ];

  /* ---------- custom widgets ---------- */
  function themeEditor() {
    const box = h('div');
    Object.keys(ORIGINAL_THEME).forEach((k) => {
      const [name, help] = THEME_NAMES[k];
      box.append(FIELDS.color({ k: 'theme.' + k, label: name, help }, S.content));
    });
    box.append(h('div', { class: 'actions', style: { marginTop: '10px' } },
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Reset to the original colours', onclick: () => { S.content.theme = clone(ORIGINAL_THEME); changed(); rerender(); } })));
    return box;
  }
  function sharePreview() {
    const c = S.content;
    return h('div', { style: { border: '1px solid var(--line)', borderRadius: '12px', overflow: 'hidden', maxWidth: '420px', marginBottom: '14px', background: '#1f2c34' } },
      h('div', { style: { aspectRatio: '1200/630', background: `#000 center/cover url("${assetUrl(c.site.shareImage)}")` } }),
      h('div', { style: { padding: '10px 12px' } },
        h('div', { style: { fontWeight: 600, fontSize: '.92rem' }, text: c.site.shareTitle }),
        h('div', { style: { color: 'var(--muted)', fontSize: '.82rem' }, text: c.site.shareDescription }),
        h('div', { style: { color: 'var(--muted)', fontSize: '.74rem', marginTop: '4px' }, text: String(c.site.url).replace(/^https?:\/\//, '').replace(/\/$/, '') })));
  }
  function framesTool() {
    const c = S.content;
    const seq = c.showing.seq;
    const isNew = S.pending.has(`${seq.dir}/f000.webp`);
    const filmNew = S.pending.has(c.film.src);
    const box = h('div', { class: 'frames' });
    box.append(h('p', { class: 'muted', style: { margin: 0 }, text: `Right now: ${seq.count} frames${isNew ? ' (new, not published yet)' : ''}.` }));
    if (filmNew && !isNew) box.append(h('p', { class: 'tip', text: 'You uploaded a new film, but the scroll frames still show the old one. Make new frames from it below.' }));
    const video = h('video', { src: assetUrl(c.film.src), controls: true, muted: true, playsinline: true, preload: 'metadata', crossorigin: 'anonymous' });
    const start = h('input', { class: 'input', type: 'number', step: '0.1', min: '0', value: '0' });
    const end = h('input', { class: 'input', type: 'number', step: '0.1', min: '0', value: '4.5' });
    const count = h('input', { class: 'input', type: 'number', step: '1', min: '30', max: '240', value: String(Math.min(240, Math.max(30, seq.count || 113))) });
    const bar = h('i');
    const status = h('span', { class: 'field__help' });
    const run = h('button', { class: 'btn btn--red btn--sm', type: 'button', text: 'Make scroll frames' });
    run.addEventListener('click', async () => {
      const s = Number(start.value), e = Number(end.value), n = Math.round(Number(count.value));
      if (!(e > s)) { toast('The end time must be after the start time.', 'err'); return; }
      if (n < 30 || n > 240) { toast('Choose between 30 and 240 frames.', 'err'); return; }
      busy(run, true, 'Making frames…');
      try {
        const list = await generateFrames(assetUrl(c.film.src), { start: s, end: e, count: n, onProgress: (i, t) => { bar.style.width = (i / t) * 100 + '%'; status.textContent = `Frame ${i} of ${t}`; } });
        const dir = `assets/seq-${uid()}`;
        list.forEach((b, i) => addPending(`${dir}/f${pad3(i)}.webp`, b));
        c.showing.seq = { dir, count: list.length };
        const size = list.reduce((a, b) => a + b.size, 0);
        changed();
        rerender();
        toast(`${list.length} frames ready (${mb(size)}). Publish to make them live.`, 'ok');
      } catch (err) { toast(err.message, 'err'); busy(run, false); }
    });
    const setNow = (input) => () => { input.value = video.currentTime.toFixed(1); };
    box.append(video,
      h('div', { class: 'frames__times' },
        h('label', null, h('span', { class: 'field__label', text: 'Start (seconds)' }), start),
        h('label', null, h('span', { class: 'field__label', text: 'End (seconds)' }), end),
        h('label', null, h('span', { class: 'field__label', text: 'Number of frames' }), count)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Start = current moment', onclick: setNow(start) }),
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'End = current moment', onclick: setNow(end) }),
        run),
      h('div', { class: 'progress' }, bar), status,
      h('span', { class: 'field__help', text: 'Pick a short moment with movement, 3 to 6 seconds long. About 110 frames feels smooth. Publishing many frames takes a minute or two.' }));
    return box;
  }

  /* ---------- dashboard ---------- */
  function renderHome() {
    const c = S.content;
    const dirtySecs = SECTIONS.filter((s) => sectionDirty(s));
    const uploads = referencedUploads();
    const uploadSize = uploads.reduce((a, p) => a + S.pending.get(p).size, 0);
    const at = S.published && S.published.meta && S.published.meta.publishedAt;
    const panel = [];
    panel.push(h('div', { class: 'panel__head' },
      h('p', { class: 'panel__kicker', text: S.mode === 'in' ? `Signed in · ${S.repo.owner}` : 'Look-around mode' }),
      h('h1', { class: 'panel__title', html: `Welcome to the <em>Studio.</em>` }),
      h('p', { class: 'panel__lead', text: 'Pick a part of your website from the menu, change anything, and watch the preview update. Nothing goes live until you press Publish.' })));
    panel.push(h('div', { class: 'stats-row' },
      h('div', { class: 'stat' }, h('b', { text: isDirty() ? 'Not yet' : 'Live' }), h('span', { text: isDirty() ? 'Your latest edits aren\'t published' : 'Everything is published' })),
      h('div', { class: 'stat' }, h('b', { text: String(dirtySecs.length) }), h('span', { text: dirtySecs.length === 1 ? 'part changed' : 'parts changed' })),
      h('div', { class: 'stat' }, h('b', { text: uploads.length ? mb(uploadSize) : '0' }), h('span', { text: uploads.length ? `in ${uploads.length} new files` : 'new files to upload' })),
      h('div', { class: 'stat' }, h('b', { text: at ? ago(at) : '—' }), h('span', { text: 'last published' }))));
    if (dirtySecs.length) {
      panel.push(h('div', { class: 'card' }, h('h2', { class: 'card__title', text: 'Changed since you last published' }),
        h('div', { class: 'actions' }, dirtySecs.map((s) => h('button', { class: 'btn btn--quiet btn--sm', type: 'button', text: s.title, onclick: () => go(s.id) })))));
    }
    panel.push(h('div', { class: 'card' }, h('h2', { class: 'card__title', text: 'Quick actions' }),
      h('div', { class: 'actions' },
        h('button', { class: 'btn btn--red btn--sm', type: 'button', text: S.mode === 'in' ? 'Publish now' : 'Sign in to publish', onclick: publish }),
        h('a', { class: 'btn btn--ghost btn--sm', href: SITE, target: '_blank', rel: 'noopener', text: 'Open live site ↗' }),
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Version history', onclick: openHistory }),
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Download backup', onclick: downloadBackup }),
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Restore from backup', onclick: restoreBackup }),
        isDirty() ? h('button', { class: 'btn btn--danger btn--sm', type: 'button', text: 'Discard unpublished changes', onclick: discardChanges }) : null,
        S.mode === 'in'
          ? h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Sign out', onclick: signOut })
          : h('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Sign in', onclick: () => showGate() }))));
    const toggles = h('div', { class: 'card' }, h('h2', { class: 'card__title', text: 'Show or hide parts of the page' }),
      h('p', { class: 'card__note', text: 'Hidden parts disappear from the site and the menu. Their content is kept, so you can switch them back on any time.' }),
      renderFields(Object.keys(SECTION_NAMES).map((k) => ({ k: 'sections.' + k, type: 'toggle', label: SECTION_NAMES[k], rerender: true })), c));
    panel.push(toggles);
    panel.push(h('div', { class: 'card' }, h('h2', { class: 'card__title', text: 'Good to know' }),
      h('p', { class: 'tip', html: 'Put <code>*stars*</code> around words to make them <em>italic</em>, like the headlines on your site.' }),
      h('p', { class: 'tip', text: 'Photos are resized and compressed for you. Landscape photos look best almost everywhere.' }),
      h('p', { class: 'tip', text: 'Films must be MP4, up to 50 MB. Export at 1080p, about 6 Mbps (a 1-minute film is then about 45 MB).' }),
      h('p', { class: 'tip', text: 'After you publish, the live site updates in about a minute. Your edits are saved on this device until then, even if you close the tab.' })));
    return panel;
  }

  /* =========================================================
     NAVIGATION & RENDERING
     ========================================================= */
  function buildSide() {
    const side = $('#side');
    side.replaceChildren();
    let group = null;
    SECTIONS.forEach((s) => {
      if (s.group && s.group !== group) { group = s.group; side.append(h('div', { class: 'side__group', text: group })); }
      const hidden = s.toggle && S.content.sections && S.content.sections[s.toggle] === false;
      side.append(h('button', {
        class: 'side__item', type: 'button', 'data-sec': s.id, 'aria-current': String(S.section === s.id),
        onclick: () => go(s.id)
      }, h('span', { class: 'side__ico', text: s.ico }), h('span', { text: s.title }), hidden ? h('span', { class: 'off', text: 'Hidden' }) : h('span', { class: 'dot', hidden: !sectionDirty(s) })));
    });
  }
  function updateSideDots() {
    SECTIONS.forEach((s) => {
      const btn = $(`.side__item[data-sec="${s.id}"] .dot`);
      if (btn) btn.hidden = !sectionDirty(s);
    });
  }
  function go(id, initial) {
    const sec = SECTIONS.find((s) => s.id === id) || SECTIONS[0];
    S.section = sec.id;
    $$('.side__item').forEach((b) => b.setAttribute('aria-current', String(b.dataset.sec === sec.id)));
    renderPanel();
    $('#editor').scrollTop = 0;
    $('#shell').classList.remove('show-side');
    $('#menuBtn').setAttribute('aria-expanded', 'false');
    lastSel = sec.sel;
    if (initial) pvGoto = sec.sel || null; // applied once the first preview loads
    else previewGoto(sec.sel);
    if (!initial && history.replaceState) history.replaceState(null, '', '#' + sec.id);
  }
  function renderPanel() {
    const sec = SECTIONS.find((s) => s.id === S.section) || SECTIONS[0];
    const panel = $('#panel');
    fid = 0;
    if (sec.render) { panel.replaceChildren(...sec.render()); return; }
    const kids = [h('div', { class: 'panel__head' },
      h('p', { class: 'panel__kicker', text: sec.group || 'Section' }),
      h('h1', { class: 'panel__title', text: sec.title }),
      sec.lead ? h('p', { class: 'panel__lead', text: sec.lead }) : null,
      sec.toggle ? FIELDS.toggle({ k: 'sections.' + sec.toggle, label: 'Show this part on the site', rerender: true }, S.content) : null)];
    sec.cards.forEach((card) => {
      kids.push(h('section', { class: 'card', 'data-sel': card.sel || null },
        h('h2', { class: 'card__title', text: card.title }),
        card.note ? h('p', { class: 'card__note', text: card.note }) : null,
        renderFields(card.fields, S.content, sec.id)));
    });
    panel.replaceChildren(...kids);
  }
  let lastSel = null;
  function bindPanelFocus() {
    $('#panel').addEventListener('focusin', (e) => {
      const card = e.target.closest('[data-sel]');
      const sec = SECTIONS.find((s) => s.id === S.section);
      const sel = card ? card.dataset.sel : sec && sec.sel;
      if (sel && sel !== lastSel) { lastSel = sel; previewGoto(sel); }
    });
  }
  function rerender() {
    const ed = $('#editor');
    const y = ed.scrollTop;
    const active = document.activeElement;
    const activeId = active && active.id;
    renderPanel();
    buildSide();
    ed.scrollTop = y;
    if (activeId && $('#' + activeId)) $('#' + activeId).focus();
  }

  /* =========================================================
     PUBLISH
     ========================================================= */
  function validate(c) {
    const p = [];
    const d = String(c.contact.whatsapp || '').replace(/\D/g, '');
    if (d.length < 10 || d.length > 15 || d.startsWith('0')) p.push(['brand', 'The WhatsApp number must be the full international number, digits only (e.g. 923111014486).']);
    if (!String(c.brand.name || '').trim()) p.push(['brand', 'The business name is empty.']);
    if (!/^https?:\/\/[^ ]+$/.test(c.site.url || '')) p.push(['seo', 'The website address must start with https://']);
    if (!c.hero.image || !c.hero.image.src) p.push(['hero', 'The opening scene needs a photo.']);
    if (!c.film.src) p.push(['film', 'The full film is missing.']);
    if (c.sections.story && !c.story.chapters.length) p.push(['story', 'The origin story needs at least one chapter, or hide it.']);
    if (c.sections.pillars && !c.pillars.items.length) p.push(['craft', 'The craft section needs at least one card, or hide it.']);
    if (c.sections.strip && !c.strip.frames.length) p.push(['strip', 'The film strip needs at least one still, or hide it.']);
    if (c.sections.packages && !c.packages.tickets.length) p.push(['packages', 'Add at least one package, or hide the packages.']);
    Object.entries(c.theme || {}).forEach(([k, v]) => { if (!/^#[0-9a-f]{6}$/i.test(v)) p.push(['look', `The colour “${(THEME_NAMES[k] || [k])[0]}” isn't a valid colour code.`]); });
    return p;
  }
  const MEDIA_SECTION = { hero: 'hero', film: 'film', showing: 'film', site: 'seo', story: 'story', strip: 'strip', pillars: 'craft' };
  function mediaRefs(c) {
    const out = [];
    Object.entries(c).forEach(([top, val]) => {
      (function walk(o) {
        if (Array.isArray(o)) o.forEach(walk);
        else if (o && typeof o === 'object') Object.values(o).forEach(walk);
        else if (typeof o === 'string' && /^assets\/\S+\.[a-z0-9]+$/i.test(o)) out.push({ path: o, sec: MEDIA_SECTION[top] || 'home' });
      })(val);
    });
    const seq = c.showing && c.showing.seq;
    if (seq && seq.dir && seq.count) out.push({ path: `${seq.dir}/f000.webp`, sec: 'film' }, { path: `${seq.dir}/f${pad3(seq.count - 1)}.webp`, sec: 'film' });
    return out;
  }
  async function missingMedia() {
    const tree = await gh(`${repoPath()}/git/trees/${encodeURIComponent(S.repo.branch)}?recursive=1`);
    if (!tree || tree.truncated || !Array.isArray(tree.tree)) return []; // can't tell: don't block
    const have = new Set(tree.tree.filter((t) => t.type === 'blob').map((t) => t.path));
    const seen = new Set();
    return mediaRefs(S.content).filter((r) => {
      if (seen.has(r.path)) return false;
      seen.add(r.path);
      return !have.has(r.path) && !S.pending.has(r.path);
    });
  }
  function conflictBox() {
    return new Promise((resolve) => {
      let answered = false;
      const done = (v) => { answered = true; closeModal(); resolve(v); };
      modal('The site changed elsewhere', [
        h('p', { class: 'muted', text: 'Someone (maybe you, on another device) published changes after you opened the Studio. You can load that newer version (your edits here are dropped, but Undo brings them back), or publish yours and replace it.' }),
        h('div', { class: 'modal__foot' },
          h('button', { class: 'btn btn--ghost', type: 'button', text: 'Cancel', onclick: () => done(null) }),
          h('button', { class: 'btn btn--quiet', type: 'button', text: 'Load the newer version', onclick: () => done('load') }),
          h('button', { class: 'btn btn--danger', type: 'button', text: 'Publish mine anyway', onclick: () => done('mine') }))
      ], { onClose: () => { if (!answered) resolve(null); } });
    });
  }
  function loadNewer(remote) {
    flushGroup();
    S.undo.push(JSON.stringify(S.content));
    S.redo = [];
    S.published = JSON.parse(remote.text);
    S.contentSha = remote.sha;
    S.content = clone(S.published);
    snapBase();
    afterChange();
    rerender();
    toast('Loaded the newer version. Press Undo to bring your edits back.', 'ok');
  }
  function changedTitles() {
    return SECTIONS.filter((s) => sectionDirty(s)).map((s) => s.title);
  }

  async function publish() {
    if (S.publishing) return;
    if (S.mode !== 'in') { showGate(S.mode === 'explore' ? 'Sign in to publish. Your edits are kept.' : null); return; }
    flushGroup();
    const problems = validate(S.content);
    if (problems.length) {
      modal('A few things to fix first', [
        h('ul', { style: { paddingLeft: '1.1rem', display: 'grid', gap: '.5rem' } }, problems.map(([sec, msg]) => h('li', null, msg, ' ', h('a', { href: '#', text: 'Fix it', onclick: (e) => { e.preventDefault(); closeModal(); go(sec); } })))),
        h('div', { class: 'modal__foot' }, h('button', { class: 'btn btn--red', type: 'button', text: 'OK', onclick: closeModal }))
      ]);
      return;
    }
    if (!isDirty()) { toast('Nothing new to publish. Your site is up to date.', 'ok'); return; }

    const uploads = referencedUploads();
    const bytes = uploads.reduce((a, p) => a + S.pending.get(p).size, 0);
    const steps = {
      check: h('li', { text: 'Checking the live site' }),
      upload: h('li', { text: uploads.length ? `Uploading ${uploads.length} new file${uploads.length > 1 ? 's' : ''} (${mb(bytes)})` : 'No new files to upload' }),
      save: h('li', { text: 'Saving your changes' }),
      live: h('li', { text: 'Waiting for the live site to update (about a minute)' })
    };
    const bar = h('i');
    const detail = h('p', { class: 'field__help' });
    const foot = h('div', { class: 'modal__foot' });
    modal('Publishing', [h('ul', { class: 'steps' }, Object.values(steps)), h('div', { class: 'progress' }, bar), detail, foot]);
    const set = (k, state) => { steps[k].className = state ? 'is-' + state : ''; };
    S.publishing = true;
    $('#publishBtn').disabled = true;

    try {
      // 1. make sure nobody else changed the site meanwhile, and use the newest template
      set('check', 'doing');
      const [remote, tpl] = await Promise.all([readRepoFile('content.json'), readRepoFile('admin/template.html')]);
      S.template = tpl.text;
      if (S.contentSha && remote.sha !== S.contentSha) {
        S.publishing = false;
        const choice = await conflictBox();
        if (choice === 'load') { loadNewer(remote); return; }
        if (choice !== 'mine') return;
        modal('Publishing', [h('ul', { class: 'steps' }, Object.values(steps)), h('div', { class: 'progress' }, bar), detail, foot]);
        S.publishing = true;
      }
      // every photo, film and frame the page uses must already be on GitHub or be uploaded now
      const missing = await missingMedia();
      if (missing.length) {
        S.publishing = false;
        modal('Some photos or videos are missing', [
          h('p', { class: 'muted', text: 'These were added on an earlier visit (or came from a backup) and never finished uploading, so your live site would show empty spaces. Upload them again, or choose photos that are already on your site.' }),
          h('ul', { style: { paddingLeft: '1.1rem', display: 'grid', gap: '.5rem' } }, missing.map((m) => h('li', null, h('code', { text: m.path.split('/').pop() }), ' ', h('a', { href: '#', text: 'Fix it', onclick: (e) => { e.preventDefault(); closeModal(); go(m.sec); } })))),
          h('div', { class: 'modal__foot' }, h('button', { class: 'btn btn--red', type: 'button', text: 'OK', onclick: closeModal }))
        ]);
        return;
      }
      set('check', 'done');

      // 2. upload new photos / films / frames as git blobs
      set('upload', 'doing');
      const blobShas = {};
      let doneBytes = 0;
      const many = uploads.length > 50;
      let idx = 0;
      const worker = async () => {
        while (idx < uploads.length) {
          const p = uploads[idx++];
          const item = S.pending.get(p);
          const content = await blobToBase64(item.blob);
          for (let attempt = 0; ; attempt++) {
            try {
              const r = await gh(`${repoPath()}/git/blobs`, { method: 'POST', body: { content, encoding: 'base64' } });
              blobShas[p] = r.sha;
              break;
            } catch (err) {
              if ((err.status === 403 || err.status === 429) && attempt < 4 && !/personal access token|not accessible/i.test(err.message)) {
                const wait = (err.retryAfter || 20 * (attempt + 1)) * 1000;
                detail.textContent = `GitHub asked us to pause for ${Math.round(wait / 1000)} seconds…`;
                await sleep(wait);
                continue;
              }
              throw err;
            }
          }
          doneBytes += item.size;
          bar.style.width = (bytes ? (doneBytes / bytes) * 100 : 100) + '%';
          detail.textContent = `${Object.keys(blobShas).length} of ${uploads.length} files uploaded`;
          if (many) await sleep(750); // stay under GitHub's limit for many files at once
        }
      };
      await Promise.all(Array.from({ length: Math.min(many ? 1 : 3, uploads.length) }, worker));
      bar.style.width = '100%';
      set('upload', 'done');

      // 3. render the page and commit everything at once
      set('save', 'doing');
      detail.textContent = '';
      const build = Date.now().toString(36);
      const next = clone(S.content);
      next.meta = { ...(next.meta || {}), schema: 1, build, publishedAt: new Date().toISOString() };
      const html = R.render(S.template, next, { build });
      const json = JSON.stringify(next, null, 2) + '\n';
      const [jsonBlob, htmlBlob] = await Promise.all([
        gh(`${repoPath()}/git/blobs`, { method: 'POST', body: { content: json, encoding: 'utf-8' } }),
        gh(`${repoPath()}/git/blobs`, { method: 'POST', body: { content: html, encoding: 'utf-8' } })
      ]);
      const tree = [
        { path: 'content.json', mode: '100644', type: 'blob', sha: jsonBlob.sha },
        { path: 'index.html', mode: '100644', type: 'blob', sha: htmlBlob.sha },
        ...uploads.map((p) => ({ path: p, mode: '100644', type: 'blob', sha: blobShas[p] }))
      ];
      const titles = changedTitles();
      const message = 'Studio: ' + (titles.length ? 'update ' + titles.join(', ') : 'update site') + (uploads.length ? ` (+${uploads.length} file${uploads.length > 1 ? 's' : ''})` : '');
      for (let attempt = 0; ; attempt++) {
        const ref = await gh(`${repoPath()}/git/ref/heads/${encodeURIComponent(S.repo.branch)}`);
        const headSha = ref.object.sha;
        const headCommit = await gh(`${repoPath()}/git/commits/${headSha}`);
        const newTree = await gh(`${repoPath()}/git/trees`, { method: 'POST', body: { base_tree: headCommit.tree.sha, tree } });
        const commit = await gh(`${repoPath()}/git/commits`, { method: 'POST', body: { message, tree: newTree.sha, parents: [headSha] } });
        try {
          await gh(`${repoPath()}/git/refs/heads/${encodeURIComponent(S.repo.branch)}`, { method: 'PATCH', body: { sha: commit.sha, force: false } });
          break;
        } catch (err) {
          if ((err.status === 422 || err.status === 409) && attempt < 3) { await sleep(800); continue; }
          throw err;
        }
      }
      set('save', 'done');

      // success: this is now the published version
      uploads.forEach((p) => { S.pending.get(p).done = true; });
      S.published = clone(next);
      S.content.meta = clone(next.meta);
      S.contentSha = jsonBlob.sha;
      snapBase();
      clearDraft();
      updateStatus();
      updateSideDots();
      if (S.section === 'home') rerender();

      // 4. wait for GitHub Pages to deploy
      set('live', 'doing');
      S.publishing = false;
      foot.replaceChildren(h('button', { class: 'btn btn--ghost', type: 'button', text: 'Close', onclick: closeModal }));
      const t0 = Date.now();
      let live = false;
      while (Date.now() - t0 < 4 * 60 * 1000) {
        if ($('#modal').hidden) break;
        detail.textContent = `Saved. Waiting for the live site… ${Math.round((Date.now() - t0) / 1000)}s`;
        try {
          const page = await fetchText(SITE);
          if (page.includes(`name="qissa-build" content="${build}"`)) { live = true; break; }
        } catch (e) {}
        await sleep(5000);
      }
      if (live) {
        set('live', 'done');
        detail.textContent = '';
        $('#modalTitle').textContent = 'You\'re live!';
        foot.replaceChildren(
          h('button', { class: 'btn btn--ghost', type: 'button', text: 'Close', onclick: closeModal }),
          h('a', { class: 'btn btn--red', href: SITE, target: '_blank', rel: 'noopener', text: 'View your site ↗' }));
        toast('Published. Your site is live with the changes.', 'ok');
      } else if (!$('#modal').hidden) {
        detail.textContent = 'Your changes are saved. GitHub is taking a little longer than usual; the site will update by itself shortly.';
      } else {
        toast('Published. The live site will update within a minute or two.', 'ok');
      }
    } catch (err) {
      S.publishing = false;
      Object.keys(steps).forEach((k) => { if (steps[k].className === 'is-doing') set(k, 'fail'); });
      detail.textContent = explainError(err) + ' Nothing was changed on your site. Your edits are still here; try again.';
      foot.replaceChildren(h('button', { class: 'btn btn--ghost', type: 'button', text: 'Close', onclick: closeModal }), h('button', { class: 'btn btn--red', type: 'button', text: 'Try again', onclick: () => { closeModal(); publish(); } }));
    } finally {
      S.publishing = false;
      $('#publishBtn').disabled = false;
    }
  }

  /* ---------- history, backup, misc ---------- */
  async function openHistory() {
    if (S.mode !== 'in') { showGate('Sign in to see the version history.'); return; }
    const body = modal('Version history', [h('p', { class: 'muted', text: 'Loading…' })]);
    try {
      const list = await gh(`${repoPath()}/commits?path=content.json&per_page=25&sha=${encodeURIComponent(S.repo.branch)}`);
      body.replaceChildren(
        h('p', { class: 'muted', text: 'Every time you publish, a version is saved. Load an older one to look at it in the editor. It only goes live if you publish it.' }),
        h('div', { class: 'history' }, list.map((c, i) => h('div', { class: 'history__row' },
          h('div', null, h('b', { text: c.commit.message.split('\n')[0] }), h('span', { text: new Date(c.commit.author.date).toLocaleString() + (i === 0 ? ' · live now' : '') })),
          i === 0 ? null : h('button', {
            class: 'btn btn--quiet btn--sm', type: 'button', text: 'Load',
            onclick: async (e) => {
              busy(e.target, true, 'Loading…');
              try {
                const f = await readRepoFile('content.json', c.sha);
                S.undo.push(JSON.stringify(S.content));
                S.content = JSON.parse(f.text);
                S.content.meta = clone(S.published.meta || {});
                snapBase();
                closeModal();
                afterChange();
                rerender();
                toast('Older version loaded. Publish to make it live, or Undo to go back.', 'ok');
              } catch (err) { toast(explainError(err), 'err'); busy(e.target, false); }
            }
          })))));
    } catch (err) { body.replaceChildren(h('p', { class: 'gate__error', text: explainError(err) })); }
  }
  function downloadBackup() {
    const blob = new Blob([JSON.stringify(S.content, null, 2)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `qissa-site-backup-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    toast('Backup downloaded. It holds all your text and settings (photos stay on the site).', 'ok');
  }
  async function restoreBackup() {
    const file = await pickFile('application/json,.json');
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data.brand || !data.hero || !data.sections) throw new Error('That file isn\'t a Qissa Films backup.');
      S.undo.push(JSON.stringify(S.content));
      S.content = data;
      S.content.meta = clone(S.published.meta || {});
      snapBase();
      afterChange();
      rerender();
      toast('Backup loaded. Check the preview, then publish to make it live.', 'ok');
    } catch (e) { toast(e.message.startsWith('That') ? e.message : 'Couldn\'t read that file.', 'err'); }
  }
  async function discardChanges() {
    if (!(await confirmBox('Discard changes?', 'This throws away everything you changed since the last publish.', 'Discard', true))) return;
    S.undo.push(JSON.stringify(S.content));
    S.content = clone(S.published);
    S.pending.forEach((v) => { if (!v.done) URL.revokeObjectURL(v.url); });
    [...S.pending.keys()].forEach((k) => { if (!S.pending.get(k).done) S.pending.delete(k); });
    snapBase();
    clearDraft();
    afterChange();
    rerender();
  }
  function signOut() {
    tokenStore.clear();
    S.token = null;
    S.mode = 'out';
    showGate();
  }

  /* =========================================================
     STATIC BINDINGS & BOOT
     ========================================================= */
  function bindShell() {
    $('#undoBtn').addEventListener('click', undo);
    $('#redoBtn').addEventListener('click', redo);
    $('#publishBtn').addEventListener('click', publish);
    $('#viewSiteBtn').href = SITE;
    $('#modalClose').addEventListener('click', closeModal);
    $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
    $('#reloadPreview').addEventListener('click', () => renderPreview());
    $$('[data-device]').forEach((b) => b.addEventListener('click', () => {
      S.device = b.dataset.device;
      prefs.set(KEY.device, S.device);
      fitDevice();
      renderPreview();
    }));
    $$('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      const show = b.dataset.tab === 'preview';
      $('#shell').classList.toggle('show-preview', show);
      $$('[data-tab]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      if (show) {
        const sec = SECTIONS.find((x) => x.id === S.section);
        pvGoto = lastSel || (sec && sec.sel) || null;
        requestAnimationFrame(() => { fitDevice(); renderPreview(); });
      }
    }));
    $('#menuBtn').addEventListener('click', () => {
      const open = !$('#shell').classList.contains('show-side');
      $('#shell').classList.toggle('show-side', open);
      $('#menuBtn').setAttribute('aria-expanded', String(open));
    });
    $('[data-go="home"]').addEventListener('click', (e) => { e.preventDefault(); go('home'); });
    addEventListener('hashchange', () => {
      const id = location.hash.replace('#', '');
      if (id !== S.section && SECTIONS.some((s) => s.id === id) && !$('#shell').hidden) go(id);
    });
    let rT;
    addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(fitDevice, 120); });
    addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape') { closeModal(); $('#shell').classList.remove('show-side'); }
      if (!mod) return;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');
      if (e.key.toLowerCase() === 's') { e.preventDefault(); toast('Your edits are saved on this device automatically. Press Publish to make them live.'); }
      if (typing) return;
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      if ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    });
    addEventListener('beforeunload', (e) => {
      if (S.publishing || (S.mode !== 'out' && referencedUploads().length)) { e.preventDefault(); e.returnValue = ''; }
    });
    bindPanelFocus();
    frames.front = $('#frameA');
    frames.back = $('#frameB');
  }

  async function boot() {
    bindShell();
    try {
      const [c, t] = await Promise.all([fetchText(SITE + 'content.json'), fetchText(SITE + 'admin/template.html')]);
      S.published = JSON.parse(c);
      S.template = t;
      S.content = clone(S.published);
      snapBase();
    } catch (e) {
      $('#boot').textContent = 'Couldn\'t load the website content (' + e.message + '). Check your connection and reload.';
      return;
    }
    S.repo = detectRepo(S.published);
    bindGate();
    const hash = location.hash.replace('#', '');
    if (SECTIONS.some((s) => s.id === hash)) S.section = hash;

    if (MOCK) {
      window.__studio = { S, uploadImage, uploadVideo, uploadShareImage, generateFrames, capturePoster, addPending, changed, rerender, publish, go, assetUrl };
      S.mode = 'in';
      try { await loadFromGitHub(); } catch (e) { console.warn(e); }
      showStudio();
    } else {
      const saved = tokenStore.get();
      if (saved) {
        try { await signIn(saved); showStudio(); }
        catch (err) {
          if (err.network) { S.mode = 'in'; S.token = saved; showStudio(); toast('You seem to be offline. You can edit, and publish once you\'re back online.', 'err'); }
          else { tokenStore.clear(); S.token = null; S.mode = 'out'; showGate(explainError(err) + ' Please sign in again.'); }
        }
      } else showGate();
    }
    $('#boot').remove();
  }

  boot();
})();
