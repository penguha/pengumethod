// Pure logic for the Tools tab: turns measurements of a video into a list of problems and a fix plan.
// No DOM here, so it can be tested on its own.

const even = n => Math.max(2, Math.round(n / 2) * 2);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const pct = x => Math.round(x * 100) + '%';

export function qualityPlan(m) {
  const finds = [];
  const p = { W: m.w, H: m.h, up: 1, sharp: 0.3, denoise: 0, gamma: 1, contrast: 1, sat: 1, fixes: [] };
  const short = Math.min(m.w, m.h);
  const mbps = m.size * 8 / Math.max(m.dur, 0.1) / 1e6;
  const bpp = m.size * 8 / Math.max(m.dur, 0.1) / (m.w * m.h * Math.max(m.fps || 30, 1));

  if (short < 1080) {
    const s = Math.min(3, 1080 / short);
    p.up = s; p.W = even(m.w * s); p.H = even(m.h * s);
    p.sharp = Math.max(p.sharp, 0.6); p.denoise = Math.max(p.denoise, 0.25);
    finds.push({ level: short < 720 ? 'bad' : 'warn', title: `Low resolution (${m.w}×${m.h})`,
      detail: 'Under 1080p, it looks soft on modern screens.', fix: `Upscale to ${p.W}×${p.H} with edge-aware sharpening` });
    p.fixes.push(`Upscaled to ${p.W}×${p.H}`);
  }
  if (m.sharp != null && m.sharp < 7) {
    const bad = m.sharp < 4.5;
    p.sharp = Math.max(p.sharp, bad ? 0.9 : 0.65);
    finds.push({ level: bad ? 'bad' : 'warn', title: bad ? 'Blurry image' : 'Slightly soft image',
      detail: 'Edges are weak: fine detail and text are smeared.', fix: 'Adaptive sharpening (only where edges exist)' });
    p.fixes.push('Adaptive sharpening');
  }
  if ((m.block != null && m.block > 1.2) || bpp < 0.04) {
    p.denoise = Math.max(p.denoise, 0.65);
    finds.push({ level: bpp < 0.025 ? 'bad' : 'warn', title: 'Compression artifacts / low bitrate',
      detail: `${mbps.toFixed(1)} Mbps for this size, so blocks and mush show in motion.`, fix: 'Smooth flat blocks, keep edges, save at a higher bitrate' });
    p.fixes.push('Artifact smoothing');
  }
  if (m.luma != null && m.luma < 75) {
    p.gamma = 1 + Math.min(0.45, (100 - m.luma) / 200);
    finds.push({ level: m.luma < 55 ? 'bad' : 'warn', title: 'Too dark', detail: 'Shadows are crushed and details get lost.', fix: 'Lift midtones' });
    p.fixes.push('Brightened');
  } else if (m.luma != null && m.luma > 185) {
    p.gamma = 1 - Math.min(0.25, (m.luma - 165) / 300);
    finds.push({ level: 'warn', title: 'Too bright', detail: 'Highlights are washing out.', fix: 'Pull midtones down' });
    p.fixes.push('Brightness lowered');
  }
  if (m.contrast != null && m.contrast < 42) {
    p.contrast = 1 + Math.min(0.25, (55 - m.contrast) / 60);
    finds.push({ level: 'warn', title: 'Flat contrast', detail: 'Blacks and whites are too close together.', fix: 'Add contrast' });
    p.fixes.push('Contrast boosted');
  }
  if (m.sat != null && m.sat > 0.04 && m.sat < 0.18) {
    p.sat = 1.2;
    finds.push({ level: 'warn', title: 'Washed-out colors', detail: 'Colors look faded.', fix: 'Saturation +20%' });
    p.fixes.push('Colors restored');
  }

  const problems = finds.length;
  if (!problems) {
    finds.push({ level: 'ok', title: 'No major quality problems', detail: `${m.w}×${m.h}, ${mbps.toFixed(1)} Mbps. Sharpness, light and colors look fine.`, fix: 'Only a light sharpen will be applied' });
    p.fixes.push('Light sharpen');
  }
  p.problems = problems;
  p.fps = clamp(Math.round(m.fps || 30), 24, 60);
  p.bps = clamp(p.W * p.H * p.fps * 0.14, 8e6, 45e6);
  return { finds, plan: p };
}

