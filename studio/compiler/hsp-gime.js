// CoCo 3 graphics for HSP, written as Core IR: GIME setup, palette, clear,
// pset and boxf on a 16-color bitmap screen kept in physical RAM blocks $30..
// (the 128K machine's lower 64K, which the stock memory map never shows the CPU).
//
// The CPU sees the bitmap through one 8K window (logical $A000, PAR $FFA5), moved
// one block at a time. This is the plain, correct path used for bring-up; fast
// paths (compiled sprites, byte fills) come later and must match its pixels.
//
// UNQUALIFIED: verified only against Core's JavaScript MMU model, not XRoar or
// hardware, and it does not use Core's runtime or its #118 graphics guard because
// it never calls BASIC or Core's BASIC-hosted graphics runtime. See
// docs/architecture/GRAPHICS.md for the contract and the open risks.
import { picturesAssembly } from './hsp-pictures.js';
import { compileSprite, compileSaveRestore } from '../gfx/sprite-compiler.js';
import { soundAssembly, firqAssembly } from './hsp-sound.js';
import { FONT, textAssembly } from '../../shared/kit/text/index.js';
import { Argument, GlobalValue, IRBuilder, IRFunction, IRType, Op, constInt } from '../../shared/core/sdk.js';

const I8 = IRType.I8;
const I16 = IRType.I16;
const I32 = IRType.I32;
const PTR = IRType.PTR;
const k8 = v => constInt(I8, v);
const k16 = v => constInt(I16, v);
const hex = v => `$${v.toString(16).toUpperCase()}`;
const at = address => constInt(PTR, address);

export const screenSizes = [[160, 200], [256, 200], [256, 225], [320, 200], [320, 225]];
export const firstBlock = 0x30;          // physical 8K block of the first screen byte ($60000)
export const windowBase = 0x8000;        // logical window used for drawing: slots 4-6 ($8000-$DFFF), three blocks
const blastWindow = 0xa000;              // the fill routine uses slot 5 alone

// The asset collection's 16 colors (assets/arcade-v11/inventory.json), as the CoCo 3 can show them. The GIME has two bits per
// channel (levels 0, 85, 170, 255), so the pack's colors are matched by hand: rounding each one on its own made entries 2 and 3
// (the dark slates) the same gray and entries 5 and 6 (the near-whites) the same white, which flattened the terrain. Entry 0 is
// the sprites' transparent key (magenta in the art); on screen it is black, as is the outline color, entry 1.
export const paletteRGB = [
  [0, 0, 0], [0, 0, 0], [0, 0, 85], [85, 85, 85], [170, 170, 170], [170, 170, 255],
  [255, 255, 255], [0, 0, 170], [85, 85, 255], [85, 170, 255], [170, 0, 85], [255, 85, 85],
  [255, 170, 0], [255, 255, 85], [85, 170, 85], [170, 85, 170],
];

// GIME palette value: bits 5-0 are R1 G1 B1 R0 G0 B0 (two bits per channel).
export const gimeValue = ([r, g, b]) => {
  const level = v => Math.min(3, Math.round(v / 85));
  const [lr, lg, lb] = [level(r), level(g), level(b)];
  return ((lr >> 1) << 5) | ((lg >> 1) << 4) | ((lb >> 1) << 3) | ((lr & 1) << 2) | ((lg & 1) << 1) | (lb & 1);
};
export const palette = paletteRGB.map(gimeValue);

// Composite (TV) output: the same palette register means something else there: bits 5-4 are the brightness and bits 3-0
// the hue (0 = gray). A color for an RGB monitor is turned into the TV color made to look most like it by a fixed table:
// Erik Gavriluk's RGB-to-composite conversion chart, as NitrOS-9's GrfDrv uses it (level2/cmds/grfdrv.asm, the table
// it notes is closer on real sets than Microware's original). 64 entries, indexed by the RGB register value. Real TVs
// differ with their tint knob, so this is the best match, not an exact one.
export const rgbToComposite = [
  0x00, 0x0a, 0x03, 0x0e, 0x06, 0x09, 0x04, 0x10, 0x1b, 0x1b, 0x1c, 0x1c, 0x1a, 0x1b, 0x1c, 0x2b,
  0x12, 0x1f, 0x22, 0x21, 0x13, 0x1f, 0x22, 0x21, 0x1e, 0x2d, 0x2f, 0x3e, 0x1e, 0x2c, 0x2f, 0x3e,
  0x16, 0x18, 0x15, 0x17, 0x16, 0x27, 0x26, 0x26, 0x19, 0x2a, 0x29, 0x2a, 0x28, 0x29, 0x27, 0x39,
  0x24, 0x24, 0x23, 0x22, 0x25, 0x25, 0x34, 0x34, 0x20, 0x3b, 0x31, 0x3d, 0x36, 0x38, 0x33, 0x30,
];
// The TV register value for an RGB color: the one the chart gives for the RGB monitor's value of that color.
export const compositeValue = rgb => rgbToComposite[gimeValue(rgb)];
export const compositePalette = palette.map(value => rgbToComposite[value]);

// The palette entry closest to an RGB color (squared distance on the 2-bit levels the GIME can show).
export function nearestColor(r, g, b) {
  const shown = paletteRGB.map(c => c.map(v => Math.min(3, Math.round(v / 85))));
  const want = [r, g, b].map(v => Math.min(3, Math.round(Math.max(0, Math.min(255, v)) / 85)));
  let best = 0;
  let bestDistance = Infinity;
  shown.forEach((c, index) => {
    const distance = c.reduce((sum, v, k) => sum + (v - want[k]) ** 2, 0);
    if (distance < bestDistance) { best = index; bestDistance = distance; }
  });
  return best;
}

