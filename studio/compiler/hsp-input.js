// Keyboard and joystick input for HSP programs, written as Core IR that talks to the PIAs directly.
// The program has taken over the machine (ROM mapped out, interrupts off), so nothing here calls BASIC.
//
// UNQUALIFIED: verified against Core's JS keyboard-matrix and joystick model only. Two things a real
// machine adds that the model does not: key bounce/ghosting, and the settling time of the joystick
// comparator after a DAC write (hsp_joy waits about 30 cycles; the right figure needs a measurement).
import { Argument, GlobalValue, IRBuilder, IRFunction, IRType, Op, constInt } from '../../shared/core/sdk.js';

const I8 = IRType.I8;
const I16 = IRType.I16;
const PTR = IRType.PTR;
const k8 = v => constInt(I8, v);
const k16 = v => constInt(I16, v);
const at = address => constInt(PTR, address);

// HSP's `stick` bit for each supported key, and where the key sits in the CoCo's keyboard matrix
// ([strobe column PB0-7, row PA0-6]). Mouse keys, Tab, S and D (bits above 16) have no CoCo mapping here.
export const keys = [
  { bit: 1, name: 'left', code: 37, col: 5, row: 3 },
  { bit: 2, name: 'up', code: 38, col: 3, row: 3 },
  { bit: 4, name: 'right', code: 39, col: 6, row: 3 },
  { bit: 8, name: 'down', code: 40, col: 4, row: 3 },
  { bit: 16, name: 'space', code: 32, col: 7, row: 3 },
  { bit: 32, name: 'enter', code: 13, col: 0, row: 6 },
  { bit: 64, name: 'ctrl', code: 17, col: 4, row: 6 },
  { bit: 128, name: 'esc (BREAK)', code: 27, col: 2, row: 6 },
  { bit: 2048, name: 'Z', code: 90, col: 2, row: 3 },
  { bit: 4096, name: 'X', code: 88, col: 0, row: 3 },
  { bit: 8192, name: 'C', code: 67, col: 3, row: 0 },
  { bit: 16384, name: 'A', code: 65, col: 1, row: 0 },
  { bit: 32768, name: 'W', code: 87, col: 7, row: 2 },
];

// Where a letter (Windows codes 65-90) or digit (48-57) sits in the matrix: '@' A..G are row 0, H..O row 1, P..W row 2,
// X Y Z row 3 (columns 0-7 left to right); 0..7 row 4, 8 9 row 5. getkey reads these directly (hsp_keyat).
export function matrixKey(code) {
  if (code >= 65 && code <= 90) { const n = code - 64; return { col: n & 7, row: n >> 3 }; }
  if (code >= 48 && code <= 57) { const n = code - 48; return { col: n & 7, row: 4 + (n >> 3) }; }
  return null;
}

