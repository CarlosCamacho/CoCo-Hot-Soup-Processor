// The start-up screen every compiled graphics program shows first: the screen fades up from black to "MADE WITH / COCO HSP",
// holds, and fades to black again; then the program starts. It is one small piece of hand-written 6809 code plus a picture,
// loaded into BASIC's graphics pages ($0E00-$25FF, which a fresh Disk BASIC does not use) beside the starter. The picture is
// made here, at build time, from Kit's 5x7 font, so the program carries no font for it and none of the program's own memory
// is used: the picture is shown from two spare 8K blocks (320x200, 4 colors, 80 bytes a row) and the program's own screen
// code takes the display over when it starts.
//
// Evidence: Core's JS emulator only (tests/splash.test.js). Timing is by counting cycles at the CoCo's slow speed, not by
// the vertical sync; the colors are the GIME's RGB values (on a composite monitor they show as the nearest hues).
import { Assembler, DiagnosticEngine, Cpu, HostOS, Machine, Target, link } from '../../shared/core/sdk.js';
import { FONT, glyphRows } from '../../shared/kit/text/index.js';

export const splashLines = [{ text: 'MADE WITH', color: 1 }, { text: 'COCO HSP', color: 2 }];
const SCALE = 3, GAP = 12, BAR = 3, BAR_GAP = 9, ROW_BYTES = 80, SCREEN_ROWS = 200;
// Palette entries 0-3 at full brightness, as (r,g,b) levels 0-3: black, light gray, white, teal (the bar).
export const splashColors = [[0, 0, 0], [2, 2, 2], [3, 3, 3], [0, 2, 2]];
const gimeValue = ([r, g, b]) => ((r >> 1) << 5) | ((g >> 1) << 4) | ((b >> 1) << 3) | ((r & 1) << 2) | ((g & 1) << 1) | (b & 1);
// Four steps of brightness, 0 (black) to 3 (full): each channel's level scaled by step/3 and rounded.
export const fadeSteps = Array.from({ length: 4 }, (_, k) => splashColors.map(c => gimeValue(c.map(v => Math.round(v * k / 3)))));

// The picture: rows of 2-bit pixels packed four to a byte, 80 bytes a row, as many rows as the text needs.
export function splashPicture() {
  const px = [];                                    // rows of 320 palette indexes
  const blank = () => px.push(new Array(320).fill(0));
  const textRows = [];
  for (const [i, { text, color }] of splashLines.entries()) {
    if (i > 0) for (let k = 0; k < GAP; k++) blank();
    const width = text.length * FONT.advance * SCALE - SCALE;       // the last glyph has no trailing gap
    const left = Math.floor((320 - width) / 2);
    for (let row = 0; row < FONT.height * SCALE; row++) {
      const line = new Array(320).fill(0);
      for (let c = 0; c < text.length; c++) {
        const bits = glyphRows(text.charCodeAt(c))[Math.floor(row / SCALE)];
        for (let col = 0; col < FONT.width; col++) if (bits & (0x80 >> col)) for (let s = 0; s < SCALE; s++) line[left + (c * FONT.advance + col) * SCALE + s] = color;
      }
      px.push(line);
    }
    textRows.push(px.length);
  }
  for (let k = 0; k < BAR_GAP; k++) blank();
  const barWidth = 120;
  for (let k = 0; k < BAR; k++) px.push(Array.from({ length: 320 }, (_, x) => (x >= 100 && x < 100 + barWidth ? 3 : 0)));
  const bytes = [];
  for (const line of px) for (let x = 0; x < 320; x += 4) bytes.push((line[x] << 6) | (line[x + 1] << 4) | (line[x + 2] << 2) | line[x + 3]);
  return { rows: px.length, bytes, pixels: px };
}

const hex = v => '$' + v.toString(16).toUpperCase();
const fcb = list => '        FCB     ' + list.map(hex).join(',');
const CODE_ROOM = 0x100;                            // the code is padded to this; the picture follows

// The splash as bytes for `at` (its entry is `at`; it returns with RTS). `block` is the first of two 8K physical blocks it may
// show the picture from, and the CPU window it writes through is $8000-$BFFF.
export function splashProgram(at, block) {
  const picture = splashPicture();
  const firstRow = Math.floor((SCREEN_ROWS - picture.rows) / 2);
  const base = (block * 0x2000) >> 3;
  const picAt = at + CODE_ROOM;
  const words = picture.bytes.length >> 1;
  const rev = [...fadeSteps].reverse();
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
    `LDX     #${hex(picAt)}`, `LDU     #${hex(0x8000 + firstRow * ROW_BYTES)}`, `LDY     #${words}`,
    'sp_pic', 'LDD     ,X++', 'STD     ,U++', 'LEAY    -1,Y', 'BNE     sp_pic',
    `LDX     #sp_up`, 'BSR     sp_fade',
    'LDB     #14', 'sp_hold', 'PSHS    B', 'BSR     sp_wait', 'PULS    B', 'DECB', 'BNE     sp_hold',
    `LDX     #sp_down`, 'BSR     sp_fade',
    'LDD     #$3C3D', 'STA     >$FFA4', 'STB     >$FFA5',     // BASIC's own blocks back in the window
    'RTS',
    'sp_fade', 'LDB     #4', 'sp_step', 'LDA     ,X+', 'STA     >$FFB0', 'LDA     ,X+', 'STA     >$FFB1', 'LDA     ,X+', 'STA     >$FFB2', 'LDA     ,X+', 'STA     >$FFB3',
    'PSHS    B,X', 'BSR     sp_wait', 'PULS    B,X', 'DECB', 'BNE     sp_step', 'RTS',
    'sp_wait', 'LDX     #$3400', 'sp_w1', 'LEAX    -1,X', 'BNE     sp_w1', 'RTS',          // about 0.12 s at 0.9 MHz (8 cycles a pass)
    'sp_up', fcb(fadeSteps.flat()), 'sp_down', fcb(rev.flat()));
  const diags = new DiagnosticEngine({ errorLimit: 20 });
  const target = new Target({ machine: Machine.COCO3, cpu: Cpu.M6809, os: HostOS.RSDOS, ramKB: 128 });
  const assembled = new Assembler(diags, target, { relocatable: true }).assemble(L.join('\n') + '\n', 'hsp_splash.asm');
  if (!assembled.ok || !assembled.object) throw new Error('Assembly hsp_splash.asm failed: ' + diags.format());
  const linked = link([assembled.object], { origin: at });
  if (linked.errors?.length) throw new Error('Link hsp_splash failed: ' + linked.errors.join('; '));
  const code = Array.from(linked.bytes);
  if (code.length > CODE_ROOM) throw new Error(`The splash code is ${code.length} bytes; it must fit ${CODE_ROOM}.`);
  while (code.length < CODE_ROOM) code.push(0);
  return { bytes: [...code, ...picture.bytes], rows: picture.rows, firstRow, base, picAt };
}
