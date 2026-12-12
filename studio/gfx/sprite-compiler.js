// Compiled sprites for the 16-color GIME bitmap: each sprite becomes straight-line 6809 code that
// stores its opaque pixels at fixed offsets from X (no loop, no mask test, transparent pixels never touched).
//
// Calling convention of a generated draw routine: X = address of the byte holding the sprite's
// top-left pixel (even alignment) or of the byte holding the pixel one to its left (odd alignment,
// where the sprite starts on the right nibble); clobbers A, B, X; returns with RTS. The screen has
// `stride` bytes per row (160 for 320 wide, 128 for 256 wide).
//
// This is a simple generator (runs of whole bytes through D, a small register-value cache, read-
// modify-write for half-transparent bytes). Core's DynoSprite-derived generator (src/gfx/spritec.js)
// searches harder but is fixed at a 256-byte stride and is not in the pinned SDK projection; swapping
// it in later must keep the same pixels, which tests/sprites.test.js checks.

const hex = (v, digits = 2) => '$' + (v & ((1 << (digits * 4)) - 1)).toString(16).toUpperCase().padStart(digits, '0');

/**
 * @param {{name:string,width:number,height:number,pixels:ArrayLike<number>,transparent?:number}} sprite
 *   pixels: palette indexes, row by row; `transparent` (default 0) is the see-through index.
 * @param {{stride:number, odd?:boolean}} options
 * @returns {{text:string, bytes:number, cycles:number, footprint:number}} cycles = one draw, not counting JSR/RTS.
 */
export function compileSprite(sprite, { stride, odd = false }) {
  const { name, width, height, pixels, transparent = 0 } = sprite;
  const shift = odd ? 1 : 0;
  const footprint = (width + shift + 1) >> 1;             // bytes touched per row
  const lines = [];
  let cycles = 0;
  let size = 0;
  const emit = (text, c, n) => { lines.push('        ' + text); cycles += c; size += n; };

  // Known register contents (null = unknown). Whole-byte stores reuse a register that already holds the value.
  let a = null, b = null;
  const offsetCost = offset => (offset >= -16 && offset <= 15 ? 0 : offset >= -128 && offset <= 127 ? 1 : 4);
  const offsetSize = offset => (offset >= -16 && offset <= 15 ? 0 : offset >= -128 && offset <= 127 ? 1 : 2);
  const at = offset => (offset === 0 ? ',X' : `${offset},X`);

  let base = 0;                                             // X's current row offset from the first row
  for (let y = 0; y < height; y++) {
    // The row's footprint bytes: { full, hi, lo, hiOpaque, loOpaque }
    const cells = [];
    for (let k = 0; k < footprint; k++) {
      const left = 2 * k - shift;                           // sprite column of this byte's high nibble
      const get = column => (column >= 0 && column < width && pixels[y * width + column] !== transparent ? pixels[y * width + column] & 15 : -1);
      cells.push({ hi: get(left), lo: get(left + 1) });
    }
    if (cells.every(cell => cell.hi < 0 && cell.lo < 0)) continue;
    const target = y * stride;
    if (target !== base) {                                  // keep offsets small: move X to this row
      const delta = target - base;
      emit(`LEAX    ${delta},X`, 5 + (delta > 127 ? 1 : 0), delta > 127 ? 3 : 2);
      base = target;                                        // LEAX keeps A and B, so the register cache stays valid
    }
    let k = 0;
    while (k < footprint) {
      const cell = cells[k];
      if (cell.hi >= 0 && cell.lo >= 0) {
        const value = (cell.hi << 4) | cell.lo;
        const next = cells[k + 1];
        if (next && next.hi >= 0 && next.lo >= 0 && k + 1 < footprint) {
          const word = (value << 8) | ((next.hi << 4) | next.lo);
          if (!(a === (word >> 8) && b === (word & 255))) { emit(`LDD     #${hex(word, 4)}`, 3, 3); a = word >> 8; b = word & 255; }
          emit(`STD     ${at(k)}`, 5 + offsetCost(k), 2 + offsetSize(k));
          k += 2;
          continue;
        }
        if (a === value) emit(`STA     ${at(k)}`, 4 + offsetCost(k), 2 + offsetSize(k));
        else if (b === value) emit(`STB     ${at(k)}`, 4 + offsetCost(k), 2 + offsetSize(k));
        else { emit(`LDA     #${hex(value)}`, 2, 2); a = value; emit(`STA     ${at(k)}`, 4 + offsetCost(k), 2 + offsetSize(k)); }
        k++;
        continue;
      }
      if (cell.hi >= 0 || cell.lo >= 0) {                   // half-transparent: keep the other nibble
        const keep = cell.hi >= 0 ? 0x0f : 0xf0;
        const put = cell.hi >= 0 ? cell.hi << 4 : cell.lo;
        emit(`LDA     ${at(k)}`, 4 + offsetCost(k), 2 + offsetSize(k));
        emit(`ANDA    #${hex(keep)}`, 2, 2);
        emit(`ORA     #${hex(put)}`, 2, 2);
        emit(`STA     ${at(k)}`, 4 + offsetCost(k), 2 + offsetSize(k));
        a = null;
      }
      k++;
    }
  }
  emit('RTS', 5, 1);
  const label = `${name}${odd ? '_odd' : '_even'}`;
  return {
    text: `${label}\n${lines.join('\n')}\n`,
    label,
    bytes: size,
    cycles,
    footprint,
  };
}

