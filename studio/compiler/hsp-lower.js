// Lowers the parsed HSP slice to Core's typed IR. HSP ints are 32-bit signed.
// Strings exist only as printable text inside mes: literals, and ints converted
// by a string on their left (HSP's left operand decides the type; verified).
import { CompileError } from './hsp-lexer.js';
import { GlobalValue, IRBuilder, IRFunction, IRModule, IRType, Op, constInt } from '../../shared/core/sdk.js';
import { createConsole } from './hsp-native.js';

const I32 = IRType.I32;
const imm = value => constInt(I32, value | 0);
const arithmetic = { '+': Op.ADD, '-': Op.SUB, '*': Op.MUL, '/': Op.SDIV, '\\': Op.SREM, '&': Op.AND, '|': Op.OR, '^': Op.XOR, '<<': Op.SHL, '>>': Op.ASHR };
const comparisons = { '==': 'eq', '!=': 'ne', '<': 'slt', '<=': 'sle', '>': 'sgt', '>=': 'sge' };

export function lower(program) {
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
  let divideError = null;

  const slot = name => {
    if (!variables.has(name)) {
      variables.set(name, module.addGlobal(new GlobalValue(`hsp_var_${variables.size}_${name}`, { size: 4, linkage: 'internal' })));
    }
    return variables.get(name);
  };

  function typeOf(node) {
    switch (node.type) {
      case 'str': return 'str';
      case 'int': case 'var': case 'cnt': return 'int';
      case 'unary': return typeOf(node.value) === 'str' ? bad('Strings cannot be negated.', node) : 'int';
      case 'binary': {
        const left = typeOf(node.left);
        const right = typeOf(node.right);
        if (left === 'str' && node.op === '+') return 'str';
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

  function expression(node) {
    if (typeOf(node) !== 'int') bad("Strings are only supported as 'mes' text for now.", node);
    switch (node.type) {
      case 'int': return imm(node.value);
      case 'var': return ir.load(I32, slot(node.name));
      case 'cnt': return loops.length ? ir.load(I32, loops.at(-1).cnt) : imm(0);
      case 'unary': return ir.unary(Op.NEG, I32, expression(node.value));
      case 'binary': {
        const left = expression(node.left);
        const right = expression(node.right);
        if (Object.hasOwn(comparisons, node.op)) {
          return ir.convert(Op.ZEXT, I32, ir.icmp(comparisons[node.op], left, right));
        }
        if ((node.op === '/' || node.op === '\\') && !(node.right.type === 'int' && node.right.value !== 0)) {
          guardDivisor(right);
        }
        return ir.binary(arithmetic[node.op], I32, left, right);
      }
    }
    return bad(`Unsupported expression '${node.type}'.`, node);
  }

  // HSP stops with an error dialog on a zero divisor. A CoCo program has no
  // dialog, so it prints a message and ends. (No oracle: the real runtime's
  // behavior here is a Windows error box.)
  function guardDivisor(divisor) {
    if (!divideError) {
      const origin = ir.block;
      divideError = main.createBlock('divide_error');
      ir.setBlock(divideError);
      out.text('DIVISION BY ZERO\r');
      ir.ret();
      ir.setBlock(origin);
    }
    const ok = main.createBlock('divisor_ok');
    ir.condbr(ir.icmp('eq', divisor, imm(0)), divideError, ok);
    ir.setBlock(ok);
  }

  function parts(node) {
    if (typeOf(node) === 'int') return [{ value: node }];
    if (node.type === 'str') return [{ text: node.value }];
    const right = typeOf(node.right) === 'str' ? parts(node.right) : [{ value: node.right }];
    return [...parts(node.left), ...right];
  }

  const dead = () => ir.setBlock(main.createBlock('dead'));
  const jump = target => { ir.br(target); dead(); };
  const truth = node => ir.icmp('ne', expression(node), imm(0));

  function statements(list) { for (const statement of list) statementOf(statement); }

  function statementOf(node) {
    switch (node.type) {
      case 'mes': {
        let pending = '';
        for (const part of parts(node.value)) {
          if (part.text !== undefined) { pending += part.text; continue; }
          out.text(pending);
          pending = '';
          out.integer(expression(part.value));
        }
        out.text(pending + '\r');
        return;
      }
      case 'assign': {
        const target = slot(node.name);
        let value = expression(node.value);
        if (node.op !== '=') {
          const left = ir.load(I32, target);
          if ((node.op === '/' || node.op === '\\') && !(node.value.type === 'int' && node.value.value !== 0)) guardDivisor(value);
          value = ir.binary(arithmetic[node.op], I32, left, value);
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
        ir.br(label.block);
        ir.setBlock(label.block);
        return;
      }
      case 'goto': return jump(labelOf(node.label.name, node.label.token).block);
      case 'end': ir.ret(); dead(); return;
    }
    bad(`Unsupported statement '${node.type}'.`, node);
  }

  function labelOf(name, token) {
    if (!labels.has(name)) labels.set(name, { block: main.createBlock('label_' + name), defined: false, token });
    return labels.get(name);
  }

  // repeat count,start: cnt runs start .. start+count-1. No count, or a negative
  // one, loops forever; a zero count skips the body (documented in HSP's help).
  function repeat(node) {
    const id = loopCount++;
    const cnt = module.addGlobal(new GlobalValue(`hsp_cnt_${id}`, { size: 4, linkage: 'internal' }));
    const limit = module.addGlobal(new GlobalValue(`hsp_end_${id}`, { size: 4, linkage: 'internal' }));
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
        else ir.store(ir.binary(Op.ADD, I32, start, count), limit);
      } else {
        const finite = main.createBlock('finite');
        const unbounded = main.createBlock('unbounded');
        const ready = main.createBlock('counted');
        ir.condbr(ir.icmp('slt', count, imm(0)), unbounded, finite);
        ir.setBlock(unbounded);
        ir.store(imm(0x7fffffff), limit);
        ir.br(ready);
        ir.setBlock(finite);
        ir.store(ir.binary(Op.ADD, I32, start, count), limit);
        ir.br(ready);
        ir.setBlock(ready);
      }
    }
    ir.br(header);
    ir.setBlock(header);
    if (infinite) ir.br(body);
    else ir.condbr(ir.icmp('slt', ir.load(I32, cnt), ir.load(I32, limit)), body, exit);
    ir.setBlock(body);
    loops.push({ cnt, latch, exit });
    statements(node.body);
    loops.pop();
    ir.br(latch);
    ir.setBlock(latch);
    ir.store(ir.binary(Op.ADD, I32, ir.load(I32, cnt), imm(1)), cnt);
    ir.br(header);
    ir.setBlock(exit);
  }

  statements(program.body);
  ir.ret();
  for (const [name, label] of labels) {
    if (!label.defined) throw new CompileError(`Label '*${name}' is not defined.`, label.token);
  }
  // HSP variables start at zero; RS-DOS LOADM does not clear memory.
  ir.setBlock(init);
  for (const variable of variables.values()) ir.store(imm(0), variable);
  ir.br(main.blocks[1]);
  return { module, helpers: out.helpers };
}
