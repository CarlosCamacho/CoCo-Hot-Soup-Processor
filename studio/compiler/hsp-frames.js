// Frame stack for recursive #deffunc / #defcfunc functions (Core IR). Before a call that can come back into the calling function,
// the caller's parameters and locals are copied onto this stack, and they are copied back when the call returns.
//   hsp_fpush(src, n): copy n bytes from src onto the stack.   hsp_fpop(dst, n): take the last n bytes off the stack into dst.
// The stack is sized by the compiler (gosub depth x the largest frame), so it cannot overflow before the gosub stack does.
import { Argument, GlobalValue, IRBuilder, IRFunction, IRType, Op, constInt } from '../../shared/core/sdk.js';

const I8 = IRType.I8;
const I16 = IRType.I16;
const PTR = IRType.PTR;
const k16 = v => constInt(I16, v);

export function addFrameRoutines(module, stackBytes) {
  const stack = module.addGlobal(new GlobalValue('hsp_fstack', { size: stackBytes, linkage: 'internal' }));
  const sp = module.addGlobal(new GlobalValue('hsp_fsp', { size: 2, linkage: 'internal' }));
  const make = (name, pop) => {
    const params = [new Argument(PTR, 'p0', 0), new Argument(I16, 'p1', 1)];
    const fn = module.addFunction(new IRFunction(name, { returnType: IRType.VOID, params, linkage: 'internal' }));
    const ref = module.addGlobal(new GlobalValue(name, { isFunction: true, linkage: 'internal' }));
    const ir = new IRBuilder(fn);
    ir.setBlock(fn.createBlock('entry'));
    const i = ir.alloca(2, 'i');
    const loop = fn.createBlock('loop');
    const body = fn.createBlock('body');
    const done = fn.createBlock('done');
    const top = ir.load(I16, sp);
    const base = pop ? ir.binary(Op.SUB, I16, top, params[1]) : top;
    ir.store(k16(0), i);
    if (pop) ir.store(base, sp);
    ir.br(loop);
    ir.setBlock(loop);
    ir.condbr(ir.icmp('ult', ir.load(I16, i), params[1]), body, done);
    ir.setBlock(body);
    const at = ir.load(I16, i);
    const onStack = ir.binary(Op.ADD, PTR, stack, ir.binary(Op.ADD, I16, base, at));
    const outside = ir.binary(Op.ADD, PTR, params[0], at);
    if (pop) ir.store(ir.load(I8, onStack), outside); else ir.store(ir.load(I8, outside), onStack);
    ir.store(ir.binary(Op.ADD, I16, at, k16(1)), i);
    ir.br(loop);
    ir.setBlock(done);
    if (!pop) ir.store(ir.binary(Op.ADD, I16, base, params[1]), sp);
    ir.ret();
    return ref;
  };
  return { push: make('hsp_fpush', false), pop: make('hsp_fpop', true) };
}
