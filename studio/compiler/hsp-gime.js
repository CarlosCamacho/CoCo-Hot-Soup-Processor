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
import { Argument, GlobalValue, IRBuilder, IRFunction, IRType, Op, constInt } from '../../shared/core/sdk.js';

const I8 = IRType.I8;
const I16 = IRType.I16;
const PTR = IRType.PTR;
const k8 = v => constInt(I8, v);
const k16 = v => constInt(I16, v);
const at = address => constInt(PTR, address);

export const screenSizes = [[256, 200], [256, 225], [320, 200], [320, 225]];
export const firstBlock = 0x30;          // physical 8K block of the first screen byte ($60000)
export const window5 = 0xa000;           // logical window used for drawing (slot 5)

// The asset collection's 16 colors (assets/arcade-v11/inventory.json). Entry 0 is the
// sprites' transparent key (magenta); on screen it is black.
export const paletteRGB = [
  [0, 0, 0], [17, 14, 27], [48, 43, 69], [91, 84, 120], [153, 146, 179], [222, 221, 235],
  [255, 255, 244], [25, 42, 145], [48, 102, 224], [92, 198, 255], [144, 24, 45], [239, 65, 48],
  [255, 154, 43], [255, 226, 104], [76, 147, 92], [177, 60, 180],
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

export function addGraphics(module, { width, height, exit = 'reset' }) {
  const pitch = width / 2;
  const total = pitch * height;
  const hres = width === 320 ? 0b111 : 0b110;
  const lines = height === 225 ? 0b11 : 0b01;
  const ff99 = (lines << 5) | (hres << 2) | 0b10;       // 16 colors
  const base = (0x30 * 0x2000) >> 3;                    // $FF9D/$FF9E: physical address / 8
  const refs = {};
  const global = (name, size) => module.addGlobal(new GlobalValue(name, { size, linkage: 'internal' }));
  const cur = global('hsp_gfx_color', 1);               // the drawing color, as a byte of two equal nibbles
  const bank = global('hsp_gfx_bank', 1);               // the block now in the drawing window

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
    write(ir, 0xffa5, firstBlock);
    ir.store(k8(firstBlock), bank);
    ir.store(k8(0), cur);
    ir.ret();
  }

  // Move the drawing window to a physical block (only when it changes).
  const select = (fn, ir, block) => {
    const change = fn.createBlock('bank');
    const done = fn.createBlock('banked');
    ir.condbr(ir.icmp('ne', ir.load(I8, bank), block), change, done);
    ir.setBlock(change);
    ir.store(block, at(0xffa5), { volatile: true });
    ir.store(block, bank);
    ir.br(done);
    ir.setBlock(done);
  };

  // hsp_color(index): choose the drawing color (0-15).
  {
    const { ir, params: [index] } = declare('hsp_color', [I16]);
    const low = ir.binary(Op.AND, I16, index, k16(15));
    ir.store(ir.convert(Op.TRUNC, I8, ir.binary(Op.MUL, I16, low, k16(17))), cur);
    ir.ret();
  }

  // hsp_cls(): fill the screen with the drawing color, a word at a time.
  {
    const { fn, ir, params: [shade] } = declare('hsp_cls', [I16]);
    const offset = ir.alloca(2, 'offset');
    ir.store(ir.convert(Op.TRUNC, I8, ir.binary(Op.MUL, I16, ir.binary(Op.AND, I16, shade, k16(15)), k16(17))), cur);
    ir.store(k16(0), offset);
    const loop = fn.createBlock('fill');
    const done = fn.createBlock('done');
    ir.br(loop);
    ir.setBlock(loop);
    const here = ir.load(I16, offset);
    select(fn, ir, ir.binary(Op.ADD, I8, ir.convert(Op.TRUNC, I8, ir.binary(Op.LSHR, I16, here, k16(13))), k8(firstBlock)));
    const byte = ir.convert(Op.ZEXT, I16, ir.load(I8, cur));
    const word = ir.binary(Op.OR, I16, ir.binary(Op.SHL, I16, byte, k16(8)), byte);
    ir.store(word, ir.binary(Op.ADD, PTR, at(window5), ir.binary(Op.AND, I16, here, k16(0x1fff))));
    const advanced = ir.binary(Op.ADD, I16, here, k16(2));
    ir.store(advanced, offset);
    ir.condbr(ir.icmp('ult', advanced, k16(total)), loop, done);
    ir.setBlock(done);
    ir.store(k8(0), cur);                             // HSP: cls leaves the drawing color black
    ir.ret();
  }

  // hsp_pset(x, y): set one pixel to the drawing color; off-screen points are ignored.
  {
    const { fn, ir, params: [x, y] } = declare('hsp_pset', [I16, I16]);
    const draw = fn.createBlock('draw');
    const skip = fn.createBlock('skip');
    const inX = ir.icmp('ult', x, k16(width));
    const checkY = fn.createBlock('check_y');
    ir.condbr(inX, checkY, skip);
    ir.setBlock(checkY);
    ir.condbr(ir.icmp('ult', y, k16(height)), draw, skip);
    ir.setBlock(draw);
    const offset = ir.binary(Op.ADD, I16, ir.binary(Op.MUL, I16, y, k16(pitch)), ir.binary(Op.LSHR, I16, x, k16(1)));
    const block = ir.binary(Op.ADD, I8, ir.convert(Op.TRUNC, I8, ir.binary(Op.LSHR, I16, offset, k16(13))), k8(firstBlock));
    select(fn, ir, block);
    const address = ir.binary(Op.ADD, PTR, at(window5), ir.binary(Op.AND, I16, offset, k16(0x1fff)));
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
    ir.setBlock(skip);
    ir.ret();
  }

  // hsp_boxf(x1, y1, x2, y2): filled rectangle, both corners inclusive, clipped.
  {
    const { fn, ir, params: [x1, y1, x2, y2] } = declare('hsp_boxf', [I16, I16, I16, I16]);
    const px = ir.alloca(2, 'x');
    const py = ir.alloca(2, 'y');
    // Order the corners, then clip to the screen with signed compares.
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
    const rows = fn.createBlock('rows');
    const cols = fn.createBlock('cols');
    const plot = fn.createBlock('plot');
    const nextRow = fn.createBlock('next_row');
    const done = fn.createBlock('done');
    ir.condbr(ir.icmp('sgt', ir.load(I16, lowX), ir.load(I16, highX)), done, rows);
    ir.setBlock(rows);
    const emptyY = fn.createBlock('start_y');
    ir.condbr(ir.icmp('sgt', ir.load(I16, lowY), ir.load(I16, highY)), done, emptyY);
    ir.setBlock(emptyY);
    ir.store(ir.load(I16, lowY), py);
    ir.br(nextRow);
    ir.setBlock(nextRow);
    ir.store(ir.load(I16, lowX), px);
    ir.br(cols);
    ir.setBlock(cols);
    ir.br(plot);
    ir.setBlock(plot);
    ir.call(IRType.VOID, refs.hsp_pset, [ir.load(I16, px), ir.load(I16, py)]);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, px), k16(1)), px);
    const moreX = fn.createBlock('more_x');
    const endRow = fn.createBlock('end_row');
    ir.condbr(ir.icmp('sgt', ir.load(I16, px), ir.load(I16, highX)), endRow, moreX);
    ir.setBlock(moreX);
    ir.br(plot);
    ir.setBlock(endRow);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, py), k16(1)), py);
    const moreY = fn.createBlock('more_y');
    ir.condbr(ir.icmp('sgt', ir.load(I16, py), ir.load(I16, highY)), done, moreY);
    ir.setBlock(moreY);
    ir.br(nextRow);
    ir.setBlock(done);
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
  return { refs, geometry: { width, height, pitch, total } };
}
