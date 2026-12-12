// Tools tab (phones + PC): Quality Enhancer and FPS Enhancer.
// 1) scan the video for problems  2) build a fix plan  3) re-render it on-device (WebGL) and re-record it.
// Nothing is uploaded. Rendering runs in real time, so it takes as long as the video.

import { enhancePlan } from './toolplan.js';

const $ = s => document.querySelector(s);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const show = (el, on) => { el.hidden = !on; };
const fmtSize = b => (b >= 1024 ** 3 ? (b / 1024 ** 3).toFixed(2) + ' GB' : (b / 1024 ** 2).toFixed(1) + ' MB');
const median = a => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
const snapFps = f => { for (const c of [24, 25, 30, 48, 50, 60, 90, 120]) if (Math.abs(f - c) / c < 0.08) return c; return Math.round(f * 10) / 10; };
const abortErr = () => { const e = new Error('Aborted'); e.name = 'AbortError'; return e; };

const T = { tool: 'enhance', opts: { res: 'auto', fps: 'auto' }, file: null, meta: null, abort: null, outUrl: null, outFile: null, busy: false };

/* ---------------------------------------------------------------- video helpers */

function openVideo(file, muted) {
  return new Promise((res, rej) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    v.muted = muted;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.preload = 'auto';
    v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none';
    document.body.appendChild(v);
    const close = () => { try { v.pause(); } catch (e) { /* ignore */ } v.removeAttribute('src'); v.load(); v.remove(); URL.revokeObjectURL(url); };
    const timer = setTimeout(() => { close(); rej(new Error('The video took too long to load.')); }, 15000);
    v.onloadedmetadata = () => { clearTimeout(timer); res({ v, close }); };
    v.onerror = () => { clearTimeout(timer); close(); rej(new Error('Your browser cannot read this video. Use an MP4 (H.264) or MOV.')); };
    v.src = url;
  });
}

function seek(v, t) {
  return new Promise(r => {
    let done = false;
    const f = () => { if (done) return; done = true; v.removeEventListener('seeked', f); r(); };
    v.addEventListener('seeked', f);
    v.currentTime = t;
    setTimeout(f, 2500);
  });
}

/* ---------------------------------------------------------------- scan */

function frameStats(v, c, ctx) {
  const vw = v.videoWidth, vh = v.videoHeight;
  const cw = Math.min(vw, 640) & ~7, ch = Math.min(vh, 360) & ~7;
  const sx = ((vw - cw) >> 1) & ~7, sy = ((vh - ch) >> 1) & ~7;
  c.width = cw; c.height = ch;
  ctx.drawImage(v, sx, sy, cw, ch, 0, 0, cw, ch);
  const d = ctx.getImageData(0, 0, cw, ch).data;
  const n = cw * ch, L = new Float32Array(n);
  let sum = 0, sq = 0, sat = 0, hi = 0, lo = 0;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = d[j], g = d[j + 1], b = d[j + 2];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    L[i] = y; sum += y; sq += y * y;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx) sat += (mx - mn) / mx;
    if (y > 250) hi++; else if (y < 5) lo++;
  }
  const mean = sum / n;
  let ls = 0, lss = 0, ln = 0;
  for (let y = 1; y < ch - 1; y++) for (let x = 1; x < cw - 1; x++) {
    const i = y * cw + x, lap = 4 * L[i] - L[i - 1] - L[i + 1] - L[i - cw] - L[i + cw];
    ls += lap; lss += lap * lap; ln++;
  }
  const sharp = Math.sqrt(Math.max(0, lss / ln - (ls / ln) ** 2));
  let bS = 0, bN = 0, oS = 0, oN = 0;
  for (let y = 0; y < ch; y += 2) for (let x = 1; x < cw; x++) {
    const g = Math.abs(L[y * cw + x] - L[y * cw + x - 1]);
    if ((x & 7) === 0) { bS += g; bN++; } else { oS += g; oN++; }
  }
  const block = (bS / bN) / Math.max(oS / oN, 0.01);
  return { luma: mean, contrast: Math.sqrt(Math.max(0, sq / n - mean * mean)), sat: sat / n, hi: hi / n, lo: lo / n, sharp, block };
}

