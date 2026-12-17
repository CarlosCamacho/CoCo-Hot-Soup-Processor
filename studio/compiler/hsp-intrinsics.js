// Small built-in functions for HSP programs, written as Core IR: rnd, limit (abs is inline in the lowering).
// rnd is a 16-bit xorshift (7, 9, 8): fast and with a full 65,535-step period, but NOT HSP's own generator,
// so the numbers differ from a PC run of the same script. `randomize n` seeds it.
import { Argument, GlobalValue, IRBuilder, IRFunction, IRType, Op, constInt } from '../../shared/core/sdk.js';

const I16 = IRType.I16;
const k16 = v => constInt(I16, v);

export function addIntrinsics(module, INT) {
  const refs = {};
  const imm = v => constInt(INT, v);
  const declare = (name, returnType, types) => {
    const params = types.map((type, index) => new Argument(type, `p${index}`, index));
    const fn = module.addFunction(new IRFunction(name, { returnType, params, linkage: 'internal' }));
    refs[name] = module.addGlobal(new GlobalValue(name, { isFunction: true, linkage: 'internal' }));
    const ir = new IRBuilder(fn);
    ir.setBlock(fn.createBlock('entry'));
    return { fn, ir, params };
  };
  const state = module.addGlobal(new GlobalValue('hsp_rnd_state', { size: 2, linkage: 'internal' }));

  // hsp_rnd(n): 0 .. n-1 (0 when n < 1)
  {
    const { fn, ir, params: [n] } = declare('hsp_rnd', I16, [I16]);
    const go = fn.createBlock('go');
    const none = fn.createBlock('none');
    ir.condbr(ir.icmp('sgt', n, k16(0)), go, none);
    ir.setBlock(none);
    ir.ret(k16(0));
    ir.setBlock(go);
    const x = ir.alloca(2, 'x');
    ir.store(ir.load(I16, state), x);
    const seeded = fn.createBlock('seeded');
    const zero = fn.createBlock('zero');
    ir.condbr(ir.icmp('eq', ir.load(I16, x), k16(0)), zero, seeded);   // the all-zero state would stick: start from a constant
    ir.setBlock(zero);
    ir.store(k16(0xace1), x);
    ir.br(seeded);
    ir.setBlock(seeded);
    ir.store(ir.binary(Op.XOR, I16, ir.load(I16, x), ir.binary(Op.SHL, I16, ir.load(I16, x), k16(7))), x);
    ir.store(ir.binary(Op.XOR, I16, ir.load(I16, x), ir.binary(Op.LSHR, I16, ir.load(I16, x), k16(9))), x);
    ir.store(ir.binary(Op.XOR, I16, ir.load(I16, x), ir.binary(Op.SHL, I16, ir.load(I16, x), k16(8))), x);
    ir.store(ir.load(I16, x), state);
    // n < 256 (nearly every call): the high byte times n, high byte of that: 0..n-1 with one 8x8 multiply instead of a
    // software division (~600 cycles). Larger n: the remainder.
    const small = fn.createBlock('small');
    const big = fn.createBlock('big');
    ir.condbr(ir.icmp('ult', n, k16(256)), small, big);
    ir.setBlock(small);
    ir.ret(ir.binary(Op.LSHR, I16, ir.binary(Op.MUL, I16, ir.binary(Op.LSHR, I16, ir.load(I16, x), k16(8)), n), k16(8)));
    ir.setBlock(big);
    ir.ret(ir.binary(Op.UREM, I16, ir.load(I16, x), n));
  }

  // hsp_randomize(seed)
  {
    const { ir, params: [seed] } = declare('hsp_randomize', IRType.VOID, [I16]);
    ir.store(seed, state);
    ir.ret();
  }

  // hsp_limit(x, lo, hi): x, but not below lo and not above hi
  {
    const { fn, ir, params: [x, lo, hi] } = declare('hsp_limit', INT, [INT, INT, INT]);
    const r = ir.alloca(INT === I16 ? 2 : 4, 'r');
    ir.store(x, r);
    const low = fn.createBlock('low');
    const afterLow = fn.createBlock('after_low');
    ir.condbr(ir.icmp('slt', x, lo), low, afterLow);
    ir.setBlock(low); ir.store(lo, r); ir.br(afterLow);
    ir.setBlock(afterLow);
    const high = fn.createBlock('high');
    const done = fn.createBlock('done');
    ir.condbr(ir.icmp('sgt', ir.load(INT, r), hi), high, done);
    ir.setBlock(high); ir.store(hi, r); ir.br(done);
    ir.setBlock(done);
    ir.ret(ir.load(INT, r));
  }
  void imm;
  return refs;
}
