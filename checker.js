// Pengu Checker (Tools tab): paste a TikTok link, get quality, fps, region and a visibility ("shadow ban") estimate.
// The page is loaded through the same-origin proxy /tt/ (a rewrite in vercel.json), because browsers cannot read tiktok.com directly.
// Everything here is black and white on purpose.

const sleep = ms => new Promise(r => setTimeout(r, ms));
const median = a => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
const snapFps = f => { for (const c of [24, 25, 30, 48, 50, 60, 90, 120]) if (Math.abs(f - c) / c < 0.08) return c; return Math.round(f * 10) / 10; };
function seek(v, t) {
  return new Promise(r => {
    let done = false;
    const f = () => { if (done) return; done = true; v.removeEventListener('seeked', f); r(); };
    v.addEventListener('seeked', f);
    v.currentTime = t;
    setTimeout(f, 2500);
  });
}

// Plays a video quietly and measures its frame rate from the frames the browser shows.
async function measureMotion(v, dur) {
  const out = { fps: null, dup: null, eff: null, uneven: null, jitter: null };
  const span = Math.min(3.2, Math.max(0.6, dur - 0.3));
  await seek(v, Math.max(0, Math.min(dur * 0.3, dur - span - 0.1)));
  try { await v.play(); } catch (e) { return out; }

  if (!('requestVideoFrameCallback' in v)) {
    // Older browsers: count decoded frames over wall time.
    const q = () => (v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : null);
    const a = q(), t0 = performance.now();
    await sleep(span * 800);
    const b = q();
    v.pause();
    if (a != null && b != null && b > a) out.fps = snapFps((b - a) / ((performance.now() - t0) / 1000));
    out.eff = out.fps;
    return out;
  }

  const sm = document.createElement('canvas');
  sm.width = 64; sm.height = 36;
  const sc = sm.getContext('2d', { willReadFrequently: true });
  const N = 64 * 36;
  let prev = null, lastT = null, lastPF = null, stop = false, tainted = false;
  const ints = [], diffs = [];
  const cb = (now, meta) => {
    if (stop) return;
    let g = null;
    if (!tainted) {
      // Cross-origin videos (links) block pixel reads: then we only use frame timing, no duplicate check.
      try {
        sc.drawImage(v, 0, 0, 64, 36);
        const d = sc.getImageData(0, 0, 64, 36).data;
        g = new Uint8Array(N);
        for (let i = 0, j = 0; i < N; i++, j += 4) g[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
      } catch (e) { tainted = true; g = null; }
    }
    const contiguous = lastPF != null && meta.presentedFrames - lastPF === 1;
    if (contiguous && meta.mediaTime > lastT) {
      ints.push(meta.mediaTime - lastT);
      if (g && prev) { let s = 0; for (let i = 0; i < N; i++) s += Math.abs(g[i] - prev[i]); diffs.push(s / N); }
    }
    prev = g; lastT = meta.mediaTime; lastPF = meta.presentedFrames;
    v.requestVideoFrameCallback(cb);
  };
  v.requestVideoFrameCallback(cb);
  await sleep(span * 1000);
  stop = true;
  v.pause();

  if (ints.length >= 8) {
    const mi = median(ints);
    out.fps = snapFps(1 / mi);
    out.jitter = ints.filter(i => Math.abs(i - mi) > 0.35 * mi).length / ints.length;
    const THR = 0.12, moving = diffs.filter(x => x >= THR).length;
    if (diffs.length >= 12 && moving >= diffs.length * 0.3) {
      out.dup = 1 - moving / diffs.length;
      const gaps = []; let c = 1;
      for (const x of diffs) { if (x >= THR) { gaps.push(c); c = 1; } else c++; }
      if (gaps.length >= 6) {
        const freq = {}; gaps.forEach(g => { freq[g] = (freq[g] || 0) + 1; });
        const mode = +Object.keys(freq).sort((a, b) => freq[b] - freq[a])[0];
        out.uneven = gaps.filter(g => g !== mode).length / gaps.length > 0.2 && Math.max(...gaps) > 1 ? 1 : 0;
      }
    }
    out.eff = out.dup != null ? out.fps * (1 - out.dup) : out.fps;
  }
  return out;
}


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
      duration: v.duration || null, w, h, bitrate, codec: v.codecType || null, fps: findFps(v),
      play: v.playAddr || v.downloadAddr || (v.bitrateInfo && v.bitrateInfo[0] && v.bitrateInfo[0].PlayAddr && v.bitrateInfo[0].PlayAddr.UrlList && v.bitrateInfo[0].PlayAddr.UrlList[0]) || null,
      cover: v.originCover || v.cover || v.dynamicCover || null
    };
  }
  return { state: 'hidden', code: d.statusCode };
}

const BAD_NET = 'Could not reach the checker. Check your connection and try again.';
const isNetErr = e => e && (e.name === 'TypeError' || /load failed|failed to fetch|networkerror/i.test(String(e.message)));

// Main route: the middleware (middleware.js) resolves short links and reads the video data server-side.
async function viaApi(url) {
  const r = await fetch('/tt/lookup?url=' + encodeURIComponent(url), { credentials: 'omit', cache: 'no-store' });
  let j;
  try { j = await r.json(); } catch (e) { return null; } // middleware not active: fall back below
  if (j.error) throw new Error(j.error);
  if (j.status === 404) return { state: 'hidden', code: 404, id: j.id };
  if (j.unknown || !j.data) return { state: 'unknown', id: j.id, reason: 'TikTok did not return the video data (it may have blocked the check). Try again later.' };
  const out = summarize(j.data);
  if (!out.id) out.id = j.id;
  return out;
}