export async function measureMotion(v, dur) {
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

async function analyze(file, say) {
  const { v, close } = await openVideo(file, true);
  try {
    const m = { w: v.videoWidth, h: v.videoHeight, dur: v.duration, size: file.size };
    if (!m.w || !m.h || !isFinite(m.dur) || m.dur <= 0) throw new Error('Could not read this video.');
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const pts = [0.1, 0.3, 0.5, 0.7, 0.9], S = [];
    for (let i = 0; i < pts.length; i++) {
      say(`Checking picture quality… ${i + 1}/${pts.length}`);
      await seek(v, m.dur * pts[i]);
      S.push(frameStats(v, c, ctx));
    }
    for (const k of ['luma', 'contrast', 'sat', 'sharp', 'block']) m[k] = median(S.map(s => s[k]));
    say('Measuring frame rate…');
    Object.assign(m, await measureMotion(v, m.dur));
    return m;
  } finally { close(); }
}

/* ---------------------------------------------------------------- WebGL */

const VS = 'attribute vec2 a_pos;varying vec2 v_uv;void main(){v_uv=vec2(a_pos.x*.5+.5,.5-a_pos.y*.5);gl_Position=vec4(a_pos,0.,1.);}';
const PRE = '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n';

// One pass does everything: motion-adaptive blend of two real frames (for extra fps), light denoise on flat areas,
// contrast-adaptive sharpen (CAS style), then gamma / contrast / saturation. With u_t = 1 it is a plain quality pass.
const FS_ENH = PRE + `
uniform sampler2D u_a,u_b; uniform vec2 u_px; uniform float u_t,u_sharp,u_dn,u_gamma,u_con,u_sat;
varying vec2 v_uv;
float T;
vec3 P(float x,float y){
  vec2 uv=v_uv+vec2(x,y)*u_px;
  return mix(texture2D(u_a,uv).rgb,texture2D(u_b,uv).rgb,T);
}
void main(){
  vec3 a0=texture2D(u_a,v_uv).rgb, b0=texture2D(u_b,v_uv).rgb;
  float still=1.-smoothstep(.22,.6,length(a0-b0));
  T=mix(step(.5,u_t),u_t,still);
  vec3 c=mix(a0,b0,T),n=P(0.,-1.),s=P(0.,1.),w=P(-1.,0.),e=P(1.,0.);
  vec3 avg=(c*2.+n+s+w+e)/6.;
  float d=length(c-avg);
  vec3 base=mix(c,avg,u_dn*(1.-smoothstep(.015,.1,d)));
  vec3 mn=min(min(min(n,s),min(w,e)),c), mx=max(max(max(n,s),max(w,e)),c);
  vec3 amp=sqrt(clamp(min(mn,1.-mx)/max(mx,vec3(.0001)),0.,1.));
  vec3 wt=amp*(-1./mix(8.,5.,u_sharp));
  vec3 o=(base+(n+s+w+e)*wt)/(1.+4.*wt);
  o=pow(clamp(o,.0001,1.),vec3(1./u_gamma));
  o=(o-.5)*u_con+.5;
  float l=dot(o,vec3(.2126,.7152,.0722));
  o=mix(vec3(l),o,u_sat);
  gl_FragColor=vec4(clamp(o,0.,1.),1.);
}`;

function makeGL(canvas, fs) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true }) ||
             canvas.getContext('experimental-webgl');
  if (!gl) throw new Error('WebGL is not available in this browser.');
  const sh = (type, src) => {
    const o = gl.createShader(type);
    gl.shaderSource(o, src); gl.compileShader(o);
    if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error('Graphics error: ' + gl.getShaderInfoLog(o));
    return o;
  };
  const p = gl.createProgram();
  gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Graphics error: ' + gl.getProgramInfoLog(p));
  gl.useProgram(p);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(p, 'a_pos');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, canvas.width, canvas.height);
  const U = n => gl.getUniformLocation(p, n);
  const tex = () => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  };
  const upload = (t, unit, video) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
  };
  return { gl, U, tex, upload };
}

/* ---------------------------------------------------------------- enhance (render + record) */