export function fpsPlan(m) {
  const finds = [];
  const p = { W: m.w, H: m.h, target: 60, fixes: [], problems: 0 };
  const eff = m.eff != null ? m.eff : m.fps;

  if (m.fps == null) {
    finds.push({ level: 'warn', title: "Couldn't read exact frame timing", detail: 'Your browser did not expose frame data, so the fix runs blind.', fix: 'Re-time everything to a steady 60 fps' });
  } else {
    if (m.dup != null && m.dup > 0.2 && m.fps >= 50) {
      finds.push({ level: 'bad', title: `Fake ${Math.round(m.fps)} fps`, detail: `${pct(m.dup)} of frames are duplicates. Real motion is only about ${Math.round(eff)} fps.`, fix: 'Drop the copies and generate real in-between frames' });
    } else if (eff < 50) {
      finds.push({ level: eff < 30 ? 'bad' : 'warn', title: `Choppy: ${Math.round(eff)} fps`, detail: 'Fast motion looks steppy compared to 60 fps.', fix: 'Generate in-between frames up to 60 fps' });
    }
    if (m.uneven) {
      finds.push({ level: 'warn', title: 'Uneven frame timing (judder)', detail: 'Frames are held for different lengths, which looks like stutter.', fix: 'Re-time frames to an even 60 fps rhythm' });
    }
    if (m.jitter && m.jitter > 0.15) {
      finds.push({ level: 'warn', title: 'Variable frame rate', detail: 'Frame spacing drifts, common in screen recordings.', fix: 'Convert to constant 60 fps' });
    }
  }
  p.problems = finds.length;
  if (!finds.length) {
    finds.push({ level: 'ok', title: `Already smooth (${Math.round(eff || 60)} fps)`, detail: 'No duplicate or uneven frames found.', fix: 'It will just be re-timed to a constant 60 fps' });
  }
  p.fixes.push('Duplicate frames removed', 'In-between frames generated', 'Constant 60 fps');
  p.bps = clamp(p.W * p.H * 60 * 0.09, 6e6, 40e6);
  return { finds, plan: p };
}

// Merged Enhancer: problems from both scans + one output plan (resolution up to 4K, fps up to 120).
// opts.res: 'auto' | 1080 | 1440 | 2160 (short side)   opts.fps: 'auto' | 60 | 120
export function enhancePlan(m, opts = {}) {
  const q = qualityPlan(m), f = fpsPlan(m);
  const finds = [...q.finds, ...f.finds].filter(x => x.level !== 'ok');
  const problems = finds.length;
  if (!problems) {
    finds.push({ level: 'ok', title: 'No major problems found', detail: `${m.w}×${m.h}${m.fps ? ', ' + Math.round(m.eff || m.fps) + ' fps' : ''}. Picture and motion look fine.`, fix: 'Only a light sharpen is needed. You can still upscale or raise the fps below.' });
  }
  const p = { ...q.plan, fixes: q.plan.fixes.filter(x => !/^Upscaled|^Light sharpen/.test(x)), problems };

  // resolution
  if (opts.res && opts.res !== 'auto') {
    const s = +opts.res / Math.min(m.w, m.h);
    p.W = even(m.w * s); p.H = even(m.h * s);
  }
  p.up = p.W / m.w;
  if (p.up > 1.05) {
    p.sharp = Math.max(p.sharp, 0.6); p.denoise = Math.max(p.denoise, 0.25);
    p.fixes.unshift(`Upscaled to ${p.W}×${p.H}`);
  } else if (p.up < 0.95) p.fixes.unshift(`Downscaled to ${p.W}×${p.H}`);

  // frame rate
  const srcFps = Math.round(m.eff || m.fps || 30);
  const fpsProblems = f.finds.filter(x => x.level !== 'ok').length;
  let F;
  if (opts.fps && opts.fps !== 'auto') F = +opts.fps;
  else F = fpsProblems ? 60 : clamp(Math.round(m.fps || 30), 24, 60);
  p.fps = F;
  p.interp = F > srcFps + 1 || (fpsProblems > 0 && F >= 50);
  if (p.interp) p.fixes.push(`${F} fps: duplicate frames removed, in-between frames generated`);
  if (!p.fixes.length || (!problems && !p.interp && p.up <= 1.05)) p.fixes.push('Light sharpen');

  p.bps = clamp(p.W * p.H * F * 0.12, 8e6, 80e6);
  p.heavy = p.W * p.H * F > 1920 * 1080 * 60 * 1.01;
  return { finds, plan: p };
}
