// String support routines, written as Core IR so they link with the program.
// HSP strings here are fixed-capacity, NUL-terminated byte buffers; anything
// that would overflow a buffer is truncated (HSP itself grows buffers).
import { Argument, GlobalValue, IRBuilder, IRFunction, IRType, Op, constInt } from '../../shared/core/sdk.js';

const I8 = IRType.I8;
const I16 = IRType.I16;
const I32 = IRType.I32;
const PTR = IRType.PTR;
const k16 = v => constInt(I16, v);
const k8 = v => constInt(I8, v);
const k32 = v => constInt(I32, v | 0);

export function addStringRoutines(module, capacity) {
  const refs = {};
  const declare = (name, returnType, types) => {
    const params = types.map((type, index) => new Argument(type, `p${index}`, index));
    const fn = module.addFunction(new IRFunction(name, { returnType, params, linkage: 'internal' }));
    refs[name] = module.addGlobal(new GlobalValue(name, { isFunction: true, linkage: 'internal' }));
    const ir = new IRBuilder(fn);
    ir.setBlock(fn.createBlock('entry'));
    return { fn, ir, params };
  };
  const at = (ir, base, index) => ir.binary(Op.ADD, PTR, base, index, undefined);
  const byte = (ir, base, index) => ir.load(I8, at(ir, base, index));

  // hsp_sappend(dst, src): append src to dst, keeping at most capacity-1 bytes.
  {
    const { fn, ir, params: [dst, src] } = declare('hsp_sappend', IRType.VOID, [PTR, PTR]);
    const i = ir.alloca(2, 'i');
    const j = ir.alloca(2, 'j');
    ir.store(k16(0), i);
    ir.store(k16(0), j);
    const seek = fn.createBlock('seek');
    const seekStep = fn.createBlock('seek_step');
    const copy = fn.createBlock('copy');
    const copyStep = fn.createBlock('copy_step');
    const room = fn.createBlock('room');
    const done = fn.createBlock('done');
    ir.br(seek);
    ir.setBlock(seek);
    ir.condbr(ir.icmp('ne', byte(ir, dst, ir.load(I16, i)), k8(0)), seekStep, copy);
    ir.setBlock(seekStep);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, i), k16(1)), i);
    ir.br(seek);
    ir.setBlock(copy);
    const ch = byte(ir, src, ir.load(I16, j));
    ir.condbr(ir.icmp('ne', ch, k8(0)), room, done);
    ir.setBlock(room);
    ir.condbr(ir.icmp('ult', ir.load(I16, i), k16(capacity - 1)), copyStep, done);
    ir.setBlock(copyStep);
    ir.store(byte(ir, src, ir.load(I16, j)), at(ir, dst, ir.load(I16, i)));
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, i), k16(1)), i);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, j), k16(1)), j);
    ir.br(copy);
    ir.setBlock(done);
    ir.store(k8(0), at(ir, dst, ir.load(I16, i)));
    ir.ret();
  }

  // hsp_scmp(a, b): -1, 0 or 1, like HSP's string comparison result.
  {
    const { fn, ir, params: [a, b] } = declare('hsp_scmp', I32, [PTR, PTR]);
    const i = ir.alloca(2, 'i');
    ir.store(k16(0), i);
    const loop = fn.createBlock('loop');
    const same = fn.createBlock('same');
    const next = fn.createBlock('next');
    const differ = fn.createBlock('differ');
    const less = fn.createBlock('less');
    const more = fn.createBlock('more');
    const equal = fn.createBlock('equal');
    ir.br(loop);
    ir.setBlock(loop);
    const x = byte(ir, a, ir.load(I16, i));
    const y = byte(ir, b, ir.load(I16, i));
    ir.condbr(ir.icmp('eq', x, y), same, differ);
    ir.setBlock(same);
    ir.condbr(ir.icmp('eq', x, k8(0)), equal, next);
    ir.setBlock(next);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, i), k16(1)), i);
    ir.br(loop);
    ir.setBlock(differ);
    ir.condbr(ir.icmp('ult', x, y), less, more);
    ir.setBlock(less);
    ir.ret(k32(-1));
    ir.setBlock(more);
    ir.ret(k32(1));
    ir.setBlock(equal);
    ir.ret(k32(0));
  }

  // hsp_sint(dst, value): append the decimal text of a signed 32-bit int.
  {
    const { fn, ir, params: [dst, value] } = declare('hsp_sint', IRType.VOID, [PTR, I32]);
    const text = ir.alloca(12, 'text');
    const pos = ir.alloca(2, 'pos');
    const rest = ir.alloca(4, 'rest');
    const negative = ir.icmp('slt', value, k32(0));
    const flip = fn.createBlock('flip');
    const keep = fn.createBlock('keep');
    const digits = fn.createBlock('digits');
    const digit = fn.createBlock('digit');
    const sign = fn.createBlock('sign');
    const minus = fn.createBlock('minus');
    const emit = fn.createBlock('emit');
    ir.store(k8(0), at(ir, text, k16(11)));
    ir.store(k16(11), pos);
    ir.condbr(negative, flip, keep);
    ir.setBlock(flip);
    ir.store(ir.unary(Op.NEG, I32, value), rest);
    ir.br(digits);
    ir.setBlock(keep);
    ir.store(value, rest);
    ir.br(digits);
    ir.setBlock(digits);
    ir.br(digit);
    ir.setBlock(digit);
    const n = ir.load(I32, rest);
    const low = ir.convert(Op.TRUNC, I8, ir.binary(Op.UREM, I32, n, k32(10)));
    ir.store(ir.binary(Op.SUB, I16, ir.load(I16, pos), k16(1)), pos);
    ir.store(ir.binary(Op.ADD, I8, low, k8(48)), at(ir, text, ir.load(I16, pos)));
    const quotient = ir.binary(Op.UDIV, I32, n, k32(10));
    ir.store(quotient, rest);
    ir.condbr(ir.icmp('ne', quotient, k32(0)), digit, sign);
    ir.setBlock(sign);
    ir.condbr(ir.icmp('slt', value, k32(0)), minus, emit);
    ir.setBlock(minus);
    ir.store(ir.binary(Op.SUB, I16, ir.load(I16, pos), k16(1)), pos);
    ir.store(k8(45), at(ir, text, ir.load(I16, pos)));
    ir.br(emit);
    ir.setBlock(emit);
    ir.call(IRType.VOID, refs.hsp_sappend, [dst, at(ir, text, ir.load(I16, pos))]);
    ir.ret();
  }
  return refs;
}