// Screen refresh rate, from a few animation frames.
function measureRefresh() {
  return new Promise(res => {
    const a = [];
    let last = 0;
    const f = ts => {
      if (last) a.push(ts - last);
      last = ts;
      if (a.length < 12) requestAnimationFrame(f);
      else { const m = median(a); res(m > 0 ? Math.round(1000 / m / 10) * 10 : 60); }
    };
    requestAnimationFrame(f);
    setTimeout(() => res(60), 800);
  });
}

function pickMime() {
  if (!window.MediaRecorder) return '';
  const list = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4',
    'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return list.find(t => MediaRecorder.isTypeSupported(t)) || '';
}

async function enhance(file, m, plan, { signal, onStatus, onProgress }) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
    throw new Error('This browser cannot record video. Use a current Chrome, Edge, Safari or Firefox.');
  }
  const { v, close } = await openVideo(file, false);
  const cleanup = [close];
  let wake = null, actx = null, rec = null, raf = 0, timer = 0, stopped = false;
  try {
    if (navigator.wakeLock) { try { wake = await navigator.wakeLock.request('screen'); } catch (e) { /* optional */ } }

    const canvas = document.createElement('canvas');
    canvas.width = plan.W; canvas.height = plan.H;
    const g = makeGL(canvas, FS_ENH), { gl } = g;
    if (gl.drawingBufferWidth < plan.W || gl.drawingBufferHeight < plan.H) {
      throw new Error(`This device cannot render ${plan.W}×${plan.H}. Pick a lower resolution.`);
    }
    const texs = [g.tex(), g.tex()];
    const k = Math.min(2, Math.max(1, plan.up || 1));
    gl.uniform1i(g.U('u_a'), 0);
    gl.uniform1i(g.U('u_b'), 1);
    gl.uniform2f(g.U('u_px'), k / plan.W, k / plan.H);
    gl.uniform1f(g.U('u_sharp'), plan.sharp);
    gl.uniform1f(g.U('u_dn'), plan.denoise);
    gl.uniform1f(g.U('u_gamma'), plan.gamma);
    gl.uniform1f(g.U('u_con'), plan.contrast);
    gl.uniform1f(g.U('u_sat'), plan.sat);
    const uT = g.U('u_t');
    const F = plan.fps;

    // ----- capture stream: one captured frame per draw when the browser allows it
    let stream = canvas.captureStream(0), track = stream.getVideoTracks()[0];
    const manual = !!(track && typeof track.requestFrame === 'function');
    if (!manual) stream = canvas.captureStream(F);

    let cur = 0, prev = 1, have = false, curWall = 0, interval = 33, curMedia = 0, lastUniq = 0, prevSmall = null, drawn = 0, t0 = 0;
    const draw = t => {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texs[prev]);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texs[cur]);
      gl.uniform1f(uT, t);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (manual) track.requestFrame();
      drawn++;
    };

    const sm = document.createElement('canvas');
    sm.width = 64; sm.height = 36;
    const sc = sm.getContext('2d', { willReadFrequently: true });
    const N = 64 * 36;
    const onFrame = (now, meta) => {
      if (!plan.interp) {                      // same fps: every source frame is drawn once
        g.upload(texs[cur], cur, v); prev = cur; have = true; draw(1);
        return;
      }
      // fps boost: only genuinely new source frames count; copies of the same frame are ignored
      sc.drawImage(v, 0, 0, 64, 36);
      const d = sc.getImageData(0, 0, 64, 36).data, gray = new Uint8Array(N);
      for (let i = 0, j = 0; i < N; i++, j += 4) gray[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
      let diff = 99;
      if (prevSmall) { let s = 0; for (let i = 0; i < N; i++) s += Math.abs(gray[i] - prevSmall[i]); diff = s / N; }
      const t = (meta && meta.expectedDisplayTime) || performance.now();
      if (diff < 0.12 && have && t - lastUniq < 200) return;
      prevSmall = gray; lastUniq = t;
      const media = meta && meta.mediaTime != null ? meta.mediaTime : v.currentTime;
      if (!have) {
        g.upload(texs[0], 0, v); g.upload(texs[1], 1, v);
        have = true; interval = 33;
      } else {
        interval = Math.max(8, Math.min(250, (media - curMedia) * 1000));
        prev = cur; cur = 1 - cur;
        g.upload(texs[cur], cur, v);
      }
      curMedia = media; curWall = t;
    };

    // ----- audio + recorder
    let dest = null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      actx = new AC();
      await actx.resume();
      const src = actx.createMediaElementSource(v);
      dest = actx.createMediaStreamDestination();
      src.connect(dest); // not connected to speakers: processing is silent
    } catch (e) { dest = null; }
    if (dest) dest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
    const mime = pickMime();
    const opts = { videoBitsPerSecond: Math.round(plan.bps) };
    if (mime) opts.mimeType = mime;
    if (dest) opts.audioBitsPerSecond = 192000;
    rec = new MediaRecorder(stream, opts);
    const chunks = [];
    let recErr = null;
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onerror = e => { recErr = (e && e.error && e.error.message) || 'The recorder failed. Try a lower resolution or fps.'; v.dispatchEvent(new Event('ended')); };

    const vis = () => {
      if (document.hidden) { v.pause(); if (rec.state === 'recording') rec.pause(); onStatus('Paused. Come back to this tab to continue.'); }
      else { if (rec.state === 'paused') rec.resume(); v.play().catch(() => {}); }
    };
    document.addEventListener('visibilitychange', vis);
    cleanup.push(() => document.removeEventListener('visibilitychange', vis));

    // ----- go
    await seek(v, 0);
    v.volume = 1;
    await v.play();
    rec.start(1000);
    t0 = performance.now();
    onStatus('Enhancing…');

    if (plan.interp) {
      const period = 1000 / F;
      const alpha = now => Math.min(1, Math.max(0, (now - curWall) / interval));
      const hz = await measureRefresh();
      if (F <= hz * 1.03) {
        // vsync-locked pacing: even spacing, no timer jitter (this is what keeps it smooth)
        let next = 0;
        const tick = ts => {
          if (stopped) return;
          raf = requestAnimationFrame(tick);
          if (!next) next = ts;
          if (ts + 1 >= next) {
            if (have) draw(alpha(performance.now()));
            next += period;
            if (next < ts - period * 2) next = ts + period;
          }
        };
        raf = requestAnimationFrame(tick);
      } else {
        // above the screen refresh rate (e.g. 120 on a 60 Hz screen): self-correcting timer
        let next = performance.now();
        const step = () => {
          if (stopped) return;
          const now = performance.now();
          if (have) draw(alpha(now));
          next += period;
          if (next < now - period * 3) next = now;
          timer = setTimeout(step, Math.max(0, next - performance.now()));
        };
        step();
      }
    }
    if ('requestVideoFrameCallback' in v) {
      const loop = (now, meta) => { onFrame(now, meta); if (!v.ended && !stopped) v.requestVideoFrameCallback(loop); };
      v.requestVideoFrameCallback(loop);
    } else {
      const loop = ts => { onFrame(ts, null); if (!stopped) raf = requestAnimationFrame(loop); };
      raf = requestAnimationFrame(loop);
    }
    const prog = setInterval(() => onProgress(Math.min(1, v.currentTime / v.duration)), 250);
    cleanup.push(() => clearInterval(prog));

    await new Promise(res => {
      v.addEventListener('ended', res, { once: true });
      signal.addEventListener('abort', res, { once: true });
    });
    if (signal.aborted) throw abortErr();
    if (recErr) throw new Error(recErr);

    onProgress(1);
    onStatus('Finishing…');
    const secs = (performance.now() - t0) / 1000;
    if (have) draw(1);
    await sleep(350);
    const done = new Promise(r => { rec.onstop = r; });
    rec.stop();
    await done;
    const type = (rec.mimeType || mime || 'video/webm').split(';')[0];
    return { blob: new Blob(chunks, { type }), type, noAudio: !dest, achieved: plan.interp ? drawn / Math.max(secs, 0.1) : null };
  } finally {
    stopped = true;
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    try { if (rec && rec.state !== 'inactive') rec.stop(); } catch (e) { /* ignore */ }
    cleanup.forEach(f => { try { f(); } catch (e) { /* ignore */ } });
    if (actx) { try { actx.close(); } catch (e) { /* ignore */ } }
    if (wake) { try { wake.release(); } catch (e) { /* ignore */ } }
  }
}

