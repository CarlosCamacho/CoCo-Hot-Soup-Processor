// Real numbers are 16.16 fixed point in a 32-bit int: raw = value * 65536, so a
// real holds about -32768 to 32767.99998 with a step of 1/65536. (HSP's own reals
// are 64-bit doubles; this is the CoCo-sized answer.) These routines are Core IR,
// like the string routines. refs must already hold the string routines.
import { Argument, GlobalValue, IRBuilder, IRFunction, IRType, Op, constInt } from '../../shared/core/sdk.js';

const I8 = IRType.I8;
const I16 = IRType.I16;
const I32 = IRType.I32;
const PTR = IRType.PTR;
const k16 = v => constInt(I16, v);
const k8 = v => constInt(I8, v);
const k32 = v => constInt(I32, v | 0);

export const REAL_ONE = 65536;
export const REAL_PI = 205887;       // pi * 65536, rounded

// hsp_ffrac(r, ub): floor(r * 65536 / ub) for r < ub, with r and ub passed by address as 4-byte big-endian ints.
// A 16-step restoring division kept in the stack frame; the result (16 bits) comes back in D.
export function realsAssembly() {
  return [
    '        SECTION .text',
    '        EXPORT  hsp_ffrac',
    'hsp_ffrac',
    '        PSHS    X,Y,U',
    '        LDX     8,S',           // X -> r
    '        LDU     10,S',          // U -> ub
    '        LEAS    -8,S',          // 0..3 R, 4..5 q, 6 count
    '        LDD     ,X',
    '        STD     ,S',
    '        LDD     2,X',
    '        STD     2,S',
    '        CLR     4,S',
    '        CLR     5,S',
    '        LDA     #16',
    '        STA     6,S',
    'hsp_ff_loop',
    '        ASL     3,S',
    '        ROL     2,S',
    '        ROL     1,S',
    '        ROL     ,S',
    '        BCS     hsp_ff_sub',    // R overflowed 32 bits: certainly >= ub
    '        LDD     ,S',
    '        CMPD    ,U',
    '        BHI     hsp_ff_sub',
    '        BLO     hsp_ff_no',
    '        LDD     2,S',
    '        CMPD    2,U',
    '        BLO     hsp_ff_no',
    'hsp_ff_sub',
    '        LDD     2,S',
    '        SUBD    2,U',
    '        STD     2,S',
    '        LDD     ,S',
    '        SBCB    1,U',
    '        SBCA    ,U',
    '        STD     ,S',
    '        ASL     5,S',
    '        ROL     4,S',
    '        INC     5,S',
    '        BRA     hsp_ff_next',
    'hsp_ff_no',
    '        ASL     5,S',
    '        ROL     4,S',
    'hsp_ff_next',
    '        DEC     6,S',
    '        BNE     hsp_ff_loop',
    '        LDD     4,S',
    '        LEAS    8,S',
    '        PULS    X,Y,U,PC',
    '',
  ].join('\n');
}

