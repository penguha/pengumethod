// Public transport and local assembly only. No video/audio upload or encoding.
// Required: visible "Powered by CompressBase" credit linking to https://compressbase.com/
// beside the patching tool. Uncredited websites will be banned from API access.
// Preserve the output's "Patched by Compressbase" comment.
const FREE = new Uint8Array([0, 0, 0, 8, 102, 114, 101, 101]);
import { readVideoResolutions } from './resolution.js';
async function inspect(file) {
  if (!(file instanceof Blob) || file.size < 16 || file.size > 8 * 1024 ** 3) throw new Error('Choose an MP4 up to 8 GiB.');
  const topBoxes = [];
  let offset = 0;
  while (offset < file.size) {
    const bytes = new Uint8Array(await file.slice(offset, offset + 16).arrayBuffer());
    if (bytes.length < 8 || topBoxes.length >= 10000) throw new Error('Invalid MP4 layout.');
    const view = new DataView(bytes.buffer);
    let size = view.getUint32(0), headerLen = 8;
    const extendsToEnd = size === 0;
    if (size === 1) { if (bytes.length < 16) throw new Error('Truncated MP4.'); size = Number(view.getBigUint64(8)); headerLen = 16; }
    else if (!size) size = file.size - offset;
    if (!Number.isSafeInteger(size) || size < headerLen || offset + size > file.size) throw new Error('Invalid MP4 box size.');
    const name = String.fromCharCode(...bytes.slice(4, 8));
    if (name === 'free') {
      const marker = new TextDecoder().decode(await file.slice(offset + headerLen, offset + headerLen + 80).arrayBuffer());
      if (marker.includes('ZILEM_OPTIMIZED/1 ')) throw new Error('Input already contains the patch marker. Choose the original video.');
    }
    topBoxes.push({ name, offset, size, headerLen, extendsToEnd }); offset += size;
  }
  return topBoxes;
}

// Conventional MP4 layouts are preserved by v1; fragmented inputs remux locally.
export async function normalizeFile(file, { signal, onStatus = () => {}, remuxer, postingDevice = 'phone' } = {}) {
  if (!['pc', 'phone', 'phone-ghost', 'variant-1', 'variant-2', 'variant-3'].includes(postingDevice)) throw new Error('Choose postingDevice variant-1 through variant-3 (legacy values also supported).');
  signal?.throwIfAborted();
  const boxes = await inspect(file);
  const needsFastStart = list => postingDevice === 'variant-3' && (list.findIndex(b => b.name === 'moov') > list.findIndex(b => b.name === 'mdat') || list.at(-1)?.name !== 'mdat');
  if (needsFastStart(boxes) || boxes.some(box => box.name === 'moof') || (!['phone', 'variant-1'].includes(postingDevice) && boxes.filter(box => box.name === 'mdat').length > 1)) {
    onStatus('Preparing MP4 on your device…');
    const remux = remuxer || (await import('./remux.js')).remux;
    const prepared = await remux(file, signal);
    const preparedBoxes = await inspect(prepared);
    if (needsFastStart(preparedBoxes) || preparedBoxes.some(box => box.name === 'moof') || (!['phone', 'variant-1'].includes(postingDevice) && preparedBoxes.filter(box => box.name === 'mdat').length !== 1)) throw new Error('This video could not be prepared for the selected posting device.');
    return normalizeFile(prepared, { signal, onStatus, remuxer, postingDevice });
  }
  if (boxes.filter(box => box.name === 'moov').length !== 1 || !boxes.some(box => box.name === 'mdat') || boxes.length > 128 || boxes.some(box => ['mfra', 'sidx'].includes(box.name))) throw new Error('Use a non-fragmented MP4 with one metadata box and at least one media box.');
  signal?.throwIfAborted();
  return file;
}

export async function prepareMetadata(file, { postingDevice = 'phone' } = {}) {
  if (!['pc', 'phone', 'phone-ghost', 'variant-1', 'variant-2', 'variant-3'].includes(postingDevice)) throw new Error('Choose postingDevice variant-1 through variant-3 (legacy values also supported).');
  const topBoxes = await inspect(file);
  const moovs = topBoxes.filter(box => box.name === 'moov'), mdats = topBoxes.filter(box => box.name === 'mdat');
  if (moovs.length !== 1 || !mdats.length || topBoxes.length > 128 || topBoxes.some(box => ['moof', 'mfra', 'sidx'].includes(box.name))) throw new Error('Use a non-fragmented MP4 with one metadata box and at least one media box.');
  const moov = moovs[0];
  if (moov.size - moov.headerLen > 10 * 1024 ** 2) throw new Error('Metadata exceeds 10 MiB.');
  const moovBody = new Uint8Array(await file.slice(moov.offset + moov.headerLen, moov.offset + moov.size).arrayBuffer());
  const resolution = readVideoResolutions(moovBody)[0];
  const manifest = { version: 1, fileSize: file.size, topBoxes, resolution, postingDevice };
  const header = new TextEncoder().encode(JSON.stringify(manifest));
  const prefix = new Uint8Array(4); new DataView(prefix.buffer).setUint32(0, header.length);
  return { manifest, body: new Blob([prefix, header, file.slice(moov.offset + moov.headerLen, moov.offset + moov.size)], { type: 'application/octet-stream' }) };
}

