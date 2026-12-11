// Read declared video dimensions without decoding or uploading media samples.
export const RESOLUTION_ERROR = 'file is above 1080p, pls downscale it';
// Match the website: downscaling is required when BOTH sides exceed 1080.
export const above1080p = ({ width, height }) => Math.min(width, height) > 1080;

export function readVideoResolutions(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let total = 0;
  function boxes(start, end) {
    const result = [];
    for (let at = start; at < end;) {
      if (++total > 10000 || at + 8 > end) throw new Error('Invalid resolution metadata.');
      let size = view.getUint32(at), header = 8;
      if (size === 1) { if (at + 16 > end) throw new Error('Truncated metadata.'); size = Number(view.getBigUint64(at + 8)); header = 16; }
      else if (!size) size = end - at;
      if (!Number.isSafeInteger(size) || size < header || at + size > end) throw new Error('Invalid metadata box size.');
      result.push({ name: String.fromCharCode(...bytes.subarray(at + 4, at + 8)), at, body: at + header, end: at + size });
      at += size;
    }
    return result;
  }
  const children = box => boxes(box.body, box.end);
  const dimensions = [];
  for (const track of boxes(0, bytes.length).filter(box => box.name === 'trak')) {
    const trackBoxes = children(track), media = trackBoxes.find(box => box.name === 'mdia');
    if (!media) continue;
    const mediaBoxes = children(media), handler = mediaBoxes.find(box => box.name === 'hdlr');
    if (!handler || handler.body + 12 > handler.end || String.fromCharCode(...bytes.subarray(handler.body + 8, handler.body + 12)) !== 'vide') continue;
    const minf = mediaBoxes.find(box => box.name === 'minf');
    const stbl = minf && children(minf).find(box => box.name === 'stbl');
    const stsd = stbl && children(stbl).find(box => box.name === 'stsd');
    if (!stsd || stsd.body + 8 > stsd.end) throw new Error('Video resolution is missing from metadata.');
    const entries = boxes(stsd.body + 8, stsd.end);
    if (!entries.length || entries.length !== view.getUint32(stsd.body + 4)) throw new Error('Invalid video sample descriptions.');
    for (const entry of entries) {
      if (entry.body + 28 > entry.end) throw new Error('Video sample description is truncated.');
      const width = view.getUint16(entry.body + 24), height = view.getUint16(entry.body + 26);
      if (!width || !height) throw new Error('Video dimensions must be positive.');
      dimensions.push({ width, height });
    }
    // Also check declared presentation dimensions, including rotated videos.
    const tkhd = trackBoxes.find(box => box.name === 'tkhd');
    if (tkhd) {
      const version = bytes[tkhd.body], offset = version === 0 ? 76 : version === 1 ? 88 : -1;
      if (offset < 0 || tkhd.body + offset + 8 > tkhd.end) throw new Error('Invalid video track dimensions.');
      const width = view.getUint32(tkhd.body + offset) / 65536, height = view.getUint32(tkhd.body + offset + 4) / 65536;
      if (width > 0 && height > 0) dimensions.push({ width, height });
    }
  }
  if (!dimensions.length) throw new Error('No video resolution found.');
  return dimensions;
}
