// Pictures for gcopy on the 160x200 map screen: HSP's 'buffer id' + 'picload "file.gif"' load a picture at build time,
// and 'pos x,y : gcopy id,sx,sy,w,h' copies part of it onto the page being drawn. 'gmode' picks how:
//   0  plain copy (every pixel, palette entry 0 included)
//   2  see-through: palette entry 0 is not drawn (HSP's transparent black; here entry 0 is the art's see-through color)
//   5  add: each pixel becomes the palette color nearest to the picture's color plus the screen's (entry 0 adds nothing)
//   6  subtract: the screen's color minus the picture's, to the nearest palette color
// The screen has two pixels a byte, so x, sx and w are rounded down to even. Model-tested only.
//
// The pictures are stored raw (two pixels a byte), with a 2-byte header (bytes a row, rows). The data and the routine are
// resident code (page $3F on this screen, see hsp-native.js), so nothing is mapped to read them.

const hex = v => '$' + v.toString(16).toUpperCase();
const fcb = bytes => {
  const out = [];
  for (let i = 0; i < bytes.length; i += 16) out.push('        FCB     ' + bytes.slice(i, i + 16).map(v => '$' + v.toString(16).padStart(2, '0')).join(','));
  return out;
};

// The nearest palette entry (1-15) to an RGB color; entry 0 is never a result (it is see-through in the art).
function nearest(colors, rgb) {
  let best = 1, bestD = Infinity;
  for (let i = 1; i < colors.length; i++) {
    const c = colors[i];
    const d = (c[0] - rgb[0]) ** 2 + (c[1] - rgb[1]) ** 2 + (c[2] - rgb[2]) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

// table[(src << 4) | dst] = the entry for the screen color dst after adding (or subtracting) the picture color src.
export function blendTable(colors, mode) {
  const t = [];
  for (let src = 0; src < 16; src++) {
    for (let dst = 0; dst < 16; dst++) {
      if (src === 0) { t.push(dst); continue; }
      const a = colors[src], b = colors[dst];
      const rgb = [0, 1, 2].map(i => Math.max(0, Math.min(255, mode === 5 ? b[i] + a[i] : b[i] - a[i])));
      t.push(nearest(colors, rgb));
    }
  }
  return t;
}

// pictures: Map id -> { width, height, pixels (palette entries) }; modes: the gmode values the program uses.
export function picturesAssembly(pictures, modes, colors) {
  const ids = [...pictures.keys()];
  const top = Math.max(...ids) + 1;
  const L = [];
  const o = (...lines) => L.push(...lines.map(line => (/^hsp_/.test(line) ? line : '        ' + line)));
  L.push('        SECTION .text', '        EXPORT  hsp_gcopy', '        IMPORT  hsp_gfx_posx', '        IMPORT  hsp_gfx_posy', '        IMPORT  hsp_gfx_gmode',
    '        IMPORT  hsp_gfx_sv', '        IMPORT  hsp_gfx_page', '        IMPORT  hsp_gfx_bank');
  // hsp_gcopy(id, sx, sy, w, h): arguments at 6,S.. after PSHS U,Y (each 16 bits; the low byte is the odd offset).
  o('hsp_gcopy', 'PSHS    U,Y', 'LDD     6,S', `CMPD    #${top}`, 'LBHS    hsp_gc_out', 'LSLB', 'LDX     #hsp_pic_tab', 'LDX     B,X', 'LBEQ    hsp_gc_out',
    // the source rectangle, clipped to the picture: byte column sxb, bytes wb, rows h
    'LDD     8,S', 'LBMI    hsp_gc_out', 'LSRA', 'RORB', 'CMPB    ,X', 'LBHS    hsp_gc_out', 'STB     >hsp_gc_sx',
    'LDB     ,X', 'SUBB    >hsp_gc_sx', 'STB     >hsp_gc_wb', 'LDD     12,S', 'LBLE    hsp_gc_out', 'LSRA', 'RORB', 'TSTA', 'BNE     hsp_gc_w1', 'CMPB    >hsp_gc_wb', 'BHS     hsp_gc_w1', 'STB     >hsp_gc_wb',
    'hsp_gc_w1', 'TST     >hsp_gc_wb', 'LBEQ    hsp_gc_out',
    'LDD     10,S', 'LBMI    hsp_gc_out', 'TSTA', 'LBNE    hsp_gc_out', 'CMPB    1,X', 'LBHS    hsp_gc_out', 'STB     >hsp_gc_sy',
    'LDB     1,X', 'SUBB    >hsp_gc_sy', 'STB     >hsp_gc_h', 'LDD     14,S', 'LBLE    hsp_gc_out', 'TSTA', 'BNE     hsp_gc_h1', 'CMPB    >hsp_gc_h', 'BHS     hsp_gc_h1', 'STB     >hsp_gc_h',
    'hsp_gc_h1',
    // the destination: x (bytes) and y must be on the screen; clip the width and height to it
    'LDD     >hsp_gfx_posx', 'LBMI    hsp_gc_out', 'LSRA', 'RORB', 'TSTA', 'LBNE    hsp_gc_out', 'CMPB    #80', 'LBHS    hsp_gc_out', 'STB     >hsp_gc_dx',
    'LDA     #80', 'SUBA    >hsp_gc_dx', 'CMPA    >hsp_gc_wb', 'BHS     hsp_gc_x1', 'STA     >hsp_gc_wb', 'hsp_gc_x1',
    'LDD     >hsp_gfx_posy', 'LBMI    hsp_gc_out', 'CMPD    #200', 'LBHS    hsp_gc_out', 'STB     >hsp_gc_dy',
    'LDA     #200', 'SUBA    >hsp_gc_dy', 'CMPA    >hsp_gc_h', 'BHS     hsp_gc_y1', 'STA     >hsp_gc_h', 'hsp_gc_y1',
    // source address: X + 2 + sy * (bytes a row) + sxb
    'LDA     >hsp_gc_sy', 'LDB     ,X', 'STB     >hsp_gc_pitch', 'MUL', 'ADDB    >hsp_gc_sx', 'ADCA    #0', 'ADDD    #2', 'LEAU    D,X',
    // destination: page row = y + scroll (+400 on page 1), offset = row * 80 + x bytes, then map its three blocks at $8000
    'CLRA', 'LDB     >hsp_gc_dy', 'ADDD    >hsp_gfx_sv', 'TST     >hsp_gfx_page', 'BEQ     hsp_gc_p0', 'ADDD    #400', 'hsp_gc_p0',
    'ASLB', 'ROLA', 'ASLB', 'ROLA', 'ASLB', 'ROLA', 'ASLB', 'ROLA', 'STD     >hsp_gc_t', 'ASLB', 'ROLA', 'ASLB', 'ROLA', 'ADDD    >hsp_gc_t',
    'ADDB    >hsp_gc_dx', 'ADCA    #0', 'STD     >hsp_gc_t', 'TFR     A,B', 'LSRB', 'LSRB', 'LSRB', 'LSRB', 'LSRB', 'ADDB    #$30',
    'STB     >$FFA4', 'INCB', 'STB     >$FFA5', 'INCB', 'STB     >$FFA6', 'DECB', 'DECB', 'STB     >hsp_gfx_bank',
    'LDD     >hsp_gc_t', 'ANDA    #$1F', 'ADDA    #$80', 'TFR     D,Y',
    // one row at a time, by mode
    'LDA     >hsp_gfx_gmode', 'CMPA    #2', 'BEQ     hsp_gc_m2');
  if (modes.has(5)) o('CMPA    #5', 'LBEQ    hsp_gc_m5');
  if (modes.has(6)) o('CMPA    #6', 'LBEQ    hsp_gc_m6');
  // mode 0: plain copy
  o('hsp_gc_m0', 'LDB     >hsp_gc_wb', 'hsp_gc_c0', 'LDA     ,U+', 'STA     ,Y+', 'DECB', 'BNE     hsp_gc_c0', 'BSR     hsp_gc_next', 'BNE     hsp_gc_m0', 'BRA     hsp_gc_out');
  // mode 2: see-through (entry 0 is not drawn; a byte may have one pixel of each)
  o('hsp_gc_m2', 'LDB     >hsp_gc_wb', 'STB     >hsp_gc_n', 'hsp_gc_c2', 'LDA     ,U+', 'BEQ     hsp_gc_s2', 'BITA    #$F0', 'BEQ     hsp_gc_lo2', 'BITA    #$0F', 'BEQ     hsp_gc_hi2',
    'STA     ,Y', 'BRA     hsp_gc_s2',
    'hsp_gc_lo2', 'LDB     ,Y', 'ANDB    #$F0', 'STB     >hsp_gc_b', 'ORA     >hsp_gc_b', 'STA     ,Y', 'BRA     hsp_gc_s2',
    'hsp_gc_hi2', 'LDB     ,Y', 'ANDB    #$0F', 'STB     >hsp_gc_b', 'ORA     >hsp_gc_b', 'STA     ,Y',
    'hsp_gc_s2', 'LEAY    1,Y', 'DEC     >hsp_gc_n', 'BNE     hsp_gc_c2', 'BSR     hsp_gc_next', 'BNE     hsp_gc_m2', 'BRA     hsp_gc_out');
  // hsp_gc_next: step both pointers to the next row; Z set when the rows are done
  o('hsp_gc_next', 'LDB     >hsp_gc_pitch', 'SUBB    >hsp_gc_wb', 'LEAU    B,U', 'LDB     #80', 'SUBB    >hsp_gc_wb', 'LEAY    B,Y', 'DEC     >hsp_gc_h', 'RTS');
  for (const mode of [5, 6]) {
    if (!modes.has(mode)) continue;
    // a blend: each nibble through the table, indexed by (picture << 4) | screen
    o(`hsp_gc_m${mode}`, `LDX     #hsp_gc_tab${mode}`, 'LDB     >hsp_gc_wb', 'STB     >hsp_gc_n', `hsp_gc_c${mode}`, 'LDA     ,U+', 'BEQ     hsp_gc_z' + mode, 'STA     >hsp_gc_b',
      'ANDA    #$F0', 'LDB     ,Y', 'LSRB', 'LSRB', 'LSRB', 'LSRB', 'PSHS    B', 'ORA     ,S+', 'LDA     A,X', 'LSLA', 'LSLA', 'LSLA', 'LSLA', 'STA     >hsp_gc_r',
      'LDA     >hsp_gc_b', 'LSLA', 'LSLA', 'LSLA', 'LSLA', 'LDB     ,Y', 'ANDB    #$0F', 'PSHS    B', 'ORA     ,S+', 'LDA     A,X', 'ORA     >hsp_gc_r', 'STA     ,Y',
      'hsp_gc_z' + mode, 'LEAY    1,Y', 'DEC     >hsp_gc_n', `BNE     hsp_gc_c${mode}`, 'BSR     hsp_gc_next', `BNE     hsp_gc_m${mode}`, 'BRA     hsp_gc_out');
  }
  o('hsp_gc_out', 'PULS    Y,U,PC');
  // The index register reads A as signed (-128..127), so X points at the middle of each 256-byte table: indexes 0-127
  // (picture entries 0-7) follow the label, 128-255 (entries 8-15) come just before it.
  for (const mode of [5, 6]) {
    if (!modes.has(mode)) continue;
    const t = blendTable(colors, mode);
    L.push(...fcb(t.slice(128)), `hsp_gc_tab${mode}`, ...fcb(t.slice(0, 128)));
  }
  L.push('hsp_pic_tab');
  for (let id = 0; id < top; id++) L.push(`        FDB     ${pictures.has(id) ? `hsp_pic_${id}` : 0}`);
  for (const [id, p] of pictures) {
    const wb = p.width >> 1;
    const bytes = [wb, p.height];
    for (let y = 0; y < p.height; y++) for (let x = 0; x < wb; x++) bytes.push((p.pixels[y * p.width + 2 * x] << 4) | p.pixels[y * p.width + 2 * x + 1]);
    L.push(`hsp_pic_${id}`, ...fcb(bytes));
  }
  L.push('        SECTION .bss');
  for (const name of ['sx', 'sy', 'wb', 'h', 'dx', 'dy', 'pitch', 'n', 'b', 'r']) L.push(`hsp_gc_${name}`, '        RMB     1');
  L.push('hsp_gc_t', '        RMB     2', '');
  return L.join('\n');
}