// Short links (vt./vm.tiktok.com, tiktok.com/t/...): TikTok's oEmbed endpoint accepts them and returns the video ID + author.
async function expandShort(url) {
  const r = await fetch('/tt/oembed?url=' + encodeURIComponent(url), { credentials: 'omit', cache: 'no-store' });
  if (!r.ok) throw new Error('Could not open this short link. Copy the full link from TikTok and try again.');
  const j = await r.json();
  const id = (String(j.html || '').match(/data-video-id="(\d+)"/) || [])[1];
  const user = (j.author_unique_id || String(j.author_url || '').split('/').pop() || '').replace(/^@/, '');
  if (!id) throw new Error('This link does not point to a TikTok video.');
  return new URL('https://www.tiktok.com/@' + (user || 'tiktok') + '/video/' + id);
}

// Old route: read the page through the /tt/ rewrite (full links only).
async function viaRewrite(u, id) {
  const r = await fetch('/tt' + u.pathname, { credentials: 'omit' });
  if (r.status === 404) return { state: 'hidden', code: 404, id };
  const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
  const el = doc.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
  if (!el) return { state: 'unknown', id, reason: 'TikTok did not return the video data (it may have blocked the check). Try again later.' };
  const out = summarize(JSON.parse(el.textContent));
  if (!out.id) out.id = id;
  return out;
}

async function lookup(url) {
  let u = new URL(url);
  let m = u.pathname.match(/\/(?:video|photo)\/(\d+)/);
  try {
    const viaMw = await viaApi(url).catch(e => { if (isNetErr(e)) return null; throw e; });
    if (viaMw) return viaMw;
    if (!m) { u = await expandShort(url); m = u.pathname.match(/\/(?:video|photo)\/(\d+)/); }
    return await viaRewrite(u, m[1]);
  } catch (e) {
    throw isNetErr(e) ? new Error(BAD_NET) : e;
  }
}

// Plays the video in a hidden player and measures the real frame rate from the frames the browser shows.
async function liveFps(src) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  v.setAttribute('playsinline', '');
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none';
  document.body.appendChild(v);
  try {
    await new Promise((ok, no) => {
      const t = setTimeout(() => no(new Error('timeout')), 12000);
      v.onloadedmetadata = () => { clearTimeout(t); ok(); };
      v.onerror = () => { clearTimeout(t); no(new Error('blocked')); };
      v.src = src;
    });
    return await measureMotion(v, v.duration || 10);
  } finally {
    try { v.pause(); } catch (e) { /* ignore */ }
    v.removeAttribute('src'); v.load(); v.remove();
  }
}

function render(d, my) {
  res.textContent = '';
  const q = quality(d.w || 0, d.h || 0);

  // preview player (falls back to the cover picture when TikTok refuses to serve the file)
  const pv = el('div', 'pv');
  const showCover = msg => {
    pv.textContent = '';
    if (d.cover) { const im = el('img'); im.src = d.cover; im.alt = ''; im.referrerPolicy = 'no-referrer'; pv.appendChild(im); }
    pv.appendChild(el('p', 'cnote', msg));
  };
  if (d.play) {
    const pvv = el('video'); pvv.controls = true; pvv.playsInline = true; pvv.preload = 'metadata'; pvv.loop = true;
    if (d.cover) pvv.poster = d.cover;
    pvv.addEventListener('error', () => showCover('TikTok blocked the preview from playing here.'));
    pvv.src = d.play;
    pv.appendChild(pvv);
  } else showCover('No playable file was listed for this video.');
  res.appendChild(pv);

  const big = el('div', 'big');
  const a = el('div'); a.append(el('div', 'q', q), el('div', 'lbl', 'Quality'));
  const fq = el('div', 'fq', d.fps ? '≈' + Math.round(d.fps) + ' FPS' : '…'), fl = el('div', 'lbl', d.fps ? 'Frame rate (listed)' : 'Measuring in background');
  const b = el('div'); b.append(fq, fl);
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

  // background check: play the video quietly and measure the fps
  if (d.play) {
    liveFps(d.play).then(m => {
      if (my !== seq) return;
      if (m && m.fps) {
        const fake = m.dup != null && m.dup > 0.2 && m.fps >= 50;
        fq.textContent = '≈' + Math.round(fake ? m.eff : m.fps) + ' FPS';
        fl.textContent = fake ? 'Fake ' + Math.round(m.fps) + ' (duplicate frames)' : 'Frame rate (measured)';
      } else { fq.textContent = d.fps ? '≈' + Math.round(d.fps) + ' FPS' : '–'; fl.textContent = d.fps ? 'Frame rate (listed)' : 'Could not measure'; }
    }).catch(() => {
      if (my !== seq) return;
      fq.textContent = d.fps ? '≈' + Math.round(d.fps) + ' FPS' : '–';
      fl.textContent = d.fps ? 'Frame rate (listed)' : 'Preview blocked, not measured';
    });
  } else if (!d.fps) { fq.textContent = '–'; fl.textContent = 'Not available'; }
}

async function check(raw) {
  const url = extractLink(raw);
  showErr('');
  res.hidden = true;
  if (!url) return showErr('Paste a TikTok video link (tiktok.com or vt.tiktok.com).');
  input.value = url;
  const my = ++seq;
  go.disabled = true;
  load.hidden = false;
  try {
    const d = await lookup(url);
    if (my !== seq) return;
    render(d, my);
  } catch (e) {
    if (my === seq) showErr(isNetErr(e) ? BAD_NET : (e && e.message) || 'Could not check this video.');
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