export function addRealRoutines(module, strings) {
  const refs = {};
  refs.hsp_ffrac = module.addGlobal(new GlobalValue('hsp_ffrac', { isFunction: true }));
  const declare = (name, returnType, types) => {
    const params = types.map((type, index) => new Argument(type, `p${index}`, index));
    const fn = module.addFunction(new IRFunction(name, { returnType, params, linkage: 'internal' }));
    refs[name] = module.addGlobal(new GlobalValue(name, { isFunction: true, linkage: 'internal' }));
    const ir = new IRBuilder(fn);
    ir.setBlock(fn.createBlock('entry'));
    return { fn, ir, params };
  };
  const add32 = (ir, a, b) => ir.binary(Op.ADD, I32, a, b);
  const sub32 = (ir, a, b) => ir.binary(Op.SUB, I32, a, b);
  const mul32 = (ir, a, b) => ir.binary(Op.MUL, I32, a, b);
  const call32 = (ir, name, args) => ir.call(I32, refs[name], args);
  const at = (ir, base, index) => ir.binary(Op.ADD, PTR, base, index, undefined);

  // hsp_fmul(a, b): signed 16.16 multiply, truncating.
  {
    const { fn, ir, params: [a, b] } = declare('hsp_fmul', I32, [I32, I32]);
    const ua = ir.alloca(4, 'ua');
    const ub = ir.alloca(4, 'ub');
    const neg = ir.alloca(2, 'neg');
    ir.store(k16(0), neg);
    const aNeg = fn.createBlock('a_neg');
    const aPos = fn.createBlock('a_pos');
    const bTest = fn.createBlock('b_test');
    const bNeg = fn.createBlock('b_neg');
    const bPos = fn.createBlock('b_pos');
    const work = fn.createBlock('work');
    const flip = fn.createBlock('flip');
    const keep = fn.createBlock('keep');
    ir.condbr(ir.icmp('slt', a, k32(0)), aNeg, aPos);
    ir.setBlock(aNeg);
    ir.store(ir.unary(Op.NEG, I32, a), ua);
    ir.store(k16(1), neg);
    ir.br(bTest);
    ir.setBlock(aPos);
    ir.store(a, ua);
    ir.br(bTest);
    ir.setBlock(bTest);
    ir.condbr(ir.icmp('slt', b, k32(0)), bNeg, bPos);
    ir.setBlock(bNeg);
    ir.store(ir.unary(Op.NEG, I32, b), ub);
    ir.store(ir.binary(Op.XOR, I16, ir.load(I16, neg), k16(1)), neg);
    ir.br(work);
    ir.setBlock(bPos);
    ir.store(b, ub);
    ir.br(work);
    ir.setBlock(work);
    const x = ir.load(I32, ua);
    const y = ir.load(I32, ub);
    const xh = ir.binary(Op.LSHR, I32, x, k32(16));
    const xl = ir.binary(Op.AND, I32, x, k32(0xFFFF));
    const yh = ir.binary(Op.LSHR, I32, y, k32(16));
    const yl = ir.binary(Op.AND, I32, y, k32(0xFFFF));
    let sum = ir.binary(Op.SHL, I32, mul32(ir, xh, yh), k32(16));
    sum = add32(ir, sum, mul32(ir, xh, yl));
    sum = add32(ir, sum, mul32(ir, xl, yh));
    sum = add32(ir, sum, ir.binary(Op.LSHR, I32, mul32(ir, xl, yl), k32(16)));
    ir.condbr(ir.icmp('ne', ir.load(I16, neg), k16(0)), flip, keep);
    ir.setBlock(flip);
    ir.ret(ir.unary(Op.NEG, I32, sum));
    ir.setBlock(keep);
    ir.ret(sum);
  }

  // hsp_fdiv(a, b): signed 16.16 divide, truncating. The caller checks b != 0.
  // |a| / |b| = qi + r/|b|: qi by a 32-bit divide, the 16 fraction bits by hsp_ffrac (assembly).
  {
    const { fn, ir, params: [a, b] } = declare('hsp_fdiv', I32, [I32, I32]);
    const ua = ir.alloca(4, 'ua');
    const ub = ir.alloca(4, 'ub');
    const neg = ir.alloca(2, 'neg');
    const r = ir.alloca(4, 'r');
    const q = ir.alloca(4, 'q');
    ir.store(k16(0), neg);
    const aNeg = fn.createBlock('a_neg');
    const aPos = fn.createBlock('a_pos');
    const bTest = fn.createBlock('b_test');
    const bNeg = fn.createBlock('b_neg');
    const bPos = fn.createBlock('b_pos');
    const work = fn.createBlock('work');
    const flip = fn.createBlock('flip');
    const keep = fn.createBlock('keep');
    ir.condbr(ir.icmp('slt', a, k32(0)), aNeg, aPos);
    ir.setBlock(aNeg);
    ir.store(ir.unary(Op.NEG, I32, a), ua);
    ir.store(k16(1), neg);
    ir.br(bTest);
    ir.setBlock(aPos);
    ir.store(a, ua);
    ir.br(bTest);
    ir.setBlock(bTest);
    ir.condbr(ir.icmp('slt', b, k32(0)), bNeg, bPos);
    ir.setBlock(bNeg);
    ir.store(ir.unary(Op.NEG, I32, b), ub);
    ir.store(ir.binary(Op.XOR, I16, ir.load(I16, neg), k16(1)), neg);
    ir.br(work);
    ir.setBlock(bPos);
    ir.store(b, ub);
    ir.br(work);
    ir.setBlock(work);
    const x = ir.load(I32, ua);
    const y = ir.load(I32, ub);
    const qi = ir.binary(Op.UDIV, I32, x, y);
    ir.store(sub32(ir, x, mul32(ir, qi, y)), r);
    const f = ir.call(I16, refs.hsp_ffrac, [r, ub]);
    ir.store(ir.binary(Op.OR, I32, ir.binary(Op.SHL, I32, qi, k32(16)), ir.convert(Op.ZEXT, I32, f)), q);
    ir.condbr(ir.icmp('ne', ir.load(I16, neg), k16(0)), flip, keep);
    ir.setBlock(flip);
    ir.ret(ir.unary(Op.NEG, I32, ir.load(I32, q)));
    ir.setBlock(keep);
    ir.ret(ir.load(I32, q));
  }

  // hsp_sfix(dst, v, prec, sign, zw, cap): append a real as printf's %f does, with
  // prec digits after the point (round half to even on the exact binary value).
  // sign: 1 minus only, 2 '+', 3 ' '. zw: zero-fill the whole field to this width.
  {
    const { fn, ir, params: [dst, v, prec, sign, zw, cap] } = declare('hsp_sfix', IRType.VOID, [PTR, I32, I16, I16, I16, I16]);
    const digits = ir.alloca(20, 'digits');
    const m = ir.alloca(4, 'm');
    const ip = ir.alloca(4, 'ip');
    const frac = ir.alloca(4, 'frac');
    const i = ir.alloca(2, 'i');
    const neg = ir.alloca(2, 'neg');
    const sc = ir.alloca(2, 'sc');
    const sl = ir.alloca(2, 'sl');
    const rem = ir.alloca(4, 'rem');
    const odd = ir.alloca(2, 'odd');
    ir.store(k16(0), neg);
    ir.store(k16(0), sc);
    ir.store(k16(0), sl);
    const negative = fn.createBlock('negative');
    const positive = fn.createBlock('positive');
    const split = fn.createBlock('split');
    ir.condbr(ir.icmp('slt', v, k32(0)), negative, positive);
    ir.setBlock(negative);
    ir.store(k16(1), neg);
    ir.store(ir.unary(Op.NEG, I32, v), m);
    ir.br(split);
    ir.setBlock(positive);
    ir.store(v, m);
    ir.br(split);
    ir.setBlock(split);
    ir.store(ir.binary(Op.LSHR, I32, ir.load(I32, m), k32(16)), ip);
    ir.store(ir.binary(Op.AND, I32, ir.load(I32, m), k32(0xFFFF)), frac);
    ir.store(k16(0), i);
    const dloop = fn.createBlock('dloop');
    const dbody = fn.createBlock('dbody');
    const dend = fn.createBlock('dend');
    ir.br(dloop);
    ir.setBlock(dloop);
    ir.condbr(ir.icmp('slt', ir.load(I16, i), prec), dbody, dend);
    ir.setBlock(dbody);
    const scaled = mul32(ir, ir.load(I32, frac), k32(10));
    ir.store(ir.convert(Op.TRUNC, I8, ir.binary(Op.LSHR, I32, scaled, k32(16))), at(ir, digits, ir.load(I16, i)));
    ir.store(ir.binary(Op.AND, I32, scaled, k32(0xFFFF)), frac);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, i), k16(1)), i);
    ir.br(dloop);
    ir.setBlock(dend);
    // rounding: remainder against one half; ties go to an even last digit
    ir.store(ir.load(I32, frac), rem);
    const lastDigit = fn.createBlock('last_digit');
    const lastInt = fn.createBlock('last_int');
    const decide = fn.createBlock('decide');
    ir.condbr(ir.icmp('sgt', prec, k16(0)), lastDigit, lastInt);
    ir.setBlock(lastDigit);
    ir.store(ir.convert(Op.ZEXT, I16, ir.binary(Op.AND, I8, ir.load(I8, at(ir, digits, ir.binary(Op.SUB, I16, prec, k16(1)))), k8(1))), odd);
    ir.br(decide);
    ir.setBlock(lastInt);
    ir.store(ir.convert(Op.TRUNC, I16, ir.binary(Op.AND, I32, ir.load(I32, ip), k32(1))), odd);
    ir.br(decide);
    ir.setBlock(decide);
    const up = fn.createBlock('up');
    const tie = fn.createBlock('tie');
    const tieOdd = fn.createBlock('tie_odd');
    const emit = fn.createBlock('emit');
    ir.condbr(ir.icmp('ugt', ir.load(I32, rem), k32(32768)), up, tie);
    ir.setBlock(tie);
    ir.condbr(ir.icmp('eq', ir.load(I32, rem), k32(32768)), tieOdd, emit);
    ir.setBlock(tieOdd);
    ir.condbr(ir.icmp('ne', ir.load(I16, odd), k16(0)), up, emit);
    // round up: carry through the digits, then into the integer part
    ir.setBlock(up);
    ir.store(prec, i);
    const cloop = fn.createBlock('cloop');
    const cbody = fn.createBlock('cbody');
    const cwrap = fn.createBlock('cwrap');
    const cstop = fn.createBlock('cstop');
    const cint = fn.createBlock('cint');
    ir.br(cloop);
    ir.setBlock(cloop);
    ir.condbr(ir.icmp('sgt', ir.load(I16, i), k16(0)), cbody, cint);
    ir.setBlock(cbody);
    ir.store(ir.binary(Op.SUB, I16, ir.load(I16, i), k16(1)), i);
    const cur = ir.load(I8, at(ir, digits, ir.load(I16, i)));
    ir.condbr(ir.icmp('eq', cur, k8(9)), cwrap, cstop);
    ir.setBlock(cwrap);
    ir.store(k8(0), at(ir, digits, ir.load(I16, i)));
    ir.br(cloop);
    ir.setBlock(cstop);
    ir.store(ir.binary(Op.ADD, I8, ir.load(I8, at(ir, digits, ir.load(I16, i))), k8(1)), at(ir, digits, ir.load(I16, i)));
    ir.br(emit);
    ir.setBlock(cint);
    ir.store(add32(ir, ir.load(I32, ip), k32(1)), ip);
    ir.br(emit);
    // output: sign, integer part (zero-filled to the field width), '.', digits
    ir.setBlock(emit);
    const sMinus = fn.createBlock('s_minus');
    const sPlusQ = fn.createBlock('s_plus_q');
    const sPlus = fn.createBlock('s_plus');
    const sSpaceQ = fn.createBlock('s_space_q');
    const sSpace = fn.createBlock('s_space');
    const sized = fn.createBlock('sized');
    const sgn = fn.createBlock('sgn');
    const body2 = fn.createBlock('body2');
    ir.condbr(ir.icmp('ne', ir.load(I16, neg), k16(0)), sMinus, sPlusQ);
    ir.setBlock(sMinus);
    ir.store(k16(45), sc);
    ir.br(sized);
    ir.setBlock(sPlusQ);
    ir.condbr(ir.icmp('eq', sign, k16(2)), sPlus, sSpaceQ);
    ir.setBlock(sPlus);
    ir.store(k16(43), sc);
    ir.br(sized);
    ir.setBlock(sSpaceQ);
    ir.condbr(ir.icmp('eq', sign, k16(3)), sSpace, sized);
    ir.setBlock(sSpace);
    ir.store(k16(32), sc);
    ir.br(sized);
    ir.setBlock(sized);
    ir.condbr(ir.icmp('ne', ir.load(I16, sc), k16(0)), sgn, body2);
    ir.setBlock(sgn);
    ir.call(IRType.VOID, strings.hsp_sputc, [dst, ir.convert(Op.TRUNC, I8, ir.load(I16, sc)), cap]);
    ir.store(k16(1), sl);
    ir.br(body2);
    ir.setBlock(body2);
    // width left for the integer digits when zero-filling: zw - sign - (point + digits)
    const point = fn.createBlock('point');
    const noPoint = fn.createBlock('no_point');
    const after = fn.createBlock('after');
    const tailW = ir.alloca(2, 'tail');
    ir.condbr(ir.icmp('sgt', prec, k16(0)), point, noPoint);
    ir.setBlock(point);
    ir.store(ir.binary(Op.ADD, I16, prec, k16(1)), tailW);
    ir.br(after);
    ir.setBlock(noPoint);
    ir.store(k16(0), tailW);
    ir.br(after);
    ir.setBlock(after);
    const room = ir.binary(Op.SUB, I16, ir.binary(Op.SUB, I16, zw, ir.load(I16, sl)), ir.load(I16, tailW));
    ir.call(IRType.VOID, strings.hsp_snum, [dst, ir.load(I32, ip), k16(10), k16(0), k16(0), k16(0), room, cap]);
    const dot = fn.createBlock('dot');
    const floop = fn.createBlock('floop');
    const fbody = fn.createBlock('fbody');
    const fend = fn.createBlock('fend');
    ir.condbr(ir.icmp('sgt', prec, k16(0)), dot, fend);
    ir.setBlock(dot);
    ir.call(IRType.VOID, strings.hsp_sputc, [dst, k8(46), cap]);
    ir.store(k16(0), i);
    ir.br(floop);
    ir.setBlock(floop);
    ir.condbr(ir.icmp('slt', ir.load(I16, i), prec), fbody, fend);
    ir.setBlock(fbody);
    ir.call(IRType.VOID, strings.hsp_sputc, [dst, ir.binary(Op.ADD, I8, ir.load(I8, at(ir, digits, ir.load(I16, i))), k8(48)), cap]);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, i), k16(1)), i);
    ir.br(floop);
    ir.setBlock(fend);
    ir.ret();
  }

  // hsp_fsin(x): sine of a 16.16 angle in radians (range-reduced, then a 9th-degree
  // series; error well below one step of 1/65536). cos(x) = sin(x + pi/2).
  {
    const { fn, ir, params: [x0] } = declare('hsp_fsin', I32, [I32]);
    const x = ir.alloca(4, 'x');
    ir.store(ir.binary(Op.SREM, I32, x0, k32(411775)), x);          // x mod 2 pi
    const hi = fn.createBlock('hi');
    const chkLo = fn.createBlock('chk_lo');
    const lo = fn.createBlock('lo');
    const fold = fn.createBlock('fold');
    ir.condbr(ir.icmp('sgt', ir.load(I32, x), k32(REAL_PI)), hi, chkLo);
    ir.setBlock(hi);
    ir.store(sub32(ir, ir.load(I32, x), k32(411775)), x);
    ir.br(fold);
    ir.setBlock(chkLo);
    ir.condbr(ir.icmp('slt', ir.load(I32, x), k32(-REAL_PI)), lo, fold);
    ir.setBlock(lo);
    ir.store(add32(ir, ir.load(I32, x), k32(411775)), x);
    ir.br(fold);
    ir.setBlock(fold);
    const refl = fn.createBlock('refl');
    const reflLo = fn.createBlock('refl_lo');
    const reflNeg = fn.createBlock('refl_neg');
    const series = fn.createBlock('series');
    ir.condbr(ir.icmp('sgt', ir.load(I32, x), k32(102944)), refl, reflLo);
    ir.setBlock(refl);
    ir.store(sub32(ir, k32(REAL_PI), ir.load(I32, x)), x);
    ir.br(series);
    ir.setBlock(reflLo);
    ir.condbr(ir.icmp('slt', ir.load(I32, x), k32(-102944)), reflNeg, series);
    ir.setBlock(reflNeg);
    ir.store(sub32(ir, k32(-REAL_PI), ir.load(I32, x)), x);
    ir.br(series);
    ir.setBlock(series);
    const xv = ir.load(I32, x);
    const x2 = call32(ir, 'hsp_fmul', [xv, xv]);
    let t = sub32(ir, k32(65536), ir.binary(Op.SDIV, I32, x2, k32(72)));
    for (const d of [42, 20, 6]) t = sub32(ir, k32(65536), ir.binary(Op.SDIV, I32, call32(ir, 'hsp_fmul', [x2, t]), k32(d)));
    ir.ret(call32(ir, 'hsp_fmul', [xv, t]));
  }
  {
    const { ir, params: [x] } = declare('hsp_fcos', I32, [I32]);
    ir.ret(call32(ir, 'hsp_fsin', [add32(ir, x, k32(102944))]));
  }

  // hsp_fsqrt(x): square root by Newton's method from a power-of-two start; 0 for x <= 0.
  {
    const { fn, ir, params: [x] } = declare('hsp_fsqrt', I32, [I32]);
    const r = ir.alloca(4, 'r');
    const n = ir.alloca(2, 'n');
    const bits = ir.alloca(2, 'bits');
    const tmp = ir.alloca(4, 'tmp');
    const zero = fn.createBlock('zero');
    const go = fn.createBlock('go');
    const bloop = fn.createBlock('bloop');
    const bstep = fn.createBlock('bstep');
    const start = fn.createBlock('start');
    const iter = fn.createBlock('iter');
    const ibody = fn.createBlock('ibody');
    const done = fn.createBlock('done');
    ir.condbr(ir.icmp('sle', x, k32(0)), zero, go);
    ir.setBlock(zero);
    ir.ret(k32(0));
    ir.setBlock(go);
    ir.store(x, tmp);
    ir.store(k16(0), bits);
    ir.br(bloop);
    ir.setBlock(bloop);
    ir.condbr(ir.icmp('ne', ir.load(I32, tmp), k32(0)), bstep, start);
    ir.setBlock(bstep);
    ir.store(ir.binary(Op.LSHR, I32, ir.load(I32, tmp), k32(1)), tmp);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, bits), k16(1)), bits);
    ir.br(bloop);
    ir.setBlock(start);
    // raw sqrt is about 2^((bits+16)/2); start there
    const shift = ir.binary(Op.LSHR, I16, ir.binary(Op.ADD, I16, ir.load(I16, bits), k16(16)), k16(1));
    ir.store(ir.binary(Op.SHL, I32, k32(1), ir.convert(Op.ZEXT, I32, shift)), r);
    ir.store(k16(0), n);
    ir.br(iter);
    ir.setBlock(iter);
    ir.condbr(ir.icmp('ult', ir.load(I16, n), k16(4)), ibody, done);
    ir.setBlock(ibody);
    const q = call32(ir, 'hsp_fdiv', [x, ir.load(I32, r)]);
    ir.store(ir.binary(Op.LSHR, I32, add32(ir, ir.load(I32, r), q), k32(1)), r);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, n), k16(1)), n);
    ir.br(iter);
    ir.setBlock(done);
    ir.ret(ir.load(I32, r));
  }

  // hsp_fatan(x): arctangent in radians. |x| > 1 uses pi/2 - atan(1/x); then one
  // half-angle step, atan(x) = 2 atan(x / (1 + sqrt(1 + x^2))), and a short series.
  {
    const { fn, ir, params: [x0] } = declare('hsp_fatan', I32, [I32]);
    const neg = ir.alloca(2, 'neg');
    const big = ir.alloca(2, 'big');
    const x = ir.alloca(4, 'x');
    ir.store(k16(0), neg);
    ir.store(k16(0), big);
    const flip = fn.createBlock('flip');
    const keep = fn.createBlock('keep');
    const work = fn.createBlock('work');
    const recip = fn.createBlock('recip');
    const small = fn.createBlock('small');
    const go = fn.createBlock('go');
    ir.condbr(ir.icmp('slt', x0, k32(0)), flip, keep);
    ir.setBlock(flip);
    ir.store(k16(1), neg);
    ir.store(ir.unary(Op.NEG, I32, x0), x);
    ir.br(work);
    ir.setBlock(keep);
    ir.store(x0, x);
    ir.br(work);
    ir.setBlock(work);
    ir.condbr(ir.icmp('sgt', ir.load(I32, x), k32(65536)), recip, small);
    ir.setBlock(recip);
    ir.store(k16(1), big);
    ir.store(call32(ir, 'hsp_fdiv', [k32(65536), ir.load(I32, x)]), x);
    ir.br(go);
    ir.setBlock(small);
    ir.br(go);
    ir.setBlock(go);
    const xv = ir.load(I32, x);
    const root = call32(ir, 'hsp_fsqrt', [add32(ir, k32(65536), call32(ir, 'hsp_fmul', [xv, xv]))]);
    const y = call32(ir, 'hsp_fdiv', [xv, add32(ir, k32(65536), root)]);
    const u = call32(ir, 'hsp_fmul', [y, y]);
    let t = k32(7282);
    for (const c of [9362, 13107, 21845]) t = sub32(ir, k32(c), call32(ir, 'hsp_fmul', [u, t]));
    t = sub32(ir, k32(65536), call32(ir, 'hsp_fmul', [u, t]));
    const half = call32(ir, 'hsp_fmul', [y, t]);
    const result = ir.alloca(4, 'result');
    ir.store(ir.binary(Op.SHL, I32, half, k32(1)), result);
    const unbig = fn.createBlock('unbig');
    const sign = fn.createBlock('sign');
    const negate = fn.createBlock('negate');
    const out = fn.createBlock('out');
    ir.condbr(ir.icmp('ne', ir.load(I16, big), k16(0)), unbig, sign);
    ir.setBlock(unbig);
    ir.store(sub32(ir, k32(102944), ir.load(I32, result)), result);
    ir.br(sign);
    ir.setBlock(sign);
    ir.condbr(ir.icmp('ne', ir.load(I16, neg), k16(0)), negate, out);
    ir.setBlock(negate);
    ir.store(ir.unary(Op.NEG, I32, ir.load(I32, result)), result);
    ir.br(out);
    ir.setBlock(out);
    ir.ret(ir.load(I32, result));
  }
  // hsp_fatan2(y, x): the angle of the point (x, y), -pi..pi.
  {
    const { fn, ir, params: [y, x] } = declare('hsp_fatan2', I32, [I32, I32]);
    const zeroX = fn.createBlock('zero_x');
    const yUp = fn.createBlock('y_up');
    const yDownQ = fn.createBlock('y_down_q');
    const yDown = fn.createBlock('y_down');
    const origin = fn.createBlock('origin');
    const general = fn.createBlock('general');
    const behind = fn.createBlock('behind');
    const behindUp = fn.createBlock('behind_up');
    const behindDown = fn.createBlock('behind_down');
    const front = fn.createBlock('front');
    const angle = ir.alloca(4, 'angle');
    ir.condbr(ir.icmp('eq', x, k32(0)), zeroX, general);
    ir.setBlock(zeroX);
    ir.condbr(ir.icmp('sgt', y, k32(0)), yUp, yDownQ);
    ir.setBlock(yUp);
    ir.ret(k32(102944));
    ir.setBlock(yDownQ);
    ir.condbr(ir.icmp('slt', y, k32(0)), yDown, origin);
    ir.setBlock(yDown);
    ir.ret(k32(-102944));
    ir.setBlock(origin);
    ir.ret(k32(0));
    ir.setBlock(general);
    ir.store(call32(ir, 'hsp_fatan', [call32(ir, 'hsp_fdiv', [y, x])]), angle);
    ir.condbr(ir.icmp('slt', x, k32(0)), behind, front);
    ir.setBlock(behind);
    ir.condbr(ir.icmp('sge', y, k32(0)), behindUp, behindDown);
    ir.setBlock(behindUp);
    ir.ret(add32(ir, ir.load(I32, angle), k32(REAL_PI)));
    ir.setBlock(behindDown);
    ir.ret(sub32(ir, ir.load(I32, angle), k32(REAL_PI)));
    ir.setBlock(front);
    ir.ret(ir.load(I32, angle));
  }

  // hsp_flimit(x, lo, hi): x kept between lo and hi.
  {
    const { fn, ir, params: [x, lo, hi] } = declare('hsp_flimit', I32, [I32, I32, I32]);
    const low = fn.createBlock('low');
    const notLow = fn.createBlock('not_low');
    const high = fn.createBlock('high');
    const inside = fn.createBlock('inside');
    ir.condbr(ir.icmp('slt', x, lo), low, notLow);
    ir.setBlock(low);
    ir.ret(lo);
    ir.setBlock(notLow);
    ir.condbr(ir.icmp('sgt', x, hi), high, inside);
    ir.setBlock(high);
    ir.ret(hi);
    ir.setBlock(inside);
    ir.ret(x);
  }
  const REAL_MAX = 0x7FFFFFFF;
  const REAL_MIN = -0x80000000;
  const LN2 = 45426;                     // ln 2 * 65536, rounded

  // hsp_flog(x): natural log. x = m * 2^e with m in [1,2); ln m = 2 atanh((m-1)/(m+1)) by its odd series. x <= 0 gives -32768.
  {
    const { fn, ir, params: [x] } = declare('hsp_flog', I32, [I32]);
    const m = ir.alloca(4, 'm');
    const e = ir.alloca(2, 'e');
    const bad = fn.createBlock('bad');
    const go = fn.createBlock('go');
    const down = fn.createBlock('down');
    const downStep = fn.createBlock('down_step');
    const up = fn.createBlock('up');
    const upStep = fn.createBlock('up_step');
    const series = fn.createBlock('series');
    ir.condbr(ir.icmp('sle', x, k32(0)), bad, go);
    ir.setBlock(bad);
    ir.ret(k32(REAL_MIN));
    ir.setBlock(go);
    ir.store(x, m);
    ir.store(k16(0), e);
    ir.br(down);
    ir.setBlock(down);
    ir.condbr(ir.icmp('uge', ir.load(I32, m), k32(131072)), downStep, up);
    ir.setBlock(downStep);
    ir.store(ir.binary(Op.LSHR, I32, ir.load(I32, m), k32(1)), m);
    ir.store(ir.binary(Op.ADD, I16, ir.load(I16, e), k16(1)), e);
    ir.br(down);
    ir.setBlock(up);
    ir.condbr(ir.icmp('ult', ir.load(I32, m), k32(65536)), upStep, series);
    ir.setBlock(upStep);
    ir.store(ir.binary(Op.SHL, I32, ir.load(I32, m), k32(1)), m);
    ir.store(ir.binary(Op.SUB, I16, ir.load(I16, e), k16(1)), e);
    ir.br(up);
    ir.setBlock(series);
    const mv = ir.load(I32, m);
    const z = call32(ir, 'hsp_fdiv', [sub32(ir, mv, k32(65536)), add32(ir, mv, k32(65536))]);
    const z2 = call32(ir, 'hsp_fmul', [z, z]);
    let t = k32(7282);                   // 1/9
    for (const c of [9362, 13107, 21845, 65536]) t = add32(ir, call32(ir, 'hsp_fmul', [z2, t]), k32(c));   // 1/7 1/5 1/3 1
    const lnm = ir.binary(Op.SHL, I32, call32(ir, 'hsp_fmul', [z, t]), k32(1));
    ir.ret(add32(ir, mul32(ir, ir.convert(Op.SEXT, I32, ir.load(I16, e)), k32(LN2)), lnm));
  }

  // hsp_fexp(x): e^x = 2^n * e^r with r = x - n ln 2 (|r| < 0.7, a short Taylor series). Saturates at both ends.
  {
    const { fn, ir, params: [x] } = declare('hsp_fexp', I32, [I32]);
    const big = fn.createBlock('big');
    const chkLow = fn.createBlock('chk_low');
    const tiny = fn.createBlock('tiny');
    const go = fn.createBlock('go');
    const shiftUp = fn.createBlock('shift_up');
    const shiftDown = fn.createBlock('shift_down');
    ir.condbr(ir.icmp('sge', x, k32(681394)), big, chkLow);       // ln 32768 * 65536
    ir.setBlock(big);
    ir.ret(k32(REAL_MAX));
    ir.setBlock(chkLow);
    ir.condbr(ir.icmp('slt', x, k32(-726800)), tiny, go);
    ir.setBlock(tiny);
    ir.ret(k32(0));
    ir.setBlock(go);
    const n = ir.binary(Op.ASHR, I32, call32(ir, 'hsp_fmul', [x, k32(94548)]), k32(16));   // floor(x / ln 2)
    const r = sub32(ir, x, mul32(ir, n, k32(LN2)));
    let sum = k32(65536);
    for (const d of [7, 6, 5, 4, 3, 2, 1]) sum = add32(ir, k32(65536), ir.binary(Op.SDIV, I32, call32(ir, 'hsp_fmul', [r, sum]), k32(d)));
    ir.condbr(ir.icmp('sge', n, k32(0)), shiftUp, shiftDown);
    ir.setBlock(shiftUp);
    ir.ret(ir.binary(Op.SHL, I32, sum, n));
    ir.setBlock(shiftDown);
    ir.ret(ir.binary(Op.LSHR, I32, sum, ir.unary(Op.NEG, I32, n)));
  }

  // hsp_fpow(x, y): x^y. A whole-number y up to +-32 is exact repeated multiplication (so 2^3 is 8); otherwise e^(y ln x).
  // A negative x with a fractional y has no real answer (the PC prints nan); this gives 0. 0^negative saturates.
  {
    const { fn, ir, params: [x, y] } = declare('hsp_fpow', I32, [I32, I32]);
    const res = ir.alloca(4, 'res');
    const base = ir.alloca(4, 'base');
    const cnt = ir.alloca(4, 'cnt');
    const isZero = fn.createBlock('y_zero');
    const chkX = fn.createBlock('chk_x');
    const xZero = fn.createBlock('x_zero');
    const xZeroNeg = fn.createBlock('x_zero_neg');
    const xZeroPos = fn.createBlock('x_zero_pos');
    const chkInt = fn.createBlock('chk_int');
    const chkRange = fn.createBlock('chk_range');
    const intPath = fn.createBlock('int_path');
    const loop = fn.createBlock('loop');
    const body = fn.createBlock('body');
    const mulStep = fn.createBlock('mul_step');
    const sq = fn.createBlock('square');
    const finish = fn.createBlock('finish');
    const recip = fn.createBlock('recip');
    const recipZero = fn.createBlock('recip_zero');
    const recipGo = fn.createBlock('recip_go');
    const positive = fn.createBlock('positive');
    const negFrac = fn.createBlock('neg_frac');
    const viaLog = fn.createBlock('via_log');
    ir.condbr(ir.icmp('eq', y, k32(0)), isZero, chkX);
    ir.setBlock(isZero);
    ir.ret(k32(65536));
    ir.setBlock(chkX);
    ir.condbr(ir.icmp('eq', x, k32(0)), xZero, chkInt);
    ir.setBlock(xZero);
    ir.condbr(ir.icmp('slt', y, k32(0)), xZeroNeg, xZeroPos);
    ir.setBlock(xZeroNeg);
    ir.ret(k32(REAL_MAX));
    ir.setBlock(xZeroPos);
    ir.ret(k32(0));
    ir.setBlock(chkInt);
    ir.condbr(ir.icmp('eq', ir.binary(Op.AND, I32, y, k32(0xFFFF)), k32(0)), chkRange, positive);
    ir.setBlock(chkRange);
    const absY = ir.alloca(4, 'abs_y');
    ir.store(y, absY);
    const flip = fn.createBlock('flip_y');
    const keepY = fn.createBlock('keep_y');
    ir.condbr(ir.icmp('slt', y, k32(0)), flip, keepY);
    ir.setBlock(flip);
    ir.store(ir.unary(Op.NEG, I32, y), absY);
    ir.br(keepY);
    ir.setBlock(keepY);
    ir.condbr(ir.icmp('ule', ir.load(I32, absY), k32(32 * 65536)), intPath, positive);
    ir.setBlock(intPath);
    ir.store(k32(65536), res);
    ir.store(x, base);
    ir.store(ir.binary(Op.LSHR, I32, ir.load(I32, absY), k32(16)), cnt);
    ir.br(loop);
    ir.setBlock(loop);
    ir.condbr(ir.icmp('ne', ir.load(I32, cnt), k32(0)), body, finish);
    ir.setBlock(body);
    ir.condbr(ir.icmp('ne', ir.binary(Op.AND, I32, ir.load(I32, cnt), k32(1)), k32(0)), mulStep, sq);
    ir.setBlock(mulStep);
    ir.store(call32(ir, 'hsp_fmul', [ir.load(I32, res), ir.load(I32, base)]), res);
    ir.br(sq);
    ir.setBlock(sq);
    ir.store(call32(ir, 'hsp_fmul', [ir.load(I32, base), ir.load(I32, base)]), base);
    ir.store(ir.binary(Op.LSHR, I32, ir.load(I32, cnt), k32(1)), cnt);
    ir.br(loop);
    ir.setBlock(finish);
    const wholeDone = fn.createBlock('whole_done');
    ir.condbr(ir.icmp('slt', y, k32(0)), recip, wholeDone);
    ir.setBlock(wholeDone);
    ir.ret(ir.load(I32, res));
    ir.setBlock(recip);
    ir.condbr(ir.icmp('eq', ir.load(I32, res), k32(0)), recipZero, recipGo);
    ir.setBlock(recipZero);
    ir.ret(k32(REAL_MAX));
    ir.setBlock(recipGo);
    ir.ret(call32(ir, 'hsp_fdiv', [k32(65536), ir.load(I32, res)]));
    ir.setBlock(positive);
    ir.condbr(ir.icmp('slt', x, k32(0)), negFrac, viaLog);
    ir.setBlock(negFrac);
    ir.ret(k32(0));
    ir.setBlock(viaLog);
    ir.ret(call32(ir, 'hsp_fexp', [call32(ir, 'hsp_fmul', [y, call32(ir, 'hsp_flog', [x])])]));
  }
  return refs;
}
