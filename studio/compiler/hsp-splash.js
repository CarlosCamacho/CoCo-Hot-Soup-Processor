// The start-up screen every compiled graphics program shows first: "MADE WITH COCO HSP" in the standard 5x7 font, bold, white-on-black
// in a 320x200 4-color GIME screen, its color stepping through the CoCo's eight colors (green, yellow, blue, red, buff, cyan,
// magenta, orange) twice over, then the program starts. It is a small piece of hand-written 6809 code, the shapes of the twelve different
// letters (expanded to twice their size when it is built, from Kit's font) and the text, about 400 bytes in all, loaded into BASIC's
// graphics pages ($0E00-$25FF, which a fresh Disk BASIC does not use) beside the starter. None of the program's own memory is
// used: the text is shown from two spare 8K blocks and the program's own screen code takes the display over when it starts.
//
// Evidence: Core's JS emulator only (tests/splash.test.js). Timing is by counting cycles at the CoCo's slow speed, not by the
// vertical sync; the colors are GIME RGB values (on a composite monitor they show as the nearest hues).
import { Assembler, DiagnosticEngine, Cpu, HostOS, Machine, Target, link } from '../../shared/core/sdk.js';
import { FONT, glyphRows } from '../../shared/kit/text/index.js';

export const splashText = 'MADE WITH COCO HSP';
// The eight colors of the CoCo's own display, as GIME palette values (R1 G1 B1 R0 G0 B0, two bits a channel).
const gime = (r, g, b) => ((r >> 1) << 5) | ((g >> 1) << 4) | ((b >> 1) << 3) | ((r & 1) << 2) | ((g & 1) << 1) | (b & 1);
export const cocoColors = [
  ['green', [0, 3, 0]], ['yellow', [3, 3, 0]], ['blue', [1, 1, 3]], ['red', [3, 0, 0]],
  ['buff', [3, 3, 3]], ['cyan', [0, 3, 3]], ['magenta', [3, 0, 3]], ['orange', [3, 2, 0]],
].map(([name, rgb]) => ({ name, rgb, value: gime(...rgb) }));

// A letter is 12 pixels (3 bytes of 2-bit pixels) wide, and each takes a 16-pixel (4-byte) cell: a 5-pixel gap between letters.
const SCALE = 2, GLYPH_BYTES = 3, CELL_BYTES = 4, GLYPH_ROWS = FONT.height, ROW_BYTES = 80;
const hex = v => '$' + v.toString(16).toUpperCase();
const fcb = list => '        FCB     ' + list.map(hex).join(',');

// A glyph row (5 pixels, bit 7 first) as the 3 bytes of 2-bit pixels it takes at double width: color 1 where lit. Bold: every lit
// pixel is smeared two screen pixels to the right, so the vertical strokes are 4 pixels wide (a letter fills its 12 pixels) and
// the letters are spaced out in 16-pixel cells.
const expand = bits => {
  let word = 0;
  for (let i = 0; i < FONT.width; i++) if (bits & (0x80 >> i)) word |= (1 << (22 - 4 * i)) | (1 << (20 - 4 * i));
  word |= (word >> 2) | (word >> 4);
  return [(word >> 16) & 255, (word >> 8) & 255, word & 255];
};
const letters = [...new Set(splashText.replace(/ /g, ''))];                      // the twelve different letters, in order of appearance
export const splashLayout = {
  cells: splashText.length, rows: GLYPH_ROWS * SCALE,
  left: Math.floor((ROW_BYTES - splashText.length * CELL_BYTES) / 2),             // in bytes
  top: Math.floor((200 - GLYPH_ROWS * SCALE) / 2),
};
// The picture as palette indexes (0 or 1), 320 x 200: what the screen shows once the text is drawn. For the tests and the lesson.
export function splashPixels() {
  const px = new Uint8Array(320 * 200);
  [...splashText].forEach((ch, cell) => {
    if (ch === ' ') return;
    glyphRows(ch.charCodeAt(0)).forEach((bits, row) => {
      const bytes = expand(bits);
      for (let y = 0; y < SCALE; y++) for (let b = 0; b < GLYPH_BYTES; b++) for (let p = 0; p < 4; p++) {
        px[(splashLayout.top + row * SCALE + y) * 320 + (splashLayout.left + cell * CELL_BYTES + b) * 4 + p] = (bytes[b] >> (6 - 2 * p)) & 3;
      }
    });
  });
  return px;
}

