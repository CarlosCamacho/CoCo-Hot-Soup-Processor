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

export function addStringRoutines(module) {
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

  // hsp_sappend(dst, src, cap): append src to dst, keeping at most cap-1 bytes.
  {
    const { fn, ir, params: [dst, src, cap] } = declare('hsp_sappend', IRType.VOID, [PTR, PTR, I16]);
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
    ir.condbr(ir.icmp('ult', ir.load(I16, i), ir.binary(Op.SUB, I16, cap, k16(1))), copyStep, done);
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
    const { fn, ir, params: [dst, value, cap] } = declare('hsp_sint', IRType.VOID, [PTR, I32, I16]);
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
    ir.call(IRType.VOID, refs.hsp_sappend, [dst, at(ir, text, ir.load(I16, pos)), cap]);
    ir.ret();
  }
  const add16 = (ir, a, b) => ir.binary(Op.ADD, I16, a, b);
  const sub16 = (ir, a, b) => ir.binary(Op.SUB, I16, a, b);
  const inc = (ir, slot, by = 1) => ir.store(add16(ir, ir.load(I16, slot), k16(by)), slot);
  const t8 = (ir, v) => ir.convert(Op.TRUNC, I8, v);

  // hsp_slen(p): the length of a NUL-terminated string.
  {
    const { fn, ir, params: [p] } = declare('hsp_slen', I16, [PTR]);
    const i = ir.alloca(2, 'i');
    ir.store(k16(0), i);
    const loop = fn.createBlock('loop');
    const step = fn.createBlock('step');
    const done = fn.createBlock('done');
    ir.br(loop);
    ir.setBlock(loop);
    ir.condbr(ir.icmp('ne', byte(ir, p, ir.load(I16, i)), k8(0)), step, done);
    ir.setBlock(step);
    inc(ir, i);
    ir.br(loop);
    ir.setBlock(done);
    ir.ret(ir.load(I16, i));
  }

  // hsp_sputc(dst, ch, cap): append one byte if there is room.
  {
    const { fn, ir, params: [dst, ch, cap] } = declare('hsp_sputc', IRType.VOID, [PTR, I8, I16]);
    const i = ir.alloca(2, 'i');
    ir.store(k16(0), i);
    const seek = fn.createBlock('seek');
    const step = fn.createBlock('step');
    const check = fn.createBlock('check');
    const put = fn.createBlock('put');
    const done = fn.createBlock('done');
    ir.br(seek);
    ir.setBlock(seek);
    ir.condbr(ir.icmp('ne', byte(ir, dst, ir.load(I16, i)), k8(0)), step, check);
    ir.setBlock(step);
    inc(ir, i);
    ir.br(seek);
    ir.setBlock(check);
    ir.condbr(ir.icmp('ult', ir.load(I16, i), sub16(ir, cap, k16(1))), put, done);
    ir.setBlock(put);
    ir.store(ch, at(ir, dst, ir.load(I16, i)));
    ir.store(k8(0), at(ir, dst, add16(ir, ir.load(I16, i), k16(1))));
    ir.br(done);
    ir.setBlock(done);
    ir.ret();
  }

  // hsp_spad(dst, count, ch, cap): append count copies of ch (nothing if count <= 0).
  {
    const { fn, ir, params: [dst, count, ch, cap] } = declare('hsp_spad', IRType.VOID, [PTR, I16, I8, I16]);
    const n = ir.alloca(2, 'n');
    ir.store(count, n);
    const loop = fn.createBlock('loop');
    const body = fn.createBlock('body');
    const done = fn.createBlock('done');
    ir.br(loop);
    ir.setBlock(loop);
    ir.condbr(ir.icmp('sgt', ir.load(I16, n), k16(0)), body, done);
    ir.setBlock(body);
    ir.call(IRType.VOID, refs.hsp_sputc, [dst, ch, cap]);
    inc(ir, n, -1);
    ir.br(loop);
    ir.setBlock(done);
    ir.ret();
  }

  // hsp_sappendn(dst, src, n, cap): append at most n bytes of src.
  {
    const { fn, ir, params: [dst, src, n, cap] } = declare('hsp_sappendn', IRType.VOID, [PTR, PTR, I16, I16]);
    const i = ir.alloca(2, 'i');
    const j = ir.alloca(2, 'j');
    ir.store(k16(0), i);
    ir.store(k16(0), j);
    const seek = fn.createBlock('seek');
    const step = fn.createBlock('step');
    const c1 = fn.createBlock('c1');
    const c2 = fn.createBlock('c2');
    const c3 = fn.createBlock('c3');
    const put = fn.createBlock('put');
    const done = fn.createBlock('done');
    ir.br(seek);
    ir.setBlock(seek);
    ir.condbr(ir.icmp('ne', byte(ir, dst, ir.load(I16, i)), k8(0)), step, c1);
    ir.setBlock(step);
    inc(ir, i);
    ir.br(seek);
    ir.setBlock(c1);
    ir.condbr(ir.icmp('slt', ir.load(I16, j), n), c2, done);
    ir.setBlock(c2);
    ir.condbr(ir.icmp('ne', byte(ir, src, ir.load(I16, j)), k8(0)), c3, done);
    ir.setBlock(c3);
    ir.condbr(ir.icmp('ult', ir.load(I16, i), sub16(ir, cap, k16(1))), put, done);
    ir.setBlock(put);
    ir.store(byte(ir, src, ir.load(I16, j)), at(ir, dst, ir.load(I16, i)));
    inc(ir, i);
    inc(ir, j);
    ir.br(c1);
    ir.setBlock(done);
    ir.store(k8(0), at(ir, dst, ir.load(I16, i)));
    ir.ret();
  }

  // hsp_sinstr(s, start, pat): HSP's instr: the position of pat at or after start,
  // counted from start; -1 if there is none, start is negative or past the end,
  // or pat is empty (all verified against the real runtime).
  {
    const { fn, ir, params: [s, start, pat] } = declare('hsp_sinstr', I16, [PTR, I16, PTR]);
    const n = ir.alloca(2, 'n');
    const pl = ir.alloca(2, 'pl');
    const i = ir.alloca(2, 'i');
    const j = ir.alloca(2, 'j');
    ir.store(ir.call(I16, refs.hsp_slen, [s]), n);
    ir.store(ir.call(I16, refs.hsp_slen, [pat]), pl);
    const none = fn.createBlock('none');
    const a = fn.createBlock('a');
    const b = fn.createBlock('b');
    const c = fn.createBlock('c');
    const scan = fn.createBlock('scan');
    const fit = fn.createBlock('fit');
    const cmp = fn.createBlock('cmp');
    const cmpBody = fn.createBlock('cmp_body');
    const eq = fn.createBlock('eq');
    const next = fn.createBlock('next');
    const found = fn.createBlock('found');
    ir.condbr(ir.icmp('slt', start, k16(0)), none, a);
    ir.setBlock(a);
    ir.condbr(ir.icmp('sge', start, ir.load(I16, n)), none, b);
    ir.setBlock(b);
    ir.condbr(ir.icmp('eq', ir.load(I16, pl), k16(0)), none, c);
    ir.setBlock(c);
    ir.store(start, i);
    ir.br(scan);
    ir.setBlock(scan);
    ir.condbr(ir.icmp('sgt', ir.load(I16, i), sub16(ir, ir.load(I16, n), ir.load(I16, pl))), none, fit);
    ir.setBlock(fit);
    ir.store(k16(0), j);
    ir.br(cmp);
    ir.setBlock(cmp);
    ir.condbr(ir.icmp('slt', ir.load(I16, j), ir.load(I16, pl)), cmpBody, found);
    ir.setBlock(cmpBody);
    const x = byte(ir, s, add16(ir, ir.load(I16, i), ir.load(I16, j)));
    const y = byte(ir, pat, ir.load(I16, j));
    ir.condbr(ir.icmp('eq', x, y), eq, next);
    ir.setBlock(eq);
    inc(ir, j);
    ir.br(cmp);
    ir.setBlock(next);
    inc(ir, i);
    ir.br(scan);
    ir.setBlock(found);
    ir.ret(sub16(ir, ir.load(I16, i), start));
    ir.setBlock(none);
    ir.ret(k16(-1));
  }

  // hsp_smid(dst, src, start, len, cap): append HSP's strmid(src, start, len).
  // A negative start counts from the right end; out-of-range pieces are clipped.
  {
    const { fn, ir, params: [dst, src, start, len, cap] } = declare('hsp_smid', IRType.VOID, [PTR, PTR, I16, I16, I16]);
    const n = ir.alloca(2, 'n');
    const st = ir.alloca(2, 'st');
    const ln = ir.alloca(2, 'ln');
    ir.store(ir.call(I16, refs.hsp_slen, [src]), n);
    ir.store(start, st);
    ir.store(len, ln);
    const empty = fn.createBlock('empty');
    const live = fn.createBlock('live');
    const fromRight = fn.createBlock('from_right');
    const clipRight = fn.createBlock('clip_right');
    const fromLeft = fn.createBlock('from_left');
    const inside = fn.createBlock('inside');
    const clipLeft = fn.createBlock('clip_left');
    const copy = fn.createBlock('copy');
    ir.condbr(ir.icmp('sle', len, k16(0)), empty, live);
    ir.setBlock(live);
    ir.condbr(ir.icmp('slt', start, k16(0)), fromRight, fromLeft);
    ir.setBlock(fromRight);
    ir.condbr(ir.icmp('sgt', ir.load(I16, ln), ir.load(I16, n)), clipRight, copy);
    ir.setBlock(clipRight);
    ir.store(ir.load(I16, n), ln);
    ir.br(copy);
    ir.setBlock(fromLeft);
    ir.condbr(ir.icmp('sge', start, ir.load(I16, n)), empty, inside);
    ir.setBlock(inside);
    ir.condbr(ir.icmp('sgt', ir.load(I16, ln), sub16(ir, ir.load(I16, n), start)), clipLeft, copy);
    ir.setBlock(clipLeft);
    ir.store(sub16(ir, ir.load(I16, n), start), ln);
    ir.br(copy);
    ir.setBlock(copy);
    // a negative start has become: n - len
    const from = ir.alloca(2, 'from');
    const sign = fn.createBlock('sign');
    const neg = fn.createBlock('neg');
    const pos = fn.createBlock('pos');
    const go = fn.createBlock('go');
    ir.br(sign);
    ir.setBlock(sign);
    ir.condbr(ir.icmp('slt', start, k16(0)), neg, pos);
    ir.setBlock(neg);
    ir.store(sub16(ir, ir.load(I16, n), ir.load(I16, ln)), from);
    ir.br(go);
    ir.setBlock(pos);
    ir.store(start, from);
    ir.br(go);
    ir.setBlock(go);
    ir.call(IRType.VOID, refs.hsp_sappendn, [dst, at(ir, src, ir.load(I16, from)), ir.load(I16, ln), cap]);
    ir.ret();
    ir.setBlock(empty);
    ir.ret();
  }

  // hsp_satoi(p): HSP's int("text"): optional spaces and sign, then decimal digits
  // or a $hex number; stops at the first other character; wraps at 32 bits.
  {
    const { fn, ir, params: [p] } = declare('hsp_satoi', I32, [PTR]);
    const i = ir.alloca(2, 'i');
    const acc = ir.alloca(4, 'acc');
    const neg = ir.alloca(2, 'neg');
    ir.store(k16(0), i);
    ir.store(k32(0), acc);
    ir.store(k16(0), neg);
    const here = () => byte(ir, p, ir.load(I16, i));
    const spaces = fn.createBlock('spaces');
    const skip = fn.createBlock('skip');
    const signs = fn.createBlock('signs');
    const minus = fn.createBlock('minus');
    const plus = fn.createBlock('plus_check');
    const plusStep = fn.createBlock('plus_step');
    const radix = fn.createBlock('radix');
    const hexStart = fn.createBlock('hex_start');
    const dec = fn.createBlock('dec');
    const decBody = fn.createBlock('dec_body');
    const decStep = fn.createBlock('dec_step');
    const hex = fn.createBlock('hex');
    const hexDigit = fn.createBlock('hex_digit');
    const hexStep = fn.createBlock('hex_step');
    const done = fn.createBlock('done');
    const flip = fn.createBlock('flip');
    const keep = fn.createBlock('keep');
    ir.br(spaces);
    ir.setBlock(spaces);
    ir.condbr(ir.icmp('eq', here(), k8(32)), skip, signs);
    ir.setBlock(skip);
    inc(ir, i);
    ir.br(spaces);
    ir.setBlock(signs);
    ir.condbr(ir.icmp('eq', here(), k8(45)), minus, plus);
    ir.setBlock(minus);
    ir.store(k16(1), neg);
    inc(ir, i);
    ir.br(radix);
    ir.setBlock(plus);
    ir.condbr(ir.icmp('eq', here(), k8(43)), plusStep, radix);
    ir.setBlock(plusStep);
    inc(ir, i);
    ir.br(radix);
    ir.setBlock(radix);
    ir.condbr(ir.icmp('eq', here(), k8(36)), hexStart, dec);
    ir.setBlock(hexStart);
    inc(ir, i);
    ir.br(hex);
    // decimal
    ir.setBlock(dec);
    const c = here();
    const d16 = ir.binary(Op.SUB, I16, ir.convert(Op.ZEXT, I16, c), k16(48));
    ir.condbr(ir.icmp('ult', d16, k16(10)), decBody, done);
    ir.setBlock(decBody);
    const dd = ir.binary(Op.SUB, I16, ir.convert(Op.ZEXT, I16, here()), k16(48));
    ir.store(ir.binary(Op.ADD, I32, ir.binary(Op.MUL, I32, ir.load(I32, acc), k32(10)), ir.convert(Op.ZEXT, I32, dd)), acc);
    ir.br(decStep);
    ir.setBlock(decStep);
    inc(ir, i);
    ir.br(dec);
    // hexadecimal: digit value in a slot, 255 when the byte is not a hex digit
    const hv = ir.alloca(2, 'hv');
    const isDigit = fn.createBlock('is_digit');
    const notDigit = fn.createBlock('not_digit');
    const isLower = fn.createBlock('is_lower');
    const notLower = fn.createBlock('not_lower');
    const isUpper = fn.createBlock('is_upper');
    const noHex = fn.createBlock('no_hex');
    ir.setBlock(hex);
    const hc = ir.convert(Op.ZEXT, I16, here());
    ir.condbr(ir.icmp('ult', ir.binary(Op.SUB, I16, hc, k16(48)), k16(10)), isDigit, notDigit);
    ir.setBlock(isDigit);
    ir.store(ir.binary(Op.SUB, I16, ir.convert(Op.ZEXT, I16, here()), k16(48)), hv);
    ir.br(hexDigit);
    ir.setBlock(notDigit);
    ir.condbr(ir.icmp('ult', ir.binary(Op.SUB, I16, ir.convert(Op.ZEXT, I16, here()), k16(97)), k16(6)), isLower, notLower);
    ir.setBlock(isLower);
    ir.store(ir.binary(Op.SUB, I16, ir.convert(Op.ZEXT, I16, here()), k16(87)), hv);
    ir.br(hexDigit);
    ir.setBlock(notLower);
    ir.condbr(ir.icmp('ult', ir.binary(Op.SUB, I16, ir.convert(Op.ZEXT, I16, here()), k16(65)), k16(6)), isUpper, noHex);
    ir.setBlock(isUpper);
    ir.store(ir.binary(Op.SUB, I16, ir.convert(Op.ZEXT, I16, here()), k16(55)), hv);
    ir.br(hexDigit);
    ir.setBlock(noHex);
    ir.br(done);
    ir.setBlock(hexDigit);
    ir.store(ir.binary(Op.ADD, I32, ir.binary(Op.SHL, I32, ir.load(I32, acc), k32(4)), ir.convert(Op.ZEXT, I32, ir.load(I16, hv))), acc);
    ir.br(hexStep);
    ir.setBlock(hexStep);
    inc(ir, i);
    ir.br(hex);
    ir.setBlock(done);
    ir.condbr(ir.icmp('ne', ir.load(I16, neg), k16(0)), flip, keep);
    ir.setBlock(flip);
    ir.ret(ir.unary(Op.NEG, I32, ir.load(I32, acc)));
    ir.setBlock(keep);
    ir.ret(ir.load(I32, acc));
  }

  // hsp_snum(dst, v, radix, upper, sign, prec, zw, cap): one printf-style integer,
  // without padding to a width. sign: 0 unsigned, 1 minus only, 2 '+', 3 ' '.
  // prec is the minimum digit count; zw is a zero-fill width counting the sign.
  {
    const { fn, ir, params: [dst, v, radix, upper, sign, prec, zw, cap] } = declare('hsp_snum', IRType.VOID, [PTR, I32, I16, I16, I16, I16, I16, I16]);
    const text = ir.alloca(40, 'text');
    const pos = ir.alloca(2, 'pos');
    const m = ir.alloca(4, 'm');
    const nd = ir.alloca(2, 'nd');
    const neg = ir.alloca(2, 'neg');
    const chs = ir.alloca(2, 'chs');
    const sc = ir.alloca(2, 'sc');
    const sl = ir.alloca(2, 'sl');
    const zeros = ir.alloca(2, 'zeros');
    ir.store(k8(0), at(ir, text, k16(39)));
    ir.store(k16(39), pos);
    ir.store(k16(0), nd);
    ir.store(k16(0), neg);
    ir.store(k16(0), sc);
    ir.store(k16(0), sl);
    const chk = fn.createBlock('chk');
    const negative = fn.createBlock('negative');
    const unsigned = fn.createBlock('unsigned');
    const digits = fn.createBlock('digits');
    const dec = fn.createBlock('dec');
    const alpha = fn.createBlock('alpha');
    const up = fn.createBlock('up');
    const low = fn.createBlock('low');
    const put = fn.createBlock('put');
    const after = fn.createBlock('after');
    const sMinus = fn.createBlock('s_minus');
    const sPlusQ = fn.createBlock('s_plus_q');
    const sPlus = fn.createBlock('s_plus');
    const sSpaceQ = fn.createBlock('s_space_q');
    const sSpace = fn.createBlock('s_space');
    const sized = fn.createBlock('sized');
    const hasSign = fn.createBlock('has_sign');
    const zcalc = fn.createBlock('zcalc');
    const zmore = fn.createBlock('zmore');
    const emitSign = fn.createBlock('emit_sign');
    const zloop = fn.createBlock('zloop');
    const zbody = fn.createBlock('zbody');
    const tail = fn.createBlock('tail');
    ir.condbr(ir.icmp('sgt', sign, k16(0)), chk, unsigned);
    ir.setBlock(chk);
    ir.condbr(ir.icmp('slt', v, k32(0)), negative, unsigned);
    ir.setBlock(negative);
    ir.store(k16(1), neg);
    ir.store(ir.unary(Op.NEG, I32, v), m);
    ir.br(digits);
    ir.setBlock(unsigned);
    ir.store(v, m);
    ir.br(digits);
    ir.setBlock(digits);
    const r32 = ir.convert(Op.ZEXT, I32, radix);
    const rl = ir.convert(Op.TRUNC, I16, ir.binary(Op.UREM, I32, ir.load(I32, m), r32));
    ir.condbr(ir.icmp('ult', rl, k16(10)), dec, alpha);
    ir.setBlock(dec);
    ir.store(add16(ir, rl, k16(48)), chs);
    ir.br(put);
    ir.setBlock(alpha);
    ir.condbr(ir.icmp('ne', upper, k16(0)), up, low);
    ir.setBlock(up);
    ir.store(add16(ir, rl, k16(55)), chs);
    ir.br(put);
    ir.setBlock(low);
    ir.store(add16(ir, rl, k16(87)), chs);
    ir.br(put);
    ir.setBlock(put);
    inc(ir, pos, -1);
    ir.store(t8(ir, ir.load(I16, chs)), at(ir, text, ir.load(I16, pos)));
    ir.store(ir.binary(Op.UDIV, I32, ir.load(I32, m), r32), m);
    inc(ir, nd);
    ir.condbr(ir.icmp('ne', ir.load(I32, m), k32(0)), digits, after);
    ir.setBlock(after);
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
    ir.condbr(ir.icmp('ne', ir.load(I16, sc), k16(0)), hasSign, zcalc);
    ir.setBlock(hasSign);
    ir.store(k16(1), sl);
    ir.br(zcalc);
    ir.setBlock(zcalc);
    ir.store(sub16(ir, prec, ir.load(I16, nd)), zeros);
    const t = sub16(ir, sub16(ir, zw, ir.load(I16, nd)), ir.load(I16, sl));
    ir.condbr(ir.icmp('sgt', t, ir.load(I16, zeros)), zmore, emitSign);
    ir.setBlock(zmore);
    ir.store(sub16(ir, sub16(ir, zw, ir.load(I16, nd)), ir.load(I16, sl)), zeros);
    ir.br(emitSign);
    ir.setBlock(emitSign);
    const sgn = fn.createBlock('sgn');
    ir.condbr(ir.icmp('ne', ir.load(I16, sc), k16(0)), sgn, zloop);
    ir.setBlock(sgn);
    ir.call(IRType.VOID, refs.hsp_sputc, [dst, t8(ir, ir.load(I16, sc)), cap]);
    ir.br(zloop);
    ir.setBlock(zloop);
    ir.condbr(ir.icmp('sgt', ir.load(I16, zeros), k16(0)), zbody, tail);
    ir.setBlock(zbody);
    ir.call(IRType.VOID, refs.hsp_sputc, [dst, k8(48), cap]);
    inc(ir, zeros, -1);
    ir.br(zloop);
    ir.setBlock(tail);
    ir.call(IRType.VOID, refs.hsp_sappend, [dst, at(ir, text, ir.load(I16, pos)), cap]);
    ir.ret();
  }

  // hsp_spoke(dst, src, room): poke a string, with its NUL, into a buffer with
  // room bytes left at dst (truncated, always NUL-terminated).
  {
    const { fn, ir, params: [dst, src, room] } = declare('hsp_spoke', IRType.VOID, [PTR, PTR, I16]);
    const j = ir.alloca(2, 'j');
    ir.store(k16(0), j);
    const loop = fn.createBlock('loop');
    const test = fn.createBlock('test');
    const put = fn.createBlock('put');
    const last = fn.createBlock('last');
    ir.br(loop);
    ir.setBlock(loop);
    ir.condbr(ir.icmp('ult', ir.load(I16, j), sub16(ir, room, k16(1))), test, last);
    ir.setBlock(test);
    const ch = byte(ir, src, ir.load(I16, j));
    ir.store(ch, at(ir, dst, ir.load(I16, j)));
    ir.condbr(ir.icmp('ne', ch, k8(0)), put, last);
    ir.setBlock(put);
    inc(ir, j);
    ir.br(loop);
    ir.setBlock(last);
    ir.store(k8(0), at(ir, dst, ir.load(I16, j)));
    ir.ret();
  }
  return refs;
}
