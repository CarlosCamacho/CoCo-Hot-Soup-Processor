// Lowers the parsed HSP slice to Core's typed IR. HSP ints are 32-bit signed.
// Each variable has one static type, int or string, fixed by its first use
// (HSP's dynamic retyping is diagnosed). A string on the left of '+' converts
// an int on the right to text (HSP's left operand decides the type; verified).
// Strings are fixed-capacity buffers; see hsp-strings.js.
import { CompileError } from './hsp-lexer.js';
import { GlobalValue, IRBuilder, IRFunction, IRModule, IRType, Op, constInt } from '../../shared/core/sdk.js';
import { createConsole } from './hsp-native.js';
import { addStringRoutines } from './hsp-strings.js';
import { addZeroRoutine } from './hsp-arrays.js';

const I32 = IRType.I32;
const I8 = IRType.I8;
const I16 = IRType.I16;
const k8 = value => constInt(I8, value);
const k16 = value => constInt(I16, value);
const stringCapacity = 64;
const gosubDepth = 16;
const arithmetic = { '+': Op.ADD, '-': Op.SUB, '*': Op.MUL, '/': Op.SDIV, '\\': Op.SREM, '&': Op.AND, '|': Op.OR, '^': Op.XOR, '<<': Op.SHL, '>>': Op.ASHR };
const comparisons = { '==': 'eq', '!=': 'ne', '<': 'slt', '<=': 'sle', '>': 'sgt', '>=': 'sge' };

