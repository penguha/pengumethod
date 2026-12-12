// Pengu Checker (Tools tab): paste a TikTok link, get quality, fps, region and a visibility ("shadow ban") estimate.
// The page is loaded through the same-origin proxy /tt/ (a rewrite in vercel.json), because browsers cannot read tiktok.com directly.
// Everything here is black and white on purpose.

const $ = s => document.querySelector(s);
const BUCKETS = [[2000, '4K'], [1300, '1440p'], [1000, '1080p'], [680, '720p'], [500, '540p'], [420, '480p'], [300, '360p']];
const quality = (w, h) => { const s = Math.min(w, h); for (const [min, n] of BUCKETS) if (s >= min) return n; return s ? s + 'p' : '–'; };
const mmss = t => isFinite(t) && t > 0 ? Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0') : '–';
const flag = cc => { try { return String.fromCodePoint(...[...cc.toUpperCase()].map(c => 0x1f1e6 + c.charCodeAt(0) - 65)) + ' ' + new Intl.DisplayNames(['en'], { type: 'region' }).of(cc.toUpperCase()); } catch (e) { return cc; } };

const input = $('#cUrl'), go = $('#cGo'), res = $('#cRes'), err = $('#cErr'), load = $('#cLoad');
let seq = 0;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const row = (a, b) => { const r = el('div', 'r'); r.append(el('span', null, a), el('span', null, b)); return r; };
const showErr = m => { err.textContent = m || ''; err.hidden = !m; };