export function addInput(module, { soundIrq = null } = {}) {
  const refs = {};
  const declare = (name, returnType, types) => {
    const params = types.map((type, index) => new Argument(type, `p${index}`, index));
    const fn = module.addFunction(new IRFunction(name, { returnType, params, linkage: 'internal' }));
    refs[name] = module.addGlobal(new GlobalValue(name, { isFunction: true, linkage: 'internal' }));
    const ir = new IRBuilder(fn);
    ir.setBlock(fn.createBlock('entry'));
    return { fn, ir, params };
  };
  refs.previous = module.addGlobal(new GlobalValue('hsp_stick_prev', { size: 2, linkage: 'internal' }));

  // hsp_vsync(): wait for the next video field. PIA0's CB1 flag ($FF03 bit 7) is set by the field sync (about 60 a
  // second); reading $FF02 clears it. A flag already set from an earlier field is cleared first, so this always waits
  // for a field that starts after the call. (The keyboard scan writes $FF02 but never reads it, so it does not clear the flag.)
  {
    const { fn, ir } = declare('hsp_vsync', IRType.VOID, []);
    const clear = ir.load(I8, at(0xff02), { volatile: true });
    void clear;
    const wait = fn.createBlock('wait');
    const done = fn.createBlock('done');
    ir.br(wait);
    ir.setBlock(wait);
    const flag = ir.binary(Op.AND, I16, ir.convert(Op.ZEXT, I16, ir.load(I8, at(0xff03), { volatile: true })), k16(0x80));
    ir.condbr(ir.icmp('ne', flag, k16(0)), done, wait);
    ir.setBlock(done);
    ir.load(I8, at(0xff02), { volatile: true });
    ir.ret();
  }
  // hsp_wait(frames): hsp_vsync that many times (at least once).
  {
    const { fn, ir, params: [frames] } = declare('hsp_wait', IRType.VOID, [I16]);
    const left = ir.alloca(2, 'left');
    ir.store(frames, left);
    const loop = fn.createBlock('loop');
    const done = fn.createBlock('done');
    ir.br(loop);
    ir.setBlock(loop);
    ir.call(IRType.VOID, refs.hsp_vsync, []);
    ir.store(ir.binary(Op.SUB, I16, ir.load(I16, left), k16(1)), left);
    ir.condbr(ir.icmp('sgt', ir.load(I16, left), k16(0)), loop, done);
    ir.setBlock(done);
    ir.ret();
  }

  // hsp_keys(): the keys held right now, as HSP's stick bits. One strobe and one read per matrix column.
  {
    const { ir } = declare('hsp_keys', I16, []);
    const state = ir.alloca(2, 'state');
    ir.store(k16(0), state);
    for (let col = 0; col < 8; col++) {
      const wanted = keys.filter(key => key.col === col);
      if (!wanted.length) continue;
      ir.store(k8(~(1 << col) & 0xff), at(0xff02), { volatile: true });
      const rows = ir.load(I8, at(0xff00), { volatile: true });
      const pressed = ir.binary(Op.XOR, I16, ir.convert(Op.ZEXT, I16, rows), k16(0xff));   // a held key reads as a clear bit
      for (const key of wanted) {
        // Move the row's bit to the stick bit's place with one shift (no multiply).
        const shift = Math.log2(key.bit) - key.row;
        const moved = shift >= 0 ? ir.binary(Op.SHL, I16, pressed, k16(shift)) : ir.binary(Op.LSHR, I16, pressed, k16(-shift));
        ir.store(ir.binary(Op.OR, I16, ir.load(I16, state), ir.binary(Op.AND, I16, moved, k16(key.bit))), state);
      }
    }
    ir.store(k8(0xff), at(0xff02), { volatile: true });          // no column selected
    ir.ret(ir.load(I16, state));
  }

  // hsp_keyat(column, row): 1 while the key at that place in the keyboard matrix is held (getkey for keys with no
  // stick bit: the letters and digits).
  {
    // A joystick button pulls its row low whatever column is selected (the right button is row 0, the row of @ A-G), so
    // the rows are read once with no column selected too: a row that is low then is a button, not this key.
    const { ir, params: [column, row] } = declare('hsp_keyat', I16, [I16, I16]);
    ir.store(k8(0xff), at(0xff02), { volatile: true });
    const buttons = ir.convert(Op.ZEXT, I16, ir.load(I8, at(0xff00), { volatile: true }));
    ir.store(ir.convert(Op.TRUNC, I8, ir.binary(Op.XOR, I16, ir.binary(Op.SHL, I16, k16(1), column), k16(0xff))), at(0xff02), { volatile: true });
    const rows = ir.convert(Op.ZEXT, I16, ir.load(I8, at(0xff00), { volatile: true }));
    ir.store(k8(0xff), at(0xff02), { volatile: true });
    const bit = ir.binary(Op.SHL, I16, k16(1), row);
    // Held = low with the column selected and high without it.
    ir.ret(ir.convert(Op.ZEXT, I16, ir.icmp('ne', ir.binary(Op.AND, I16, ir.binary(Op.XOR, I16, rows, k16(0xff)), ir.binary(Op.AND, I16, buttons, bit)), k16(0))));
  }

  // hsp_joy(port): joystick 0 (right) or 1 (left) as bits 1 left, 2 up, 4 right, 8 down, 16 fire, 32 second fire.
  // Each axis takes two comparisons against the DAC: below 16 (of 0-63) is one way, 48 and up the other.
  {
    const { ir, params: [port] } = declare('hsp_joy', I16, [I16]);
    // The comparator uses the sound's DAC: with sound playing (a GIME timer FIRQ writes the DAC), the timer's FIRQ is
    // held off while the stick is read, then the multiplexer goes back to the DAC and the FIRQ is let through again.
    if (soundIrq) ir.store(k8(0), at(0xff93), { volatile: true });
    const state = ir.alloca(2, 'state');
    ir.store(k16(0), state);
    const setSelect = axis => {                                  // multiplexer: SEL1 is $FF01 bit 3, SEL2 is $FF03 bit 3
      const sel = ir.binary(Op.ADD, I16, ir.binary(Op.SHL, I16, port, k16(1)), k16(axis));
      for (const [address, shift] of [[0xff01, 0], [0xff03, 1]]) {
        const bit = ir.binary(Op.SHL, I16, ir.binary(Op.AND, I16, ir.binary(Op.LSHR, I16, sel, k16(shift)), k16(1)), k16(3));
        const old = ir.convert(Op.ZEXT, I16, ir.load(I8, at(address), { volatile: true }));
        ir.store(ir.convert(Op.TRUNC, I8, ir.binary(Op.OR, I16, ir.binary(Op.AND, I16, old, k16(0xf7)), bit)), at(address), { volatile: true });
      }
    };
    // True when the pot is at or above `level` (0-63).
    const atLeast = level => {
      ir.store(k8(level << 2), at(0xff20), { volatile: true });
      ir.asm('\tNOP\n\tNOP\n\tNOP\n\tNOP\n\tNOP\n\tNOP\n\tNOP\n\tNOP\n\tNOP\n\tNOP');   // ~20 cycles for the comparator to settle
      return ir.icmp('ne', ir.binary(Op.AND, I16, ir.convert(Op.ZEXT, I16, ir.load(I8, at(0xff00), { volatile: true })), k16(0x80)), k16(0));
    };
    const add = (condition, bit) => ir.store(ir.binary(Op.OR, I16, ir.load(I16, state), ir.binary(Op.MUL, I16, ir.convert(Op.ZEXT, I16, condition), k16(bit))), state);
    for (const [axis, low, high] of [[0, 1, 4], [1, 2, 8]]) {
      setSelect(axis);
      add(ir.icmp('eq', ir.convert(Op.ZEXT, I16, atLeast(16)), k16(0)), low);
      add(atLeast(48), high);
    }
    ir.store(k8(0xff), at(0xff02), { volatile: true });          // no keyboard column: the rows now show the fire buttons
    const rows = ir.convert(Op.ZEXT, I16, ir.load(I8, at(0xff00), { volatile: true }));
    const mask = ir.binary(Op.SHL, I16, k16(1), port);           // right fire is row 0, left fire is row 1
    add(ir.icmp('eq', ir.binary(Op.AND, I16, rows, mask), k16(0)), 16);
    const second = ir.binary(Op.SHL, I16, k16(4), port);         // CoCo 3 second buttons: rows 2 and 3
    add(ir.icmp('eq', ir.binary(Op.AND, I16, rows, second), k16(0)), 32);
    if (soundIrq) {
      for (const address of [0xff01, 0xff03]) ir.store(ir.convert(Op.TRUNC, I8, ir.binary(Op.AND, I16, ir.convert(Op.ZEXT, I16, ir.load(I8, at(address), { volatile: true })), k16(0xf7))), at(address), { volatile: true });
      ir.store(ir.load(I8, soundIrq), at(0xff93), { volatile: true });
    }
    ir.ret(ir.load(I16, state));
  }
  return refs;
}
