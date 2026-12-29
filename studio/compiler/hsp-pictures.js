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

// hsp_picget(id, x, y): hsp_pickv = the palette entry of that pixel of picture id, or -1 outside the picture.
function pictureLookup(L, o, top) {
    // hsp_picget(id, x, y): hsp_pickv = the palette entry of that pixel of picture id, or -1 outside the picture (arguments at 2,S.. as 16-bit values).
    L.push('        EXPORT  hsp_picget', '        IMPORT  hsp_pickv');
    o('hsp_picget', 'LDD     #-1', 'STD     >hsp_pickv', 'LDD     2,S', `CMPD    #${top}`, 'BHS     hsp_pg_out', 'LSLB', 'LDX     #hsp_pic_tab', 'LDX     B,X', 'BEQ     hsp_pg_out',
      'LDD     4,S', 'TSTA', 'BNE     hsp_pg_out', 'PSHS    B', 'LSRB', 'CMPB    ,X', 'BHS     hsp_pg_pop',
      'LDD     7,S', 'TSTA', 'BNE     hsp_pg_pop', 'CMPB    1,X', 'BHS     hsp_pg_pop', 'LDA     ,X', 'MUL', 'ADDD    #2', 'LEAX    D,X',
      'LDB     ,S', 'LSRB', 'ABX', 'LDA     ,X', 'LDB     ,S', 'ANDB    #1', 'BNE     hsp_pg_lo', 'LSRA', 'LSRA', 'LSRA', 'LSRA', 'BRA     hsp_pg_st',
      'hsp_pg_lo', 'ANDA    #$0F', 'hsp_pg_st', 'TFR     A,B', 'CLRA', 'STD     >hsp_pickv',
      'hsp_pg_pop', 'PULS    B', 'hsp_pg_out', 'RTS');
}

// The fast copy off the map screen. hsp_picinfo(id, what, y): hsp_pickv = the picture's width in pixels (what 0), its height (1) or the address
// of its row y (2); 0 when there is no such picture or row. hsp_gcmove(dst, src, n): copy n bytes (n up to 255) of picture rows to the screen
// window, plain or (gmode 2) leaving picture pixels of color 0 alone.
function pictureCopy(L, o, top) {
  L.push('        EXPORT  hsp_picinfo', '        EXPORT  hsp_gcmove', '        EXPORT  hsp_gzrow', '        IMPORT  hsp_gfx_gmode');
  // hsp_gzrow(row, sx, sw, dw): one row of a zoom, dw pixels (even, up to 320) taken from the sw pixels starting at sx of the picture
  // row at 'row' (pixel i is sx + i * sw / dw, by running sum), packed into a buffer whose address is left in hsp_pickv.
  o('hsp_gzrow', 'PSHS    U,Y', 'LDU     6,S', 'LDY     #hsp_zr_buf', 'LDD     8,S', 'STB     >hsp_zr_cx', 'LDD     10,S', 'STD     >hsp_zr_sw',
    'LDD     12,S', 'STD     >hsp_zr_dw', 'LSRA', 'RORB', 'STB     >hsp_zr_n', 'LDD     #0', 'STD     >hsp_zr_acc',
    'hsp_zr_b', 'BSR     hsp_zr_px', 'ASLA', 'ASLA', 'ASLA', 'ASLA', 'STA     ,Y', 'BSR     hsp_zr_step',
    'BSR     hsp_zr_px', 'ORA     ,Y', 'STA     ,Y+', 'BSR     hsp_zr_step', 'DEC     >hsp_zr_n', 'BNE     hsp_zr_b',
    'LDD     #hsp_zr_buf', 'STD     >hsp_pickv', 'PULS    U,Y,PC',
    // A = the picture pixel at column hsp_zr_cx
    'hsp_zr_px', 'LDB     >hsp_zr_cx', 'LSRB', 'LDA     B,U', 'LDB     >hsp_zr_cx', 'BITB    #1', 'BNE     hsp_zr_lo', 'LSRA', 'LSRA', 'LSRA', 'LSRA', 'RTS',
    'hsp_zr_lo', 'ANDA    #$0F', 'RTS',
    'hsp_zr_step', 'LDD     >hsp_zr_acc', 'ADDD    >hsp_zr_sw', 'hsp_zr_s', 'CMPD    >hsp_zr_dw', 'BLO     hsp_zr_d', 'SUBD    >hsp_zr_dw', 'INC     >hsp_zr_cx', 'BRA     hsp_zr_s',
    'hsp_zr_d', 'STD     >hsp_zr_acc', 'RTS');
  o('hsp_picinfo', 'LDD     #0', 'STD     >hsp_pickv', 'LDD     2,S', `CMPD    #${top}`, 'BHS     hsp_pi_out', 'LSLB', 'LDX     #hsp_pic_tab', 'LDX     B,X', 'BEQ     hsp_pi_out',
    'LDD     4,S', 'TSTA', 'BNE     hsp_pi_out', 'CMPB    #1', 'BHI     hsp_pi_row', 'BEQ     hsp_pi_h',
    'LDB     ,X', 'ASLB', 'CLRA', 'STD     >hsp_pickv', 'RTS',
    'hsp_pi_h', 'LDB     1,X', 'CLRA', 'STD     >hsp_pickv', 'RTS',
    'hsp_pi_row', 'LDD     6,S', 'TSTA', 'BNE     hsp_pi_out', 'CMPB    1,X', 'BHS     hsp_pi_out', 'LDA     ,X', 'MUL', 'ADDD    #2', 'LEAX    D,X', 'TFR     X,D', 'STD     >hsp_pickv',
    'hsp_pi_out', 'RTS');
  o('hsp_gcmove', 'PSHS    U,Y', 'LDY     6,S', 'LDU     8,S', 'LDB     11,S', 'BEQ     hsp_gm_out', 'LDA     >hsp_gfx_gmode', 'CMPA    #2', 'BEQ     hsp_gm_see',
    'hsp_gm_c', 'LDA     ,U+', 'STA     ,Y+', 'DECB', 'BNE     hsp_gm_c', 'BRA     hsp_gm_out',
    'hsp_gm_see', 'LDA     ,U+', 'BEQ     hsp_gm_s', 'BITA    #$F0', 'BEQ     hsp_gm_lo', 'BITA    #$0F', 'BEQ     hsp_gm_hi', 'STA     ,Y', 'BRA     hsp_gm_s',
    'hsp_gm_lo', 'STA     >hsp_gm_t', 'LDA     ,Y', 'ANDA    #$F0', 'ORA     >hsp_gm_t', 'STA     ,Y', 'BRA     hsp_gm_s',
    'hsp_gm_hi', 'STA     >hsp_gm_t', 'LDA     ,Y', 'ANDA    #$0F', 'ORA     >hsp_gm_t', 'STA     ,Y',
    'hsp_gm_s', 'LEAY    1,Y', 'DECB', 'BNE     hsp_gm_see',
    'hsp_gm_out', 'PULS    U,Y,PC', '        SECTION .bss', 'hsp_gm_t', '        RMB     1',
    'hsp_zr_cx', '        RMB     1', 'hsp_zr_n', '        RMB     1', 'hsp_zr_sw', '        RMB     2', 'hsp_zr_dw', '        RMB     2', 'hsp_zr_acc', '        RMB     2', 'hsp_zr_buf', '        RMB     160', '        SECTION .text');
}