/* ---------------------------------------------------------------- UI */

const ui = {
  pick: $('#tPick'), drop: $('#tDrop'), card: $('#tCard'), scan: $('#tScan'), report: $('#tReport'),
  err: $('#tErr'), run: $('#tRun'), work: $('#tWork'), done: $('#tDone'), sub: $('#tSub')
};
const SUB = {
  enhance: 'Scans for blur, low resolution, choppy fps and bad light, then fixes them. Upscale up to 4K and 120 fps.',
  checker: 'Paste a TikTok link and it checks the video: quality, fps, region and visibility.'
};

function setState(s) {
  T.state = s;
  show(ui.pick, s !== 'work' && s !== 'done');
  show(ui.drop, s === 'pick');
  show(ui.card, s === 'scan' || s === 'report');
  show(ui.scan, s === 'scan');
  show(ui.report, s === 'report');
  show(ui.run, s === 'report');
  show(ui.work, s === 'work');
  show(ui.done, s === 'done');
  show(ui.sub, s !== 'work');
}
const showErr = msg => { ui.err.textContent = msg || ''; ui.err.hidden = !msg; };

function renderFinds(ul, finds, withFix) {
  ul.textContent = '';
  for (const f of finds) {
    const li = document.createElement('li');
    li.className = 'f ' + f.level;
    const dot = document.createElement('i');
    const box = document.createElement('div');
    const b = document.createElement('b'); b.textContent = f.title;
    box.appendChild(b);
    if (f.detail) { const s = document.createElement('small'); s.textContent = f.detail; box.appendChild(s); }
    if (withFix && f.fix) { const s = document.createElement('small'); s.className = 'fx'; s.textContent = 'Fix: ' + f.fix; box.appendChild(s); }
    li.append(dot, box);
    ul.appendChild(li);
  }
}