export function assemblePatchedFile(file, manifest, buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 4) throw new Error('Incomplete API response.');
  const length = view.getUint32(0);
  if (length > 65536 || length + 4 > bytes.length) throw new Error('Invalid API response header.');
  const plan = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length)));
  const sizes = [plan.ftypLength, plan.moovLength, plan.ghostLength, plan.version === 4 ? plan.tailLength : 0];
  if (![2, 3, 4].includes(plan.version) || sizes.some(n => !Number.isSafeInteger(n) || n < 0) || sizes[3] > 4096 || 4 + length + sizes.reduce((a, b) => a + b, 0) !== bytes.length) throw new Error('Invalid patch plan.');
  let offset = 4 + length;
  const take = size => { const part = bytes.subarray(offset, offset + size); offset += size; return part; };
  const ftyp = take(plan.ftypLength), moov = take(plan.moovLength), ghost = take(plan.ghostLength), tail = take(sizes[3]), parts = [];
  if (plan.version === 3) {
    if (plan.ftypLength !== 0 || plan.moovLength < 8 || plan.ghostLength < 40) throw new Error('Invalid combined patch plan.');
    for (const box of manifest.topBoxes) {
      if (box.name === 'moov') continue;
      if (box.name === 'mdat') parts.push(moov);
      if (box.name === 'mdat') {
        // A size-zero media box must not swallow the appended UUID/mdat atoms.
        const header = new Uint8Array(box.headerLen), data = new DataView(header.buffer);
        data.setUint32(0, box.headerLen === 16 ? 1 : box.size); header.set([109, 100, 97, 116], 4);
        if (box.headerLen === 16) data.setBigUint64(8, BigInt(box.size));
        parts.push(header, file.slice(box.offset + box.headerLen, box.offset + box.size));
      } else parts.push(file.slice(box.offset, box.offset + box.size));
    }
    parts.push(ghost);
    return new Blob(parts, { type: 'video/mp4' });
  }
  for (const box of manifest.topBoxes) {
    if (box.offset === plan.movedFreeOffset) continue;
    if (plan.version === 4 && box.extendsToEnd && box.name !== 'moov' && box.name !== 'mdat') {
      if (box.size > 0xffffffff) throw new Error('Size-zero atom exceeds the supported 32-bit size.');
      const header = new Uint8Array(8); new DataView(header.buffer).setUint32(0, box.size);
      header.set(Array.from(box.name, c => c.charCodeAt(0)), 4);
      parts.push(header, file.slice(box.offset + box.headerLen, box.offset + box.size));
      continue;
    }
    if (box.name === 'ftyp') { parts.push(plan.version === 4 ? file.slice(box.offset, box.offset + box.size) : ftyp); if (plan.insertFree) parts.push(FREE); }
    else if (box.name === 'moov') { if (plan.movedFreeOffset !== null) parts.push(FREE); parts.push(moov); }
    else if (box.name === 'mdat') {
      const header = new Uint8Array(box.headerLen), data = new DataView(header.buffer), size = box.size + ghost.length;
      if (box.headerLen === 16) { data.setUint32(0, 1); data.setBigUint64(8, BigInt(size)); }
      else { if (size > 0xffffffff) throw new Error('Media box exceeds 32-bit size.'); data.setUint32(0, size); }
      header.set([109, 100, 97, 116], 4);
      parts.push(header, file.slice(box.offset + box.headerLen, box.offset + box.size), ghost);
    } else parts.push(file.slice(box.offset, box.offset + box.size));
  }
  if (plan.version === 4) parts.push(tail);
  return new Blob(parts, { type: 'video/mp4' });
}

export async function patchVideo(file, { endpoint = 'https://compressbase.com/api/method/v1/patch', signal, onStatus = () => {}, postingDevice = 'phone' } = {}) {
  if (postingDevice === 'obx' || postingDevice === 'editing-news' || postingDevice === 'sl-sr') {
    const { patchObx } = await import('./obx.js');
    return patchObx(file, { signal, onStatus });
  }
  if (postingDevice === 'patchbox' || postingDevice === 'zilem') {
    const { patchBoxVideo } = await import('./patchbox.js');
    return patchBoxVideo(file, { signal, onStatus, assetsBaseURL: new URL('../', import.meta.url).href });
  }
  if (postingDevice === 'legacy-sl-sr') {
    signal?.throwIfAborted();
    onStatus('Applying Quality + FPS locally…');
    const { patchSlSr } = await import('./sl-sr.js');
    const output = await patchSlSr(file);
    signal?.throwIfAborted();
    return output;
  }
  file = await normalizeFile(file, { signal, onStatus, postingDevice });
  signal?.throwIfAborted();
  onStatus('Patching metadata…');
  const { manifest, body } = await prepareMetadata(file, { postingDevice });
  const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body, credentials: 'omit', signal });
  if (!response.ok) {
    const message = await response.json().catch(() => ({}));
    throw new Error(message.error || `Patch failed (${response.status}).`);
  }
  return assemblePatchedFile(file, manifest, await response.arrayBuffer());
}