// The picture table and data: the same on every screen.
function pictureData(L, pictures, top) {
  L.push('hsp_pic_tab');
  for (let id = 0; id < top; id++) L.push(`        FDB     ${pictures.has(id) ? `hsp_pic_${id}` : 0}`);
  for (const [id, p] of pictures) {
    const wb = p.width >> 1;
    const bytes = [wb, p.height];
    for (let y = 0; y < p.height; y++) for (let x = 0; x < wb; x++) bytes.push((p.pixels[y * p.width + 2 * x] << 4) | p.pixels[y * p.width + 2 * x + 1]);
    L.push(`hsp_pic_${id}`, ...fcb(bytes));
  }
}

// pictures: Map id -> { width, height, pixels (palette entries) }; modes: the gmode values the program uses.
export function picturesAssembly(pictures, modes, colors, zoom = false, rotate = false, mapScreen = true, fast = false) {
  const ids = [...pictures.keys()];
  const top = Math.max(...ids) + 1;
  const L = [];
  const o = (...lines) => L.push(...lines.map(line => (/^hsp_/.test(line) ? line : '        ' + line)));
  if (!mapScreen) {
    // Any other screen: only the lookup (hsp_picget) and the pictures; gcopy, gzoom and grotate there are HSP library routines over it.
    L.push('        SECTION .text');
    pictureLookup(L, o, top);
    if (fast) pictureCopy(L, o, top);
    pictureData(L, pictures, top);
    return L.join('\n') + '\n';
  }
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
  if (rotate) pictureLookup(L, o, top);
  if (zoom) {
    // hsp_gzoom(dw, dh, id, sx, sy, sw, sh): arguments at 6,S.. after PSHS U,Y. The picture's rectangle (sx,sy,sw,sh), cut to the
    // picture, is drawn dw x dh pixels at pos, cut to the screen. Each destination pixel takes the source pixel sx + (i * sw) / dw
    // (and the row sy + (j * sh) / dh): the quotients come from running sums, not a divide. gmode 2 skips entry 0 (see-through); any
    // other gmode copies every pixel. Destination pixels may start on an odd x, so it writes one nibble at a time.
    L.push('        EXPORT  hsp_gzoom');
    const out = 'hsp_gz_out';
    o('hsp_gzoom', 'PSHS    U,Y', 'LDD     10,S', `CMPD    #${top}`, `LBHS    ${out}`, 'LSLB', 'LDX     #hsp_pic_tab', 'LDX     B,X', `LBEQ    ${out}`,
      'LDD     6,S', `LBLE    ${out}`, 'STD     >hsp_gz_dw', 'LDD     8,S', `LBLE    ${out}`, 'STD     >hsp_gz_dh',
      // the source rectangle, cut to the picture
      'LDD     12,S', `LBMI    ${out}`, 'TSTA', `LBNE    ${out}`, 'STB     >hsp_gz_sx', 'LDB     ,X', 'ASLB', 'STB     >hsp_gz_t8', 'LDB     >hsp_gz_sx', 'CMPB    >hsp_gz_t8', `LBHS    ${out}`,
      'LDA     >hsp_gz_t8', 'SUBA    >hsp_gz_sx', 'STA     >hsp_gz_t8',
      'LDD     16,S', `LBLE    ${out}`, 'TSTA', 'BEQ     hsp_gz_a1', 'LDB     #255', 'hsp_gz_a1', 'CMPB    >hsp_gz_t8', 'BLS     hsp_gz_a2', 'LDB     >hsp_gz_t8', 'hsp_gz_a2', 'CLRA', 'STD     >hsp_gz_sw',
      'LDD     14,S', `LBMI    ${out}`, 'TSTA', `LBNE    ${out}`, 'CMPB    1,X', `LBHS    ${out}`, 'STB     >hsp_gz_sy', 'LDA     1,X', 'SUBA    >hsp_gz_sy', 'STA     >hsp_gz_t8',
      'LDD     18,S', `LBLE    ${out}`, 'TSTA', 'BEQ     hsp_gz_a3', 'LDB     #255', 'hsp_gz_a3', 'CMPB    >hsp_gz_t8', 'BLS     hsp_gz_a4', 'LDB     >hsp_gz_t8', 'hsp_gz_a4', 'CLRA', 'STD     >hsp_gz_sh',
      // the destination: columns and rows that fit on the screen
      'LDD     >hsp_gfx_posx', `LBMI    ${out}`, 'CMPD    #160', `LBHS    ${out}`, 'STB     >hsp_gz_dx', 'LDA     #160', 'SUBA    >hsp_gz_dx', 'STA     >hsp_gz_t8',
      'LDD     >hsp_gz_dw', 'TSTA', 'BNE     hsp_gz_c1', 'CMPB    >hsp_gz_t8', 'BLS     hsp_gz_c2', 'hsp_gz_c1', 'LDB     >hsp_gz_t8', 'hsp_gz_c2', 'STB     >hsp_gz_cols',
      'LDD     >hsp_gfx_posy', `LBMI    ${out}`, 'CMPD    #200', `LBHS    ${out}`, 'STB     >hsp_gz_dy', 'LDA     #200', 'SUBA    >hsp_gz_dy', 'STA     >hsp_gz_t8',
      'LDD     >hsp_gz_dh', 'TSTA', 'BNE     hsp_gz_r1', 'CMPB    >hsp_gz_t8', 'BLS     hsp_gz_r2', 'hsp_gz_r1', 'LDB     >hsp_gz_t8', 'hsp_gz_r2', 'STB     >hsp_gz_rows',
      // the source row pointer
      'LDA     >hsp_gz_sy', 'LDB     ,X', 'STB     >hsp_gz_wb', 'MUL', 'ADDD    #2', 'LEAU    D,X',
      // the destination row pointer, as gcopy makes it (page row * 80 + x bytes, three blocks mapped at $8000)
      'CLRA', 'LDB     >hsp_gz_dy', 'ADDD    >hsp_gfx_sv', 'TST     >hsp_gfx_page', 'BEQ     hsp_gz_p0', 'ADDD    #400', 'hsp_gz_p0',
      'ASLB', 'ROLA', 'ASLB', 'ROLA', 'ASLB', 'ROLA', 'ASLB', 'ROLA', 'STD     >hsp_gz_t', 'ASLB', 'ROLA', 'ASLB', 'ROLA', 'ADDD    >hsp_gz_t',
      'STD     >hsp_gz_t', 'CLRA', 'LDB     >hsp_gz_dx', 'LSRB', 'ADDD    >hsp_gz_t', 'STD     >hsp_gz_t', 'TFR     A,B', 'LSRB', 'LSRB', 'LSRB', 'LSRB', 'LSRB', 'ADDB    #$30',
      'STB     >$FFA4', 'INCB', 'STB     >$FFA5', 'INCB', 'STB     >$FFA6', 'DECB', 'DECB', 'STB     >hsp_gfx_bank',
      'LDD     >hsp_gz_t', 'ANDA    #$1F', 'ADDA    #$80', 'TFR     D,Y',
      'CLR     >hsp_gz_see', 'LDA     >hsp_gfx_gmode', 'CMPA    #2', 'BNE     hsp_gz_m', 'INC     >hsp_gz_see', 'hsp_gz_m', 'LDD     #0', 'STD     >hsp_gz_racc',
      // one destination row: every pixel takes a source nibble and writes a nibble
      'hsp_gz_row', 'PSHS    Y,U', 'LDA     >hsp_gz_sx', 'STA     >hsp_gz_cx', 'LDD     #0', 'STD     >hsp_gz_acc', 'LDA     >hsp_gz_dx', 'ANDA    #1', 'STA     >hsp_gz_nib', 'LDA     >hsp_gz_cols', 'STA     >hsp_gz_n',
      'hsp_gz_px', 'LDB     >hsp_gz_cx', 'LSRB', 'LDA     B,U', 'LDB     >hsp_gz_cx', 'ANDB    #1', 'BNE     hsp_gz_lo', 'LSRA', 'LSRA', 'LSRA', 'LSRA', 'BRA     hsp_gz_got',
      'hsp_gz_lo', 'ANDA    #$0F',
      'hsp_gz_got', 'TSTA', 'BNE     hsp_gz_put', 'TST     >hsp_gz_see', 'BNE     hsp_gz_adv',
      'hsp_gz_put', 'TST     >hsp_gz_nib', 'BNE     hsp_gz_wl', 'LSLA', 'LSLA', 'LSLA', 'LSLA', 'STA     >hsp_gz_tmp', 'LDA     ,Y', 'ANDA    #$0F', 'ORA     >hsp_gz_tmp', 'STA     ,Y', 'BRA     hsp_gz_adv',
      'hsp_gz_wl', 'STA     >hsp_gz_tmp', 'LDA     ,Y', 'ANDA    #$F0', 'ORA     >hsp_gz_tmp', 'STA     ,Y',
      'hsp_gz_adv', 'LDA     >hsp_gz_nib', 'EORA    #1', 'STA     >hsp_gz_nib', 'BNE     hsp_gz_nx', 'LEAY    1,Y',
      'hsp_gz_nx', 'LDD     >hsp_gz_acc', 'ADDD    >hsp_gz_sw',
      'hsp_gz_xs', 'CMPD    >hsp_gz_dw', 'BLO     hsp_gz_xd', 'SUBD    >hsp_gz_dw', 'INC     >hsp_gz_cx', 'BRA     hsp_gz_xs',
      'hsp_gz_xd', 'STD     >hsp_gz_acc', 'DEC     >hsp_gz_n', 'BNE     hsp_gz_px',
      'PULS    U,Y', 'LEAY    80,Y', 'LDD     >hsp_gz_racc', 'ADDD    >hsp_gz_sh',
      'hsp_gz_ys', 'CMPD    >hsp_gz_dh', 'BLO     hsp_gz_yd', 'SUBD    >hsp_gz_dh', 'STD     >hsp_gz_racc', 'LDB     >hsp_gz_wb', 'LEAU    B,U', 'LDD     >hsp_gz_racc', 'BRA     hsp_gz_ys',
      'hsp_gz_yd', 'STD     >hsp_gz_racc', 'DEC     >hsp_gz_rows', 'LBNE    hsp_gz_row',
      'hsp_gz_out', 'PULS    Y,U,PC');
  }
  // The index register reads A as signed (-128..127), so X points at the middle of each 256-byte table: indexes 0-127
  // (picture entries 0-7) follow the label, 128-255 (entries 8-15) come just before it.
  for (const mode of [5, 6]) {
    if (!modes.has(mode)) continue;
    const t = blendTable(colors, mode);
    L.push(...fcb(t.slice(128)), `hsp_gc_tab${mode}`, ...fcb(t.slice(0, 128)));
  }
  pictureData(L, pictures, top);
  L.push('        SECTION .bss');
  if (zoom) {
    for (const name of ['sx', 'sy', 'dx', 'dy', 't8', 'cols', 'rows', 'wb', 'see', 'cx', 'nib', 'n', 'tmp']) L.push(`hsp_gz_${name}`, '        RMB     1');
    for (const name of ['dw', 'dh', 'sw', 'sh', 'acc', 'racc', 't']) L.push(`hsp_gz_${name}`, '        RMB     2');
  }
  for (const name of ['sx', 'sy', 'wb', 'h', 'dx', 'dy', 'pitch', 'n', 'b', 'r']) L.push(`hsp_gc_${name}`, '        RMB     1');
  L.push('hsp_gc_t', '        RMB     2', '');
  return L.join('\n');
}

