// Minimal GIF reader for indexed art: the first frame's palette indexes, size and palette.
// Built for the asset collection (static, non-interlaced, 16-entry palette) but handles
// the general case of one frame with a global or local color table and interlacing.
export function readGif(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const text = String.fromCharCode(...b.subarray(0, 6));
  if (text !== 'GIF87a' && text !== 'GIF89a') throw new Error('not a GIF file');
  let p = 6;
  const u16 = () => { const v = b[p] | (b[p + 1] << 8); p += 2; return v; };
  const screenWidth = u16();
  const screenHeight = u16();
  const flags = b[p++];
  p += 2;                                                   // background index, aspect
  let palette = [];
  const readTable = size => {
    const out = [];
    for (let i = 0; i < size; i++) out.push([b[p++], b[p++], b[p++]]);
    return out;
  };
  if (flags & 0x80) palette = readTable(2 << (flags & 7));
  let transparent = null;
  for (;;) {
    const marker = b[p++];
    if (marker === 0x21) {                                   // extension
      const label = b[p++];
      if (label === 0xf9) {                                  // graphic control: transparency
        const size = b[p];
        if (b[p + 1] & 1) transparent = b[p + 4];
        p += size + 1;
      }
      for (;;) { const size = b[p++]; if (!size) break; p += size; }
      continue;
    }
    if (marker !== 0x2c) throw new Error(`unexpected GIF block 0x${(marker ?? 0).toString(16)}`);
    const left = u16(), top = u16(), width = u16(), height = u16();
    const local = b[p++];
    if (local & 0x80) palette = readTable(2 << (local & 7));
    const minCode = b[p++];
    const data = [];
    for (;;) { const size = b[p++]; if (!size) break; for (let i = 0; i < size; i++) data.push(b[p++]); }
    const pixels = lzw(data, minCode, width * height);
    let indexes = pixels;
    if (local & 0x40) {                                      // interlaced: rows come in four passes
      indexes = new Uint8Array(width * height);
      const passes = [[0, 8], [4, 8], [2, 4], [1, 2]];
      let row = 0;
      for (const [start, step] of passes) {
        for (let y = start; y < height; y += step, row++) indexes.set(pixels.subarray(row * width, (row + 1) * width), y * width);
      }
    }
    return { width, height, left, top, screenWidth, screenHeight, pixels: indexes, palette, transparent };
  }
}

function lzw(data, minCode, count) {
  const out = new Uint8Array(count);
  const clear = 1 << minCode;
  const end = clear + 1;
  let size = minCode + 1;
  let next = end + 1;
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const length = new Uint16Array(4096);
  for (let i = 0; i < clear; i++) { suffix[i] = i; length[i] = 1; prefix[i] = -1; }
  let bits = 0, have = 0, at = 0, previous = -1, written = 0;
  const emit = code => {
    const n = length[code];
    let c = code;
    for (let i = n - 1; i >= 0; i--) { if (written + i < count) out[written + i] = suffix[c]; c = prefix[c]; }
    written += n;
  };
  const first = code => { let c = code; while (prefix[c] >= 0) c = prefix[c]; return suffix[c]; };
  while (written < count) {
    while (have < size && at < data.length) { bits |= data[at++] << have; have += 8; }
    if (have < size) break;
    const code = bits & ((1 << size) - 1);
    bits >>= size; have -= size;
    if (code === clear) { size = minCode + 1; next = end + 1; previous = -1; continue; }
    if (code === end) break;
    if (previous === -1) { emit(code); previous = code; continue; }
    if (code < next) {
      emit(code);
      if (next < 4096) { prefix[next] = previous; suffix[next] = first(code); length[next] = length[previous] + 1; next++; }
    } else {
      if (next < 4096) { prefix[next] = previous; suffix[next] = first(previous); length[next] = length[previous] + 1; next++; }
      emit(code);
    }
    previous = code;
    if (next === (1 << size) && size < 12) size++;
  }
  return out;
}
