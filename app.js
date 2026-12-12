// Pengu Method: upload a video, choose a method, apply it, download the result.
// Engines (ported from the Pengu Method extension):
//   editing-news -> OBX, bundled in ./lib, runs fully on-device
//   zilem        -> Patchbox, loaded from CompressBase at runtime (needs internet)
// Categories: Upload Method (phones only) and Tools (phones + PC, see tools.js).
// Powered by CompressBase (https://compressbase.com/). Keep the credit visible.

import './compat.js';
import './tools.js?v=5';
import './checker.js?v=5';

const $ = s => document.querySelector(s);
const TAG = ' | pengu method #pengumethod |';
const REMOTE_ORIGIN = 'https://compressbase.com';
// Same-origin proxy (vercel.json rewrite) first, so the browser never hits a CORS wall; direct URL as backup.
const REMOTE_CLIENTS = [
  { url: new URL('cb/method-api/client.mjs', location.href).href, base: new URL('cb/', location.href).href },
  { url: REMOTE_ORIGIN + '/method-api/client.mjs', base: REMOTE_ORIGIN }
];

const state = { file: null, method: 'editing-news', outUrl: null, outFile: null, abort: null, dims: null };

/* ---------- helpers ---------- */
const isVideo = f => f && (/^video\/(mp4|quicktime|x-m4v)$/.test(f.type) || /\.(mp4|m4v|mov)$/i.test(f.name));
const fmtSize = b => (b >= 1024 ** 3 ? (b / 1024 ** 3).toFixed(2) + ' GB' : (b / 1024 ** 2).toFixed(1) + ' MB');
const show = (el, msg) => { el.textContent = msg || ''; el.hidden = !msg; };

function go(step) {
  $('#app').dataset.step = step;
  $('#count').textContent = step + ' / 3';
  for (let i = 1; i <= 3; i++) $('#s' + i).hidden = i !== step;
  document.querySelectorAll('.steps li').forEach(li => {
    const n = +li.dataset.s;
    li.classList.toggle('on', n === step);
    li.classList.toggle('done', n < step);
  });
  window.scrollTo({ top: 0 });
}

// Read the declared size from video metadata (does not upload or decode the whole file).
const probe = file => new Promise(res => {
  const v = document.createElement('video'), u = URL.createObjectURL(file);
  const end = r => { URL.revokeObjectURL(u); v.removeAttribute('src'); res(r); };
  v.preload = 'metadata';
  v.muted = true;
  v.onloadedmetadata = () => end([v.videoWidth, v.videoHeight]);
  v.onerror = () => end(null);
  setTimeout(() => end(null), 4000);
  v.src = u;
});

/* ---------- step 1: video ---------- */
async function pick(file) {
  show($('#err1'), '');
  show($('#warn'), '');
  if (!file) return;
  if (!isVideo(file)) {
    state.file = null;
    $('#fileCard').hidden = true;
    $('#to2').disabled = true;
    return show($('#err1'), 'Only MP4 videos work. Export your video as MP4 and try again.');
  }
  state.file = file;
  try { state.dims = await probe(file); } catch { state.dims = null; }
  const res = state.dims ? ` · ${state.dims[0]}×${state.dims[1]}` : '';
  $('#fName').textContent = file.name;
  $('#fInfo').textContent = fmtSize(file.size) + res;
  $('#fileCard').hidden = false;
  $('#drop').hidden = true;
  $('#to2').disabled = false;
  if (state.dims && Math.min(...state.dims) > 1080) {
    show($('#warn'), 'This file is above 1080p. Downscale it to 1080p first for the best result.');
  } else if (state.dims && (Math.max(...state.dims) < 1920 || Math.min(...state.dims) < 1080)) {
    show($('#warn'), 'Under 1080p. The method keeps your resolution, it does not upscale.');
  }
}

$('#file').addEventListener('change', e => pick(e.target.files[0]));
$('#change').addEventListener('click', () => {
  state.file = null;
  $('#file').value = '';
  $('#fileCard').hidden = true;
  $('#drop').hidden = false;
  $('#to2').disabled = true;
  show($('#warn'), '');
});
$('#to2').addEventListener('click', () => {
  show($('#err2'), '');
  go(2);
});

/* ---------- step 2: method ---------- */
document.querySelectorAll('.m').forEach(b =>
  b.addEventListener('click', () => {
    state.method = b.dataset.m;
    document.querySelectorAll('.m').forEach(x => x.setAttribute('aria-checked', x === b));
  })
);
$('#back').addEventListener('click', () => go(1));

let remote = null;
async function loadClient(method) {
  if (method !== 'zilem') return { mod: await import('./client.js'), base: location.origin };
  if (remote) return remote;
  const fails = [];
  for (const c of REMOTE_CLIENTS) {
    try {
      const mod = await import(c.url);
      if (typeof mod.patchVideo !== 'function') throw new Error('patchVideo missing');
      return (remote = { mod, base: c.base });
    } catch (e) {
      fails.push((e && e.message) || String(e));
    }
  }
  throw new Error('Could not load the Pengu Method (Patchbox) from CompressBase (' + fails[0] + '). Check your connection, or use Editing News.');
}