/**
 * Save-under copy routines for a sprite's rectangle: `save` copies `height` rows of `footprint` bytes from the
 * screen (X, `stride` bytes per row) into a buffer (U); `restore` does the reverse. Both are small loops
 * (one row per pass, two bytes per LDD/STD) that end with `exit` (default PULS Y,U,PC, so the caller pushes U and Y first; use RTS to call them with JSR).
 * Entering with X = first byte of the rectangle and U = the buffer. Clobbers A, B, X, Y, U.
 * @returns {{save:string, restore:string, saveLabel:string, restoreLabel:string, cycles:number}} cycles = one call, loop body only.
 */
export function compileSaveRestore({ name, height, footprint, stride, exit = 'PULS    Y,U,PC' }) {
  const pairs = footprint >> 1;
  const single = footprint & 1;
  // Small rectangles are copied by straight-line code (no loop counter, offsets instead of auto-increment);
  // large ones by a loop that keeps the code small.
  const unroll = height * footprint <= 48;
  const buffer = height * footprint;
  const make = (suffix, save) => {
    const label = `${name}_${suffix}`;
    const lines = [label];
    if (unroll) {
      for (let r = 0; r < height; r++) {
        let k = 0;                                              // byte within the row
        const move = (reg, width) => {
          const screen = `${k},X`;
          const store = buffer <= 127 ? `${r * footprint + k},U` : (width === 2 ? ',U++' : ',U+');
          lines.push(save ? `        LD${reg}     ${screen}` : `        LD${reg}     ${store}`, save ? `        ST${reg}     ${store}` : `        ST${reg}     ${screen}`);
          k += width;
        };
        for (let n = 0; n < pairs; n++) move('D', 2);
        if (single) move('A', 1);
        if (r < height - 1) lines.push(`        LEAX    ${stride},X`);
      }
      lines.push(`        ${exit}`, '');
      return { label, text: lines.join('\n') };
    }
    const from = save ? n => (n === 2 ? ',X++' : ',X+') : n => (n === 2 ? ',U++' : ',U+');
    const to = save ? n => (n === 2 ? ',U++' : ',U+') : n => (n === 2 ? ',X++' : ',X+');
    lines.push(`        LDY     #${height}`, `${label}_row`);
    for (let k = 0; k < pairs; k++) lines.push(`        LDD     ${from(2)}`, `        STD     ${to(2)}`);
    if (single) lines.push(`        LDA     ${from(1)}`, `        STA     ${to(1)}`);
    lines.push(`        LEAX    ${stride - footprint},X`, '        LEAY    -1,Y', `        BNE     ${label}_row`, `        ${exit}`, '');
    return { label, text: lines.join('\n') };
  };
  const save = make('sv', true);
  const restore = make('rs', false);
  const row = pairs * 16 + single * 12 + 5 + 5 + 3;
  return { save: save.text, restore: restore.text, saveLabel: save.label, restoreLabel: restore.label, cycles: height * row + 3, unrolled: unroll };
}
