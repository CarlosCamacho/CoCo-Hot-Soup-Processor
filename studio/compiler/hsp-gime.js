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
import { compileSprite, compileSaveRestore } from '../gfx/sprite-compiler.js';
import { soundAssembly } from './hsp-sound.js';
import { Argument, GlobalValue, IRBuilder, IRFunction, IRType, Op, constInt } from '../../shared/core/sdk.js';

const I8 = IRType.I8;
const I16 = IRType.I16;
const I32 = IRType.I32;
const PTR = IRType.PTR;
const k8 = v => constInt(I8, v);
const k16 = v => constInt(I16, v);
const hex = v => `$${v.toString(16).toUpperCase()}`;
const at = address => constInt(PTR, address);

export const screenSizes = [[256, 200], [256, 225], [320, 200], [320, 225]];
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
export function addGraphics(module, { width, height, virtual = 0, pages = 1, sound = false, exit = 'reset', terrainPage = null }) {
  const pitch = width / 2;
  // pages 2: two pages of virtual+height rows each, shown one at a time and drawn into the other (see 'hsp_redraw').
  // The terrain is a pattern that repeats every `virtual` rows, so a scroll is only a start-address change and an
  // object is erased by copying the pattern back, with no saved pixels.
  const paged = pages === 2;
  const pageRows = virtual + height;
  if (paged && (width !== 256 || height !== 200 || virtual < 2 || 2 * pageRows > 448)) throw new Error('A double-buffered screen is 256x200 with a period of 2 to 24 rows.');
  const rows = paged ? 2 * pageRows : virtual ? virtual + height : height;
  const total = pitch * rows;
  const hres = width === 320 ? 0b111 : 0b110;
  const lines = height === 225 ? 0b11 : 0b01;
  const ff99 = (lines << 5) | (hres << 2) | 0b10;       // 16 colors
  const base = (0x30 * 0x2000) >> 3;                    // $FF9D/$FF9E: physical address / 8
  const refs = {};
  const global = (name, size) => module.addGlobal(new GlobalValue(name, { size }));   // external: the fill routine imports them
  const cur = global('hsp_gfx_color', 1);               // the drawing color, as a byte of two equal nibbles
  const bank = global('hsp_gfx_bank', 1);               // the block now in the drawing window
  const scrollRow = module.addGlobal(new GlobalValue('hsp_gfx_scroll', { size: 2 }));   // the buffer row shown at the top of the screen
  const pageG = global('hsp_gfx_page', 1);              // paged: the page being drawn (0 or 1); the other is on screen
  const svG = global('hsp_gfx_sv', 2);                  // paged: the scroll offset within a page (0 to virtual-1)

  const declare = (name, types) => {
    const params = types.map((type, index) => new Argument(type, `p${index}`, index));
    const fn = module.addFunction(new IRFunction(name, { returnType: IRType.VOID, params, linkage: 'internal' }));
    refs[name] = module.addGlobal(new GlobalValue(name, { isFunction: true, linkage: 'internal' }));
    const ir = new IRBuilder(fn);
    ir.setBlock(fn.createBlock('entry'));
    return { fn, ir, params };
  };
  const write = (ir, address, value) => ir.store(k8(value), at(address), { volatile: true });

  // hsp_screen(): take over the machine and show the bitmap.
  {
    const { ir } = declare('hsp_screen', []);
    ir.asm('\tORCC\t#$50');                           // no IRQ/FIRQ: BASIC's handlers are about to disappear
    write(ir, 0xffd9, 0);                             // 1.79 MHz
    write(ir, 0xffdf, 0);                             // all-RAM map (the ROM leaves $8000-$FEFF)
    for (let slot = 0; slot < 8; slot++) write(ir, 0xffa0 + slot, 0x38 + slot);   // the stock map, stated
    write(ir, 0xff91, 0);
    write(ir, 0xff90, 0x48);                          // CoCo 3 mode, MMU on, vectors constant
    palette.forEach((value, index) => write(ir, 0xffb0 + index, value));
    write(ir, 0xff9a, 0);                             // border: palette 0
    write(ir, 0xff9b, 0);
    write(ir, 0xff9c, 0);
    write(ir, 0xff9d, base >> 8);
    write(ir, 0xff9e, base & 0xff);
    write(ir, 0xff9f, 0);
    write(ir, 0xff99, ff99);
    write(ir, 0xff98, 0x80);                          // graphics on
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
  if (paged) {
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
    if (sound) ir.call(IRType.VOID, soundRef('hsp_snd_begin'), []);
    const field = () => {
      const wait = fn.createBlock('wait');
      const done = fn.createBlock('field');
      ir.br(wait);
      ir.setBlock(wait);
      if (sound) ir.call(IRType.VOID, soundRef('hsp_snd_step'), []);   // one sound sample per pass while we wait
      const flag = ir.binary(Op.AND, I16, ir.convert(Op.ZEXT, I16, ir.load(I8, at(0xff03), { volatile: true })), k16(0x80));
      ir.condbr(ir.icmp('ne', flag, k16(0)), done, wait);
      ir.setBlock(done);
      ir.load(I8, at(0xff02), { volatile: true });
    };
    field();
    field();
    if (sound) ir.call(IRType.VOID, soundRef('hsp_snd_end'), []);
    const start = ir.binary(Op.ADD, I16, k16(base), ir.binary(Op.MUL, I16, ir.load(I16, scrollRow), k16(pitch / 8)));
    ir.store(ir.convert(Op.TRUNC, I8, ir.binary(Op.LSHR, I16, start, k16(8))), at(0xff9d), { volatile: true });
    ir.store(ir.convert(Op.TRUNC, I8, start), at(0xff9e), { volatile: true });
    const flipped = ir.binary(Op.XOR, I8, ir.load(I8, pageG), k8(1));
    ir.store(flipped, pageG);
    ir.store(ir.binary(Op.ADD, I16, ir.binary(Op.MUL, I16, ir.convert(Op.ZEXT, I16, flipped), k16(pageRows)), ir.load(I16, svG)), scrollRow);
    ir.load(I8, at(0xff02), { volatile: true });
    ir.ret();
  }

  // hsp_palrgb(index, value): set palette entry `index` (0-15) to a GIME color value (computed by the compiler from r,g,b).
  {
    const { ir, params: [index, value] } = declare('hsp_palrgb', [I16, I16]);
    ir.store(ir.convert(Op.TRUNC, I8, value), ir.binary(Op.ADD, PTR, at(0xffb0), ir.binary(Op.AND, I16, index, k16(15))), { volatile: true });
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
    refs.hsp_cls_blast = module.addGlobal(new GlobalValue('hsp_cls_blast', { isFunction: true }));
    ir.call(IRType.VOID, refs.hsp_cls_blast, []);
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
    const step = fn.createBlock('step');
    const move = fn.createBlock('move');
    const moveX = fn.createBlock('move_x');
    const afterX = fn.createBlock('after_x');
    const moveY = fn.createBlock('move_y');
    const next = fn.createBlock('next');
    const done = fn.createBlock('done');
    const checkY = fn.createBlock('check_y');
    ir.br(step);
    ir.setBlock(step);
    ir.call(IRType.VOID, refs.hsp_pset, [ir.load(I16, x), ir.load(I16, y)]);
    ir.condbr(ir.icmp('eq', ir.load(I16, x), x2), checkY, move);
    ir.setBlock(checkY);
    ir.condbr(ir.icmp('eq', ir.load(I16, y), y2), done, move);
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
  // stays inside 32 bits for ellipses up to about 2000 pixels.
  {
    const params = [new Argument(I32, 'p0', 0), new Argument(I32, 'p1', 1), new Argument(I32, 'p2', 2)];
    const fn = module.addFunction(new IRFunction('hsp_cirq', { returnType: I32, params, linkage: 'internal' }));
    refs.hsp_cirq = module.addGlobal(new GlobalValue('hsp_cirq', { isFunction: true, linkage: 'internal' }));
    const ir = new IRBuilder(fn);
    ir.setBlock(fn.createBlock('entry'));
    const [A, B, v] = params;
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
    // too big to work out in 32 bits (more than 2000 pixels either way): nothing is drawn
    const sizeOk = fn.createBlock('size_ok');
    const tooBig = ir.binary(Op.OR, I16, ir.convert(Op.ZEXT, I16, ir.icmp('sgt', ir.load(I32, A), k32(2000))), ir.convert(Op.ZEXT, I16, ir.icmp('sgt', ir.load(I32, B), k32(2000))));
    ir.condbr(ir.icmp('ne', tooBig, k16(0)), done, sizeOk);
    ir.setBlock(sizeOk);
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
    ir.condbr(ir.icmp('sgt', ir.binary(Op.MUL, I32, ir.load(I32, outerRow), ir.load(I32, outerRow)), ir.binary(Op.MUL, I32, ir.binary(Op.SUB, I32, ir.load(I32, B), k32(1)), ir.binary(Op.SUB, I32, ir.load(I32, B), k32(1)))), top, inner);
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
  blast.push('        PSHS    U,Y,X,D');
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
  blast.push('        PULS    D,X,Y,U');
  blast.push('        RTS');
  blast.push('hsp_blast_s FDB   0');
  // Compiled sprites. defineSprite({ id, width, height, pixels, transparent, evenOnly }) generates the draw
  // routines (assembly) and the IR function hsp_sprput_<id>(x, y), which clips the whole sprite to the screen
  // (a sprite not entirely on screen is not drawn), maps the window and calls the routine.
  const objects = [];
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
  function defineTerrain({ pattern = null, tiles = null } = {}) {
    if (!paged) throw new Error("'terrain' needs a double-buffered screen: screen 0,256,200,24,2.");
    if (terrainDefined) throw new Error('The terrain is already defined.');
    terrainDefined = true;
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
    out_('        SECTION .text', `        EXPORT  hsp_objput_${g}`, `        EXPORT  hsp_objerase_${g}`, `        EXPORT  hsp_objclear_${g}`, `        EXPORT  hsp_objdraw_${g}`,
      '        IMPORT  hsp_gfx_bank', '        IMPORT  hsp_gfx_scroll', '        IMPORT  hsp_gfx_page', '        IMPORT  hsp_gfx_sv', '        IMPORT  hsp_pat');
    for (let k = 0; k < frames; k++) {
      out_(`        IMPORT  ${spr(k)}_even`);
      if (!evenOnly) out_(`        IMPORT  ${spr(k)}_odd`);
    }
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
    // hsp_rec_g: A = object index -> U = its record for the page being drawn.
    const recDone = next();
    out_(`hsp_rec_${g}`, '        LDB     #8', '        MUL', `        LDU     #hsp_obj_${g}`, '        LEAU    D,U', '        TST     >hsp_gfx_page', `        BEQ     ${recDone}`, '        LEAU    4,U', recDone, '        RTS');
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
    out_(`hsp_objput_${g}`, '        PSHS    U,Y', ...(frames > 1 ? ['        LDA     13,S', `        STA     >hsp_fr_${g}`] : []), '        LDA     7,S', `        LBSR    hsp_rec_${g}`, '        PSHS    U', `        LBSR    hsp_oe_${g}`,
      '        LDU     ,S', '        LDX     10,S', '        LDD     12,S', `        LBSR    hsp_pc_${g}`, '        LEAS    2,S', '        PULS    Y,U,PC');
    const loopE = `hsp_objclear_${g}_loop`, loopD = `hsp_objdraw_${g}_loop`, done = `hsp_objdraw_${g}_done`;
    const e0 = next(), d0 = next();
    out_(`hsp_objclear_${g}`, '        PSHS    U,Y', '        LEAS    -4,S',
      `        LDD     #hsp_obj_${g}+${(count - 1) * record}`, '        TST     >hsp_gfx_page', `        BEQ     ${e0}`, '        ADDD    #4', e0, '        STD     ,S', `        LDD     #${count}`, '        STD     2,S',
      loopE, '        LDU     ,S', `        LBSR    hsp_oe_${g}`, '        LDD     ,S', `        SUBD    #${record}`, '        STD     ,S',
      '        LDD     2,S', '        SUBD    #1', '        STD     2,S', `        BNE     ${loopE}`, '        LEAS    4,S', '        PULS    Y,U,PC');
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
      if (kind === 'o' && evenOnly) continue;
      const loop = next(), ok = next();
      out_(`hsp_obj${g}_${kind}_tr`, `        LDA     #${sh}`, `        STA     >hsp_rows_${g}`, loop);
      for (let k = 0; k < foot >> 1; k++) out_('        LDD     ,Y++', '        STD     ,X++');
      if (foot & 1) out_('        LDA     ,Y+', '        STA     ,X+');
      out_(`        LEAX    ${pitch - foot},X`, `        LEAY    ${pitch - foot},Y`, `        CMPY    >hsp_wrap_${g}`, `        BLO     ${ok}`, `        LEAY    -${virtual * pitch},Y`, ok,
        `        DEC     >hsp_rows_${g}`, `        BNE     ${loop}`);
      out_(...unmapTerrain(), '        RTS');
    }
    out_('        SECTION .bss', `hsp_obj_${g}`, `        RMB     ${count * record}`, `hsp_fr_${g}`, '        RMB     1', `hsp_tmp_${g}`, '        RMB     2', `hsp_wrap_${g}`, '        RMB     2', `hsp_rows_${g}`, '        RMB     1');
    objects.push({ name: `hsp_obj_${g}.asm`, text: L.join('\n') + '\n' });
    for (const name of ['put', 'erase', 'clear', 'draw']) refs[`hsp_obj${name}_${g}`] = module.addGlobal(new GlobalValue(`hsp_obj${name}_${g}`, { isFunction: true }));
    groups.set(g, { count, frames, record, put: refs[`hsp_objput_${g}`], erase: refs[`hsp_objerase_${g}`], clear: refs[`hsp_objclear_${g}`], draw: refs[`hsp_objdraw_${g}`] });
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

  if (sound) {
    objects.push({ name: 'hsp_sound.asm', text: soundAssembly() });
    refs.hsp_sfx = module.addGlobal(new GlobalValue('hsp_sfx', { isFunction: true }));
  }
  objects.push({ name: 'hsp_cls_blast.asm', text: blast.join('\n') + '\n' });   // sprites defined later append to the same list
  return { refs, sprites, tiles, groups, paged, pageRows, defineSprite, defineTile, defineTerrain, defineObjects, geometry: { width, height, pitch, total }, objects };
}