function build() { return enhancePlan(T.meta, T.opts); }

function showReport() {
  const { finds, plan } = build();
  renderFinds($('#tFinds'), finds, true);
  ui.run.textContent = plan.problems ? 'Enhance' : 'Enhance anyway';
  $('#tRun').classList.toggle('alt', !plan.problems);
  showOut();
  setState('report');
}

function showOut() {
  const { plan } = build();
  const lbl = plan.H >= 2160 || plan.W >= 2160 ? '4K' : Math.min(plan.W, plan.H) + 'p';
  $('#tOut').textContent = `Output: ${plan.W}×${plan.H} (${lbl}) · ${plan.fps} fps` + (plan.interp ? ' · frames generated' : '');
  const w = $('#tHeavy');
  w.hidden = !plan.heavy;
  w.textContent = 'Heavy setting. It renders in real time, so it works best on a PC with a good graphics card. Phones may fall short of the fps you pick, and the result tells you what was reached.';
}

function syncSeg() {
  for (const [id, key] of [['#tResSeg', 'res'], ['#tFpsSeg', 'fps']]) {
    document.querySelectorAll(id + ' button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v) === String(T.opts[key])));
  }
}
for (const [id, key] of [['#tResSeg', 'res'], ['#tFpsSeg', 'fps']]) {
  document.querySelectorAll(id + ' button').forEach(b => b.addEventListener('click', () => {
    if (T.busy || !T.meta) return;
    T.opts[key] = b.dataset.v === 'auto' ? 'auto' : +b.dataset.v;
    syncSeg();
    showOut();
  }));
}

function reset() {
  if (T.outUrl) URL.revokeObjectURL(T.outUrl);
  T.outUrl = T.outFile = T.file = T.meta = null;
  const p = $('#tPreview'); p.pause(); p.removeAttribute('src'); p.load();
  $('#tFile').value = '';
  T.opts = { res: 'auto', fps: 'auto' };
  syncSeg();
  showErr('');
  setState('pick');
}

document.querySelectorAll('#tPick .m').forEach(b => b.addEventListener('click', () => {
  if (T.busy) return;
  T.tool = b.dataset.tool;
  $('#tools').dataset.tool = T.tool;
  $('#tChecker').hidden = T.tool !== 'checker';
  document.querySelectorAll('#tPick .m').forEach(x => x.setAttribute('aria-checked', x === b));
  ui.sub.textContent = SUB[T.tool];
  if (T.tool !== 'checker' && T.state === 'report' && T.meta) showReport();
}));

$('#tFile').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return;
  showErr('');
  if (!(/^video\//.test(f.type) || /\.(mp4|m4v|mov|webm)$/i.test(f.name))) return showErr('Choose a video file (MP4, MOV or WebM).');
  T.file = f; T.meta = null;
  $('#tName').textContent = f.name;
  $('#tInfo').textContent = fmtSize(f.size);
  setState('scan');
  T.busy = true;
  try {
    T.meta = await analyze(f, s => { $('#tScanStatus').textContent = s; });
    $('#tInfo').textContent = `${fmtSize(f.size)} · ${T.meta.w}×${T.meta.h}` + (T.meta.fps ? ` · ${Math.round(T.meta.fps)} fps` : '');
    showReport();
  } catch (err) {
    console.error(err);
    reset();
    showErr((err && err.message) || 'Could not scan this video.');
  } finally { T.busy = false; }
});

$('#tChange').addEventListener('click', () => { if (!T.busy) reset(); });
$('#tAgain').addEventListener('click', reset);

$('#tRun').addEventListener('click', async () => {
  if (!T.file || !T.meta || T.busy) return;
  const { plan } = build();
  const meta = T.meta;
  showErr('');
  T.busy = true;
  T.abort = new AbortController();
  $('#tBar').style.width = '0%';
  $('#tStatus').textContent = 'Starting…';
  setState('work');
  try {
    const out = await enhance(T.file, meta, plan, {
      signal: T.abort.signal,
      onStatus: s => { $('#tStatus').textContent = s; },
      onProgress: p => { $('#tBar').style.width = Math.round(p * 100) + '%'; $('#tStatus').textContent = 'Enhancing… ' + Math.round(p * 100) + '%'; }
    });
    const ext = out.type === 'video/mp4' ? 'mp4' : 'webm';
    const base = T.file.name.replace(/\.[^.]+$/, '');
    const tag = (plan.H >= 2160 || plan.W >= 2160 ? '4k' : Math.min(plan.W, plan.H) + 'p') + plan.fps;
    const name = `${base}-enhanced-${tag}.${ext}`;
    if (T.outUrl) URL.revokeObjectURL(T.outUrl);
    T.outFile = new File([out.blob], name, { type: out.type, lastModified: Date.now() });
    T.outUrl = URL.createObjectURL(T.outFile);
    $('#tPreview').src = T.outUrl;
    $('#tSave').href = T.outUrl;
    $('#tSave').download = name;
    $('#tDoneInfo').textContent = `${name} · ${fmtSize(T.outFile.size)} · ${plan.W}×${plan.H} · ${plan.fps} fps`;
    renderFinds($('#tApplied'), plan.fixes.map(t => ({ level: 'ok', title: t })), false);
    const notes = [];
    if (ext === 'webm') notes.push('Your browser saved this as WebM. For an MP4, run it on an iPhone/Safari or a recent Chrome, or convert it afterward.');
    if (out.achieved && out.achieved < plan.fps * 0.85) notes.push(`Your device reached about ${Math.round(out.achieved)} fps while rendering, below the ${plan.fps} you asked for. Try 60 fps or a lower resolution for a smoother result.`);
    if (out.noAudio) notes.push('Audio could not be captured in this browser, so the result has no sound.');
    $('#tFmt').textContent = notes.join(' ');
    $('#tFmt').hidden = !notes.length;
    let can = false;
    try { can = !!(navigator.canShare && navigator.canShare({ files: [T.outFile] })); } catch (e) { /* old browser */ }
    $('#tShare').hidden = !can;
    setState('done');
  } catch (err) {
    if (!(err && err.name === 'AbortError')) { console.error(err); showErr((err && err.message) || 'Something went wrong.'); }
    setState('report');
  } finally { T.busy = false; T.abort = null; }
});

$('#tCancel').addEventListener('click', () => T.abort && T.abort.abort());
$('#tShare').addEventListener('click', async () => {
  try { await navigator.share({ files: [T.outFile], title: 'Pengu Method' }); } catch (e) { /* dismissed */ }
});

setState('pick');