// The splash as bytes for `at` (its entry is `at`; it returns with RTS). `block` is the first of two 8K physical blocks it may
// show the picture from, and the CPU window it writes through is $8000-$BFFF.
export function splashProgram(at, block) {
  const base = (block * 0x2000) >> 3;
  const glyphBytes = letters.flatMap(ch => glyphRows(ch.charCodeAt(0)).flatMap(expand));        // 21 bytes a letter
  const text = [...splashText].map(ch => (ch === ' ' ? 254 : letters.indexOf(ch))).concat(255);
  const L = [];
  const o = (...lines) => L.push(...lines.map(l => (/^(sp_|hsp_)\w*$/.test(l) ? l : '        ' + l)));
  L.push('        SECTION .text', '        EXPORT  hsp_splash', 'hsp_splash');
  o('ORCC    #$50',
    'STA     >$FFD8',                               // slow speed: the delays below count cycles at 0.9 MHz
    'LDX     #$FFB0', 'sp_black', 'CLR     ,X+', 'CMPX    #$FFC0', 'BNE     sp_black',     // every color black before anything shows
    'LDA     #$48', 'STA     >$FF90', 'CLR     >$FF91',
    `LDA     #${hex(block)}`, 'STA     >$FFA4', `LDA     #${hex(block + 1)}`, 'STA     >$FFA5',
    'CLR     >$FF9A', 'CLR     >$FF9B', 'CLR     >$FF9C', 'CLR     >$FF9F',
    `LDA     #${hex(base >> 8)}`, 'STA     >$FF9D', `LDA     #${hex(base & 255)}`, 'STA     >$FF9E',
    'LDA     #$35', 'STA     >$FF99',                // 200 lines, 320 wide, 4 colors
    'LDA     #$80', 'STA     >$FF98',                // graphics on
    'LDX     #$8000', 'LDD     #0', 'sp_clr', 'STD     ,X++', 'CMPX    #$BE80', 'BLO     sp_clr',   // the 16,000 bytes of the screen
    'LDX     #sp_text', `LDU     #${hex(0x8000 + splashLayout.top * ROW_BYTES + splashLayout.left)}`,
    'sp_char', 'LDA     ,X+', 'CMPA    #$FF', 'BEQ     sp_shown', 'CMPA    #$FE', 'BEQ     sp_gap',
    'LDB     #21', 'MUL', 'ADDD    #sp_glyphs', 'TFR     D,Y',                  // Y: this letter's 7 rows of 3 bytes
    'LDA     #7', 'STA     >sp_n',
    'sp_row', 'LDA     ,Y+', 'STA     ,U', 'STA     80,U', 'LDA     ,Y+', 'STA     1,U', 'STA     81,U', 'LDA     ,Y+', 'STA     2,U', 'STA     82,U',
    'LEAU    160,U', 'DEC     >sp_n', 'BNE     sp_row',
    `LEAU    -${GLYPH_ROWS * 2 * ROW_BYTES - CELL_BYTES},U`, 'BRA     sp_char',        // back to the top, one 4-byte cell on
    'sp_gap', `LEAU    ${CELL_BYTES},U`, 'BRA     sp_char',
    'sp_shown', 'LDA     #2', 'STA     >sp_n',                                              // two passes through the eight colors
    'sp_pass', 'LDX     #sp_colors', 'LDB     #8',
    'sp_cycle', 'LDA     ,X+', 'STA     >$FFB1', 'PSHS    B,X', 'BSR     sp_wait', 'BSR     sp_wait', 'PULS    B,X', 'DECB', 'BNE     sp_cycle',
    'DEC     >sp_n', 'BNE     sp_pass',
    'LDX     #$FFB0', 'sp_off', 'CLR     ,X+', 'CMPX    #$FFC0', 'BNE     sp_off',       // black again before anything else happens: the starter is about to
                                                                                      // copy the program over the memory the screen is showing
    'LDD     #$3C3D', 'STA     >$FFA4', 'STB     >$FFA5',     // BASIC's own blocks back in the window
    'RTS',
    'sp_wait', 'LDX     #$3400', 'sp_w1', 'LEAX    -1,X', 'BNE     sp_w1', 'RTS',          // about 0.12 s at 0.9 MHz (8 cycles a pass)
    'sp_n', 'FCB     0',
    'sp_colors', fcb(cocoColors.map(c => c.value)),
    'sp_text', fcb(text),
    'sp_glyphs');
  for (let i = 0; i < glyphBytes.length; i += 21) L.push(fcb(glyphBytes.slice(i, i + 21)));
  const diags = new DiagnosticEngine({ errorLimit: 20 });
  const target = new Target({ machine: Machine.COCO3, cpu: Cpu.M6809, os: HostOS.RSDOS, ramKB: 128 });
  const assembled = new Assembler(diags, target, { relocatable: true }).assemble(L.join('\n') + '\n', 'hsp_splash.asm');
  if (!assembled.ok || !assembled.object) throw new Error('Assembly hsp_splash.asm failed: ' + diags.format());
  const linked = link([assembled.object], { origin: at });
  if (linked.errors?.length) throw new Error('Link hsp_splash failed: ' + linked.errors.join('; '));
  return { bytes: Array.from(linked.bytes), base };
}