function extractLink(text) {
  const m = String(text).match(/https?:\/\/[^\s"'<>]+/i);
  const raw = m ? m[0] : String(text).trim();
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
    return /(^|\.)tiktok\.com$/i.test(u.hostname) ? u.href : null;
  } catch (e) { return null; }
}

const find = (o, key, d = 0) => {
  if (!o || typeof o !== 'object' || d > 8) return undefined;
  if (key in o) return o[key];
  for (const k in o) { const r = find(o[k], key, d + 1); if (r !== undefined) return r; }
};
const findFps = o => {
  const walk = (x, d = 0) => {
    if (!x || typeof x !== 'object' || d > 5) return null;
    for (const k of Object.keys(x)) {
      if (/^fps$/i.test(k) && Number(x[k]) > 0) return Number(x[k]);
      const r = walk(x[k], d + 1); if (r) return r;
    }
    return null;
  };
  return walk(o);
};

// Turns TikTok's page data into the small summary shown below.
function summarize(data) {
  const scope = data.__DEFAULT_SCOPE__ || data;
  const d = scope['webapp.video-detail'] || find(data, 'webapp.video-detail');
  if (!d) return { state: 'unknown', reason: 'TikTok did not return the video data (it may have blocked the check). Try again later.' };
  const item = d.itemInfo && d.itemInfo.itemStruct;
  if (d.statusCode === 0 && item) {
    const v = item.video || {};
    let w = v.width || 0, h = v.height || 0, bitrate = v.bitrate || 0;
    for (const b of v.bitrateInfo || []) {
      const pw = b && b.PlayAddr && b.PlayAddr.Width, ph = b && b.PlayAddr && b.PlayAddr.Height;
      if (pw && ph && pw * ph > w * h) { w = pw; h = ph; }
      if (b && b.Bitrate > bitrate) bitrate = b.Bitrate;
    }
    return {
      state: item.privateItem || item.secret ? 'hidden' : 'public', code: 0,
      id: item.id || null, region: item.locationCreated || null, createTime: item.createTime || null,
      author: (item.author && (item.author.uniqueId || item.author.nickname)) || null,
      duration: v.duration || null, w, h, bitrate, codec: v.codecType || null, fps: findFps(v)
    };
  }
  return { state: 'hidden', code: d.statusCode };
}

async function lookup(url) {
  const u = new URL(url);
  const m = u.pathname.match(/\/(?:video|photo)\/(\d+)/);
  if (!m) throw new Error('Paste the full video link (tiktok.com/@name/video/123…). Short links (vm.tiktok.com) cannot be opened from a website: open it in your browser first, then copy the full link.');
  const r = await fetch('/tt' + u.pathname, { credentials: 'omit' });
  if (r.status === 404) return { state: 'hidden', code: 404, id: m[1] };
  const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
  const el = doc.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
  if (!el) return { state: 'unknown', id: m[1], reason: 'TikTok did not return the video data (it may have blocked the check). Try again later.' };
  const out = summarize(JSON.parse(el.textContent));
  if (!out.id) out.id = m[1];
  return out;
}

function render(d) {
  res.textContent = '';
  const q = quality(d.w || 0, d.h || 0);

  const big = el('div', 'big');
  const a = el('div'); a.append(el('div', 'q', q), el('div', 'lbl', 'Quality'));
  const b = el('div'); b.append(el('div', 'fq', d.fps ? '≈' + Math.round(d.fps) + ' FPS' : '–'), el('div', 'lbl', d.fps ? 'Frame rate' : 'Frame rate not listed'));
  big.append(a, b);
  res.appendChild(big);

  if (d.id) {
    res.appendChild(el('div', 'lbl', 'Video ID'));
    const idr = el('div', 'idrow');
    const code = el('code', null, d.id);
    const cp = el('button', 'ghost sm', 'Copy'); cp.type = 'button';
    cp.addEventListener('click', () => {
      navigator.clipboard.writeText(d.id).then(() => { cp.textContent = 'Copied'; setTimeout(() => (cp.textContent = 'Copy'), 1200); }).catch(() => {});
    });
    idr.append(code, cp);
    res.appendChild(idr);
  }

  if (d.w && d.h) res.appendChild(row('Stored resolution', d.w + '×' + d.h));
  if (d.bitrate) res.appendChild(row('Bitrate', Math.round(d.bitrate / 1000) + ' kbps' + (d.codec ? ' · ' + d.codec : '')));
  if (d.duration) res.appendChild(row('Length', mmss(d.duration)));

  res.appendChild(el('h2', null, 'Information'));
  res.appendChild(row('ID', d.id || '–'));
  res.appendChild(row('Source', 'Link'));
  res.appendChild(row('Region', d.region ? flag(d.region) : '–'));
  if (d.author) res.appendChild(row('Account', '@' + d.author));
  if (d.createTime) res.appendChild(row('Posted', new Date(d.createTime * 1000).toLocaleString()));

  let ban, state;
  if (d.state === 'public') { ban = '● No'; state = 'ok'; }
  else if (d.state === 'hidden') { ban = '○ Likely' + (d.code ? ' (not public, code ' + d.code + ')' : ' (not public)'); state = 'bad'; }
  else { ban = '– Unknown'; state = 'unk'; }
  const sb = row('Shadow ban', ban); sb.classList.add('sb', state);
  res.appendChild(sb);
  if (d.state === 'unknown' && d.reason) res.appendChild(el('p', 'cnote', d.reason));
  res.appendChild(el('p', 'cnote', 'Shadow ban is an estimate: TikTok publishes no such flag, so this checks whether the video loads for a logged-out viewer. Private videos also show as not public. Quality is the resolution TikTok stores, not what your phone plays.'));
  res.hidden = false;
}

async function check(raw) {
  const url = extractLink(raw);
  showErr('');
  res.hidden = true;
  if (!url) return showErr('Paste a TikTok video link (tiktok.com/@name/video/…).');
  input.value = url;
  const my = ++seq;
  go.disabled = true;
  load.hidden = false;
  try {
    const d = await lookup(url);
    if (my !== seq) return;
    render(d);
  } catch (e) {
    if (my === seq) showErr((e && e.message) || 'Could not check this video.');
  } finally {
    if (my === seq) { load.hidden = true; go.disabled = false; }
  }
}

go.addEventListener('click', () => check(input.value));
input.addEventListener('keydown', e => { if (e.key === 'Enter') check(input.value); });
// Pasting a link checks it right away.
input.addEventListener('paste', e => {
  const text = (e.clipboardData && e.clipboardData.getData('text')) || '';
  if (!text) return;
  e.preventDefault();
  input.value = text.trim();
  check(text);
});
$('#cPaste').addEventListener('click', async () => {
  try { const t = await navigator.clipboard.readText(); if (t) { input.value = t.trim(); check(t); } else input.focus(); }
  catch (e) { input.focus(); showErr('Your browser blocked clipboard access. Long-press the box and paste.'); }
});
