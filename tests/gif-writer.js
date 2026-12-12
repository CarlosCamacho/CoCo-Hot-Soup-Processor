// A tiny GIF writer for tests: 16-color palette, one frame, uncompressed LZW (a clear code every 12 pixels).
export function writeGif(width, height, pixels, palette, transparent = 0) {
  const out = [];
  const u16 = v => out.push(v & 255, (v >> 8) & 255);
  out.push(...Buffer.from('GIF89a'));
  u16(width); u16(height);
  out.push(0xf3, 0, 0);                                  // global table, 16 entries
  for (let i = 0; i < 16; i++) out.push(...(palette[i] ?? [i * 16, i * 16, i * 16]));
  out.push(0x21, 0xf9, 4, 1, 0, 0, transparent, 0);       // transparency
  out.push(0x2c); u16(0); u16(0); u16(width); u16(height); out.push(0);
  out.push(4);                                             // minimum code size
  // Pack 5-bit codes: CLEAR (16), up to 12 literals, repeat; END (17).
  const bytes = [];
  let bits = 0, have = 0;
  const put = code => { bits |= code << have; have += 5; while (have >= 8) { bytes.push(bits & 255); bits >>= 8; have -= 8; } };
  put(16);
  for (let i = 0; i < pixels.length; i++) {
    put(pixels[i] & 15);
    if ((i + 1) % 12 === 0 && i + 1 < pixels.length) put(16);
  }
  put(17);
  if (have) bytes.push(bits & 255);
  for (let i = 0; i < bytes.length; i += 255) { const part = bytes.slice(i, i + 255); out.push(part.length, ...part); }
  out.push(0, 0x3b);
  return Uint8Array.from(out);
}