// Turn engine errors into something readable.
function friendly(err, method) {
  const m = String((err && err.message) || err);
  if (/^Could not load/.test(m)) return m;
  if (/Requires video and audio/i.test(m)) return 'This video has no audio track. Editing News needs a video with sound.';
  if (/AAC|audio/i.test(m) && method === 'editing-news') return 'Editing News needs normal AAC audio (the default for phone cameras and exports). Re-export the video as MP4 (H.264 + AAC) and try again.';
  if (/Fragmented|fragmented|Expected conventional MP4|non-fragmented/i.test(m)) return 'This MP4 is fragmented / streaming-style. Re-export it as a standard MP4 and try again.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Network error while contacting CompressBase. Check your connection and try again.';
  return m;
}

$('#apply').addEventListener('click', async () => {
  if (!state.file) return go(1);
  show($('#err2'), '');
  $('#choose').hidden = true;
  $('#working').hidden = false;
  $('#status').textContent = 'Loading method…';
  state.abort = new AbortController();
  const { signal } = state.abort;

  try {
    const { mod, base } = await loadClient(state.method);
    const out = await mod.patchVideo(state.file, {
      postingDevice: state.method,
      assetsBaseURL: base,
      signal,
      onStatus: s => { $('#status').textContent = s; }
    });
    if (signal.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    finish(out);
  } catch (err) {
    $('#working').hidden = true;
    $('#choose').hidden = false;
    if (err && err.name === 'AbortError') return;
    console.error(err);
    show($('#err2'), friendly(err, state.method));
  } finally {
    state.abort = null;
  }
});

$('#cancel').addEventListener('click', () => state.abort && state.abort.abort());

/* ---------- step 3: download ---------- */
function finish(blob) {
  if (state.outUrl) URL.revokeObjectURL(state.outUrl);
  const base = state.file.name.replace(/\.(mp4|m4v|mov)$/i, '');
  const name = `${base}-pengu.mp4`;
  state.outFile = new File([blob], name, { type: 'video/mp4', lastModified: Date.now() });
  state.outUrl = URL.createObjectURL(state.outFile);

  $('#preview').src = state.outUrl;
  $('#save').href = state.outUrl;
  $('#save').download = name;
  const res = state.dims ? ` · ${state.dims[0]}×${state.dims[1]}` : '';
  $('#doneInfo').textContent = `${name} · ${fmtSize(state.outFile.size)}${res}`;
  $('#lowRes').hidden = !(state.dims && (Math.max(...state.dims) < 1920 || Math.min(...state.dims) < 1080));

  let canShare = false;
  try { canShare = !!(navigator.canShare && navigator.canShare({ files: [state.outFile] })); } catch { /* old browser */ }
  $('#share').hidden = !canShare;

  $('#working').hidden = true;
  $('#choose').hidden = false;
  go(3);
}

$('#share').addEventListener('click', async () => {
  try { await navigator.share({ files: [state.outFile], title: 'Pengu Method' }); }
  catch (e) { /* share sheet dismissed */ }
});

$('#copyTag').addEventListener('click', async () => {
  const b = $('#copyTag');
  try {
    await navigator.clipboard.writeText(TAG.trim());
    b.textContent = 'Copied ✓';
  } catch {
    b.textContent = TAG.trim();
  }
  setTimeout(() => (b.textContent = 'Copy caption tag'), 1800);
});

$('#again').addEventListener('click', () => {
  if (state.outUrl) URL.revokeObjectURL(state.outUrl);
  state.outUrl = state.outFile = state.file = state.dims = null;
  const p = $('#preview'); p.pause(); p.removeAttribute('src'); p.load();
  $('#file').value = '';
  $('#fileCard').hidden = true;
  $('#drop').hidden = false;
  $('#to2').disabled = true;
  show($('#warn'), '');
  show($('#err1'), '');
  go(1);
});

/* ---------- categories: Upload Method (mobile only) / Tools (mobile + PC) ---------- */
const DESKTOP = document.documentElement.hasAttribute('data-desktop');

function setView(v, push) {
  $('#app').dataset.view = v;
  document.querySelectorAll('.tab').forEach(t => t.setAttribute('aria-selected', t.dataset.v === v));
  $('#view-upload').hidden = v !== 'upload';
  $('#view-tools').hidden = v !== 'tools';
  if (push) { try { history.replaceState(null, '', v === 'tools' ? '#tools' : location.pathname + location.search); } catch { /* ignore */ } }
  window.scrollTo({ top: 0 });
}
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => setView(t.dataset.v, true)));
$('#lockTools').addEventListener('click', () => setView('tools', true));
// PCs open on Tools; phones open on Upload Method (or Tools when the link ends in #tools).
setView(location.hash === '#tools' || DESKTOP ? 'tools' : 'upload', false);