// `virtual` (V, 0 = none) makes the bitmap a circular scrolling buffer: V+height rows, where rows
// V..V+height-1 mirror rows 0..height-1, so any `height` consecutive rows starting at the scroll row s (0 <= s < V)
// are a complete picture and the hardware scroll (just the video start address) is free.
// terrainPage: the physical page that holds the terrain pattern and tiles of a double-buffered screen (null = in the image).
// Code that reads them maps it at $E000 (PAR7) and puts back $3F, BASIC's page there, which is also what the bank veneers
// treat as "nothing mapped".
export function addGraphics(module, { width, height, virtual = 0, pages = 1, sound = false, music = null, exit = 'reset', terrainPage = null }) {
  const pitch = width / 2;
  // pages 2: two pages of virtual+height rows each, shown one at a time and drawn into the other (see 'hsp_redraw').
  // The terrain is a pattern that repeats every `virtual` rows, so a scroll is only a start-address change and an
  // object is erased by copying the pattern back, with no saved pixels.
  const paged = pages === 2;
  // mapMode (160x200, double buffered): a real tile map that scrolls without repeating. Each page is 400 rows, the
  // 200-row picture twice (rows 200-399 mirror rows 0-199), so the hardware scroll can run on forever; world row w is kept
  // in buffer rows w mod 200 and w mod 200 + 200. `virtual` is then the height of a map row (the tile height). Two pages
  // of 400 rows of 80 bytes are 64,000 bytes: all eight screen blocks. See defineTerrain.
  const mapMode = paged && width === 160;
  const tileH = virtual;
  const pageRows = mapMode ? 2 * height : virtual + height;
  if (mapMode && (height !== 200 || virtual < 8 || virtual > 48)) throw new Error('A 160-wide double-buffered screen is 160x200 with map rows (tiles) 8 to 48 rows high.');
  if (paged && !mapMode && (width !== 256 || height !== 200 || virtual < 2 || 2 * pageRows > 448)) throw new Error('A double-buffered screen is 256x200 with a period of 2 to 24 rows.');
  const rows = paged ? 2 * pageRows : virtual ? virtual + height : height;
  const total = pitch * rows;
  const hres = width === 320 ? 0b111 : width === 256 ? 0b110 : 0b101;
  const lines = height === 225 ? 0b11 : 0b01;
  const ff99 = (lines << 5) | (hres << 2) | 0b10;       // 16 colors
  const base = (0x30 * 0x2000) >> 3;                    // $FF9D/$FF9E: physical address / 8
  const refs = {};
  // The 16 palette registers are loaded by a small loop over a 16-byte table (one for an RGB monitor, one for a TV), not 16
  // straight stores: about 100 bytes smaller wherever the colors are set more than once. Same order, same values.
  const palLoad = {
    rgb: module.addGlobal(new GlobalValue('hsp_palld_rgb', { isFunction: true })),
    tv: module.addGlobal(new GlobalValue('hsp_palld_tv', { isFunction: true })),
  };
  const global = (name, size) => module.addGlobal(new GlobalValue(name, { size }));   // external: the fill routine imports them
  const cur = global('hsp_gfx_color', 1);               // the drawing color, as a byte of two equal nibbles
  const bank = global('hsp_gfx_bank', 1);               // the block now in the drawing window
  const scrollRow = module.addGlobal(new GlobalValue('hsp_gfx_scroll', { size: 2 }));   // the buffer row shown at the top of the screen
  const pageG = global('hsp_gfx_page', 1);              // paged: the page being drawn (0 or 1); the other is on screen
  const svG = global('hsp_gfx_sv', 2);                  // paged: the scroll offset within a page (0 to virtual-1)

  const declare = (name, types, returnType = IRType.VOID) => {
    const params = types.map((type, index) => new Argument(type, `p${index}`, index));
    const fn = module.addFunction(new IRFunction(name, { returnType, params, linkage: 'internal' }));
    refs[name] = module.addGlobal(new GlobalValue(name, { isFunction: true, linkage: 'internal' }));
    const ir = new IRBuilder(fn);
    ir.setBlock(fn.createBlock('entry'));
    return { fn, ir, params };
  };
  const write = (ir, address, value) => ir.store(k8(value), at(address), { volatile: true });

  const clearRef = () => (refs.hsp_cls_blast ??= module.addGlobal(new GlobalValue('hsp_cls_blast', { isFunction: true })));

  // hsp_screen(): take over the machine and show the bitmap.
  {
    const { ir } = declare('hsp_screen', []);
    ir.asm('\tORCC\t#$50');                           // no IRQ/FIRQ: BASIC's handlers are about to disappear
    // A clean start: the sound gate shut and the DAC at its middle (no click or hiss), and every color black until both
    // pages hold the first picture, so whatever was in the screen's memory (the program's own load staging) never shows.
    ir.asm('\tLDA\t>$FF23\n\tANDA\t#$F7\n\tSTA\t>$FF23\n\tLDA\t#$80\n\tSTA\t>$FF20\n\tLDX\t#$FFB0\n\tCLR\t,X+\n\tCMPX\t#$FFC0\n\tBNE\t*-5');
    write(ir, 0xffd9, 0);                             // 1.79 MHz
    write(ir, 0xffdf, 0);                             // all-RAM map (the ROM leaves $8000-$FEFF)
    for (let slot = 0; slot < 8; slot++) write(ir, 0xffa0 + slot, 0x38 + slot);   // the stock map, stated
    write(ir, 0xff91, 0);
    write(ir, 0xff90, 0x48);                          // CoCo 3 mode, MMU on, vectors constant
    write(ir, 0xff9a, 0);                             // border: palette 0
    write(ir, 0xff9b, 0);
    write(ir, 0xff9c, 0);
    write(ir, 0xff9d, base >> 8);
    write(ir, 0xff9e, base & 0xff);
    write(ir, 0xff9f, 0);
    write(ir, 0xff99, ff99);
    write(ir, 0xff98, 0x80);                          // graphics on
    // HSP's window starts white with a black drawing color. A scrolling or map screen fills itself instead.
    if (!paged && !mapMode) {
      ir.store(k8(6 * 17), cur);                       // palette entry 6, what 'cls 0' picks
      ir.call(IRType.VOID, clearRef(), []);
    }
    write(ir, 0xffa4, firstBlock);
    write(ir, 0xffa5, firstBlock + 1);
    write(ir, 0xffa6, firstBlock + 2);
    ir.store(k8(firstBlock), bank);
    ir.store(k8(0), cur);
    ir.store(k16(paged ? pageRows : 0), scrollRow);
    if (paged) {
      ir.store(k8(1), pageG);
      ir.store(k16(0), svG);
      refs.hsp_terrain = module.addGlobal(new GlobalValue('hsp_terrain', { isFunction: true }));
      ir.call(IRType.VOID, refs.hsp_terrain, []);      // fill both pages with the terrain pattern
    }
    ir.call(IRType.VOID, palLoad.rgb, []);                                  // now the colors
    ir.ret();
  }

  // Point the drawing window at physical block b: logical $8000 shows block b, $A000 block b+1 and
  // $C000 block b+2, so any 24K stretch of the screen can be addressed without a bank change in the
  // middle of a row or a sprite. Only written when it changes.
  const select = (fn, ir, block) => {
    const change = fn.createBlock('bank');
    const done = fn.createBlock('banked');
    ir.condbr(ir.icmp('ne', ir.load(I8, bank), block), change, done);
    ir.setBlock(change);
    ir.store(block, at(0xffa4), { volatile: true });
    ir.store(ir.binary(Op.ADD, I8, block, k8(1)), at(0xffa5), { volatile: true });
    ir.store(ir.binary(Op.ADD, I8, block, k8(2)), at(0xffa6), { volatile: true });
    ir.store(block, bank);
    ir.br(done);
    ir.setBlock(done);
  };

  // The buffer row of screen row y, and (with a scrolling buffer) the row that mirrors a buffer row, if it has one:
  // rows below `height` have a copy `virtual` rows down, rows from `virtual` up have one `virtual` rows up.
  const bufferRow = (ir, y) => (virtual ? ir.binary(Op.ADD, I16, y, ir.load(I16, scrollRow)) : y);
  const withMirror = (fn, ir, row, emit) => {
    if (!virtual || paged) return;
    const below = fn.createBlock('mirror_down');
    const check = fn.createBlock('mirror_check');
    const above = fn.createBlock('mirror_up');
    const done = fn.createBlock('mirror_done');
    ir.condbr(ir.icmp('ult', row, k16(height)), below, check);
    ir.setBlock(below); emit(ir.binary(Op.ADD, I16, row, k16(virtual))); ir.br(done);
    ir.setBlock(check); ir.condbr(ir.icmp('uge', row, k16(virtual)), above, done);
    ir.setBlock(above); emit(ir.binary(Op.SUB, I16, row, k16(virtual))); ir.br(done);
    ir.setBlock(done);
  };

  // hsp_scroll(n): show buffer rows n.. at the top of the screen (n wraps at the buffer height `virtual`).
  // The scroll is only the video start address, so it costs two register writes.
  if (mapMode) {
    refs.hsp_scroll = module.addGlobal(new GlobalValue('hsp_mscroll', { isFunction: true }));   // assembly, in defineTerrain
  } else if (paged) {
    // Paged: the scroll offset applies to the page being drawn; the screen changes at the next hsp_redraw.
    const { ir, params: [n] } = declare('hsp_scroll', [I16]);
    const rem = ir.binary(Op.SREM, I16, n, k16(virtual));
    const s = ir.binary(Op.ADD, I16, rem, ir.binary(Op.AND, I16, ir.binary(Op.ASHR, I16, rem, k16(15)), k16(virtual)));
    ir.store(s, svG);
    ir.store(ir.binary(Op.ADD, I16, ir.binary(Op.MUL, I16, ir.convert(Op.ZEXT, I16, ir.load(I8, pageG)), k16(pageRows)), s), scrollRow);
    ir.ret();
  } else if (virtual) {
    const { ir, params: [n] } = declare('hsp_scroll', [I16]);
    const rem = ir.binary(Op.SREM, I16, n, k16(virtual));       // C-style remainder: negative for negative n
    const s = ir.binary(Op.ADD, I16, rem, ir.binary(Op.AND, I16, ir.binary(Op.ASHR, I16, rem, k16(15)), k16(virtual)));
    ir.store(s, scrollRow);
    const start = ir.binary(Op.ADD, I16, k16(base), ir.binary(Op.MUL, I16, s, k16(pitch / 8)));
    ir.store(ir.convert(Op.TRUNC, I8, ir.binary(Op.LSHR, I16, start, k16(8))), at(0xff9d), { volatile: true });
    ir.store(ir.convert(Op.TRUNC, I8, start), at(0xff9e), { volatile: true });
    ir.ret();
  }

  // hsp_redraw(): show the page just drawn and start drawing into the other one. It first waits two video fields
  // since the last flip (30 frames a second; a flag set during drawing counts as one), then writes the start address,
  // which the GIME applies at the next vertical blank, so a half-drawn page is never on screen.
  if (paged) {
    const { fn, ir } = declare('hsp_redraw', []);
    const soundRef = name => { refs[name] ??= module.addGlobal(new GlobalValue(name, { isFunction: true })); return refs[name]; };
    const field = () => {
      const wait = fn.createBlock('wait');
      const done = fn.createBlock('field');
      ir.br(wait);
      ir.setBlock(wait);
      const flag = ir.binary(Op.AND, I16, ir.convert(Op.ZEXT, I16, ir.load(I8, at(0xff03), { volatile: true })), k16(0x80));
      ir.condbr(ir.icmp('ne', flag, k16(0)), done, wait);
      ir.setBlock(done);
      ir.load(I8, at(0xff02), { volatile: true });
    };
    // The start address is worked out before the wait and written at once after it, both bytes in one 16-bit store (no
    // interrupt between them): the GIME must see the new address before the screen's first line. Anything slow (the
    // sound effect's end) comes after; done before, it could push the store into the picture, which then showed one
    // field from a mixed address (a flash, seen on the menu after a click).
    const start = ir.binary(Op.ADD, I16, k16(base), ir.binary(Op.MUL, I16, ir.load(I16, scrollRow), k16(pitch / 8)));
    field();
    field();
    ir.store(start, at(0xff9d), { volatile: true });
    if (sound) ir.call(IRType.VOID, soundRef('hsp_snd_end'), []);
    const flipped = ir.binary(Op.XOR, I8, ir.load(I8, pageG), k8(1));
    ir.store(flipped, pageG);
    if (mapMode) ir.call(IRType.VOID, module.addGlobal(new GlobalValue('hsp_mflip', { isFunction: true })), []);   // each page keeps its own place in the map
    else ir.store(ir.binary(Op.ADD, I16, ir.binary(Op.MUL, I16, ir.convert(Op.ZEXT, I16, flipped), k16(pageRows)), ir.load(I16, svG)), scrollRow);
    ir.load(I8, at(0xff02), { volatile: true });
    ir.ret();
  }

  // hsp_palrgb(index, rgb, composite): set palette entry `index` (0-15) to a color: the compiler works out its GIME value for
  // an RGB monitor and the nearest for a TV, and the one for the display chosen with 'palmode' is used.
  const cmpMode = global('hsp_gfx_cmp', 1);              // 0: RGB monitor, 1: composite (TV)
  {
    const { fn, ir, params: [index, value, tv] } = declare('hsp_palrgb', [I16, I16, I16]);
    const where = ir.binary(Op.ADD, PTR, at(0xffb0), ir.binary(Op.AND, I16, index, k16(15)));
    const onTv = fn.createBlock('tv');
    const onRgb = fn.createBlock('rgb');
    ir.condbr(ir.icmp('ne', ir.load(I8, cmpMode), k8(0)), onTv, onRgb);
    ir.setBlock(onTv); ir.store(ir.convert(Op.TRUNC, I8, tv), where, { volatile: true }); ir.ret();
    ir.setBlock(onRgb); ir.store(ir.convert(Op.TRUNC, I8, value), where, { volatile: true }); ir.ret();
  }
  // hsp_palmode(mode): 0 = colors for an RGB monitor, 1 = colors for a TV (composite). Loads all 16 entries with the
  // program's starting colors for that display (colors set with palrgb go back to the start; set them again).
  {
    const { fn, ir, params: [mode] } = declare('hsp_palmode', [I16]);
    const onTv = fn.createBlock('tv');
    const onRgb = fn.createBlock('rgb');
    ir.condbr(ir.icmp('ne', mode, k16(0)), onTv, onRgb);
    ir.setBlock(onTv); ir.store(k8(1), cmpMode);
    ir.call(IRType.VOID, palLoad.tv, []);
    ir.ret();
    ir.setBlock(onRgb); ir.store(k8(0), cmpMode);
    ir.call(IRType.VOID, palLoad.rgb, []);
    ir.ret();
  }

  // hsp_color(index): choose the drawing color (0-15).
  {
    const { ir, params: [index] } = declare('hsp_color', [I16]);
    const low = ir.binary(Op.AND, I16, index, k16(15));
    ir.store(ir.convert(Op.TRUNC, I8, ir.binary(Op.MUL, I16, low, k16(17))), cur);
    ir.ret();
  }

  // hsp_cls(shade): fill the screen with a palette entry. The fill itself is hsp_cls_blast
  // (assembly, below): stack-blasting, 8 bytes per PSHS.
  {
    const { ir, params: [shade] } = declare('hsp_cls', [I16]);
    ir.store(ir.convert(Op.TRUNC, I8, ir.binary(Op.MUL, I16, ir.binary(Op.AND, I16, shade, k16(15)), k16(17))), cur);
    ir.call(IRType.VOID, clearRef(), []);
    ir.store(k8(0), cur);                             // HSP: cls leaves the drawing color black
    ir.ret();
  }

  // hsp_pset_raw(x, row): set one pixel of buffer row `row` (x already checked); hsp_pset(x, y) is the public
  // command: it clips to the screen, adds the scroll row and, in a scrolling buffer, writes the mirror row too.
  {
    const { fn, ir, params: [x, row] } = declare('hsp_pset_raw', [I16, I16]);
    const offset = ir.binary(Op.ADD, I16, ir.binary(Op.MUL, I16, row, k16(pitch)), ir.binary(Op.LSHR, I16, x, k16(1)));
    const block = ir.binary(Op.ADD, I8, ir.convert(Op.TRUNC, I8, ir.binary(Op.LSHR, I16, offset, k16(13))), k8(firstBlock));
    select(fn, ir, block);
    const address = ir.binary(Op.ADD, PTR, at(windowBase), ir.binary(Op.AND, I16, offset, k16(0x1fff)));
    const old = ir.load(I8, address);
    const color = ir.load(I8, cur);
    const odd = fn.createBlock('odd');
    const even = fn.createBlock('even');
    ir.condbr(ir.icmp('ne', ir.binary(Op.AND, I16, x, k16(1)), k16(0)), odd, even);
    ir.setBlock(odd);
    ir.store(ir.binary(Op.OR, I8, ir.binary(Op.AND, I8, old, k8(0xf0)), ir.binary(Op.AND, I8, color, k8(0x0f))), address);
    ir.ret();
    ir.setBlock(even);
    ir.store(ir.binary(Op.OR, I8, ir.binary(Op.AND, I8, old, k8(0x0f)), ir.binary(Op.AND, I8, color, k8(0xf0))), address);
    ir.ret();
  }
  {
    const { fn, ir, params: [x, y] } = declare('hsp_pset', [I16, I16]);
    const draw = fn.createBlock('draw');
    const skip = fn.createBlock('skip');
    const checkY = fn.createBlock('check_y');
    ir.condbr(ir.icmp('ult', x, k16(width)), checkY, skip);
    ir.setBlock(checkY);
    ir.condbr(ir.icmp('ult', y, k16(height)), draw, skip);
    ir.setBlock(draw);
    const row = bufferRow(ir, y);
    ir.call(IRType.VOID, refs.hsp_pset_raw, [x, row]);
    withMirror(fn, ir, row, other => ir.call(IRType.VOID, refs.hsp_pset_raw, [x, other]));
    ir.ret();
    ir.setBlock(skip);
    ir.ret();
  }

  // pget x,y: read one pixel and make its palette entry the drawing color (HSP: "the same as the color command"). A point off the
  // screen leaves the color alone. hsp_pget_raw(x, row) returns the entry (0-15) of buffer row `row`.
  {
    const { fn, ir, params: [x, row] } = declare('hsp_pget_raw', [I16, I16], I16);
    const offset = ir.binary(Op.ADD, I16, ir.binary(Op.MUL, I16, row, k16(pitch)), ir.binary(Op.LSHR, I16, x, k16(1)));
    select(fn, ir, ir.binary(Op.ADD, I8, ir.convert(Op.TRUNC, I8, ir.binary(Op.LSHR, I16, offset, k16(13))), k8(firstBlock)));
    const address = ir.binary(Op.ADD, PTR, at(windowBase), ir.binary(Op.AND, I16, offset, k16(0x1fff)));
    const byte = ir.convert(Op.ZEXT, I16, ir.load(I8, address));
    const odd = fn.createBlock('odd');
    const even = fn.createBlock('even');
    ir.condbr(ir.icmp('ne', ir.binary(Op.AND, I16, x, k16(1)), k16(0)), odd, even);
    ir.setBlock(odd);
    ir.ret(ir.binary(Op.AND, I16, byte, k16(15)));
    ir.setBlock(even);
    ir.ret(ir.binary(Op.LSHR, I16, byte, k16(4)));
  }
  {
    const { fn, ir, params: [x, y] } = declare('hsp_pget', [I16, I16]);
    const read = fn.createBlock('read');
    const skip = fn.createBlock('skip');
    const checkY = fn.createBlock('check_y');
    ir.condbr(ir.icmp('ult', x, k16(width)), checkY, skip);
    ir.setBlock(checkY);
    ir.condbr(ir.icmp('ult', y, k16(height)), read, skip);
    ir.setBlock(read);
    const entry = ir.call(I16, refs.hsp_pget_raw, [x, bufferRow(ir, y)]);
    ir.store(ir.convert(Op.TRUNC, I8, ir.binary(Op.MUL, I16, entry, k16(17))), cur);
    ir.ret();
    ir.setBlock(skip);
    ir.ret();
  }

  // hsp_hspan_raw(x1, x2, row): fill pixels x1..x2 (x1 <= x2, already clipped) of buffer row `row` with the drawing
  // color. The row's bytes are contiguous and the two-block window covers them, so there is one bank
  // check per span, a nibble read-modify-write at an odd start or an even end, and whole bytes between.
  {
    const { fn, ir, params: [x1, x2, y] } = declare('hsp_hspan_raw', [I16, I16, I16]);
    const offset = ir.binary(Op.ADD, I16, ir.binary(Op.MUL, I16, y, k16(pitch)), ir.binary(Op.LSHR, I16, x1, k16(1)));
    select(fn, ir, ir.binary(Op.ADD, I8, ir.convert(Op.TRUNC, I8, ir.binary(Op.LSHR, I16, offset, k16(13))), k8(firstBlock)));
    const p = ir.alloca(2, 'p');
    const left = ir.alloca(2, 'left');
    ir.store(ir.binary(Op.ADD, I16, k16(windowBase), ir.binary(Op.AND, I16, offset, k16(0x1fff))), p);
    ir.store(ir.binary(Op.SUB, I16, ir.binary(Op.ADD, I16, x2, k16(1)), x1), left);   // pixels still to draw
    const color = ir.load(I8, cur);
    const ptr = () => ir.convert(Op.INTTOPTR, PTR, ir.load(I16, p));
    const advance = () => ir.store(ir.binary(Op.ADD, I16, ir.load(I16, p), k16(1)), p);
    // An odd first pixel is the right nibble of its byte.
    const oddStart = fn.createBlock('odd_start');
    const body = fn.createBlock('body');
    ir.condbr(ir.icmp('ne', ir.binary(Op.AND, I16, x1, k16(1)), k16(0)), oddStart, body);
    ir.setBlock(oddStart);
    ir.store(ir.binary(Op.OR, I8, ir.binary(Op.AND, I8, ir.load(I8, ptr()), k8(0xf0)), ir.binary(Op.AND, I8, color, k8(0x0f))), ptr());
    advance();
    ir.store(ir.binary(Op.SUB, I16, ir.load(I16, left), k16(1)), left);
    ir.br(body);
    ir.setBlock(body);
    // Whole bytes: two pixels each.
    const bytes = ir.alloca(2, 'bytes');
    ir.store(ir.binary(Op.LSHR, I16, ir.load(I16, left), k16(1)), bytes);
    const fill = fn.createBlock('fill');
    const filled = fn.createBlock('filled');
    ir.condbr(ir.icmp('ne', ir.load(I16, bytes), k16(0)), fill, filled);
    ir.setBlock(fill);
    ir.store(color, ptr());
    advance();
    ir.store(ir.binary(Op.SUB, I16, ir.load(I16, bytes), k16(1)), bytes);
    ir.condbr(ir.icmp('ne', ir.load(I16, bytes), k16(0)), fill, filled);
    ir.setBlock(filled);
    // A leftover pixel is the left nibble of the next byte.
    const tail = fn.createBlock('tail');
    const end = fn.createBlock('end');
    ir.condbr(ir.icmp('ne', ir.binary(Op.AND, I16, ir.load(I16, left), k16(1)), k16(0)), tail, end);
    ir.setBlock(tail);
    ir.store(ir.binary(Op.OR, I8, ir.binary(Op.AND, I8, ir.load(I8, ptr()), k8(0x0f)), ir.binary(Op.AND, I8, color, k8(0xf0))), ptr());
    ir.br(end);
    ir.setBlock(end);
    ir.ret();
  }

  // hsp_hspan(x1, x2, y): the same for screen row y: adds the scroll row and writes the mirror row too.
  {
    const { fn, ir, params: [x1, x2, y] } = declare('hsp_hspan', [I16, I16, I16]);
    const row = bufferRow(ir, y);
    ir.call(IRType.VOID, refs.hsp_hspan_raw, [x1, x2, row]);
    withMirror(fn, ir, row, other => ir.call(IRType.VOID, refs.hsp_hspan_raw, [x1, x2, other]));
    ir.ret();
  }

  // hsp_boxf(x1, y1, x2, y2): filled rectangle, both corners inclusive, clipped, one span per row.
  {
    const { fn, ir, params: [x1, y1, x2, y2] } = declare('hsp_boxf', [I16, I16, I16, I16]);
    const lowX = ir.alloca(2, 'lx'); const highX = ir.alloca(2, 'hx');
    const lowY = ir.alloca(2, 'ly'); const highY = ir.alloca(2, 'hy');
    const order = (a, b, lo, hi) => {
      const swap = fn.createBlock('swap');
      const keep = fn.createBlock('keep');
      const joined = fn.createBlock('ordered');
      ir.condbr(ir.icmp('sgt', a, b), swap, keep);
      ir.setBlock(swap); ir.store(b, lo); ir.store(a, hi); ir.br(joined);
      ir.setBlock(keep); ir.store(a, lo); ir.store(b, hi); ir.br(joined);
      ir.setBlock(joined);
    };
    order(x1, x2, lowX, highX);
    order(y1, y2, lowY, highY);
    const clip = (lo, hi, size) => {
      const fix = fn.createBlock('clip');
      const next = fn.createBlock('clipped');
      ir.condbr(ir.icmp('slt', ir.load(I16, lo), k16(0)), fix, next);
      ir.setBlock(fix); ir.store(k16(0), lo); ir.br(next);
      ir.setBlock(next);
      const fix2 = fn.createBlock('clip');
      const next2 = fn.createBlock('clipped');
      ir.condbr(ir.icmp('sgt', ir.load(I16, hi), k16(size - 1)), fix2, next2);
      ir.setBlock(fix2); ir.store(k16(size - 1), hi); ir.br(next2);
      ir.setBlock(next2);
    };
    clip(lowX, highX, width);
    clip(lowY, highY, height);
    const rowY = ir.alloca(2, 'y');
    const checkY = fn.createBlock('check_y');
    const start = fn.createBlock('start');
    const row = fn.createBlock('row');
    const done = fn.createBlock('done');
    // Empty after clipping (a box wholly off-screen): nothing to draw.
    ir.condbr(ir.icmp('sgt', ir.load(I16, lowX), ir.load(I16, highX)), done, checkY);
    ir.setBlock(checkY);
    ir.condbr(ir.icmp('sgt', ir.load(I16, lowY), ir.load(I16, highY)), done, start);
    ir.setBlock(start);
    ir.store(ir.load(I16, lowY), rowY);
    ir.br(row);
    ir.setBlock(row);
    ir.call(IRType.VOID, refs.hsp_hspan, [ir.load(I16, lowX), ir.load(I16, highX), ir.load(I16, rowY)]);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, rowY), k16(1)), rowY);
    ir.condbr(ir.icmp('sgt', ir.load(I16, rowY), ir.load(I16, highY)), done, row);
    ir.setBlock(done);
    ir.ret();
  }

  // pos x,y: the current position, the start of 'line' without a start point. hsp_posx / hsp_posy set one coordinate each.
  const posX = module.addGlobal(new GlobalValue('hsp_gfx_posx', { size: 2 }));
  const posY = module.addGlobal(new GlobalValue('hsp_gfx_posy', { size: 2 }));
  refs.hsp_gfx_posx = posX;
  refs.hsp_gfx_posy = posY;
  refs.hsp_gfx_cur = cur;
  {
    const { ir, params: [x] } = declare('hsp_posx', [I16]);
    ir.store(x, posX);
    ir.ret();
  }
  {
    const { ir, params: [y] } = declare('hsp_posy', [I16]);
    ir.store(y, posY);
    ir.ret();
  }

  // hsp_lineto(x2, y2): a straight line (Bresenham, both end points drawn, clipped pixel by pixel) from the current position
  // to (x2, y2); then (x2, y2) becomes the current position. The error terms are 32-bit so any 16-bit coordinates are safe.
  {
    const { fn, ir, params: [x2, y2] } = declare('hsp_lineto', [I16, I16]);
    const wide = v => ir.convert(Op.SEXT, I32, v);
    const k32 = v => constInt(I32, v | 0);
    const x = ir.alloca(2, 'x'); const y = ir.alloca(2, 'y');
    const err = ir.alloca(4, 'err');
    const e2slot = ir.alloca(4, 'e2');
    const dx = ir.alloca(4, 'dx'); const dy = ir.alloca(4, 'dy');
    const sx = ir.alloca(2, 'sx'); const sy = ir.alloca(2, 'sy');
    ir.store(ir.load(I16, posX), x);
    ir.store(ir.load(I16, posY), y);
    const abs = (value, store) => {
      const neg = fn.createBlock('neg'); const pos = fn.createBlock('pos'); const join = fn.createBlock('abs');
      ir.condbr(ir.icmp('slt', value, k32(0)), neg, pos);
      ir.setBlock(neg); ir.store(ir.unary(Op.NEG, I32, value), store); ir.br(join);
      ir.setBlock(pos); ir.store(value, store); ir.br(join);
      ir.setBlock(join);
    };
    const sign = (a, b, store) => {   // store 1 when a < b, else -1
      const up = fn.createBlock('up'); const down = fn.createBlock('down'); const join = fn.createBlock('sign');
      ir.condbr(ir.icmp('slt', a, b), up, down);
      ir.setBlock(up); ir.store(k16(1), store); ir.br(join);
      ir.setBlock(down); ir.store(k16(-1), store); ir.br(join);
      ir.setBlock(join);
    };
    abs(ir.binary(Op.SUB, I32, wide(x2), wide(ir.load(I16, x))), dx);
    abs(ir.binary(Op.SUB, I32, wide(y2), wide(ir.load(I16, y))), dy);
    ir.store(ir.unary(Op.NEG, I32, ir.load(I32, dy)), dy);          // dy is kept negative, as in Bresenham's integer form
    sign(ir.load(I16, x), x2, sx);
    sign(ir.load(I16, y), y2, sy);
    ir.store(ir.binary(Op.ADD, I32, ir.load(I32, dx), ir.load(I32, dy)), err);
    // Only the part of the longer axis that can be on screen is walked, so far-off ends cost nothing: jump to the first such
    // point (after k steps the other axis has moved round(k * minor / major), so the pixels are the same) and stop at the last.
    const stop = ir.alloca(2, 'stop');
    const step = fn.createBlock('step');
    const move = fn.createBlock('move');
    const done = fn.createBlock('done');
    const clip = xMajor => {
      const pos = xMajor ? x : y, sig = xMajor ? sx : sy, other = xMajor ? y : x, otherSig = xMajor ? sy : sx;
      const end = xMajor ? x2 : y2, lim = (xMajor ? width : height) - 1;
      const major = () => (xMajor ? ir.load(I32, dx) : ir.unary(Op.NEG, I32, ir.load(I32, dy)));
      const minor = () => (xMajor ? ir.unary(Op.NEG, I32, ir.load(I32, dy)) : ir.load(I32, dx));
      const k = ir.alloca(4, 'k');
      ir.store(k32(0), k);
      const block = name => fn.createBlock(name);
      const up = block('up'), down = block('down'), upIn = block('up_in'), upSkip = block('up_skip'), upEnd = block('up_end'),
        downIn = block('down_in'), downSkip = block('down_skip'), downEnd = block('down_end'), jump = block('jump'), far = block('far'), move_ = block('jumped');
      ir.store(end, stop);
      ir.condbr(ir.icmp('sgt', ir.load(I16, sig), k16(0)), up, down);
      ir.setBlock(up);                                    // rising: starts past the far edge, nothing; below 0, jump to 0
      ir.condbr(ir.icmp('sgt', ir.load(I16, pos), k16(lim)), done, upIn);
      ir.setBlock(upIn);
      ir.condbr(ir.icmp('slt', ir.load(I16, pos), k16(0)), upSkip, upEnd);
      ir.setBlock(upSkip); ir.store(ir.unary(Op.NEG, I32, wide(ir.load(I16, pos))), k); ir.br(upEnd);
      ir.setBlock(upEnd);
      const clampUp = block('clamp_up');
      ir.condbr(ir.icmp('sgt', end, k16(lim)), clampUp, jump);
      ir.setBlock(clampUp); ir.store(k16(lim), stop); ir.br(jump);
      ir.setBlock(down);                                  // falling: the mirror image
      ir.condbr(ir.icmp('slt', ir.load(I16, pos), k16(0)), done, downIn);
      ir.setBlock(downIn);
      ir.condbr(ir.icmp('sgt', ir.load(I16, pos), k16(lim)), downSkip, downEnd);
      ir.setBlock(downSkip); ir.store(ir.binary(Op.SUB, I32, wide(ir.load(I16, pos)), k32(lim)), k); ir.br(downEnd);
      ir.setBlock(downEnd);
      const clampDown = block('clamp_down');
      ir.condbr(ir.icmp('slt', end, k16(0)), clampDown, jump);
      ir.setBlock(clampDown); ir.store(k16(0), stop); ir.br(jump);
      ir.setBlock(jump);
      ir.condbr(ir.icmp('eq', ir.load(I32, k), k32(0)), step, far);
      ir.setBlock(far);                                   // the whole line is short of the screen when k passes its length
      ir.condbr(ir.icmp('sgt', ir.load(I32, k), major()), done, move_);
      ir.setBlock(move_);
      const q = ir.binary(Op.MUL, I32, ir.load(I32, k), minor());                       // fits 32 bits unsigned
      const whole = ir.binary(Op.UDIV, I32, q, major());
      const rest = ir.binary(Op.UREM, I32, q, major());
      const round = ir.convert(Op.ZEXT, I32, ir.icmp('uge', ir.binary(Op.SHL, I32, rest, k32(1)), major()));
      const n = ir.binary(Op.ADD, I32, whole, round);
      const narrow = v => ir.convert(Op.TRUNC, I16, v);
      ir.store(ir.binary(Op.ADD, I16, ir.load(I16, pos), ir.binary(Op.MUL, I16, narrow(ir.load(I32, k)), ir.load(I16, sig))), pos);
      ir.store(ir.binary(Op.ADD, I16, ir.load(I16, other), ir.binary(Op.MUL, I16, narrow(n), ir.load(I16, otherSig))), other);
      const along = ir.binary(Op.MUL, I32, ir.load(I32, k), ir.load(I32, xMajor ? dy : dx));
      const across = ir.binary(Op.MUL, I32, n, ir.load(I32, xMajor ? dx : dy));
      ir.store(ir.binary(Op.ADD, I32, ir.load(I32, err), ir.binary(Op.ADD, I32, along, across)), err);
      ir.br(step);
    };
    const moveX = fn.createBlock('move_x');
    const afterX = fn.createBlock('after_x');
    const moveY = fn.createBlock('move_y');
    const next = fn.createBlock('next');
    const checkY = fn.createBlock('check_y');
    const longX = fn.createBlock('long_x'), longY = fn.createBlock('long_y');
    const isLongX = ir.alloca(2, 'longx');
    ir.store(ir.convert(Op.ZEXT, I16, ir.icmp('sge', ir.load(I32, dx), ir.unary(Op.NEG, I32, ir.load(I32, dy)))), isLongX);
    ir.condbr(ir.icmp('ne', ir.load(I16, isLongX), k16(0)), longX, longY);
    ir.setBlock(longX); clip(true);
    ir.setBlock(longY); clip(false);
    ir.setBlock(step);
    ir.call(IRType.VOID, refs.hsp_pset, [ir.load(I16, x), ir.load(I16, y)]);
    const atX = fn.createBlock('at_x');
    ir.condbr(ir.icmp('ne', ir.load(I16, isLongX), k16(0)), atX, checkY);
    ir.setBlock(atX);
    ir.condbr(ir.icmp('eq', ir.load(I16, x), ir.load(I16, stop)), done, move);
    ir.setBlock(checkY);
    ir.condbr(ir.icmp('eq', ir.load(I16, y), ir.load(I16, stop)), done, move);
    ir.setBlock(move);
    const e2 = ir.binary(Op.SHL, I32, ir.load(I32, err), k32(1));
    ir.store(e2, e2slot);
    ir.condbr(ir.icmp('sge', ir.load(I32, e2slot), ir.load(I32, dy)), moveX, afterX);
    ir.setBlock(moveX);
    ir.store(ir.binary(Op.ADD, I32, ir.load(I32, err), ir.load(I32, dy)), err);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, x), ir.load(I16, sx)), x);
    ir.br(afterX);
    ir.setBlock(afterX);
    ir.condbr(ir.icmp('sle', ir.load(I32, e2slot), ir.load(I32, dx)), moveY, next);
    ir.setBlock(moveY);
    ir.store(ir.binary(Op.ADD, I32, ir.load(I32, err), ir.load(I32, dx)), err);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, y), ir.load(I16, sy)), y);
    ir.br(next);
    ir.setBlock(next);
    ir.br(step);
    ir.setBlock(done);
    ir.store(x2, posX);
    ir.store(y2, posY);
    ir.ret();
  }

  // hsp_isqrt(n): floor of the square root of an unsigned 32-bit number (bit by bit).
  {
    const params = [new Argument(I32, 'p0', 0)];
    const fn = module.addFunction(new IRFunction('hsp_isqrt', { returnType: I32, params, linkage: 'internal' }));
    refs.hsp_isqrt = module.addGlobal(new GlobalValue('hsp_isqrt', { isFunction: true, linkage: 'internal' }));
    const ir = new IRBuilder(fn);
    ir.setBlock(fn.createBlock('entry'));
    const k32 = v => constInt(I32, v | 0);
    const n = ir.alloca(4, 'n'); const res = ir.alloca(4, 'res'); const bit = ir.alloca(4, 'bit');
    ir.store(params[0], n);
    ir.store(k32(0), res);
    ir.store(k32(0x40000000), bit);
    const trim = fn.createBlock('trim'); const trimStep = fn.createBlock('trim_step');
    const loop = fn.createBlock('loop'); const body = fn.createBlock('body');
    const take = fn.createBlock('take'); const skip = fn.createBlock('skip'); const next = fn.createBlock('next'); const done = fn.createBlock('done');
    ir.br(trim);
    ir.setBlock(trim);
    ir.condbr(ir.icmp('ugt', ir.load(I32, bit), ir.load(I32, n)), trimStep, loop);
    ir.setBlock(trimStep);
    ir.store(ir.binary(Op.LSHR, I32, ir.load(I32, bit), k32(2)), bit);
    ir.br(trim);
    ir.setBlock(loop);
    ir.condbr(ir.icmp('ne', ir.load(I32, bit), k32(0)), body, done);
    ir.setBlock(body);
    const sum = ir.binary(Op.ADD, I32, ir.load(I32, res), ir.load(I32, bit));
    ir.condbr(ir.icmp('uge', ir.load(I32, n), sum), take, skip);
    ir.setBlock(take);
    ir.store(ir.binary(Op.SUB, I32, ir.load(I32, n), ir.binary(Op.ADD, I32, ir.load(I32, res), ir.load(I32, bit))), n);
    ir.store(ir.binary(Op.ADD, I32, ir.binary(Op.LSHR, I32, ir.load(I32, res), k32(1)), ir.load(I32, bit)), res);
    ir.br(next);
    ir.setBlock(skip);
    ir.store(ir.binary(Op.LSHR, I32, ir.load(I32, res), k32(1)), res);
    ir.br(next);
    ir.setBlock(next);
    ir.store(ir.binary(Op.LSHR, I32, ir.load(I32, bit), k32(2)), bit);
    ir.br(loop);
    ir.setBlock(done);
    ir.ret(ir.load(I32, res));
  }

  // hsp_cirq(A, B, v): half the width, in half pixels, of the ellipse A wide and B tall at the row whose center is v half
  // pixels from the ellipse's center: floor(sqrt(A*A*(B*B-v*v)/B/B)), worked out as ((A*w)/B*A)/B with w = B*B-v*v so it
  // stays inside 32 bits for ellipses up to 2000 pixels; a bigger one takes A*sqrt((B-v)*(B+v))/B, right to about A/B pixels.
  {
    const params = [new Argument(I32, 'p0', 0), new Argument(I32, 'p1', 1), new Argument(I32, 'p2', 2)];
    const fn = module.addFunction(new IRFunction('hsp_cirq', { returnType: I32, params, linkage: 'internal' }));
    refs.hsp_cirq = module.addGlobal(new GlobalValue('hsp_cirq', { isFunction: true, linkage: 'internal' }));
    const ir = new IRBuilder(fn);
    ir.setBlock(fn.createBlock('entry'));
    const [A, B, v] = params;
    const k32 = n => constInt(I32, n | 0);
    const huge = fn.createBlock('huge'), usual = fn.createBlock('usual');
    const over = ir.binary(Op.OR, I16, ir.convert(Op.ZEXT, I16, ir.icmp('sgt', A, k32(2000))), ir.convert(Op.ZEXT, I16, ir.icmp('sgt', B, k32(2000))));
    ir.condbr(ir.icmp('ne', over, k16(0)), huge, usual);
    ir.setBlock(huge);
    const av = ir.alloca(4, 'av'), a = ir.alloca(4, 'a'), b = ir.alloca(4, 'b');
    const cap = (value, limit, slot) => {                  // min(value, limit()) into slot
      const cut = fn.createBlock('cut'), keep = fn.createBlock('keep'), joined = fn.createBlock('capped');
      const top = limit();
      ir.condbr(ir.icmp('sgt', value, top), cut, keep);
      ir.setBlock(cut); ir.store(limit(), slot); ir.br(joined);
      ir.setBlock(keep); ir.store(value, slot); ir.br(joined);
      ir.setBlock(joined);
    };
    cap(A, () => k32(65535), a);
    cap(B, () => k32(65535), b);
    const neg = fn.createBlock('neg'), pos = fn.createBlock('pos'), abs = fn.createBlock('abs');
    const signed = ir.alloca(4, 'sv');
    ir.condbr(ir.icmp('slt', v, k32(0)), neg, pos);
    ir.setBlock(neg); ir.store(ir.unary(Op.NEG, I32, v), signed); ir.br(abs);
    ir.setBlock(pos); ir.store(v, signed); ir.br(abs);
    ir.setBlock(abs);
    cap(ir.load(I32, signed), () => ir.load(I32, b), av);
    const d = ir.binary(Op.MUL, I32, ir.binary(Op.SUB, I32, ir.load(I32, b), ir.load(I32, av)), ir.binary(Op.ADD, I32, ir.load(I32, b), ir.load(I32, av)));
    const root = ir.call(I32, refs.hsp_isqrt, [d]);
    ir.ret(ir.binary(Op.UDIV, I32, ir.binary(Op.MUL, I32, ir.load(I32, a), root), ir.load(I32, b)));
    ir.setBlock(usual);
    const w = ir.binary(Op.SUB, I32, ir.binary(Op.MUL, I32, B, B), ir.binary(Op.MUL, I32, v, v));
    const q = ir.binary(Op.UDIV, I32, ir.binary(Op.MUL, I32, A, w), B);
    const t = ir.binary(Op.UDIV, I32, ir.binary(Op.MUL, I32, q, A), B);
    ir.ret(ir.call(I32, refs.hsp_isqrt, [t]));
  }

  // hsp_circle(x1, y1, x2, y2, fill): the ellipse inscribed in the rectangle whose corners (both inclusive) are given; filled
  // when fill is not 0, otherwise just its outline. Each pixel row is sampled at its center, so a filled circle is a stack of
  // horizontal spans; the outline row is the part of the row's span not covered by the row just outside it.
  {
    const { fn, ir, params: [px1, py1, px2, py2, fill] } = declare('hsp_circle', [I16, I16, I16, I16, I16]);
    const wide = v => ir.convert(Op.SEXT, I32, v);
    const k32 = v => constInt(I32, v | 0);
    const x1 = ir.alloca(2, 'x1'); const y1 = ir.alloca(2, 'y1'); const x2 = ir.alloca(2, 'x2'); const y2 = ir.alloca(2, 'y2');
    const order = (a, b, lo, hi) => {
      const swap = fn.createBlock('swap'); const keep = fn.createBlock('keep'); const joined = fn.createBlock('ordered');
      ir.condbr(ir.icmp('sgt', a, b), swap, keep);
      ir.setBlock(swap); ir.store(b, lo); ir.store(a, hi); ir.br(joined);
      ir.setBlock(keep); ir.store(a, lo); ir.store(b, hi); ir.br(joined);
      ir.setBlock(joined);
    };
    order(px1, px2, x1, x2);
    order(py1, py2, y1, y2);
    const A = ir.alloca(4, 'A'); const B = ir.alloca(4, 'B'); const cs = ir.alloca(4, 'cs'); const ys = ir.alloca(4, 'ys');
    ir.store(ir.binary(Op.ADD, I32, ir.binary(Op.SUB, I32, wide(ir.load(I16, x2)), wide(ir.load(I16, x1))), k32(1)), A);
    ir.store(ir.binary(Op.ADD, I32, ir.binary(Op.SUB, I32, wide(ir.load(I16, y2)), wide(ir.load(I16, y1))), k32(1)), B);
    ir.store(ir.binary(Op.ADD, I32, wide(ir.load(I16, x1)), wide(ir.load(I16, x2))), cs);
    ir.store(ir.binary(Op.ADD, I32, wide(ir.load(I16, y1)), wide(ir.load(I16, y2))), ys);
    const done = fn.createBlock('done');
    // rows outside the screen are skipped
    const row = ir.alloca(2, 'row'); const last = ir.alloca(2, 'last');
    const v = ir.alloca(4, 'v'); const u = ir.alloca(4, 'u'); const left = ir.alloca(4, 'left'); const right = ir.alloca(4, 'right');
    const outerRow = ir.alloca(4, 'outer');
    const low = fn.createBlock('low'); const lowOk = fn.createBlock('low_ok'); const high = fn.createBlock('high'); const highOk = fn.createBlock('high_ok');
    ir.store(ir.load(I16, y1), row);
    ir.store(ir.load(I16, y2), last);
    ir.condbr(ir.icmp('slt', ir.load(I16, row), k16(0)), low, lowOk);
    ir.setBlock(low); ir.store(k16(0), row); ir.br(lowOk);
    ir.setBlock(lowOk);
    ir.condbr(ir.icmp('sgt', ir.load(I16, last), k16(height - 1)), high, highOk);
    ir.setBlock(high); ir.store(k16(height - 1), last); ir.br(highOk);
    ir.setBlock(highOk);
    const loop = fn.createBlock('row');
    ir.condbr(ir.icmp('sgt', ir.load(I16, row), ir.load(I16, last)), done, loop);
    ir.setBlock(loop);
    ir.store(ir.binary(Op.SUB, I32, ir.binary(Op.SHL, I32, wide(ir.load(I16, row)), k32(1)), ir.load(I32, ys)), v);
    ir.store(ir.call(I32, refs.hsp_cirq, [ir.load(I32, A), ir.load(I32, B), ir.load(I32, v)]), u);
    ir.store(ir.binary(Op.ASHR, I32, ir.binary(Op.ADD, I32, ir.binary(Op.SUB, I32, ir.load(I32, cs), ir.load(I32, u)), k32(1)), k32(1)), left);
    ir.store(ir.binary(Op.ASHR, I32, ir.binary(Op.ADD, I32, ir.load(I32, cs), ir.load(I32, u)), k32(1)), right);
    const narrow = value => ir.convert(Op.TRUNC, I16, value);
    const span = (a, b) => ir.call(IRType.VOID, refs.hsp_boxf, [narrow(a), ir.load(I16, row), narrow(b), ir.load(I16, row)]);
    const solid = fn.createBlock('solid'); const outline = fn.createBlock('outline');
    ir.condbr(ir.icmp('ne', fill, k16(0)), solid, outline);
    ir.setBlock(solid);
    span(ir.load(I32, left), ir.load(I32, right));
    const next = fn.createBlock('next');
    ir.br(next);
    ir.setBlock(outline);
    const mid = fn.createBlock('mid'); const edge = fn.createBlock('edge'); const inner = fn.createBlock('inner');
    ir.condbr(ir.icmp('eq', ir.load(I32, v), k32(0)), mid, edge);
    ir.setBlock(mid);                                       // the middle row: just the two end pixels
    span(ir.load(I32, left), ir.load(I32, left));
    span(ir.load(I32, right), ir.load(I32, right));
    ir.br(next);
    ir.setBlock(edge);
    // outerRow: the neighbor row on the outside: above for the top half, below for the bottom
    const above = fn.createBlock('above'); const below = fn.createBlock('below'); const joined = fn.createBlock('outer_row');
    ir.condbr(ir.icmp('slt', ir.load(I32, v), k32(0)), above, below);
    ir.setBlock(above); ir.store(ir.binary(Op.ADD, I32, ir.load(I32, v), k32(-2)), outerRow); ir.br(joined);
    ir.setBlock(below); ir.store(ir.binary(Op.ADD, I32, ir.load(I32, v), k32(2)), outerRow); ir.br(joined);
    ir.setBlock(joined);
    // the outermost row (|v| as large as the rectangle allows) has no row outside it: its whole span is the outline
    const top = fn.createBlock('whole');
    const under = fn.createBlock('under');
    ir.condbr(ir.icmp('sgt', ir.load(I32, outerRow), ir.binary(Op.SUB, I32, ir.load(I32, B), k32(1))), top, under);
    ir.setBlock(under);
    ir.condbr(ir.icmp('slt', ir.load(I32, outerRow), ir.binary(Op.SUB, I32, k32(1), ir.load(I32, B))), top, inner);
    ir.setBlock(top);
    span(ir.load(I32, left), ir.load(I32, right));
    ir.br(next);
    ir.setBlock(inner);
    const uo = ir.call(I32, refs.hsp_cirq, [ir.load(I32, A), ir.load(I32, B), ir.load(I32, outerRow)]);
    const leftOuter = ir.binary(Op.ASHR, I32, ir.binary(Op.ADD, I32, ir.binary(Op.SUB, I32, ir.load(I32, cs), uo), k32(1)), k32(1));
    const rightOuter = ir.binary(Op.ASHR, I32, ir.binary(Op.ADD, I32, ir.load(I32, cs), uo), k32(1));
    span(ir.load(I32, left), leftOuter);
    span(rightOuter, ir.load(I32, right));
    ir.br(next);
    ir.setBlock(next);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, row), k16(1)), row);
    ir.condbr(ir.icmp('sgt', ir.load(I16, row), ir.load(I16, last)), done, loop);
    ir.setBlock(done);
    ir.ret();
  }

  // hsp_fatal(): a run-time error in a graphics program (array overflow, bad object, division by zero). The ROM is paged
  // out, so nothing can be printed: the background color and border turn red. In a real build it then stops
  // (the user presses reset); in a test build (exit 'return') it returns so the screen can be inspected.
  {
    const { ir } = declare('hsp_fatal', []);
    write(ir, 0xffb0, 0x24);
    write(ir, 0xff9a, 0x24);
    if (exit === 'reset') ir.asm('\tBRA\t*');
    ir.ret();
  }

  // hsp_exit(): leave the program. 'reset' hands the machine back through the reset vector
  // (the stock ROM comes back and BASIC restarts); 'return' just returns, for tests.
  {
    const { ir } = declare('hsp_exit', []);
    if (exit === 'reset') {
      ir.asm('\tORCC\t#$50\n\tSTA\t$FFDE\n\tJMP\t[$FFFE]');
    }
    ir.ret();
  }
  // hsp_cls_blast: fill the whole bitmap with the drawing color by stack-blasting. For each physical block
  // it maps the block at $A000, points S at the end of the part to fill and pushes 8 bytes at a time
  // (PSHS U,Y,X,D). Interrupts are off for the whole program (see hsp_screen), so using S as a data
  // pointer is safe; S is saved and restored around it. The bank cache is invalidated on exit.
  const blast = [];
  blast.push('        SECTION .text');
  blast.push('        EXPORT  hsp_cls_blast');
  blast.push('        IMPORT  hsp_gfx_color');
  blast.push('        IMPORT  hsp_gfx_bank');
  blast.push('hsp_cls_blast');
  blast.push('        PSHS    U,Y,X,D,CC');
  blast.push('        ORCC    #$50');                   // S is the fill pointer: no interrupt may push onto the screen
  blast.push('        STS     hsp_blast_s');
  for (let block = 0, left = total; left > 0; block++, left -= 0x2000) {
    const length = Math.min(0x2000, left);
    blast.push(`        LDB     #${hex(firstBlock + block)}`);
    blast.push('        STB     >$FFA5');
    blast.push('        LDA     >hsp_gfx_color');
    blast.push('        TFR     A,B');
    blast.push('        TFR     D,X');
    blast.push('        TFR     D,Y');
    blast.push('        TFR     D,U');
    blast.push(`        LDS     #${hex(blastWindow + length)}`);
    blast.push(`hsp_blast_${block}`);
    if (length % 64 === 0) {
      for (let k = 0; k < 8; k++) blast.push('        PSHS    U,Y,X,D');
    } else {
      blast.push('        PSHS    U,Y,X,D');
    }
    blast.push(`        CMPS    #${hex(blastWindow)}`);
    blast.push(`        BNE     hsp_blast_${block}`);
  }
  blast.push('        LDS     hsp_blast_s');
  blast.push('        LDA     #$FF');
  blast.push('        STA     >hsp_gfx_bank');
  blast.push('        PULS    CC,D,X,Y,U');
  blast.push('        RTS');
  blast.push('hsp_blast_s FDB   0');
  // Compiled sprites. defineSprite({ id, width, height, pixels, transparent, evenOnly }) generates the draw
  // routines (assembly) and the IR function hsp_sprput_<id>(x, y), which clips the whole sprite to the screen
  // (a sprite not entirely on screen is not drawn), maps the window and calls the routine.
  const objects = [];
  objects.push({ name: 'hsp_palld.asm', resident: true, text: ['        SECTION .text', '        EXPORT  hsp_palld_rgb', '        EXPORT  hsp_palld_tv',
    'hsp_palld_rgb', '        LDX     #hsp_pal_rgb', '        BRA     hsp_pal_go', 'hsp_palld_tv', '        LDX     #hsp_pal_tv',
    'hsp_pal_go', '        PSHS    Y', '        LDY     #$FFB0', '        LDB     #16',
    'hsp_pal_lp', '        LDA     ,X+', '        STA     ,Y+', '        DECB', '        BNE     hsp_pal_lp', '        PULS    Y,PC',
    'hsp_pal_rgb', `        FCB     ${palette.join(',')}`, 'hsp_pal_tv', `        FCB     ${compositePalette.join(',')}`, ''].join('\n') });
  const sprites = new Map();
  // withPut: also make the sprput entry (a stub, an IR wrapper and, when banked, a veneer). A sprite that only objects draw
  // does not need it, and each veneer is 12 resident bytes.
  function defineSprite({ id, width: sw, height: sh, pixels, transparent = 0, evenOnly = false, withPut = true }) {
    if (sw < 1 || sh < 1 || sw > 128 || sh > 96) throw new Error(`Sprite ${id} must be 1-128 wide and 1-96 high.`);
    const name = `hsp_spr_${id}`;
    const even = compileSprite({ name, width: sw, height: sh, pixels, transparent }, { stride: pitch, odd: false });
    const odd = evenOnly ? null : compileSprite({ name, width: sw, height: sh, pixels, transparent }, { stride: pitch, odd: true });
    const text = [
      '        SECTION .text', ...(withPut ? [`        EXPORT  ${name}`] : []), `        EXPORT  ${even.label}`, ...(odd ? [`        EXPORT  ${odd.label}`] : []),
      ...(withPut ? [`${name}`, '        LDX     2,S', ...(evenOnly ? [] : ['        TST     5,S', `        BEQ     ${even.label}`, `        JMP     ${odd.label}`])] : []),
      even.text.trimEnd(), ...(odd ? [odd.text.trimEnd()] : []), '',
    ].join('\n');
    objects.push({ name: `${name}.asm`, text });
    if (!withPut) {
      sprites.set(id, { ref: null, draw: null, width: sw, height: sh, even, odd, evenOnly });
      return sprites.get(id);
    }
    const draw = module.addGlobal(new GlobalValue(name, { isFunction: true }));
    const params = [new Argument(I16, 'p0', 0), new Argument(I16, 'p1', 1)];
    const fn = module.addFunction(new IRFunction(`hsp_sprput_${id}`, { returnType: IRType.VOID, params, linkage: 'internal' }));
    const ref = module.addGlobal(new GlobalValue(`hsp_sprput_${id}`, { isFunction: true, linkage: 'internal' }));
    const ir = new IRBuilder(fn);
    ir.setBlock(fn.createBlock('entry'));
    const [x, y] = params;
    const skip = fn.createBlock('skip');
    const draws = fn.createBlock('draws');
    const chain = (cond, next) => { ir.condbr(cond, next, skip); ir.setBlock(next); };
    chain(ir.icmp('sge', x, k16(0)), fn.createBlock('x_ok'));
    chain(ir.icmp('sle', ir.binary(Op.ADD, I16, x, k16(sw)), k16(width)), fn.createBlock('x_fits'));
    chain(ir.icmp('sge', y, k16(0)), fn.createBlock('y_ok'));
    ir.condbr(ir.icmp('sle', ir.binary(Op.ADD, I16, y, k16(sh)), k16(height)), draws, skip);
    ir.setBlock(draws);
    const offset = ir.binary(Op.ADD, I16, ir.binary(Op.MUL, I16, bufferRow(ir, y), k16(pitch)), ir.binary(Op.LSHR, I16, x, k16(1)));
    select(fn, ir, ir.binary(Op.ADD, I8, ir.convert(Op.TRUNC, I8, ir.binary(Op.LSHR, I16, offset, k16(13))), k8(firstBlock)));
    const address = ir.binary(Op.ADD, PTR, at(windowBase), ir.binary(Op.AND, I16, offset, k16(0x1fff)));
    ir.call(IRType.VOID, draw, [address, evenOnly ? k16(0) : ir.binary(Op.AND, I16, x, k16(1))]);
    ir.ret();
    ir.setBlock(skip);
    ir.ret();
    sprites.set(id, { ref, draw, width: sw, height: sh, even, odd, evenOnly });
    return sprites.get(id);
  }


  // Tiles: opaque pictures (terrain) that are copied one pixel row at a time. defineTile({ id, width, height, pixels })
  // keeps the packed rows in the image (width/2 bytes per row) and makes hsp_tilerow_<id>(x, y, r): copy row r of
  // the tile (r wraps at the tile height) to screen row y at column x (rounded down to even), into both copies of
  // the row in a scrolling buffer. A strip that does not fit between column 0 and the right edge, or a y off the
  // screen, is ignored. Transparent pixels are copied like any other (a tile has no see-through color).
  const tiles = new Map();
  function defineTile({ id, width: tw, height: th, pixels }) {
    if (tw < 2 || tw > 128 || tw % 2) throw new Error(`Tile ${id} must be an even width from 2 to 128.`);
    if (th < 1 || th > 255) throw new Error(`Tile ${id} must be 1 to 255 rows high.`);
    const bytes = tw / 2;
    const lines = [];
    for (let y = 0; y < th; y++) {
      const row = [];
      for (let k = 0; k < bytes; k++) row.push(((pixels[y * tw + 2 * k] & 15) << 4) | (pixels[y * tw + 2 * k + 1] & 15));
      for (let k = 0; k < row.length; k += 16) lines.push(`        FCB     ${row.slice(k, k + 16).map(v => '$' + v.toString(16).padStart(2, '0')).join(',')}`);
    }
    const pairs = bytes >> 1;
    const copy = [];
    for (let k = 0; k < pairs; k++) copy.push('        LDD     ,X++', '        STD     ,U++');
    if (bytes & 1) copy.push('        LDA     ,X+', '        STA     ,U+');
    objects.push({
      name: `hsp_tile_${id}.asm`,
      text: ['        SECTION .text', `        EXPORT  hsp_tcopy_${id}`,
        `hsp_tcopy_${id}`, '        PSHS    U', '        LDU     4,S', '        LDB     7,S', `        LDA     #${bytes}`, '        MUL',
        `        LDX     #hsp_tile_${id}`, '        LEAX    D,X', ...copy, '        PULS    U,PC',
        `hsp_tile_${id}`, ...lines, ''].join('\n'),
    });
    const copyRef = module.addGlobal(new GlobalValue(`hsp_tcopy_${id}`, { isFunction: true }));
    const raw = declare(`hsp_tilerow_raw_${id}`, [I16, I16, I16]);
    {
      const { fn, ir, params: [x, row, r] } = raw;
      const offset = ir.binary(Op.ADD, I16, ir.binary(Op.MUL, I16, row, k16(pitch)), ir.binary(Op.LSHR, I16, x, k16(1)));
      select(fn, ir, ir.binary(Op.ADD, I8, ir.convert(Op.TRUNC, I8, ir.binary(Op.LSHR, I16, offset, k16(13))), k8(firstBlock)));
      const address = ir.binary(Op.ADD, PTR, at(windowBase), ir.binary(Op.AND, I16, offset, k16(0x1fff)));
      ir.call(IRType.VOID, copyRef, [address, r]);
      ir.ret();
    }
    const strip = declare(`hsp_tilerow_${id}`, [I16, I16, I16]);
    {
      const { fn, ir, params: [x0, y, r0] } = strip;
      const skip = fn.createBlock('skip');
      const go = fn.createBlock('go');
      const x = ir.binary(Op.AND, I16, x0, k16(0xfffe));
      const checkY = fn.createBlock('check_y');
      ir.condbr(ir.icmp('ule', x, k16(width - tw)), checkY, skip);
      ir.setBlock(checkY);
      ir.condbr(ir.icmp('ult', y, k16(height)), go, skip);
      ir.setBlock(go);
      const rem = ir.binary(Op.SREM, I16, r0, k16(th));
      const r = ir.binary(Op.ADD, I16, rem, ir.binary(Op.AND, I16, ir.binary(Op.ASHR, I16, rem, k16(15)), k16(th)));
      const row = bufferRow(ir, y);
      ir.call(IRType.VOID, refs[`hsp_tilerow_raw_${id}`], [x, row, r]);
      withMirror(fn, ir, row, other => ir.call(IRType.VOID, refs[`hsp_tilerow_raw_${id}`], [x, other, r]));
      ir.ret();
      ir.setBlock(skip);
      ir.ret();
    }
    tiles.set(id, { ref: refs[`hsp_tilerow_${id}`], width: tw, height: th });
    return tiles.get(id);
  }


  // Terrain for a double-buffered screen: a pattern of `virtual` rows by 128 bytes that repeats down both pages.
  // defineTerrain({ pattern, tiles }) keeps it (pattern: virtual*128 packed bytes, or null for all color 0) and makes
  // hsp_terrain(), which copies it into every row of both pages. Objects are erased by copying pattern rows back.
  // tiles ({ count, cw, shift, columns }) adds hsp_terrmap(slot, tile): each tile is kept as a column of `virtual` rows
  // by cw bytes, and terrmap copies one into map slot `slot` of the pattern (odd slots start `shift` rows down, as the
  // layout built from the terrain commands does). With terrainPage the data lives in that page, not in the image.
  let terrainDefined = false;
  const mapTerrain = () => (terrainPage === null ? [] : [`        LDA     #${hex(terrainPage)}`, '        STA     >$FFA7']);
  const unmapTerrain = () => (terrainPage === null ? [] : ['        LDA     #$3F', '        STA     >$FFA7']);
  function defineTerrain({ pattern = null, tiles = null, map = null } = {}) {
    if (!paged) throw new Error("'terrain' needs a double-buffered screen: screen 0,256,200,24,2.");
    if (terrainDefined) throw new Error('The terrain is already defined.');
    terrainDefined = true;
    if (mapMode) return defineMap(map ?? { count: 1, data: new Uint8Array(tileH * 8) });
    const fcb = bytes => {
      const out = [];
      for (let k = 0; k < bytes.length; k += 16) out.push(`        FCB     ${Array.from(bytes.slice(k, k + 16), v => '$' + v.toString(16).padStart(2, '0')).join(',')}`);
      return out;
    };
    const D = ['        SECTION .text', '        EXPORT  hsp_pat', 'hsp_pat', ...fcb(pattern ?? new Uint8Array(virtual * pitch))];
    const colBytes = tiles ? virtual * tiles.cw : 0;
    if (tiles) {
      D.push('        EXPORT  hsp_ttab', 'hsp_ttab');
      for (let k = 0; k < tiles.count; k++) D.push(`        FDB     hsp_tiles+${k * colBytes}`);
      D.push('hsp_tiles', ...fcb(tiles.columns));
    }
    objects.push({ name: 'hsp_tdata.asm', text: D.join('\n') + '\n', bank: terrainPage, dataLabels: ['hsp_pat', 'hsp_ttab', 'hsp_tiles'] });
    const L = ['        SECTION .text', '        EXPORT  hsp_terrain', '        IMPORT  hsp_gfx_bank', '        IMPORT  hsp_pat'];
    L.push('hsp_terrain', '        PSHS    U,Y,X,D', ...mapTerrain(), '        LDD     #0', '        STD     >hsp_t_row', '        STD     >hsp_t_j', '        CLR     >hsp_t_ph', 'hsp_t_loop',
      '        LDA     >hsp_t_row', '        ASLA', '        ASLA', '        LDB     >hsp_t_row+1', '        LSRB', '        LSRB', '        LSRB', '        LSRB', '        LSRB', '        LSRB',
      '        PSHS    A', '        ADDB    ,S+', '        ADDB    #$30', '        STB     >$FFA4',
      '        LDB     >hsp_t_row+1', '        ANDB    #63', '        LDA     #128', '        MUL', '        ADDD    #$8000', '        TFR     D,X',
      '        LDA     >hsp_t_ph', '        LDB     #128', '        MUL', '        ADDD    #hsp_pat', '        TFR     D,Y');
    for (let k = 0; k < pitch / 2; k++) L.push('        LDD     ,Y++', '        STD     ,X++');
    L.push('        LDD     >hsp_t_row', '        ADDD    #1', '        STD     >hsp_t_row', '        LDD     >hsp_t_j', '        ADDD    #1', '        STD     >hsp_t_j',
      `        CMPD    #${pageRows}`, '        BNE     hsp_t_np', '        LDD     #0', '        STD     >hsp_t_j', '        CLR     >hsp_t_ph', '        BRA     hsp_t_chk',
      'hsp_t_np', '        INC     >hsp_t_ph', '        LDA     >hsp_t_ph', `        CMPA    #${virtual}`, '        BLO     hsp_t_chk', '        CLR     >hsp_t_ph',
      'hsp_t_chk', '        LDD     >hsp_t_row', `        CMPD    #${2 * pageRows}`, '        LBNE    hsp_t_loop',
      ...unmapTerrain(), '        LDA     #$FF', '        STA     >hsp_gfx_bank', '        PULS    D,X,Y,U,PC');
    if (tiles) {
      // hsp_terrmap(slot, tile): after PSHS U,Y the slot's low byte is at 7,S and the tile's at 9,S. Out of range = fatal.
      const slots = pitch / tiles.cw;
      L.push('        EXPORT  hsp_terrmap', '        IMPORT  hsp_ttab',
        'hsp_terrmap', '        PSHS    U,Y', '        LDD     6,S', `        CMPD    #${slots}`, '        BHS     hsp_tm_bad', '        LDD     8,S', `        CMPD    #${tiles.count}`, '        BHS     hsp_tm_bad',
        ...mapTerrain(),
        '        LDB     9,S', '        ASLB', '        LDX     #hsp_ttab', '        ABX', '        LDU     ,X',
        '        TFR     U,D', `        ADDD    #${colBytes}`, '        STD     >hsp_tm_end',
        '        LDA     7,S', '        ANDA    #1', '        BEQ     hsp_tm_s0', `        LDD     #${tiles.shift * tiles.cw}`, '        BRA     hsp_tm_s1', 'hsp_tm_s0', '        LDD     #0', 'hsp_tm_s1', '        LEAY    D,U',
        '        LDA     7,S', `        LDB     #${tiles.cw}`, '        MUL', '        ADDD    #hsp_pat', '        TFR     D,X',
        `        LDA     #${virtual}`, '        STA     >hsp_tm_n', 'hsp_tm_loop');
      for (let k = 0; k < tiles.cw >> 1; k++) L.push('        LDD     ,Y++', '        STD     ,X++');
      if (tiles.cw & 1) L.push('        LDA     ,Y+', '        STA     ,X+');
      L.push(`        LEAX    ${pitch - tiles.cw},X`, '        CMPY    >hsp_tm_end', '        BLO     hsp_tm_ok', `        LEAY    -${colBytes},Y`, 'hsp_tm_ok',
        '        DEC     >hsp_tm_n', '        BNE     hsp_tm_loop', ...unmapTerrain(), '        PULS    Y,U,PC',
        // Out of range: the run-time error picture of hsp_fatal (red background and border), then stop.
        'hsp_tm_bad', '        LDA     #$24', '        STA     >$FFB0', '        STA     >$FF9A', ...(exit === 'reset' ? ['hsp_tm_stop', '        BRA     hsp_tm_stop'] : []), '        PULS    Y,U,PC',
        '        SECTION .bss', 'hsp_tm_end', '        RMB     2', 'hsp_tm_n', '        RMB     1');
      refs.hsp_terrmap = module.addGlobal(new GlobalValue('hsp_terrmap', { isFunction: true }));
    }
    L.push('        SECTION .bss', 'hsp_t_row', '        RMB     2', 'hsp_t_j', '        RMB     2', 'hsp_t_ph', '        RMB     1', '');
    objects.push({ name: 'hsp_terrain.asm', text: L.join('\n') });
    return refs.hsp_terrain;
  }

  // The scrolling tile map of a 160x200 double-buffered screen (mapMode). Tiles are 16 pixels (8 bytes) wide and tileH rows
  // high, kept row by row (tileH*8 bytes each) with a table of their addresses (hsp_ttab). The map is a ring of `ringRows`
  // map rows of 10 tile numbers (hsp_map); map row r covers world rows r*tileH to r*tileH+tileH-1 and lives in ring row
  // r mod ringRows. All of it is in the terrain page, mapped at $E000 while it is read.
  // Each page remembers the world row at its top (W), that row's buffer row s = W mod 200, its tile row t = W mod tileH and
  // its ring row m. The page being drawn keeps them in hsp_m_w, hsp_gfx_sv, hsp_m_t, hsp_m_m; the shown page's are saved in
  // hsp_m_w2.. and hsp_mflip swaps them after each redraw. hsp_mscroll(n) moves the page being drawn to world row n: moving up
  // (n < W, the world slides down the screen) draws only the new rows at the top; moving down or by 200 rows or more redraws
  // the page. Objects are erased by copying the tiles back (hsp_merase): no saved pixels.
  function defineMap({ count, data, see = count }) {
    const cells = 10;
    let ringRows = 1;
    while (ringRows < Math.ceil(height / tileH) + 3) ringRows *= 2;
    const R1 = ringRows - 1;
    // Each tile is kept twice side by side (16 bytes a row), so a piece of an object over two equal tiles (the usual case:
    // a stage's ground is mostly one tile) is put back in one copy.
    const tileBytes = tileH * 16;
    const doubled = new Uint8Array(count * tileBytes);
    for (let k = 0; k < count; k++) for (let r = 0; r < tileH; r++) for (let b = 0; b < 16; b++) doubled[k * tileBytes + r * 16 + b] = data[(k * tileH + r) * 8 + (b & 7)];
    // A see-through tile (terrain flag 8, numbers see and up) keeps its own pixels in its second copy (bytes 8-15 of a
    // row; color 0 = see-through) and is drawn from its first copy, made from them over a ground tile: tile 0 at first,
    // then whatever hsp_tback is given (terrback). The erase never treats it as equal to its neighbor, so its second
    // copy is never drawn.
    const over = (own, ground) => ((own & 0xf0) ? own & 0xf0 : ground & 0xf0) | ((own & 0x0f) ? own & 0x0f : ground & 0x0f);
    for (let k = see; k < count; k++) for (let r = 0; r < tileH; r++) for (let b = 0; b < 8; b++) doubled[k * tileBytes + r * 16 + b] = over(doubled[k * tileBytes + r * 16 + 8 + b], doubled[r * 16 + b]);
    const fcb = bytes => {
      const out = [];
      for (let k = 0; k < bytes.length; k += 16) out.push(`        FCB     ${Array.from(bytes.slice(k, k + 16), v => '$' + v.toString(16).padStart(2, '0')).join(',')}`);
      return out;
    };
    // The terrain page: the tile table, the map ring, the tiles, and the copy loops the erase uses (they run with the page
    // mapped, so they live there and cost the image nothing). hsp_mcN: copy B rows of N bytes from U (16 bytes a row) to X
    // (80 bytes a row), two rows a pass.
    const D = ['        SECTION .text', '        EXPORT  hsp_ttab', '        EXPORT  hsp_map', '        EXPORT  hsp_mc_tab', '        IMPORT  hsp_m_rows', 'hsp_ttab'];
    // The terrain page holds the first tiles: 5,860 bytes of them (15 of 24 rows; the page's other 1,820 are the copy loops,
    // the tile table and the map ring), less what a bigger map ring or table takes. More
    // go to low RAM from $0100, which BASIC used but the game does not (the terrain page overwrites BASIC's ROM copy, so
    // BASIC is gone): they are staged in a screen block and hsp_boot copies them there (hsp-native.js), with the
    // program's variables above them, below $3000.
    const inPage = Math.min(count, Math.floor((5860 - Math.max(0, ringRows * cells - 160) - 2 * Math.max(0, count - 15)) / tileBytes)), lowBase = 0x0100;   // (hsp-native.js lowBasicGone)
    const lowRoom = 0x3000 - lowBase - 0x400;   // keep 1K for the variables at least
    if ((count - inPage) * tileBytes > lowRoom) throw new Error(`The tile map holds at most ${inPage + Math.floor(lowRoom / tileBytes)} tiles of ${tileH} rows (this program has ${count}).`);
    for (let k = 0; k < count; k++) D.push(k < inPage ? `        FDB     hsp_tiles+${k * tileBytes}` : `        FDB     $${(lowBase + (k - inPage) * tileBytes).toString(16).toUpperCase()}`);
    if (count > inPage) objects.push({ name: 'hsp_tlow', low: { address: lowBase, bytes: doubled.slice(inPage * tileBytes) } });
    D.push('hsp_map', `        RMB     ${ringRows * cells}`, 'hsp_mc_tab');
    for (let n = 1; n <= 16; n++) D.push(`        FDB     hsp_mc${n}`);
    const copyRow = (n, su, sx) => {
      const out = [];
      for (let k = 0; k + 1 < n; k += 2) out.push(`        LDD     ${su + k},U`, `        STD     ${sx + k},X`);
      if (n & 1) out.push(`        LDA     ${su + n - 1},U`, `        STA     ${sx + n - 1},X`);
      return out;
    };
    for (let n = 1; n <= 16; n++) {
      D.push(`hsp_mc${n}`, '        LSRB', '        STB     >hsp_m_rows', `        BCC     hsp_mc${n}_e`, ...copyRow(n, 0, 0), '        LEAU    16,U', '        LEAX    80,X', '        TST     >hsp_m_rows', `        BEQ     hsp_mc${n}_x`,
        `hsp_mc${n}_e`, `hsp_mc${n}_l`, ...copyRow(n, 0, 0), ...copyRow(n, 16, 80), '        LEAU    32,U', '        LEAX    160,X',
        '        DEC     >hsp_m_rows', `        BNE     hsp_mc${n}_l`, `hsp_mc${n}_x`, '        RTS');
    }
    D.push('hsp_tiles', ...fcb(doubled.slice(0, inPage * tileBytes)));
    if (see < count) {
      // hsp_tback: A = ground tile; redraw the first copy of every see-through tile from its own pixels over that tile's.
      D.push('        EXPORT  hsp_tback', '        IMPORT  hsp_tb_g', '        IMPORT  hsp_tb_k', '        IMPORT  hsp_tb_r', '        IMPORT  hsp_tb_c',
        'hsp_tback', '        ASLA', '        LDX     #hsp_ttab', '        LDY     A,X', '        STY     >hsp_tb_g', `        LDB     #${see}`,
        'hsp_tb_t', '        STB     >hsp_tb_k', '        ASLB', '        LDX     #hsp_ttab', '        LDU     B,X', '        LDY     >hsp_tb_g', `        LDA     #${tileH}`, '        STA     >hsp_tb_r',
        'hsp_tb_row', '        LDB     #8', '        STB     >hsp_tb_c',
        'hsp_tb_b', '        LDA     8,U', '        BITA    #$F0', '        BNE     hsp_tb_h', '        LDB     ,Y', '        ANDB    #$F0', '        PSHS    B', '        ORA     ,S+',
        'hsp_tb_h', '        BITA    #$0F', '        BNE     hsp_tb_l', '        LDB     ,Y', '        ANDB    #$0F', '        PSHS    B', '        ORA     ,S+',
        'hsp_tb_l', '        STA     ,U+', '        LEAY    1,Y', '        DEC     >hsp_tb_c', '        BNE     hsp_tb_b',
        '        LEAU    8,U', '        LEAY    8,Y', '        DEC     >hsp_tb_r', '        BNE     hsp_tb_row',
        '        LDB     >hsp_tb_k', '        INCB', `        CMPB    #${count}`, '        BNE     hsp_tb_t', '        RTS');
    }
    const dataLabels = ['hsp_ttab', 'hsp_map', 'hsp_tiles', 'hsp_mc_tab', ...(see < count ? ['hsp_tback'] : [])];
    for (let n = 1; n <= 16; n++) dataLabels.push(`hsp_mc${n}`, `hsp_mc${n}_e`, `hsp_mc${n}_l`, `hsp_mc${n}_x`);
    objects.push({ name: 'hsp_tdata.asm', text: D.join('\n') + '\n', bank: terrainPage, dataLabels });
    const L = ['        SECTION .text', '        EXPORT  hsp_terrain', '        EXPORT  hsp_mscroll', '        EXPORT  hsp_mflip', '        EXPORT  hsp_terrmap', '        EXPORT  hsp_terrcell', '        EXPORT  hsp_merase', '        EXPORT  hsp_m_rows', ...(see < count ? ['        EXPORT  hsp_terrback', '        EXPORT  hsp_tb_g', '        EXPORT  hsp_tb_k', '        EXPORT  hsp_tb_r', '        EXPORT  hsp_tb_c', '        IMPORT  hsp_tback'] : []),
      '        IMPORT  hsp_gfx_bank', '        IMPORT  hsp_gfx_sv', '        IMPORT  hsp_gfx_page', '        IMPORT  hsp_gfx_scroll', '        IMPORT  hsp_ttab', '        IMPORT  hsp_map', '        IMPORT  hsp_mc_tab'];
    const o = (...lines) => L.push(...lines.map(line => (/^hsp_/.test(line) ? line : '        ' + line)));
    // Map the screen window at the block of offset D (0..63,999 in the two pages) and point X at it.
    const windowAt = () => o('STD     >hsp_m_off', 'TFR     A,B', 'LSRB', 'LSRB', 'LSRB', 'LSRB', 'LSRB', 'ADDB    #$30', 'STB     >hsp_gfx_bank', 'STB     >$FFA4', 'INCB', 'STB     >$FFA5', 'INCB', 'STB     >$FFA6',
      'LDD     >hsp_m_off', 'ANDA    #$1F', 'ADDA    #$80', 'TFR     D,X');
    // D = row (0..799) -> D = row*80
    const times80 = () => o('ASLB', 'ROLA', 'ASLB', 'ROLA', 'ASLB', 'ROLA', 'ASLB', 'ROLA', 'STD     >hsp_m_tmp', 'ASLB', 'ROLA', 'ASLB', 'ROLA', 'ADDD    >hsp_m_tmp');
    const pageRow = label => o('TST     >hsp_gfx_page', `BEQ     ${label}`, 'ADDD    #400', label);
    // hsp_mrow: draw world row (ring row hsp_m_rm, tile row hsp_m_rt) into buffer row hsp_m_rb and rb+200 of the page being drawn.
    o('hsp_mrow', 'LDD     >hsp_m_rb'); pageRow('hsp_mr_p'); times80(); windowAt();
    o('LDA     >hsp_m_rm', `LDB     #${cells}`, 'MUL', 'ADDD    #hsp_map', 'TFR     D,Y', 'LDA     >hsp_m_rt', 'LDB     #16', 'MUL', 'STD     >hsp_m_t8', `LDA     #${cells}`, 'STA     >hsp_m_n',
      'hsp_mr_cell', 'LDB     ,Y+', 'ASLB', 'LDU     #hsp_ttab', 'LDU     B,U', 'LDD     >hsp_m_t8', 'LEAU    D,U');
    for (let k = 0; k < 8; k += 2) o(`LDD     ${k},U`, `STD     ${16000 + k},X`, `STD     ${k},X`);
    o('LEAX    8,X', 'DEC     >hsp_m_n', 'BNE     hsp_mr_cell', 'RTS');
    // hsp_mfull: draw all 200 rows of the page being drawn from its own place in the map.
    o('hsp_mfull', 'LDD     >hsp_gfx_sv', 'STD     >hsp_m_rb', 'LDA     >hsp_m_t', 'STA     >hsp_m_rt', 'LDA     >hsp_m_m', 'STA     >hsp_m_rm', 'LDD     #200', 'STD     >hsp_m_cnt',
      'hsp_mf_loop', 'JSR     hsp_mrow', 'LDD     >hsp_m_rb', 'ADDD    #1', 'CMPD    #200', 'BNE     hsp_mf_b', 'LDD     #0', 'hsp_mf_b', 'STD     >hsp_m_rb',
      'INC     >hsp_m_rt', 'LDA     >hsp_m_rt', `CMPA    #${tileH}`, 'BNE     hsp_mf_t', 'CLR     >hsp_m_rt', 'LDA     >hsp_m_rm', 'INCA', `ANDA    #${R1}`, 'STA     >hsp_m_rm', 'hsp_mf_t',
      'LDD     >hsp_m_cnt', 'SUBD    #1', 'STD     >hsp_m_cnt', 'BNE     hsp_mf_loop', 'RTS');
    // hsp_mxch: swap the drawn page's place with the shown page's.
    o('hsp_mxch');
    for (const [a, b, size] of [['hsp_m_w', 'hsp_m_w2', 2], ['hsp_gfx_sv', 'hsp_m_s2', 2], ['hsp_m_t', 'hsp_m_t2', 1], ['hsp_m_m', 'hsp_m_m2', 1]]) {
      if (size === 2) o(`LDD     >${a}`, `LDX     >${b}`, `STD     >${b}`, `STX     >${a}`);
      else o(`LDA     >${a}`, `LDB     >${b}`, `STA     >${b}`, `STB     >${a}`);
    }
    o('RTS');
    // hsp_mflip: after redraw has switched pages, take up the new page's place and set the buffer row of its top.
    o('hsp_mflip', 'PSHS    U,Y,X,D', 'BSR     hsp_mxch', 'BSR     hsp_mtop', 'JSR     hsp_mqrun', 'PULS    D,X,Y,U,PC');
    o('hsp_mtop', 'LDD     >hsp_gfx_sv'); pageRow('hsp_mt_p'); o('STD     >hsp_gfx_scroll', 'RTS');
    // hsp_mdiv: D (signed) / hsp_m_dv (16-bit, positive) -> hsp_m_q = floor quotient, hsp_m_rem = remainder (0 to dv-1).
    o('hsp_mdiv', 'CLR     >hsp_m_neg', 'TSTA', 'BPL     hsp_md_pos', 'COMA', 'COMB', 'ADDD    #1', 'INC     >hsp_m_neg', 'hsp_md_pos', 'STD     >hsp_m_q', 'LDD     #0', 'STD     >hsp_m_rem', 'LDX     #16',
      'hsp_md_loop', 'ASL     >hsp_m_q+1', 'ROL     >hsp_m_q', 'ROL     >hsp_m_rem+1', 'ROL     >hsp_m_rem', 'LDD     >hsp_m_rem', 'SUBD    >hsp_m_dv', 'BLO     hsp_md_no', 'STD     >hsp_m_rem', 'INC     >hsp_m_q+1',
      'hsp_md_no', 'LEAX    -1,X', 'BNE     hsp_md_loop', 'TST     >hsp_m_neg', 'BEQ     hsp_md_out', 'LDD     >hsp_m_q', 'COMA', 'COMB', 'ADDD    #1', 'STD     >hsp_m_q', 'LDD     >hsp_m_rem', 'BEQ     hsp_md_out',
      'LDD     >hsp_m_q', 'SUBD    #1', 'STD     >hsp_m_q', 'LDD     >hsp_m_dv', 'SUBD    >hsp_m_rem', 'STD     >hsp_m_rem', 'hsp_md_out', 'RTS');
    // hsp_mset: put the page being drawn at world row D.
    o('hsp_mset', 'STD     >hsp_m_w', 'LDX     #200', 'STX     >hsp_m_dv', 'BSR     hsp_mdiv', 'LDD     >hsp_m_rem', 'STD     >hsp_gfx_sv',
      'LDD     >hsp_m_w', `LDX     #${tileH}`, 'STX     >hsp_m_dv', 'BSR     hsp_mdiv', 'LDA     >hsp_m_rem+1', 'STA     >hsp_m_t', 'LDA     >hsp_m_q+1', `ANDA    #${R1}`, 'STA     >hsp_m_m', 'RTS');
    const mapT = () => o(`LDA     #${hex(terrainPage ?? 0x3f)}`, 'STA     >$FFA7');
    const unmapT = () => o('LDA     #$3F', 'STA     >$FFA7', 'LDA     #$FF', 'STA     >hsp_gfx_bank');
    // hsp_mscroll(n)
    o('hsp_mscroll', 'PSHS    U,Y', 'LDD     6,S', 'SUBD    >hsp_m_w', 'LBEQ    hsp_ms_out', 'BPL     hsp_ms_full', 'CMPD    #-199', 'BLT     hsp_ms_full', 'COMA', 'COMB', 'ADDD    #1', 'STD     >hsp_m_cnt2');
    mapT();
    o('hsp_ms_up', 'LDD     >hsp_m_w', 'SUBD    #1', 'STD     >hsp_m_w', 'LDD     >hsp_gfx_sv', 'SUBD    #1', 'BPL     hsp_ms_s', 'LDD     #199', 'hsp_ms_s', 'STD     >hsp_gfx_sv', 'STD     >hsp_m_rb',
      'DEC     >hsp_m_t', 'BPL     hsp_ms_t', `LDA     #${tileH - 1}`, 'STA     >hsp_m_t', 'LDA     >hsp_m_m', 'DECA', `ANDA    #${R1}`, 'STA     >hsp_m_m', 'hsp_ms_t',
      'LDA     >hsp_m_t', 'STA     >hsp_m_rt', 'LDA     >hsp_m_m', 'STA     >hsp_m_rm', 'JSR     hsp_mrow', 'LDD     >hsp_m_cnt2', 'SUBD    #1', 'STD     >hsp_m_cnt2', 'BNE     hsp_ms_up', 'BRA     hsp_ms_done',
      'hsp_ms_full', 'LDD     6,S', 'JSR     hsp_mset');
    mapT();
    o('JSR     hsp_mfull', 'hsp_ms_done');
    unmapT();
    o('JSR     hsp_mtop', 'hsp_ms_out', 'PULS    Y,U,PC');
    // hsp_terrain (terrfill, and the first picture): draw both pages from the map, each at its own place.
    o('hsp_terrain', 'PSHS    U,Y,X,D');
    mapT();
    o('JSR     hsp_mfull', 'JSR     hsp_mxch', 'LDA     >hsp_gfx_page', 'EORA    #1', 'STA     >hsp_gfx_page', 'JSR     hsp_mfull', 'JSR     hsp_mxch', 'LDA     >hsp_gfx_page', 'EORA    #1', 'STA     >hsp_gfx_page');
    unmapT();
    o('JSR     hsp_mtop', 'PULS    D,X,Y,U,PC');
    // hsp_terrmap(row, col, tile): put tile `tile` in column `col` of map row `row` (ring row row mod ringRows). Bad col/tile = fatal.
    o('hsp_terrmap', 'PSHS    U,Y', 'LDD     8,S', `CMPD    #${cells}`, 'BHS     hsp_tm_bad', 'LDD     10,S', `CMPD    #${count}`, 'BHS     hsp_tm_bad');
    mapT();
    o('LDA     7,S', `ANDA    #${R1}`, `LDB     #${cells}`, 'MUL', 'ADDB    9,S', 'ADCA    #0', 'ADDD    #hsp_map', 'TFR     D,X', 'LDA     11,S', 'STA     ,X', 'LDA     #$3F', 'STA     >$FFA7', 'PULS    Y,U,PC',
      'hsp_tm_bad', 'LDA     #$24', 'STA     >$FFB0', 'STA     >$FF9A', ...(exit === 'reset' ? ['hsp_tm_stop', 'BRA     hsp_tm_stop'] : []), 'PULS    Y,U,PC');
    if (see < count) {
      o('hsp_terrback', 'PSHS    U,Y', 'LDB     7,S', 'TST     6,S', 'BNE     hsp_tbk_out', `CMPB    #${count}`, 'BHS     hsp_tbk_out');
      mapT();
      o('TFR     B,A', 'JSR     hsp_tback');
      unmapT();
      o('hsp_tbk_out', 'PULS    Y,U,PC');
    }
    // hsp_terrcell(row, col, r0, r1): draw tile rows r0..r1-1 of map cell (row, col) again, wherever they are in view,
    // after a terrmap that changes a row already on the screen (a destroyed building, a station's next frame). The page
    // being drawn gets it now; the shown page is queued and drawn by hsp_mflip right after the next redraw makes it the
    // page being drawn (a full queue draws it at once). Rows r0..r1-1 only: an animation frame often changes few rows.
    const QN = 8;
    o('hsp_terrcell', 'PSHS    U,Y', 'LDD     8,S', `CMPD    #${cells}`, 'LBHS    hsp_tc_out', 'LDD     6,S', 'STD     >hsp_q_row', 'LDB     9,S', 'STB     >hsp_q_col',
      'LDD     12,S', `CMPD    #${tileH}`, 'BLS     hsp_tc_r1', `LDB     #${tileH}`, 'hsp_tc_r1', 'STB     >hsp_q_r1', 'LDD     10,S', 'CMPB    >hsp_q_r1', 'LBHS    hsp_tc_out', 'STB     >hsp_q_r0',
      'JSR     hsp_cdraw',
      'LDB     >hsp_q_n', `CMPB    #${QN}`, 'BHS     hsp_tc_full', 'LDA     #5', 'MUL', 'ADDD    #hsp_q_buf', 'TFR     D,X',
      'LDD     >hsp_q_row', 'STD     ,X', 'LDA     >hsp_q_col', 'STA     2,X', 'LDD     >hsp_q_r0', 'STD     3,X', 'INC     >hsp_q_n', 'PULS    Y,U,PC',
      'hsp_tc_full', 'JSR     hsp_mxch', 'LDA     >hsp_gfx_page', 'EORA    #1', 'STA     >hsp_gfx_page', 'JSR     hsp_cdraw',
      'JSR     hsp_mxch', 'LDA     >hsp_gfx_page', 'EORA    #1', 'STA     >hsp_gfx_page',
      'hsp_tc_out', 'PULS    Y,U,PC');
    // hsp_mqrun: draw the queued cells on the page being drawn (called by hsp_mflip), then empty the queue.
    o('hsp_mqrun', 'LDX     #hsp_q_buf', 'hsp_mq_lp', 'TST     >hsp_q_n', 'BEQ     hsp_mq_out', 'LDD     ,X', 'STD     >hsp_q_row', 'LDA     2,X', 'STA     >hsp_q_col', 'LDD     3,X', 'STD     >hsp_q_r0',
      'PSHS    X', 'JSR     hsp_cdraw', 'PULS    X', 'LEAX    5,X', 'DEC     >hsp_q_n', 'BRA     hsp_mq_lp', 'hsp_mq_out', 'RTS');
    // hsp_cdraw: tile rows hsp_q_r0..r1-1 of cell (hsp_q_row, hsp_q_col) onto the page being drawn, both copies of each row.
    // World row w = row*tileH + r; it shows if d = w - W is 0..199, at buffer row (sv + d) mod 200. The rows in view are
    // one or two runs (split where the buffer row wraps from 199 to 0); each run is copied by hsp_crun.
    o('hsp_cdraw', 'LDA     >hsp_q_row+1', `LDB     #${tileH}`, 'MUL', 'STD     >hsp_c_w0', 'LDA     >hsp_q_row', `LDB     #${tileH}`, 'MUL', 'TFR     B,A', 'CLRB', 'ADDD    >hsp_c_w0',
      'ADDB    >hsp_q_r0', 'ADCA    #0', 'SUBD    >hsp_m_w', 'STD     >hsp_c_w0',
      'LDB     >hsp_q_r1', 'SUBB    >hsp_q_r0', 'STB     >hsp_c_n', 'LDA     >hsp_q_r0', 'LDB     #16', 'MUL', 'STD     >hsp_c_so',
      'LDD     >hsp_c_w0', 'BPL     hsp_cd_pos', 'COMA', 'COMB', 'ADDD    #1', 'TSTA', 'LBNE    hsp_cd_out', 'CMPB    >hsp_c_n', 'LBHS    hsp_cd_out', 'STB     >hsp_c_k',
      'LDA     >hsp_c_n', 'SUBA    >hsp_c_k', 'STA     >hsp_c_n', 'LDA     >hsp_c_k', 'LDB     #16', 'MUL', 'ADDD    >hsp_c_so', 'STD     >hsp_c_so', 'LDD     #0', 'STD     >hsp_c_w0',
      'hsp_cd_pos', 'LDD     >hsp_c_w0', 'CMPD    #200', 'LBGE    hsp_cd_out', 'LDB     >hsp_c_n', 'CLRA', 'ADDD    >hsp_c_w0', 'CMPD    #200', 'BLS     hsp_cd_in', 'LDD     #200', 'SUBD    >hsp_c_w0', 'STB     >hsp_c_n',
      'hsp_cd_in', 'LDD     >hsp_c_w0', 'ADDD    >hsp_gfx_sv', 'CMPD    #200', 'BLO     hsp_cd_b', 'SUBD    #200', 'hsp_cd_b', 'STD     >hsp_c_b');
    mapT();
    o('LDA     >hsp_q_row+1', `ANDA    #${R1}`, `LDB     #${cells}`, 'MUL', 'ADDB    >hsp_q_col', 'ADCA    #0', 'ADDD    #hsp_map', 'TFR     D,X', 'LDB     ,X', 'ASLB', 'LDX     #hsp_ttab', 'LDD     B,X',
      'ADDD    >hsp_c_so', 'STD     >hsp_c_src', 'LDB     >hsp_q_col', 'ASLB', 'ASLB', 'ASLB', 'STB     >hsp_c_x',
      'LDD     #200', 'SUBD    >hsp_c_b', 'TSTA', 'BNE     hsp_cd_all', 'CMPB    >hsp_c_n', 'BHS     hsp_cd_all', 'STB     >hsp_c_r', 'BRA     hsp_cd_go', 'hsp_cd_all', 'LDB     >hsp_c_n', 'STB     >hsp_c_r',
      'hsp_cd_go', 'LDD     >hsp_c_b', 'JSR     hsp_crun', 'LDA     >hsp_c_n', 'SUBA    >hsp_c_r', 'BEQ     hsp_cd_done', 'STA     >hsp_c_n',
      'LDA     >hsp_c_r', 'LDB     #16', 'MUL', 'ADDD    >hsp_c_src', 'STD     >hsp_c_src', 'LDA     >hsp_c_n', 'STA     >hsp_c_r', 'LDD     #0', 'JSR     hsp_crun', 'hsp_cd_done');
    unmapT();
    o('hsp_cd_out', 'RTS');
    // hsp_crun: D = buffer row (0-199): copy hsp_c_r rows of 8 bytes from hsp_c_src (16 bytes a row) to that row and its
    // copy 200 rows down, at byte column hsp_c_x of the page being drawn.
    o('hsp_crun', 'STD     >hsp_c_br', 'LDA     #2', 'STA     >hsp_c_pass', 'hsp_cr_cp', 'LDD     >hsp_c_br');
    pageRow('hsp_cr_p'); times80(); o('ADDB    >hsp_c_x', 'ADCA    #0'); windowAt();
    o('LDU     >hsp_c_src', 'LDA     >hsp_c_r', 'STA     >hsp_c_i', 'hsp_cr_lp');
    for (let k = 0; k < 8; k += 2) o(`LDD     ${k},U`, `STD     ${k},X`);
    o('LEAU    16,U', 'LEAX    80,X', 'DEC     >hsp_c_i', 'BNE     hsp_cr_lp', 'LDD     >hsp_c_br', 'ADDD    #200', 'STD     >hsp_c_br', 'DEC     >hsp_c_pass', 'BNE     hsp_cr_cp', 'RTS');
    // v = tile row of the page's top + rows down (0..199+tileH-1) -> map rows down and tile row, by a multiply when a
    // reciprocal is exact over that range (checked here), else by repeated subtraction.
    const vMax = height - 1 + tileH - 1;
    let shift = 0, mulK = 0;
    for (let sh = 16; sh >= 8 && !mulK; sh--) {
      const k = Math.ceil(2 ** sh / tileH);
      if (k > 255) continue;
      let exact = true;
      for (let v = 0; v <= vMax && exact; v++) exact = Math.floor(v * k / 2 ** sh) === Math.floor(v / tileH);
      if (exact) { shift = sh; mulK = k; }
    }
    // hsp_merase: U = an object's record for the page being drawn (kind: 0 none, 1 even x, 2 odd x; byte column; page row),
    // A = footprint bytes, B = rows. Copies the map's tiles back over it: in runs of rows that stay in one map row, and in
    // each run one copy per stretch of equal tiles (hsp_mcN copies N bytes a row). The world row of a buffer row r is
    // W + ((r - s) mod 200), so it is right even after this frame's scroll has drawn new rows over part of the object.
    o('hsp_merase', 'STA     >hsp_e_fb', 'STB     >hsp_e_h', 'CLR     ,U', 'LDB     1,U', 'STB     >hsp_e_c0', 'LDD     2,U', 'STD     >hsp_e_r');
    pageRow('hsp_e_p'); times80(); o('ADDB    >hsp_e_c0', 'ADCA    #0'); windowAt();
    o('LDD     >hsp_e_r', 'SUBD    >hsp_gfx_sv', 'BPL     hsp_e_d1', 'ADDD    #200', 'hsp_e_d1', 'CMPD    #200', 'BLO     hsp_e_d2', 'SUBD    #200', 'hsp_e_d2',
      'NEGB', 'ADDB    #200', 'STB     >hsp_e_wrap', 'NEGB', 'ADDB    #200', 'ADDB    >hsp_m_t', 'STB     >hsp_m_tmp');
    if (mulK) {
      o(`LDA     #${mulK}`, 'MUL');
      for (let k = 8; k < shift; k++) o('LSRA');
      o('STA     >hsp_m_tmp+1', `LDB     #${tileH}`, 'MUL', 'NEGB', 'ADDB    >hsp_m_tmp', 'STB     >hsp_e_t', 'LDA     >hsp_m_tmp+1', 'ADDA    >hsp_m_m', `ANDA    #${R1}`, 'STA     >hsp_e_m');
    } else {
      o('LDA     >hsp_m_m', 'hsp_e_tr', `CMPB    #${tileH}`, 'BLO     hsp_e_td', `SUBB    #${tileH}`, 'INCA', 'BRA     hsp_e_tr', 'hsp_e_td', 'STB     >hsp_e_t', `ANDA    #${R1}`, 'STA     >hsp_e_m');
    }
    mapT();
    // Per object: o0 = offset in the first cell; mode 0 = the footprint is inside one cell, 1 = inside two (one copy when they
    // hold the same tile, else two), 2 = wider (the general loop). The copy routines for the widths are looked up once.
    o('STX     >hsp_e_x', 'LDB     >hsp_e_c0', 'ANDB    #7', 'STB     >hsp_e_o0', 'LDB     >hsp_e_c0', 'LSRB', 'LSRB', 'LSRB', 'STB     >hsp_e_cell',
      'LDX     #hsp_mc_tab', 'LDB     >hsp_e_fb', 'DECB', 'ASLB', 'LDU     B,X', 'STU     >hsp_e_j',
      'LDA     >hsp_e_fb', 'ADDA    >hsp_e_o0', 'CLR     >hsp_e_mode', 'CMPA    #8', 'BLS     hsp_e_m0', 'INC     >hsp_e_mode', 'CMPA    #16', 'BLS     hsp_e_m1', 'INC     >hsp_e_mode', 'BRA     hsp_e_m0',
      'hsp_e_m1', 'LDB     #8', 'SUBB    >hsp_e_o0', 'STB     >hsp_e_k1', 'DECB', 'ASLB', 'LDU     B,X', 'STU     >hsp_e_j1', 'LDB     >hsp_e_fb', 'SUBB    >hsp_e_k1', 'DECB', 'ASLB', 'LDU     B,X', 'STU     >hsp_e_j2',
      'hsp_e_m0', 'LDX     >hsp_e_x',
      // one run: rows that stay in one map row (and below the page's wrap)
      'hsp_e_lp', `LDB     #${tileH}`, 'SUBB    >hsp_e_t', 'CMPB    >hsp_e_h', 'BLS     hsp_e_r1', 'LDB     >hsp_e_h', 'hsp_e_r1', 'CMPB    >hsp_e_wrap', 'BLS     hsp_e_r2', 'LDB     >hsp_e_wrap', 'hsp_e_r2', 'STB     >hsp_e_run',
      'STX     >hsp_e_x', 'LDA     >hsp_e_m', `LDB     #${cells}`, 'MUL', 'ADDB    >hsp_e_cell', 'ADCA    #0', 'ADDD    #hsp_map', 'TFR     D,Y',
      'LDA     >hsp_e_t', 'LDB     #16', 'MUL', 'STD     >hsp_m_t8', 'ADDB    >hsp_e_o0', 'ADCA    #0', 'STD     >hsp_e_t16o',
      'LDA     >hsp_e_mode', 'BEQ     hsp_e_one', 'DECA', 'BEQ     hsp_e_two', 'LBRA    hsp_e_gen',
      'hsp_e_one', 'LDA     ,Y', 'hsp_e_go', 'ASLA', 'LDU     #hsp_ttab', 'LDU     A,U', 'LDD     >hsp_e_t16o', 'LEAU    D,U', 'LDB     >hsp_e_run', 'JSR     [hsp_e_j]', 'BRA     hsp_e_adv',
      'hsp_e_two', 'LDA     ,Y', ...(see < count ? [`CMPA    #${see}`, 'BHS     hsp_e_ne'] : []), 'CMPA    1,Y', 'BEQ     hsp_e_go', ...(see < count ? ['hsp_e_ne'] : []),
      'ASLA', 'LDU     #hsp_ttab', 'LDU     A,U', 'LDD     >hsp_e_t16o', 'LEAU    D,U', 'LDB     >hsp_e_run', 'JSR     [hsp_e_j1]',
      'LDA     1,Y', 'ASLA', 'LDU     #hsp_ttab', 'LDU     A,U', 'LDD     >hsp_m_t8', 'LEAU    D,U', 'LDX     >hsp_e_x', 'LDB     >hsp_e_k1', 'ABX', 'LDB     >hsp_e_run', 'JSR     [hsp_e_j2]', 'BRA     hsp_e_adv',
      // the general loop: one stretch of equal tiles at a time
      'hsp_e_gen', 'LDX     >hsp_e_x', 'STX     >hsp_e_xs', 'LDA     >hsp_e_o0', 'STA     >hsp_e_o8', 'LDA     >hsp_e_fb', 'STA     >hsp_e_left',
      'hsp_e_seg', 'LDA     ,Y+', 'LDB     #8', 'SUBB    >hsp_e_o8', 'CMPB    >hsp_e_left', 'BHS     hsp_e_n1', ...(see < count ? [`CMPA    #${see}`, 'BHS     hsp_e_n2'] : []), 'CMPA    ,Y', 'BNE     hsp_e_n2', 'LEAY    1,Y', 'ADDB    #8', 'CMPB    >hsp_e_left', 'BLS     hsp_e_n2',
      'hsp_e_n1', 'LDB     >hsp_e_left', 'hsp_e_n2', 'STB     >hsp_e_n', 'STY     >hsp_e_y',
      'ASLA', 'LDU     #hsp_ttab', 'LDU     A,U', 'LDD     >hsp_m_t8', 'LEAU    D,U', 'LDB     >hsp_e_o8', 'LEAU    B,U',
      'LDY     #hsp_mc_tab', 'LDB     >hsp_e_n', 'DECB', 'ASLB', 'LDY     B,Y', 'LDX     >hsp_e_xs', 'LDB     >hsp_e_run', 'JSR     ,Y',
      'LDB     >hsp_e_n', 'LDX     >hsp_e_xs', 'ABX', 'STX     >hsp_e_xs', 'CLR     >hsp_e_o8', 'LDY     >hsp_e_y', 'LDA     >hsp_e_left', 'SUBA    >hsp_e_n', 'STA     >hsp_e_left', 'BNE     hsp_e_seg',
      // next run
      'hsp_e_adv', 'LDA     >hsp_e_run', 'LDB     #80', 'MUL', 'ADDD    >hsp_e_x', 'TFR     D,X',
      'LDA     >hsp_e_h', 'SUBA    >hsp_e_run', 'STA     >hsp_e_h', 'BEQ     hsp_e_done',
      'LDA     >hsp_e_t', 'ADDA    >hsp_e_run', `CMPA    #${tileH}`, 'BNE     hsp_e_t1', 'CLRA', 'LDB     >hsp_e_m', 'INCB', `ANDB    #${R1}`, 'STB     >hsp_e_m', 'hsp_e_t1', 'STA     >hsp_e_t',
      'LDA     >hsp_e_wrap', 'SUBA    >hsp_e_run', 'STA     >hsp_e_wrap', 'LBNE    hsp_e_lp', 'LDA     >hsp_m_t', 'STA     >hsp_e_t', 'LDA     >hsp_m_m', 'STA     >hsp_e_m', 'LDA     #255', 'STA     >hsp_e_wrap', 'LBRA    hsp_e_lp',
      'hsp_e_done');
    unmapT();
    o('RTS');
    o('SECTION .bss');
    for (const [name, size] of [['hsp_m_w', 2], ['hsp_m_t', 1], ['hsp_m_m', 1], ['hsp_m_w2', 2], ['hsp_m_s2', 2], ['hsp_m_t2', 1], ['hsp_m_m2', 1], ['hsp_m_rb', 2], ['hsp_m_rt', 1], ['hsp_m_rm', 1],
      ['hsp_m_t8', 2], ['hsp_m_n', 1], ['hsp_m_cnt', 2], ['hsp_m_cnt2', 2], ['hsp_m_off', 2], ['hsp_m_tmp', 2], ['hsp_m_q', 2], ['hsp_m_rem', 2], ['hsp_m_dv', 2], ['hsp_m_neg', 1], ['hsp_m_rows', 1],
      ['hsp_e_fb', 1], ['hsp_e_h', 1], ['hsp_e_c0', 1], ['hsp_e_r', 2], ['hsp_e_wrap', 1], ['hsp_e_m', 1], ['hsp_e_t', 1], ['hsp_e_run', 1], ['hsp_e_x', 2], ['hsp_e_xs', 2], ['hsp_e_mp', 2], ['hsp_e_y', 2],
      ['hsp_e_o0', 1], ['hsp_e_o8', 1], ['hsp_e_left', 1], ['hsp_e_n', 1], ['hsp_e_cell', 1], ['hsp_e_j', 2], ['hsp_e_j1', 2], ['hsp_e_j2', 2], ['hsp_e_k1', 1], ['hsp_c_x', 1], ['hsp_c_w0', 2], ['hsp_c_src', 2], ['hsp_c_pass', 1], ['hsp_c_i', 1], ['hsp_q_row', 2], ['hsp_q_col', 1], ['hsp_q_r0', 1], ['hsp_q_r1', 1], ['hsp_q_n', 1], ['hsp_q_buf', 5 * QN], ['hsp_c_n', 1], ['hsp_c_k', 1], ['hsp_c_so', 2], ['hsp_c_b', 2], ['hsp_c_br', 2], ['hsp_c_r', 1], ['hsp_e_mode', 1], ['hsp_e_t16o', 2], ['hsp_tb_g', 2], ['hsp_tb_k', 1], ['hsp_tb_r', 1], ['hsp_tb_c', 1]]) L.push(name, `        RMB     ${size}`);
    objects.push({ name: 'hsp_terrain.asm', text: L.join('\n') + '\n' });
    refs.hsp_terrmap = module.addGlobal(new GlobalValue('hsp_terrmap', { isFunction: true }));
    refs.hsp_terrcell = module.addGlobal(new GlobalValue('hsp_terrcell', { isFunction: true }));
    if (see < count) refs.hsp_terrback = module.addGlobal(new GlobalValue('hsp_terrback', { isFunction: true }));
    return refs.hsp_terrain;
  }

  // Objects on a double-buffered screen. Each object has two 4-byte records, one per page: phase+1 (0 = not drawn
  // there), odd, and the buffer offset. put(i,x,y) draws the sprite on the page being drawn and remembers where;
  // erase(i) copies the pattern back over what this page last held. Erase everything (last first), then draw, as before.
  function definePagedObjects({ group: g, id, count, frames }) {
    const sprite = sprites.get(id);
    const sw = sprite.width, sh = sprite.height, evenOnly = sprite.evenOnly;
    const evenFoot = (sw + 1) >> 1;
    const oddFoot = evenOnly ? evenFoot : (sw + 2) >> 1;
    const record = 8;
    const sp = `hsp_spr_${id}`;
    const L = [];
    const out_ = (...lines) => L.push(...lines);
    let labels = 0;
    const next = () => `hsp_o${g}_L${labels++}`;
    const selectBlock = () => {
      const same = next();
      out_('        CMPB    >hsp_gfx_bank', `        BEQ     ${same}`, '        STB     >$FFA4', '        INCB', '        STB     >$FFA5', '        INCB',
        '        STB     >$FFA6', '        DECB', '        DECB', '        STB     >hsp_gfx_bank', same);
    };
    const spr = k => `hsp_spr_${id + k}`;
    out_('        SECTION .text', `        EXPORT  hsp_objput_${g}`, `        EXPORT  hsp_objerase_${g}`, `        EXPORT  hsp_objclear_${g}`, `        EXPORT  hsp_objdraw_${g}`, `        EXPORT  hsp_objstamp_${g}`,
      '        IMPORT  hsp_gfx_bank', '        IMPORT  hsp_gfx_scroll', '        IMPORT  hsp_gfx_page', '        IMPORT  hsp_gfx_sv', mapMode ? '        IMPORT  hsp_merase' : '        IMPORT  hsp_pat');
    for (let k = 0; k < frames; k++) {
      out_(`        IMPORT  __direct_${spr(k)}_even`, `        IMPORT  ${spr(k)}_pg`);
      if (!evenOnly) out_(`        IMPORT  __direct_${spr(k)}_odd`);
    }
    // Map the sprite's page at $E000 and call its code there directly (no veneer), then put BASIC's page back. On the map
    // screen this code itself lives in page $3F (resident, at $E000), so it cannot map another page there under its own
    // feet: hsp_spcall, in the image, does it (A = page, Y = code).
    if (mapMode) out_('        IMPORT  hsp_spcall');
    if (mapMode && !objects.some(o => o.name === 'hsp_spcall.asm')) {
      objects.push({ name: 'hsp_spcall.asm', text: ['        SECTION .text', '        EXPORT  hsp_spcall', 'hsp_spcall', '        STA     >$FFA7', '        JSR     ,Y', '        LDA     #$3F', '        STA     >$FFA7', '        RTS', ''].join('\n') });
    }
    const call = (k, kind) => (mapMode ? [`        LDY     #__direct_${spr(k)}_${kind}`, `        LDA     >${spr(k)}_pg`, '        JSR     >hsp_spcall']
      : [`        LDA     >${spr(k)}_pg`, '        STA     >$FFA7', `        JSR     __direct_${spr(k)}_${kind}`, '        LDA     #$3F', '        STA     >$FFA7']);
    // Several frames: a table of { code, page } per frame, indexed by the frame number.
    const tables = [];
    const drawFrame = kind => {
      if (frames === 1) return call(0, kind);
      if (!tables.includes(kind)) tables.push(kind);
      return [`        LDB     >hsp_fr_${g}`, '        LSLB', '        LSLB', `        LDY     #hsp_ft_${g}_${kind}`, '        LEAY    B,Y', '        LDA     [2,Y]',
        ...(mapMode ? ['        LDY     ,Y', '        JSR     >hsp_spcall'] : ['        STA     >$FFA7', '        JSR     [,Y]', '        LDA     #$3F', '        STA     >$FFA7'])];
    };
    // hsp_rec_g: A = object index -> U = its record for the page being drawn.
    const recDone = next();
    out_(`hsp_rec_${g}`, '        LDB     #8', '        MUL', `        LDU     #hsp_obj_${g}`, '        LEAU    D,U', '        TST     >hsp_gfx_page', `        BEQ     ${recDone}`, '        LEAU    4,U', recDone, '        RTS');
    if (mapMode) {
      // Map mode record (per page): kind (0 none, 1 even x, 2 odd x), byte column, page row (0-399).
      out_(`hsp_oe_${g}`, '        LDA     ,U', `        BEQ     hsp_oe_${g}_done`);
      if (!evenOnly) out_('        CMPA    #2', `        BEQ     hsp_oe_${g}_odd`);
      out_(`        LDA     #${evenFoot}`, `        LDB     #${sh}`, '        JMP     hsp_merase');
      if (!evenOnly) out_(`hsp_oe_${g}_odd`, `        LDA     #${oddFoot}`, `        LDB     #${sh}`, '        JMP     hsp_merase');
      out_(`hsp_oe_${g}_done`, '        RTS');
      out_(`hsp_objerase_${g}`, '        PSHS    U,Y', '        LDA     7,S', `        LBSR    hsp_rec_${g}`, `        LBSR    hsp_oe_${g}`, '        PULS    Y,U,PC');
      // hsp_pc_g: draw the object whose (erased) record is U at x = X, y = D.
      const exitM = `hsp_pc_${g}_out`;
      out_(`hsp_pc_${g}`, `        CMPX    #${width - sw}`, `        LBHI    ${exitM}`, `        CMPD    #${height - sh}`, `        LBHI    ${exitM}`,
        '        ADDD    >hsp_gfx_sv', '        STD     2,U', '        TFR     X,D', '        LSRB', '        STB     1,U');
      if (evenOnly) out_('        LDA     #1');
      else out_('        TFR     X,D', '        ANDB    #1', '        INCB', '        TFR     B,A');
      const p1 = next();
      out_('        STA     ,U', '        LDD     2,U', '        TST     >hsp_gfx_page', `        BEQ     ${p1}`, '        ADDD    #400', p1,
        '        ASLB', '        ROLA', '        ASLB', '        ROLA', '        ASLB', '        ROLA', '        ASLB', '        ROLA', `        STD     >hsp_tmp_${g}`, '        ASLB', '        ROLA', '        ASLB', '        ROLA',
        `        ADDD    >hsp_tmp_${g}`, '        ADDB    1,U', '        ADCA    #0', `        STD     >hsp_tmp_${g}`, '        TFR     A,B', '        LSRB', '        LSRB', '        LSRB', '        LSRB', '        LSRB', '        ADDB    #$30');
      selectBlock();
      out_(`        LDD     >hsp_tmp_${g}`, '        ANDA    #$1F', '        ADDA    #$80', '        TFR     D,X');
      if (evenOnly) out_(...drawFrame('even'));
      else {
        const odd = next(), done = next();
        out_('        LDA     ,U', '        CMPA    #2', `        BEQ     ${odd}`, ...drawFrame('even'), `        BRA     ${done}`, odd, ...drawFrame('odd'), done);
      }
      out_(exitM, '        RTS');
    } else {
    // hsp_oe_g: U = record. Copies the pattern back over the object if it is drawn on this page.
    out_(`hsp_oe_${g}`, '        TST     ,U', `        BEQ     hsp_oe_${g}_done`, '        LDA     ,U', '        DECA', '        CLR     ,U', '        LDB     #128', '        MUL', '        ADDD    #hsp_pat',
      `        STD     >hsp_tmp_${g}`, '        LDB     3,U', '        ANDB    #127', '        CLRA', `        ADDD    >hsp_tmp_${g}`, '        TFR     D,Y',
      '        LDB     3,U', '        ANDB    #127', '        CLRA', `        ADDD    #hsp_pat+${virtual * pitch}`, `        STD     >hsp_wrap_${g}`,
      '        LDD     2,U', '        TFR     A,B', '        LSRB', '        LSRB', '        LSRB', '        LSRB', '        LSRB', '        ADDB    #$30');
    selectBlock();
    out_('        LDD     2,U', '        ANDA    #$1F', '        ADDA    #$80', '        TFR     D,X', ...mapTerrain());
    if (evenOnly) out_(`        LBRA    hsp_obj${g}_e_tr`);
    else out_('        TST     1,U', `        LBNE    hsp_obj${g}_o_tr`, `        LBRA    hsp_obj${g}_e_tr`);
    out_(`hsp_oe_${g}_done`, '        RTS');
    out_(`hsp_objerase_${g}`, '        PSHS    U,Y', '        LDA     7,S', `        LBSR    hsp_rec_${g}`, `        LBSR    hsp_oe_${g}`, '        PULS    Y,U,PC');
    // hsp_pc_g: draw the object whose (erased) record is U at x = X, y = D.
    const exitLabel = `hsp_pc_${g}_out`;
    const phase = `hsp_pc_${g}_ph`, phased = `hsp_pc_${g}_pd`;
    out_(`hsp_pc_${g}`, `        CMPX    #${width - sw}`, `        LBHI    ${exitLabel}`, `        CMPD    #${height - sh}`, `        LBHI    ${exitLabel}`,
      '        PSHS    X,D', '        ADDD    >hsp_gfx_sv', phase, `        CMPD    #${virtual}`, `        BLO     ${phased}`, `        SUBD    #${virtual}`, `        BRA     ${phase}`,
      phased, '        INCB', '        STB     ,U', '        LDD     ,S', '        ADDD    >hsp_gfx_scroll', '        LSRA', '        RORB', '        TFR     B,A', '        LDB     #0', '        RORB',
      '        PSHS    D', '        LDD     4,S', '        LSRA', '        RORB', '        ADDD    ,S++', '        STD     2,U');
    if (evenOnly) out_('        CLR     1,U');
    else out_('        LDA     3,S', '        ANDA    #1', '        STA     1,U');
    out_('        LDD     2,U', '        TFR     A,B', '        LSRB', '        LSRB', '        LSRB', '        LSRB', '        LSRB', '        ADDB    #$30');
    selectBlock();
    out_('        LDD     2,U', '        ANDA    #$1F', '        ADDA    #$80', '        TFR     D,X', '        LEAS    4,S');
    if (evenOnly) out_(...drawFrame('even'));
    else {
      const odd = next(), done = next();
      out_('        TST     1,U', `        BNE     ${odd}`, ...drawFrame('even'), `        BRA     ${done}`, odd, ...drawFrame('odd'), done);
    }
    out_(exitLabel, '        RTS');
    }
    out_(`hsp_objput_${g}`, '        PSHS    U,Y', ...(frames > 1 ? ['        LDA     13,S', `        STA     >hsp_fr_${g}`] : []), '        LDA     7,S', `        LBSR    hsp_rec_${g}`, '        PSHS    U', `        LBSR    hsp_oe_${g}`,
      '        LDU     ,S', '        LDX     10,S', '        LDD     12,S', `        LBSR    hsp_pc_${g}`, '        LEAS    2,S', '        PULS    Y,U,PC');
    // hsp_objstamp_g(x, y, frame): draw a frame with no record (nothing erases it later): for pictures that something
    // else puts the ground back under every frame, such as HUD digits over a see-through object of their own.
    out_(`hsp_objstamp_${g}`, '        PSHS    U,Y', ...(frames > 1 ? ['        LDA     11,S', `        STA     >hsp_fr_${g}`] : []), `        LDU     #hsp_stp_${g}`,
      '        LDX     6,S', '        LDD     8,S', `        LBSR    hsp_pc_${g}`, '        PULS    Y,U,PC');
    const loopE = `hsp_objclear_${g}_loop`, loopD = `hsp_objdraw_${g}_loop`, done = `hsp_objdraw_${g}_done`;
    const e0 = next(), d0 = next();
    // Objects not drawn on this page are passed over without a call (a group of 36 letters is mostly empty).
    const skipE = next();
    out_(`hsp_objclear_${g}`, '        PSHS    U,Y',
      `        LDU     #hsp_obj_${g}+${(count - 1) * record}`, '        TST     >hsp_gfx_page', `        BEQ     ${e0}`, '        LEAU    4,U', e0, `        LDA     #${count}`, `        STA     >hsp_cnt_${g}`,
      loopE, '        TST     ,U', `        BEQ     ${skipE}`, `        STU     >hsp_ptr_${g}`, `        LBSR    hsp_oe_${g}`, `        LDU     >hsp_ptr_${g}`,
      skipE, `        LEAU    -${record},U`, `        DEC     >hsp_cnt_${g}`, `        BNE     ${loopE}`, '        PULS    Y,U,PC');
    out_(`hsp_objdraw_${g}`, '        PSHS    U,Y', '        LEAS    -4,S',
      '        LDD     16,S', '        SUBD    #2', '        PSHS    D', '        ADDD    12,S', '        STD     12,S', '        LDD     ,S++', '        ADDD    12,S', '        STD     12,S',
      `        LDD     #hsp_obj_${g}`, '        TST     >hsp_gfx_page', `        BEQ     ${d0}`, '        ADDD    #4', d0, '        STD     ,S', '        LDD     14,S', '        STD     2,S',
      loopD, '        LDD     2,S', `        LBEQ    ${done}`,
      '        LDX     12,S', '        LDD     ,X', '        PSHS    D', '        LDX     12,S', '        LDX     ,X', '        PULS    D',
      '        LDU     ,S', `        LBSR    hsp_pc_${g}`,
      '        LDD     ,S', `        ADDD    #${record}`, '        STD     ,S',
      '        LDD     10,S', '        ADDD    16,S', '        STD     10,S', '        LDD     12,S', '        ADDD    16,S', '        STD     12,S',
      '        LDD     2,S', '        SUBD    #1', '        STD     2,S', `        BRA     ${loopD}`,
      done, '        LEAS    4,S', '        PULS    Y,U,PC');
    // Pattern copy-back for one footprint: X = destination, Y = pattern row (phase and column already added),
    // hsp_wrap_g = where the pattern ends in that column.
    for (const [kind, foot] of [['e', evenFoot], ['o', oddFoot]]) {
      if ((kind === 'o' && evenOnly) || mapMode) continue;
      const loop = next(), ok = next();
      out_(`hsp_obj${g}_${kind}_tr`, `        LDA     #${sh}`, `        STA     >hsp_rows_${g}`, loop);
      for (let k = 0; k < foot >> 1; k++) out_('        LDD     ,Y++', '        STD     ,X++');
      if (foot & 1) out_('        LDA     ,Y+', '        STA     ,X+');
      out_(`        LEAX    ${pitch - foot},X`, `        LEAY    ${pitch - foot},Y`, `        CMPY    >hsp_wrap_${g}`, `        BLO     ${ok}`, `        LEAY    -${virtual * pitch},Y`, ok,
        `        DEC     >hsp_rows_${g}`, `        BNE     ${loop}`);
      out_(...unmapTerrain(), '        RTS');
    }
    for (const kind of tables) {
      out_(`hsp_ft_${g}_${kind}`);
      for (let k = 0; k < frames; k++) out_(`        FDB     __direct_${spr(k)}_${kind},${spr(k)}_pg`);
    }
    out_('        SECTION .bss', `hsp_obj_${g}`, `        RMB     ${count * record}`, `hsp_fr_${g}`, '        RMB     1', `hsp_tmp_${g}`, '        RMB     2', `hsp_wrap_${g}`, '        RMB     2', `hsp_rows_${g}`, '        RMB     1',
      `hsp_cnt_${g}`, '        RMB     1', `hsp_ptr_${g}`, '        RMB     2', `hsp_stp_${g}`, '        RMB     4');
    objects.push({ name: `hsp_obj_${g}.asm`, text: L.join('\n') + '\n', resident: mapMode });
    for (const name of ['put', 'erase', 'clear', 'draw', 'stamp']) refs[`hsp_obj${name}_${g}`] = module.addGlobal(new GlobalValue(`hsp_obj${name}_${g}`, { isFunction: true }));
    groups.set(g, { count, frames, record, put: refs[`hsp_objput_${g}`], erase: refs[`hsp_objerase_${g}`], clear: refs[`hsp_objclear_${g}`], draw: refs[`hsp_objdraw_${g}`], stamp: refs[`hsp_objstamp_${g}`] });
    return groups.get(g);
  }

  // Save-under objects. defineObjects({ group, id, count }) makes `count` movable objects that all draw sprite `id`.
  // Each has a record in RAM: valid (1), odd (1), buffer offset (2) and the background bytes it covers.
  // put(i, x, y) restores the old background, saves what is under the new position, then draws the sprite;
  // erase(i) restores the background. Objects must be erased in the reverse of the order they were drawn if
  // they overlap. The whole of put/erase is one hand-written assembly routine per group (generated here), so
  // there is no IR glue: for a tiny sprite the glue was most of the cost.
  const groups = new Map();
  function defineObjects({ group, id, count, frames = 1 }) {
    const sprite = sprites.get(id);
    if (!sprite) throw new Error(`Sprite ${id} has not been defined with 'sprload'.`);
    for (let k = 1; k < frames; k++) {
      const other = sprites.get(id + k);
      if (!other) throw new Error(`Frame sprite ${id + k} has not been defined with 'sprload'.`);
      if (other.width !== sprite.width || other.height !== sprite.height || other.evenOnly !== sprite.evenOnly) throw new Error(`Frame sprite ${id + k} must match sprite ${id} in size and even-x flag.`);
    }
    if (groups.has(group)) throw new Error(`Object group ${group} is already defined.`);
    if (count < 1 || count > 255) throw new Error('An object group holds 1 to 255 objects.');
    if (paged) return definePagedObjects({ group, id, count, frames });
    const sw = sprite.width, sh = sprite.height, evenOnly = sprite.evenOnly;
    const evenFoot = (sw + 1) >> 1;
    const oddFoot = evenOnly ? evenFoot : (sw + 2) >> 1;
    const record = 4 + Math.max(evenFoot, oddFoot) * sh;
    if (count * record > 0x1800) throw new Error(`Object group ${group} would take ${count * record} bytes of RAM (limit 6144).`);
    const g = group;
    const sp = `hsp_spr_${id}`;
    const L = [];
    const out_ = (...lines) => L.push(...lines);
    let labels = 0;
    const next = () => `hsp_o${g}_L${labels++}`;
    // Map the three window blocks starting at the block in B (if not already).
    const selectBlock = () => {
      const same = next();
      out_('        CMPB    >hsp_gfx_bank', `        BEQ     ${same}`, '        STB     >$FFA4', '        INCB', '        STB     >$FFA5', '        INCB',
        '        STB     >$FFA6', '        DECB', '        DECB', '        STB     >hsp_gfx_bank', same);
    };
    const spr = k => `hsp_spr_${id + k}`;
    out_('        SECTION .text', `        EXPORT  hsp_objput_${g}`, `        EXPORT  hsp_objerase_${g}`, `        EXPORT  hsp_objclear_${g}`, `        EXPORT  hsp_objdraw_${g}`,
      '        IMPORT  hsp_gfx_bank');
    for (let k = 0; k < frames; k++) {
      out_(`        IMPORT  ${spr(k)}_even`);
      if (!evenOnly) out_(`        IMPORT  ${spr(k)}_odd`);
    }
    // Draw the frame chosen in hsp_fr_g (X = destination). One frame needs no choice.
    const drawFrame = kind => {
      if (frames === 1) return [`        JSR     ${sp}_${kind}`];
      const end = next(), lines = [`        LDB     >hsp_fr_${g}`];
      for (let k = 0; k < frames - 1; k++) {
        const skip = next();
        lines.push(`        CMPB    #${k}`, `        BNE     ${skip}`, `        JSR     ${spr(k)}_${kind}`, `        BRA     ${end}`, skip);
      }
      lines.push(`        JSR     ${spr(frames - 1)}_${kind}`, end);
      return lines;
    };
    if (virtual) out_('        IMPORT  hsp_gfx_scroll');
    // hsp_rec_g: A = object index -> U = its record. Clobbers D.
    out_(`hsp_rec_${g}`, '        PSHS    A', `        LDB     #${record & 255}`, '        MUL');
    if (record > 255) {
      out_('        PSHS    D', '        LDA     2,S', `        LDB     #${record >> 8}`, '        MUL', '        TFR     B,A', '        CLRB', '        ADDD    ,S++');
    }
    out_('        LEAS    1,S', `        LDU     #hsp_obj_${g}`, '        LEAU    D,U', '        RTS');
    // hsp_oe_g: U = record. Puts back the saved background if the object is drawn.
    out_(`hsp_oe_${g}`, '        TST     ,U', `        BEQ     hsp_oe_${g}_done`, '        CLR     ,U', '        LDD     2,U', '        TFR     A,B',
      '        LSRB', '        LSRB', '        LSRB', '        LSRB', '        LSRB', '        ADDB    #$30');
    selectBlock();
    out_('        LDD     2,U', '        ANDA    #$1F', '        ADDA    #$80', '        TFR     D,X', '        TST     1,U', '        LEAU    4,U');
    if (evenOnly) out_(`        LBRA    hsp_obj${g}_e_rs`);
    else out_(`        LBNE    hsp_obj${g}_o_rs`, `        LBRA    hsp_obj${g}_e_rs`);
    out_(`hsp_oe_${g}_done`, '        RTS');
    // hsp_objerase_g(i)
    out_(`hsp_objerase_${g}`, '        PSHS    U,Y', '        LDA     7,S', `        LBSR    hsp_rec_${g}`, `        LBSR    hsp_oe_${g}`, '        PULS    Y,U,PC');
    // hsp_pc_g: draw the object whose (already erased) record is U at x = X, y = D. Skips quietly if the sprite does
    // not fit on the screen. Clobbers everything.
    const exitLabel = `hsp_pc_${g}_out`;
    out_(`hsp_pc_${g}`, `        CMPX    #${width - sw}`, `        LBHI    ${exitLabel}`, `        CMPD    #${height - sh}`, `        LBHI    ${exitLabel}`);
    if (virtual) out_('        ADDD    >hsp_gfx_scroll');
    const rowLow = next();
    out_('        PSHS    X', '        PSHS    A', '        TFR     B,A', `        LDB     #${pitch}`, '        MUL', '        TST     ,S', `        BEQ     ${rowLow}`, `        ADDA    #${pitch}`, rowLow,
      '        LEAS    1,S', '        PSHS    D', '        LDD     2,S', '        LSRA', '        RORB', '        ADDD    ,S++',
      '        STD     2,U', '        TFR     A,B', '        LSRB', '        LSRB', '        LSRB', '        LSRB', '        LSRB', '        ADDB    #$30');
    selectBlock();
    out_('        LDD     2,U', '        ANDA    #$1F', '        ADDA    #$80', '        TFR     D,X');
    if (evenOnly) out_('        CLR     1,U');
    else out_('        LDA     1,S', '        ANDA    #1', '        STA     1,U');
    out_('        LDA     #1', '        STA     ,U', '        LEAS    2,S', '        PSHS    X', '        LEAU    4,U');
    if (evenOnly) {
      out_(`        JSR     hsp_obj${g}_e_sv`, '        PULS    X', ...drawFrame('even'));
    } else {
      const odd = next(), done = next();
      out_('        TST     -3,U', `        BNE     ${odd}`, `        JSR     hsp_obj${g}_e_sv`, '        PULS    X', ...drawFrame('even'), `        BRA     ${done}`,
        odd, `        JSR     hsp_obj${g}_o_sv`, '        PULS    X', ...drawFrame('odd'), done);
    }
    out_(exitLabel, '        RTS');
    // hsp_objput_g(i, x, y)
    out_(`hsp_objput_${g}`, '        PSHS    U,Y', ...(frames > 1 ? ['        LDA     13,S', `        STA     >hsp_fr_${g}`] : []), '        LDA     7,S', `        LBSR    hsp_rec_${g}`, '        PSHS    U', `        LBSR    hsp_oe_${g}`,
      '        LDU     ,S', '        LDX     10,S', '        LDD     12,S', `        LBSR    hsp_pc_${g}`, '        LEAS    2,S', '        PULS    Y,U,PC');
    // hsp_objclear_g(): put back the background under every object of the group, last object first.
    // hsp_objdraw_g(xs, ys, n, step): draw objects 0..n-1 at (xs[i], ys[i]) (they must be clear). xs and ys point at arrays
    // of 16-bit (step 2) or 32-bit (step 4, big-endian: the low word is at +2) elements. objsync is clear then draw.
    const loopE = `hsp_objclear_${g}_loop`, loopD = `hsp_objdraw_${g}_loop`, done = `hsp_objdraw_${g}_done`;
    out_(`hsp_objclear_${g}`, '        PSHS    U,Y', '        LEAS    -4,S',
      `        LDU     #hsp_obj_${g}+${(count - 1) * record}`, '        STU     ,S', `        LDD     #${count}`, '        STD     2,S',
      loopE, '        LDU     ,S', `        LBSR    hsp_oe_${g}`, '        LDD     ,S', `        SUBD    #${record}`, '        STD     ,S',
      '        LDD     2,S', '        SUBD    #1', '        STD     2,S', `        BNE     ${loopE}`, '        LEAS    4,S', '        PULS    Y,U,PC');
    out_(`hsp_objdraw_${g}`, '        PSHS    U,Y', '        LEAS    -4,S',
      '        LDD     16,S', '        SUBD    #2', '        PSHS    D', '        ADDD    12,S', '        STD     12,S', '        LDD     ,S++', '        ADDD    12,S', '        STD     12,S',
      `        LDD     #hsp_obj_${g}`, '        STD     ,S', '        LDD     14,S', '        STD     2,S',
      loopD, '        LDD     2,S', `        LBEQ    ${done}`,
      '        LDX     12,S', '        LDD     ,X', '        PSHS    D', '        LDX     12,S', '        LDX     ,X', '        PULS    D',
      '        LDU     ,S', `        LBSR    hsp_pc_${g}`,
      '        LDD     ,S', `        ADDD    #${record}`, '        STD     ,S',
      '        LDD     10,S', '        ADDD    16,S', '        STD     10,S', '        LDD     12,S', '        ADDD    16,S', '        STD     12,S',
      '        LDD     2,S', '        SUBD    #1', '        STD     2,S', `        BRA     ${loopD}`,
      done, '        LEAS    4,S', '        PULS    Y,U,PC');
    for (const [kind, foot] of [['e', evenFoot], ['o', oddFoot]]) {
      if (kind === 'o' && evenOnly) continue;
      const c = compileSaveRestore({ name: `hsp_obj${g}_${kind}`, height: sh, footprint: foot, stride: pitch, exit: 'RTS' });
      out_(c.save, c.restore);
    }
    out_('        SECTION .bss', `hsp_obj_${g}`, `        RMB     ${count * record}`, `hsp_fr_${g}`, '        RMB     1');
    objects.push({ name: `hsp_obj_${g}.asm`, text: L.join('\n') + '\n' });
    refs[`hsp_objput_${g}`] = module.addGlobal(new GlobalValue(`hsp_objput_${g}`, { isFunction: true }));
    refs[`hsp_objerase_${g}`] = module.addGlobal(new GlobalValue(`hsp_objerase_${g}`, { isFunction: true }));
    refs[`hsp_objclear_${g}`] = module.addGlobal(new GlobalValue(`hsp_objclear_${g}`, { isFunction: true }));
    refs[`hsp_objdraw_${g}`] = module.addGlobal(new GlobalValue(`hsp_objdraw_${g}`, { isFunction: true }));
    groups.set(g, { count, frames, record, put: refs[`hsp_objput_${g}`], erase: refs[`hsp_objerase_${g}`], clear: refs[`hsp_objclear_${g}`], draw: refs[`hsp_objdraw_${g}`] });
    return groups.get(g);
  }

  // mes on a graphics screen: hsp_gmes(text) draws the text at 'pos' in the drawing color with Kit text's 5x7 font
  // (shared/kit/text), the background left as it is; each line moves the position down 8 rows, as mes does, and a CR
  // starts a new line. Glyph pixels go through hsp_pset, so clipping, scrolling, mirror rows and pages are as for pset.
  // 'codes' is the set of character codes the program can show; only those glyphs are linked (read when linking).
  // ginfo_mesx / ginfo_mesy: the size in dots of the last line 'mes' drew. Kept only when a program reads them (measure).
  function mesSize() {
    refs.hsp_gfx_mesw ??= global('hsp_gfx_mesw', 2);
    refs.hsp_gfx_mesh ??= global('hsp_gfx_mesh', 2);
    return [refs.hsp_gfx_mesw, refs.hsp_gfx_mesh];
  }

  function defineText(codes, measure = false) {
    refs.hsp_txt_glyph = module.addGlobal(new GlobalValue('hsp_txt_glyph', { isFunction: true }));
    objects.push({ name: 'hsp_txt.asm', resident: true, get text() { return textAssembly({ codes: [...codes], prefix: 'hsp_' }); } });
    // hsp_pchar_raw(x, row, glyph): the 7 rows of a glyph (7 bytes at 'glyph', bit 7 of a row = its leftmost pixel) drawn in the
    // drawing color from buffer row `row` down; the whole 5x7 cell is already inside the screen and the buffer does not scroll.
    // One bank check for the glyph (the three-block window covers its rows); each row's five pixels become a 3-byte mask
    // (a table turns a pair of pixels into a byte mask) merged in as dest ^ ((color ^ dest) & mask); blank rows are skipped.
    const T = [];
    const o = (...lines) => T.push(...lines.map(line => (/^hsp_/.test(line) ? line : '        ' + line)));
    o('SECTION .text', 'EXPORT  hsp_pchar_raw', 'IMPORT  hsp_gfx_bank', 'IMPORT  hsp_gfx_color',
      'hsp_pchar_raw', 'PSHS    U,Y', 'LEAS    -6,S',            // locals: 0 color, 1 mask, 2-3 glyph pointer, 4 rows left, 5 odd; x 12,S, row 14,S, glyph 16,S
      'LDA     >hsp_gfx_color', 'STA     ,S', 'LDD     16,S', 'STD     2,S', 'LDA     #7', 'STA     4,S',
      `LDA     #${pitch}`, 'LDB     15,S', 'MUL', 'TFR     D,U',                          // U = rowlo * pitch
      `LDA     #${pitch}`, 'LDB     14,S', 'MUL', 'TFR     B,A', 'CLRB', 'LEAU    D,U',    //   + (rowhi * pitch) << 8
      'LDD     12,S', 'LSRA', 'RORB', 'LEAU    D,U',                                     //   + x / 2
      'LDB     13,S', 'ANDB    #1', 'STB     5,S',
      'TFR     U,D', 'LSRA', 'LSRA', 'LSRA', 'LSRA', 'LSRA', `ADDA    #${firstBlock}`, 'TFR     A,B',
      'CMPB    >hsp_gfx_bank', 'BEQ     hsp_pc_same', 'STB     >$FFA4', 'INCB', 'STB     >$FFA5', 'INCB', 'STB     >$FFA6', 'DECB', 'DECB', 'STB     >hsp_gfx_bank',
      'hsp_pc_same', 'TFR     U,D', 'ANDA    #$1F', 'ORA     #$80', 'TFR     D,U',      // U = the first byte's address in the window
      'hsp_pc_row', 'LDX     2,S', 'LDA     ,X+', 'STX     2,S', 'BEQ     hsp_pc_next',
      'CLRB', 'TST     5,S', 'BEQ     hsp_pc_ev', 'LSRA', 'RORB', 'hsp_pc_ev', 'TFR     D,Y');   // Y = the pixels as bits 15-10
    for (let j = 0; j < 3; j++) {
      const skip = `hsp_pc_s${j}`;
      o('TFR     Y,D', 'LSRA', 'LSRA', 'LSRA', 'LSRA', 'LSRA', 'LSRA', `BEQ     ${skip}`, 'LDX     #hsp_pc_nib', 'LDB     A,X', 'STB     1,S',
        'LDA     ,S', 'EORA    ,U', 'ANDA    1,S', 'EORA    ,U', 'STA     ,U',
        skip, 'LEAU    1,U', 'TFR     Y,D', 'ASLB', 'ROLA', 'ASLB', 'ROLA', 'TFR     D,Y');
    }
    o('LEAU    -3,U', 'hsp_pc_next', `LEAU    ${pitch},U`, 'DEC     4,S', 'BNE     hsp_pc_row', 'LEAS    6,S', 'PULS    Y,U,PC', 'hsp_pc_nib', 'FCB     $00,$0F,$F0,$FF');
    if (!virtual) objects.push({ name: 'hsp_pchar.asm', text: T.join('\n') + '\n', resident: true });   // (a scrolling or paged screen draws a glyph pixel by pixel: no use for it)
    refs.hsp_pchar_raw = module.addGlobal(new GlobalValue('hsp_pchar_raw', { isFunction: true }));
    const { fn, ir, params: [text, nocr] } = declare('hsp_gmes', [PTR, I16]);
    const p = ir.alloca(2, 'p'); const x = ir.alloca(2, 'x'); const y = ir.alloca(2, 'y');
    const glyph = ir.alloca(2, 'glyph'); const row = ir.alloca(2, 'row'); const col = ir.alloca(2, 'col'); const bits = ir.alloca(1, 'bits');
    ir.store(text, p);
    ir.store(ir.load(I16, posX), x);
    ir.store(ir.load(I16, posY), y);
    const next = fn.createBlock('next'); const notEnd = fn.createBlock('not_end'); const newline = fn.createBlock('newline');
    const notCr = fn.createBlock('not_cr'); const draw = fn.createBlock('draw'); const rowTop = fn.createBlock('row');
    const bitTop = fn.createBlock('bit'); const lit = fn.createBlock('lit'); const shift = fn.createBlock('shift');
    const dark = fn.createBlock('dark'); const glyphEnd = fn.createBlock('glyph_end');
    const rowEnd = fn.createBlock('row_end'); const advance = fn.createBlock('advance'); const done = fn.createBlock('done');
    ir.br(next);
    ir.setBlock(next);
    const c = ir.convert(Op.ZEXT, I16, ir.load(I8, ir.load(PTR, p)));
    ir.condbr(ir.icmp('eq', c, k16(0)), done, notEnd);
    ir.setBlock(notEnd);
    ir.condbr(ir.icmp('eq', c, k16(13)), newline, notCr);
    ir.setBlock(newline);
    ir.store(ir.load(I16, posX), x);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, y), k16(FONT.line)), y);
    ir.br(advance);
    ir.setBlock(notCr);
    ir.condbr(ir.icmp('eq', c, k16(10)), advance, draw);           // the LF of a CR LF pair
    ir.setBlock(draw);
    ir.store(ir.call(PTR, refs.hsp_txt_glyph, [c]), glyph);
    ir.store(k16(0), row);
    if (!virtual) {
      // A glyph cell wholly inside a screen that does not scroll is drawn by one routine (about 1.5K cycles).
      const wholeY = fn.createBlock('whole_y'); const whole = fn.createBlock('whole');
      ir.condbr(ir.icmp('ult', ir.load(I16, x), k16(width - 4)), wholeY, rowTop);
      ir.setBlock(wholeY);
      ir.condbr(ir.icmp('ult', ir.load(I16, y), k16(height - 6)), whole, rowTop);
      ir.setBlock(whole);
      ir.call(IRType.VOID, refs.hsp_pchar_raw, [ir.load(I16, x), ir.load(I16, y), ir.load(PTR, glyph)]);
      ir.br(glyphEnd);
    } else ir.br(rowTop);
    ir.setBlock(rowTop);
    ir.store(ir.load(I8, ir.binary(Op.ADD, PTR, ir.load(PTR, glyph), ir.load(I16, row))), bits);
    ir.store(k16(0), col);
    ir.br(bitTop);
    ir.setBlock(bitTop);
    ir.condbr(ir.icmp('eq', ir.load(I8, bits), k8(0)), rowEnd, shift);
    ir.setBlock(shift);
    ir.condbr(ir.icmp('ne', ir.binary(Op.AND, I8, ir.load(I8, bits), k8(0x80)), k8(0)), lit, dark);
    ir.setBlock(lit);
    ir.call(IRType.VOID, refs.hsp_pset, [ir.binary(Op.ADD, I16, ir.load(I16, x), ir.load(I16, col)), ir.binary(Op.ADD, I16, ir.load(I16, y), ir.load(I16, row))]);
    ir.br(dark);
    ir.setBlock(dark);
    ir.store(ir.binary(Op.SHL, I8, ir.load(I8, bits), k8(1)), bits);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, col), k16(1)), col);
    ir.br(bitTop);
    ir.setBlock(rowEnd);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, row), k16(1)), row);
    ir.condbr(ir.icmp('ult', ir.load(I16, row), k16(FONT.height)), rowTop, glyphEnd);
    ir.setBlock(glyphEnd);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, x), k16(FONT.advance)), x);
    ir.br(advance);
    ir.setBlock(advance);
    ir.store(ir.binary(Op.ADD, PTR, ir.load(PTR, p), k16(1)), p);
    ir.br(next);
    ir.setBlock(done);
    if (measure) {
      const [mesw, mesh] = mesSize();
      ir.store(ir.binary(Op.SUB, I16, ir.load(I16, x), ir.load(I16, posX)), mesw);     // x went back to posX at each line break
      ir.store(k16(FONT.line), mesh);
    }
    // mes text,1 (mesopt_nocr): no line feed; the position stays after the last character, so the next mes continues the line.
    const stay = fn.createBlock('stay'); const down = fn.createBlock('down');
    ir.condbr(ir.icmp('ne', nocr, k16(0)), stay, down);
    ir.setBlock(stay);
    ir.store(ir.load(I16, x), posX);
    ir.store(ir.load(I16, y), posY);
    ir.ret();
    ir.setBlock(down);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, y), k16(FONT.line)), posY);
    ir.ret();
    return refs.hsp_gmes;
  }

  // Pictures for gcopy (hsp-pictures.js): the 160x200 map screen only for now.
  function definePictures(pictures, modes, zoom = false, rotate = false, fast = false) {
    if (!mapMode) {
      // Other screens: pictures plus a lookup; gcopy, gzoom and grotate are HSP library routines over it (pset follows the scroll and page).
      if ([...modes].some(m => m === 5 || m === 6)) throw new Error("'gmode 5' and 'gmode 6' (add, subtract) need the 160x200 map screen.");
      refs.hsp_gfx_gmode = global('hsp_gfx_gmode', 1);
      refs.hsp_picget = module.addGlobal(new GlobalValue('hsp_picget', { isFunction: true }));
      refs.hsp_pickv = global('hsp_pickv', 2);
      objects.push({ name: 'hsp_pic.asm', text: picturesAssembly(pictures, modes, paletteRGB, false, true, false, fast) });
      if (fast) {
        // hsp_gcrect(x, y, src, n, rows, stride): copy rows of n picture bytes, the first from address src and each next one stride bytes
        // on, to screen rows y, y+1... at pixel x (even): the row of the scroll, the page and the mirror row all follow like pset's.
        // hsp_picinfo and hsp_gcmove are assembly (hsp-pictures.js).
        refs.hsp_picinfo = module.addGlobal(new GlobalValue('hsp_picinfo', { isFunction: true }));
        refs.hsp_gzrow = module.addGlobal(new GlobalValue('hsp_gzrow', { isFunction: true }));
        const move = module.addGlobal(new GlobalValue('hsp_gcmove', { isFunction: true }));
        const { fn, ir, params: [x, y, src, n, rows, stride] } = declare('hsp_gcrect', [I16, I16, I16, I16, I16, I16], I16);
        const done = ir.alloca(2, 'done'); const from = ir.alloca(2, 'from');
        ir.store(k16(0), done);
        ir.store(src, from);
        const test = fn.createBlock('row_test'); const body = fn.createBlock('row_body'); const out = fn.createBlock('rows_done');
        ir.br(test);
        ir.setBlock(test);
        ir.condbr(ir.icmp('slt', ir.load(I16, done), rows), body, out);
        ir.setBlock(body);
        const copy = row => {
          const offset = ir.binary(Op.ADD, I16, ir.binary(Op.MUL, I16, row, k16(pitch)), ir.binary(Op.LSHR, I16, x, k16(1)));
          const block = ir.binary(Op.ADD, I8, ir.convert(Op.TRUNC, I8, ir.binary(Op.LSHR, I16, offset, k16(13))), k8(firstBlock));
          select(fn, ir, block);
          const address = ir.binary(Op.ADD, PTR, at(windowBase), ir.binary(Op.AND, I16, offset, k16(0x1fff)));
          ir.call(IRType.VOID, move, [ir.convert(Op.PTRTOINT, I16, address), ir.load(I16, from), n]);
        };
        const row = bufferRow(ir, ir.binary(Op.ADD, I16, y, ir.load(I16, done)));
        copy(row);
        withMirror(fn, ir, row, copy);
        ir.store(ir.binary(Op.ADD, I16, ir.load(I16, from), stride), from);
        ir.store(ir.binary(Op.ADD, I16, ir.load(I16, done), k16(1)), done);
        ir.br(test);
        ir.setBlock(out);
        ir.ret(k16(0));
      }
      return;
    }
    refs.hsp_gfx_gmode = global('hsp_gfx_gmode', 1);
    refs.hsp_gcopy = module.addGlobal(new GlobalValue('hsp_gcopy', { isFunction: true }));
    if (zoom) refs.hsp_gzoom = module.addGlobal(new GlobalValue('hsp_gzoom', { isFunction: true }));
    if (rotate) { refs.hsp_picget = module.addGlobal(new GlobalValue('hsp_picget', { isFunction: true })); refs.hsp_pickv = global('hsp_pickv', 2); }
    objects.push({ name: 'hsp_pic.asm', text: picturesAssembly(pictures, modes, paletteRGB, zoom, rotate), resident: true });
  }

  if (sound) {
    objects.push({ name: 'hsp_sound.asm', text: soundAssembly(music), resident: true });
    objects.push({ name: 'hsp_firq.asm', text: firqAssembly(music) });   // the FIRQ handlers: never in a bank page (PAR7 changes)
    if (music) for (const name of ['hsp_mmplay', 'hsp_mmstop']) refs[name] = module.addGlobal(new GlobalValue(name, { isFunction: true }));
    refs.hsp_sfx = module.addGlobal(new GlobalValue('hsp_sfx', { isFunction: true }));
  }
  objects.push({ name: 'hsp_cls_blast.asm', text: blast.join('\n') + '\n', resident: true });   // sprites defined later append to the same list
  // color r,g,b with values only known at run time: each channel falls into one of the four levels the GIME can show (the same
  // thresholds nearestColor uses), and a 64-entry table made at build time gives the closest palette entry.
  let color3Defined = false;
  function defineColor3() {
    if (color3Defined) return;
    color3Defined = true;
    const table = Array.from({ length: 64 }, (_, k) => nearestColor(85 * (k >> 4), 85 * ((k >> 2) & 3), 85 * (k & 3)));
    objects.push({ name: 'hsp_ctab.asm', resident: true, text: ['        SECTION .text', '        EXPORT  hsp_ctab', 'hsp_ctab', `        FCB     ${table.join(',')}`, ''].join('\n') });
    const tableG = module.addGlobal(new GlobalValue('hsp_ctab', { isFunction: true }));   // defined by the assembly: only its address is used
    const { ir, params: [r, g, b] } = declare('hsp_color3', [I16, I16, I16]);
    const level = v => {
      const step = at => ir.convert(Op.ZEXT, I16, ir.icmp('sge', v, k16(at)));
      return ir.binary(Op.ADD, I16, ir.binary(Op.ADD, I16, step(43), step(128)), step(213));
    };
    const lr = level(r), lg = level(g), lb = level(b);
    const index = ir.binary(Op.ADD, I16, ir.binary(Op.ADD, I16, ir.binary(Op.MUL, I16, lr, k16(16)), ir.binary(Op.MUL, I16, lg, k16(4))), lb);
    const picked = ir.load(I8, ir.binary(Op.ADD, IRType.PTR, tableG, index));
    ir.store(ir.binary(Op.MUL, I8, picked, k8(17)), cur);
    ir.ret();
  }
  return { refs, sprites, tiles, groups, paged, pageRows, defineSprite, defineTile, defineTerrain, defineObjects, definePictures, defineText, mesSize, defineColor3, geometry: { width, height, pitch, total }, objects };
}
