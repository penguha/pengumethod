// Pengu Method: upload a video, choose a method, apply it, download the result.
// Engines (ported from the Pengu Method extension):
//   editing-news -> OBX, bundled in ./lib, runs fully on-device
//   zilem        -> Patchbox, loaded from CompressBase at runtime (needs internet)
// Powered by CompressBase (https://compressbase.com/). Keep the credit visible.

const $ = s => document.querySelector(s);
const TAG = ' | pengu method #pengumethod |';
const REMOTE_CLIENT = 'https://compressbase.com/method-api/client.mjs';

const state = { file: null, method: 'editing-news', outUrl: null, outFile: null, abort: null, dims: null };

$('#gate-url').textContent = location.host || location.href;

/* ---------- helpers ---------- */
const isMp4 = f => f && (f.type === 'video/mp4' || /\.mp4$/i.test(f.name));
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
  if (!isMp4(file)) {
    state.file = null;
    $('#fileCard').hidden = true;
    $('#to2').disabled = true;
    return show($('#err1'), 'Only MP4 files work. Export your video as MP4 and try again.');
  }
  state.file = file;
  state.dims = await probe(file);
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

async function loadClient(method) {
  if (method === 'zilem') {
    try {
      return await import(REMOTE_CLIENT);
    } catch (e) {
      throw new Error('Could not reach CompressBase for the Pengu Method (Patchbox). Check your connection or use Editing News.');
    }
  }
  return import('./lib/client.mjs');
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
    const client = await loadClient(state.method);
    const out = await client.patchVideo(state.file, {
      postingDevice: state.method,
      assetsBaseURL: 'https://compressbase.com',
      signal,
      onStatus: s => { $('#status').textContent = s; }
    });
    signal.throwIfAborted();
    finish(out);
  } catch (err) {
    $('#working').hidden = true;
    $('#choose').hidden = false;
    if (err && err.name === 'AbortError') return;
    show($('#err2'), String((err && err.message) || err));
  } finally {
    state.abort = null;
  }
});

$('#cancel').addEventListener('click', () => state.abort && state.abort.abort());

/* ---------- step 3: download ---------- */
function finish(blob) {
  if (state.outUrl) URL.revokeObjectURL(state.outUrl);
  const base = state.file.name.replace(/\.mp4$/i, '');
  const name = `${base}-pengu.mp4`;
  state.outFile = new File([blob], name, { type: 'video/mp4', lastModified: Date.now() });
  state.outUrl = URL.createObjectURL(state.outFile);

  $('#preview').src = state.outUrl;
  $('#save').href = state.outUrl;
  $('#save').download = name;
  const res = state.dims ? ` · ${state.dims[0]}×${state.dims[1]}` : '';
  $('#doneInfo').textContent = `${name} · ${fmtSize(state.outFile.size)}${res}`;
  $('#lowRes').hidden = !(state.dims && (Math.max(...state.dims) < 1920 || Math.min(...state.dims) < 1080));

  const canShare = !!(navigator.canShare && navigator.canShare({ files: [state.outFile] }));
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
