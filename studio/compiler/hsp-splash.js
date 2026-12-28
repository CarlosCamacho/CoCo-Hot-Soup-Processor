// The start-up screen every compiled graphics program shows first: the screen fades up from black to "MADE WITH / COCO HSP",
// holds, and fades to black again; then the program starts. It is one small piece of hand-written 6809 code plus a picture,
// loaded into BASIC's graphics pages ($0E00-$25FF, which a fresh Disk BASIC does not use) beside the starter. The picture is
// the logo's own pixel art (assets/splash/made-with-cocohsp.png, reduced to four colors by tools/make-splash-art.py) and none of the program's own memory
// is used: the picture is shown from two spare 8K blocks (320x200, 4 colors, 80 bytes a row) and the program's own screen
// code takes the display over when it starts.
//
// Evidence: Core's JS emulator only (tests/splash.test.js). Timing is by counting cycles at the CoCo's slow speed, not by
// the vertical sync; the colors are the GIME's RGB values (on a composite monitor they show as the nearest hues).
import { Assembler, DiagnosticEngine, Cpu, HostOS, Machine, Target, link } from '../../shared/core/sdk.js';

import { splashArt } from './hsp-splash-art.js';

// Palette entries 0-3 at full brightness, as (r,g,b) levels 0-3 (the picture's own colors, from the logo: black, purple, blue, cream).
export const splashColors = splashArt.colors.map(c => c.map(v => Math.round(v / 85)));
const SCREEN_ROWS = 200, ROW_BYTES = 80;
const gimeValue = ([r, g, b]) => ((r >> 1) << 5) | ((g >> 1) << 4) | ((b >> 1) << 3) | ((r & 1) << 2) | ((g & 1) << 1) | (b & 1);
// Four steps of brightness, 0 (black) to 3 (full): each channel's level scaled by step/3 and rounded.
export const fadeSteps = Array.from({ length: 4 }, (_, k) => splashColors.map(c => gimeValue(c.map(v => Math.round(v * k / 3)))));

// The picture, made once from the owner's logo by tools/make-splash-art.py (the font style is the logo's own): the packed
// bytes as stored (run-length coded, for the .BIN), and the same as rows of palette indexes for the tests and the lesson.
export function splashPicture() {
  const rle = Uint8Array.from(atob(splashArt.rle), c => c.charCodeAt(0));
  const bytes = [];
  for (let i = 0; rle[i] !== 0; i += 2) for (let k = 0; k < rle[i]; k++) bytes.push(rle[i + 1]);
  const pixels = [];
  for (let y = 0; y < splashArt.rows; y++) {
    const line = [];
    for (let x = 0; x < ROW_BYTES; x++) { const b = bytes[y * ROW_BYTES + x]; line.push(b >> 6, (b >> 4) & 3, (b >> 2) & 3, b & 3); }
    pixels.push(line);
  }
  return { rows: splashArt.rows, bytes, rle: Array.from(rle), pixels };
}

const hex = v => '$' + v.toString(16).toUpperCase();
const fcb = list => '        FCB     ' + list.map(hex).join(',');
const CODE_ROOM = 0x100;                            // the code is padded to this; the run-length coded picture follows

// The splash as bytes for `at` (its entry is `at`; it returns with RTS). `block` is the first of two 8K physical blocks it may
// show the picture from, and the CPU window it writes through is $8000-$BFFF.
export function splashProgram(at, block) {
  const picture = splashPicture();
  const firstRow = Math.floor((SCREEN_ROWS - picture.rows) / 2);
  const base = (block * 0x2000) >> 3;
  const picAt = at + CODE_ROOM;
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
    `LDX     #${hex(picAt)}`, `LDU     #${hex(0x8000 + firstRow * ROW_BYTES)}`,
    'sp_rle', 'LDB     ,X+', 'BEQ     sp_shown', 'LDA     ,X+', 'sp_run', 'STA     ,U+', 'DECB', 'BNE     sp_run', 'BRA     sp_rle',   // (count, value) pairs
    'sp_shown',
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
  return { bytes: [...code, ...picture.rle], rows: picture.rows, firstRow, base, picAt };
}
