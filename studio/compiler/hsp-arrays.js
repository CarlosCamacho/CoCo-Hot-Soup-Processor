// Array support routines (Core IR). Arrays are fixed-size, zero-filled blocks of
// 16- or 32-bit elements; the size comes from a constant 'dim' so the program
// image has no allocator.
import { Argument, GlobalValue, IRBuilder, IRFunction, IRType, Op, constInt } from '../../shared/core/sdk.js';

const I16 = IRType.I16;
const PTR = IRType.PTR;

// hsp_zero(pointer, bytes): zero an even number of bytes, a word at a time.
export function addZeroRoutine(module) {
  const params = [new Argument(PTR, 'p0', 0), new Argument(I16, 'p1', 1)];
  const fn = module.addFunction(new IRFunction('hsp_zero', { returnType: IRType.VOID, params, linkage: 'internal' }));
  const ref = module.addGlobal(new GlobalValue('hsp_zero', { isFunction: true, linkage: 'internal' }));
  const ir = new IRBuilder(fn);
  ir.setBlock(fn.createBlock('entry'));
  const offset = ir.alloca(2, 'offset');
  ir.store(constInt(I16, 0), offset);
  const loop = fn.createBlock('loop');
  const body = fn.createBlock('body');
  const done = fn.createBlock('done');
  ir.br(loop);
  ir.setBlock(loop);
  ir.condbr(ir.icmp('ult', ir.load(I16, offset), params[1]), body, done);
  ir.setBlock(body);
  ir.store(constInt(I16, 0), ir.binary(Op.ADD, PTR, params[0], ir.load(I16, offset)));
  ir.store(ir.binary(Op.ADD, I16, ir.load(I16, offset), constInt(I16, 2)), offset);
  ir.br(loop);
  ir.setBlock(done);
  ir.ret();
  return ref;
}