export function lower(program, { intBits = 32 } = {}) {
  // intBits 16 is a CoCo extension (#int16): every int, cnt and array element is 16-bit
  // and wraps at 16 bits. It is several times faster on the 6809 than HSP's 32-bit ints.
  const INT = intBits === 16 ? I16 : I32;
  const intBytes = intBits / 8;
  const wrap = value => (intBits === 16 ? (value << 16) >> 16 : value | 0);
  const imm = value => constInt(INT, wrap(value));
  const wide = value => (INT === I32 ? value : ir.convert(Op.SEXT, I32, value));

  const module = new IRModule('HSP');
  const main = module.addFunction(new IRFunction('main', { returnType: IRType.VOID }));
  const ir = new IRBuilder(main);
  const init = main.createBlock('init');
  ir.setBlock(main.createBlock('start'));
  const out = createConsole(module, ir);

  const variables = new Map();
  const labels = new Map();
  const loops = [];
  let loopCount = 0;
  let routines = null;
  const fatals = new Map();
  const gosubSites = [];
  let returnBlock = null;
  let stackGlobals = null;
  // 'cnt' is dynamic in HSP: a subroutine sees the innermost loop of its caller.
  // That is not modeled yet, so 'cnt' is refused where a subroutine is being lowered.
  const subroutines = new Set();
  const scan = value => {
    if (Array.isArray(value)) value.forEach(scan);
    else if (value && typeof value === 'object') {
      if (value.type === 'gosub') subroutines.add(value.label.name);
      for (const [key, child] of Object.entries(value)) if (key !== 'token') scan(child);
    }
  };
  scan(program);

  // Arrays are sized by constant 'dim' statements, so every array can be
  // allocated before any code is lowered (HSP runs dim at run time; we also
  // clear the array when the dim statement executes).
  const arrays = new Map();
  let zeroRoutine = null;
  const findDims = value => {
    if (Array.isArray(value)) value.forEach(findDims);
    else if (value && typeof value === 'object') {
      if (value.type === 'dim') defineArray(value);
      for (const [key, child] of Object.entries(value)) if (key !== 'token') findDims(child);
    }
  };
  function defineArray(node) {
    const sizes = node.sizes.map(size => {
      if (size.type !== 'int' || size.value < 1 || size.value > 32767) {
        throw new CompileError("Array sizes must be constants from 1 to 32767; run-time sizes are not supported yet.", size.token);
      }
      return size.value;
    });
    const bits = intBits === 16 ? 16 : node.bits;
    const elements = sizes.reduce((a, b) => a * b, 1);
    const bytes = elements * (bits / 8);
    if (bytes > 0xfffe) throw new CompileError(`Array '${node.name}' needs ${bytes} bytes; the limit is 65534.`, node.token);
    const old = arrays.get(node.name);
    if (old) {
      if (old.sizes.join() !== sizes.join() || old.bits !== bits) {
        throw new CompileError(`Array '${node.name}' is dimensioned twice with different shapes.`, node.token);
      }
      return;
    }
    arrays.set(node.name, {
      sizes, bits, bytes,
      global: module.addGlobal(new GlobalValue(`hsp_arr_${arrays.size}_${node.name}`, { size: bytes, linkage: 'internal' })),
    });
  }
  findDims(program);
  let inSubroutine = false;
  let nesting = 0;

  const strings = () => (routines ??= addStringRoutines(module, stringCapacity));

  // A variable's type is fixed by its first use; reading one first makes it an int.
  const declare = (name, type) => {
    if (arrays.has(name)) throw new CompileError(`'${name}' is an array; use a different name for a plain variable.`, null);
    if (!variables.has(name)) {
      const size = type === 'str' ? stringCapacity : intBytes;
      variables.set(name, {
        type,
        global: module.addGlobal(new GlobalValue(`hsp_var_${variables.size}_${name}`, { size, linkage: 'internal' })),
      });
    }
    return variables.get(name);
  };
  const slot = name => declare(name, 'int').global;
  const bindTarget = (name, type, token) => {
    const variable = declare(name, type);
    if (variable.type !== type) {
      throw new CompileError(`Variable '${name}' would change from ${variable.type === 'str' ? 'a string' : 'an integer'} to ${type === 'str' ? 'a string' : 'an integer'}; that is not supported.`, token);
    }
    return variable;
  };

  // Scratch string buffers, handed out like a stack so nested expressions never share one.
  const scratch = [];
  let scratchDepth = 0;
  const acquire = () => {
    if (scratchDepth === scratch.length) {
      scratch.push(module.addGlobal(new GlobalValue(`hsp_scratch_${scratch.length}`, { size: stringCapacity, linkage: 'internal' })));
    }
    const buffer = scratch[scratchDepth++];
    ir.store(k8(0), buffer);
    return buffer;
  };
  const release = () => { scratchDepth--; };

  function typeOf(node) {
    switch (node.type) {
      case 'str': return 'str';
      case 'int': case 'cnt': return 'int';
      case 'var': return arrays.has(node.name) ? 'int' : declare(node.name, 'int').type;
      case 'index': {
        arrayOf(node);
        node.args.forEach(arg => { if (typeOf(arg) !== 'int') bad('Array subscripts must be integers.', arg); });
        return 'int';
      }
      case 'unary': return typeOf(node.value) === 'str' ? bad('Strings cannot be negated.', node) : 'int';
      case 'binary': {
        const left = typeOf(node.left);
        const right = typeOf(node.right);
        if (left === 'str' && node.op === '+') return 'str';
        if (left === 'str' && right === 'str' && (node.op === '==' || node.op === '!=')) return 'int';
        if (left === 'str' || right === 'str') {
          return bad(left === 'int' && node.op === '+'
            ? 'Adding a string to an integer is not supported yet.'
            : `Operator '${node.op}' on strings is not supported yet.`, node);
        }
        return 'int';
      }
    }
    return bad(`Unsupported expression '${node.type}'.`, node);
  }
  function bad(message, node) { throw new CompileError(message, node.token); }

  function arrayOf(node) {
    const array = arrays.get(node.name);
    if (!array) bad(variables.has(node.name) ? `'${node.name}' is a variable, not an array.` : `'${node.name}' is not an array (no 'dim ${node.name},...' found; functions are not supported yet).`, node);
    if (node.args && node.args.length > array.sizes.length) bad(`Array '${node.name}' has ${array.sizes.length} dimension(s), but ${node.args.length} subscripts were given.`, node);
    return array;
  }

  // The address of an element. Each subscript is checked against its own size
  // (HSP stops with 'Array overflow'); missing trailing subscripts are zero.
  // offset = i0 + d0 * (i1 + d1 * (i2 + ...)), then scaled by the element size.
  function elementAddress(array, args) {
    let offset = null;
    for (let k = args.length - 1; k >= 0; k--) {
      const arg = args[k];
      let value;
      const loop = loops.at(-1);
      if (arg.type === 'int' && arg.value >= 0 && arg.value < array.sizes[k]) {
        value = k16(arg.value);
      } else if (arg.type === 'cnt' && loop?.range && loop.range[0] >= 0 && loop.range[1] <= array.sizes[k]) {
        // A repeat with constant bounds already keeps cnt inside the array: no check needed.
        const current = ir.load(INT, loop.cnt);
        value = INT === I16 ? current : ir.convert(Op.TRUNC, I16, current);
      } else {
        const raw = expression(arg);
        const ok = main.createBlock('subscript_ok');
        ir.condbr(ir.icmp('ult', raw, imm(array.sizes[k])), ok, fatal('ARRAY OVERFLOW'));
        ir.setBlock(ok);
        value = INT === I16 ? raw : ir.convert(Op.TRUNC, I16, raw);
      }
      offset = offset === null ? value : ir.binary(Op.ADD, I16, ir.binary(Op.MUL, I16, offset, k16(array.sizes[k])), value);
    }
    offset ??= k16(0);
    const scaled = array.bits === 32 ? ir.binary(Op.SHL, I16, offset, k16(2)) : ir.binary(Op.SHL, I16, offset, k16(1));
    return ir.binary(Op.ADD, IRType.PTR, array.global, scaled);
  }
  const loadElement = (array, pointer) => (array.bits === intBits
    ? ir.load(INT, pointer)
    : ir.convert(Op.SEXT, INT, ir.load(I16, pointer)));
  const storeElement = (array, value, pointer) => ir.store(array.bits === intBits ? value : ir.convert(Op.TRUNC, I16, value), pointer);

  function expression(node) {
    if (typeOf(node) !== 'int') bad('A string cannot be used where an integer is needed.', node);
    switch (node.type) {
      case 'int':
        if (intBits === 16 && (node.value < -32768 || node.value > 65535)) bad('This constant does not fit in a 16-bit int (#int16).', node);
        return imm(node.value);
      case 'var':
        if (arrays.has(node.name)) { const array = arrays.get(node.name); return loadElement(array, elementAddress(array, [])); }
        return ir.load(INT, slot(node.name));
      case 'index': {
        const array = arrayOf(node);
        return loadElement(array, elementAddress(array, node.args));
      }
      case 'cnt':
        if (loops.length) return ir.load(INT, loops.at(-1).cnt);
        if (inSubroutine) bad("'cnt' inside a gosub subroutine is not supported yet.", node);
        return imm(0);
      case 'unary': return ir.unary(Op.NEG, INT, expression(node.value));
      case 'binary': {
        if (typeOf(node.left) === 'str') return compareStrings(node);
        const left = expression(node.left);
        const right = expression(node.right);
        if (Object.hasOwn(comparisons, node.op)) {
          return ir.convert(Op.ZEXT, INT, ir.icmp(comparisons[node.op], left, right));
        }
        if ((node.op === '/' || node.op === '\\') && !(node.right.type === 'int' && node.right.value !== 0)) {
          guardDivisor(right);
        }
        return ir.binary(arithmetic[node.op], INT, left, right);
      }
    }
    return bad(`Unsupported expression '${node.type}'.`, node);
  }

  // HSP stops with an error dialog on a zero divisor. A CoCo program has no
  // dialog, so it prints a message and ends. (No oracle: the real runtime's
  // behavior here is a Windows error box.)
  function fatal(message) {
    if (!fatals.has(message)) {
      const origin = ir.block;
      const block = main.createBlock('fatal');
      ir.setBlock(block);
      out.text(message + '\r');
      ir.ret();
      ir.setBlock(origin);
      fatals.set(message, block);
    }
    return fatals.get(message);
  }

  function guardDivisor(divisor) {
    const ok = main.createBlock('divisor_ok');
    ir.condbr(ir.icmp('eq', divisor, imm(0)), fatal('DIVISION BY ZERO'), ok);
    ir.setBlock(ok);
  }

  function parts(node) {
    if (typeOf(node) === 'int') return [{ value: node }];
    if (node.type === 'str') return [{ text: node.value }];
    if (node.type === 'var') return [{ variable: node.name }];
    const right = typeOf(node.right) === 'str' ? parts(node.right) : [{ value: node.right }];
    return [...parts(node.left), ...right];
  }

  // Appends the text of a string-typed expression to a buffer.
  function appendTo(buffer, node) {
    for (const part of parts(node)) {
      if (part.text !== undefined) {
        if (part.text.replaceAll('\n', '')) ir.call(IRType.VOID, strings().hsp_sappend, [buffer, out.constant(part.text)]);
      } else if (part.variable !== undefined) {
        ir.call(IRType.VOID, strings().hsp_sappend, [buffer, variables.get(part.variable).global]);
      } else {
        ir.call(IRType.VOID, strings().hsp_sint, [buffer, wide(expression(part.value))]);
      }
    }
  }

  // The address of a string expression's text; temporary buffers are released by the caller.
  function addressOf(node) {
    if (node.type === 'var') return { pointer: variables.get(node.name).global, temporary: false };
    if (node.type === 'str') return { pointer: out.constant(node.value), temporary: false };
    const buffer = acquire();
    appendTo(buffer, node);
    return { pointer: buffer, temporary: true };
  }

  // HSP: '=' gives 1 or 0; '!' gives the sign of the comparison (verified).
  function compareStrings(node) {
    typeOf(node);
    const a = addressOf(node.left);
    const b = addressOf(node.right);
    const order32 = ir.call(I32, strings().hsp_scmp, [a.pointer, b.pointer]);
    const order = INT === I32 ? order32 : ir.convert(Op.TRUNC, INT, order32);
    if (b.temporary) release();
    if (a.temporary) release();
    return node.op === '==' ? ir.convert(Op.ZEXT, INT, ir.icmp('eq', order, imm(0))) : order;
  }

  const dead = () => ir.setBlock(main.createBlock('dead'));
  const jump = target => { ir.br(target); dead(); };
  const truth = node => ir.icmp('ne', expression(node), imm(0));

  function statements(list) {
    nesting++;
    for (const statement of list) statementOf(statement);
    nesting--;
  }

  function statementOf(node) {
    switch (node.type) {
      case 'mes': {
        let pending = '';
        for (const part of parts(node.value)) {
          if (part.text !== undefined) { pending += part.text; continue; }
          out.text(pending);
          pending = '';
          if (part.variable !== undefined) out.string(variables.get(part.variable).global);
          else out.integer(wide(expression(part.value)));
        }
        out.text(pending + '\r');
        return;
      }
      case 'dim': {
        const array = arrays.get(node.name);
        zeroArray(array);
        return;
      }
      case 'assign': {
        if (node.index || arrays.has(node.name)) return assignElement(node);
        if (typeOf(node.value) === 'str') return assignString(node);
        const target = bindTarget(node.name, 'int', node.token).global;
        let value = expression(node.value);
        if (node.op !== '=') {
          const left = ir.load(INT, target);
          if ((node.op === '/' || node.op === '\\') && !(node.value.type === 'int' && node.value.value !== 0)) guardDivisor(value);
          value = ir.binary(arithmetic[node.op], INT, left, value);
        }
        ir.store(value, target);
        return;
      }
      case 'if': {
        const thenBlock = main.createBlock('then');
        const elseBlock = node.else ? main.createBlock('else') : null;
        const join = main.createBlock('endif');
        ir.condbr(truth(node.cond), thenBlock, elseBlock ?? join);
        ir.setBlock(thenBlock);
        statements(node.then);
        ir.br(join);
        if (elseBlock) {
          ir.setBlock(elseBlock);
          statements(node.else);
          ir.br(join);
        }
        ir.setBlock(join);
        return;
      }
      case 'repeat': return repeat(node);
      case 'break':
        if (!loops.length) bad("'break' outside repeat.", node);
        return jump(loops.at(-1).exit);
      case 'continue':
        if (!loops.length) bad("'continue' outside repeat.", node);
        return jump(loops.at(-1).latch);
      case 'label': {
        const label = labelOf(node.name, node);
        if (label.defined) bad(`Label '*${node.name}' is defined twice.`, node);
        label.defined = true;
        inSubroutine = subroutines.has(node.name);
        ir.br(label.block);
        ir.setBlock(label.block);
        return;
      }
      case 'gosub': return gosub(node);
      case 'return':
        if (nesting === 0) inSubroutine = false;
        returnBlock ??= main.createBlock('return');
        return jump(returnBlock);
      case 'goto': return jump(labelOf(node.label.name, node.label.token).block);
      case 'end': if (nesting === 0) inSubroutine = false; ir.ret(); dead(); return;
    }
    bad(`Unsupported statement '${node.type}'.`, node);
  }

  function zeroArray(array) {
    zeroRoutine ??= addZeroRoutine(module);
    ir.call(IRType.VOID, zeroRoutine, [array.global, k16(array.bytes)]);
  }

  function assignElement(node) {
    const array = arrays.get(node.name);
    if (node.index) arrayOf({ name: node.name, args: node.index, token: node.token });
    if (typeOf(node.value) !== 'int') bad('Arrays hold integers; string arrays are not supported yet.', node.value);
    node.index?.forEach(arg => { if (typeOf(arg) !== 'int') bad('Array subscripts must be integers.', arg); });
    let value = expression(node.value);
    const pointer = elementAddress(array, node.index ?? []);
    if (node.op !== '=') {
      if ((node.op === '/' || node.op === '\\') && !(node.value.type === 'int' && node.value.value !== 0)) guardDivisor(value);
      value = ir.binary(arithmetic[node.op], INT, loadElement(array, pointer), value);
    }
    storeElement(array, value, pointer);
  }

  function assignString(node) {
    const target = bindTarget(node.name, 'str', node.token).global;
    if (node.op !== '=' && node.op !== '+') bad(`Operator '${node.op}=' on strings is not supported.`, node);
    const value = node.value;
    if (node.op === '=' && value.type === 'var' && variables.get(value.name).global === target) return;
    const source = addressOf(value);
    if (node.op === '=') ir.store(k8(0), target);
    ir.call(IRType.VOID, strings().hsp_sappend, [target, source.pointer]);
    if (source.temporary) release();
  }

  // gosub pushes a small return-site id; every 'return' jumps to one shared
  // block that pops the id and branches to the matching site.
  function gosub(node) {
    stackGlobals ??= {
      stack: module.addGlobal(new GlobalValue('hsp_gosub_stack', { size: gosubDepth, linkage: 'internal' })),
      depth: module.addGlobal(new GlobalValue('hsp_gosub_depth', { size: 2, linkage: 'internal' })),
    };
    const target = labelOf(node.label.name, node.label.token);
    const depth = ir.load(I16, stackGlobals.depth);
    const push = main.createBlock('gosub');
    ir.condbr(ir.icmp('ult', depth, k16(gosubDepth)), push, fatal('GOSUB STACK OVERFLOW'));
    ir.setBlock(push);
    ir.store(k8(gosubSites.length), ir.binary(Op.ADD, IRType.PTR, stackGlobals.stack, depth));
    ir.store(ir.binary(Op.ADD, I16, depth, k16(1)), stackGlobals.depth);
    const after = main.createBlock('after_gosub');
    gosubSites.push(after);
    ir.br(target.block);
    ir.setBlock(after);
  }

  function labelOf(name, token) {
    if (!labels.has(name)) labels.set(name, { block: main.createBlock('label_' + name), defined: false, token });
    return labels.get(name);
  }

  // repeat count,start: cnt runs start .. start+count-1. No count, or a negative
  // one, loops forever; a zero count skips the body (documented in HSP's help).
  function repeat(node) {
    const id = loopCount++;
    const cnt = module.addGlobal(new GlobalValue(`hsp_cnt_${id}`, { size: intBytes, linkage: 'internal' }));
    const limit = module.addGlobal(new GlobalValue(`hsp_end_${id}`, { size: intBytes, linkage: 'internal' }));
    const header = main.createBlock('repeat');
    const body = main.createBlock('body');
    const latch = main.createBlock('next');
    const exit = main.createBlock('loop_end');
    const start = node.start ? expression(node.start) : imm(0);
    ir.store(start, cnt);
    let infinite = !node.count;
    if (node.count) {
      const count = expression(node.count);
      if (node.count.type === 'int') {
        if (node.count.value < 0) infinite = true;
        else ir.store(ir.binary(Op.ADD, INT, start, count), limit);
      } else {
        const finite = main.createBlock('finite');
        const unbounded = main.createBlock('unbounded');
        const ready = main.createBlock('counted');
        ir.condbr(ir.icmp('slt', count, imm(0)), unbounded, finite);
        ir.setBlock(unbounded);
        ir.store(imm(intBits === 16 ? 0x7fff : 0x7fffffff), limit);
        ir.br(ready);
        ir.setBlock(finite);
        ir.store(ir.binary(Op.ADD, INT, start, count), limit);
        ir.br(ready);
        ir.setBlock(ready);
      }
    }
    ir.br(header);
    ir.setBlock(header);
    if (infinite) ir.br(body);
    else ir.condbr(ir.icmp('slt', ir.load(INT, cnt), ir.load(INT, limit)), body, exit);
    ir.setBlock(body);
    const constant = node.count?.type === 'int' && node.count.value >= 0 && (!node.start || node.start.type === 'int');
    const first = node.start ? node.start.value : 0;
    loops.push({ cnt, latch, exit, range: constant ? [first, first + node.count.value] : null });
    statements(node.body);
    loops.pop();
    ir.br(latch);
    ir.setBlock(latch);
    ir.store(ir.binary(Op.ADD, INT, ir.load(INT, cnt), imm(1)), cnt);
    ir.br(header);
    ir.setBlock(exit);
  }

  nesting = -1;
  statements(program.body);
  ir.ret();
  for (const [name, label] of labels) {
    if (!label.defined) throw new CompileError(`Label '*${name}' is not defined.`, label.token);
  }
  if (returnBlock) {
    ir.setBlock(returnBlock);
    if (!gosubSites.length) {
      ir.br(fatal('RETURN WITHOUT GOSUB'));
    } else {
      const depth = ir.load(I16, stackGlobals.depth);
      const some = main.createBlock('pop');
      ir.condbr(ir.icmp('ne', depth, k16(0)), some, fatal('RETURN WITHOUT GOSUB'));
      ir.setBlock(some);
      const top = ir.binary(Op.SUB, I16, depth, k16(1));
      ir.store(top, stackGlobals.depth);
      const id = ir.load(I8, ir.binary(Op.ADD, IRType.PTR, stackGlobals.stack, top));
      ir.switchOn(id, fatal('RETURN WITHOUT GOSUB'), gosubSites.map((block, index) => ({ value: index, block })));
    }
  }
  // HSP variables start at zero. Core's program start clears .bss, so every
  // variable, array and counter is already zero when main runs.
  ir.setBlock(init);
  ir.br(main.blocks[1]);
  return { module, helpers: out.helpers };
}
