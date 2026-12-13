// HSP parser for the first compiler slice: integer variables and expressions,
// mes/print, if/else, repeat/loop/break/continue, goto/gosub/return and labels, end/stop.
// Everything else is recognized and rejected with a named diagnostic.
import { CompileError, tokenize } from './hsp-lexer.js';

const assignOps = new Set(['=', '+=', '-=', '*=', '/=', '\\=', '&=', '|=', '^=', '++', '--']);
// Binary operators, lowest to highest. Verified against the real OpenHSP runtime:
// the documented table omits shifts, which bind tighter than comparisons and
// looser than + and -. All binary operators associate left to right.
const levels = [
  ['&', '|', '^'],
  ['==', '=', '!=', '!', '<', '>', '<=', '>='],
  ['<<', '>>'],
  ['+', '-'],
  ['*', '/', '\\'],
];
const canonical = { '=': '==', '!': '!=' };
const maxDepth = 64;

export function parse(text) {
  const tokens = tokenize(text);
  let pos = 0;
  let depth = 0;

  const peek = (n = 0) => tokens[Math.min(pos + n, tokens.length - 1)];
  const next = () => tokens[pos < tokens.length - 1 ? pos++ : pos];
  const isOp = (t, v) => t.type === 'op' && t.value === v;
  const isWord = (t, v) => t.type === 'ident' && t.value === v;
  const isSeparator = t => t.type === 'nl' || t.type === 'colon' || t.type === 'eof';
  const fail = (message, token = peek()) => { throw new CompileError(message, token); };
  const describe = t => (t.type === 'eof' ? 'end of file' : t.type === 'nl' ? 'end of line' : `'${t.text ?? t.value}'`);

  function skipSeparators() {
    while (peek().type === 'nl' || peek().type === 'colon') next();
  }

  function parseExpression(level = 0) {
    if (++depth > maxDepth) fail('Expression is nested too deeply.');
    let left = level === levels.length ? parseUnary() : parseExpression(level + 1);
    if (level < levels.length) {
      for (;;) {
        const token = peek();
        if (token.type !== 'op' || !levels[level].includes(token.value)) break;
        // '!' is "not equal" only as a binary operator.
        next();
        const right = parseExpression(level + 1);
        const op = canonical[token.value] ?? token.value;
        left = { type: 'binary', op, left, right, token };
      }
    }
    depth--;
    return left;
  }

  function parseUnary() {
    const token = peek();
    if (isOp(token, '-')) {
      next();
      return { type: 'unary', op: '-', value: parseUnary(), token };
    }
    if (isOp(token, '+')) { next(); return parseUnary(); }
    return parsePrimary();
  }

  function parsePrimary() {
    const token = next();
    switch (token.type) {
      case 'int': return { type: 'int', value: token.value, token };
      case 'string': return { type: 'str', value: token.value, token };
      case 'ident': {
        if (isOp(peek(), '(')) return { type: 'index', name: token.value, args: parseIndex(), token };
        if (token.value === 'cnt') return { type: 'cnt', token };
        return { type: 'var', name: token.value, token };
      }
      case 'op':
        if (token.value === '(') {
          const inner = parseExpression();
          if (!isOp(peek(), ')')) fail(`Expected ')' but found ${describe(peek())}.`);
          next();
          return inner;
        }
        break;
    }
    fail(`Expected an expression but found ${describe(token)}.`, token);
  }

  // '(' expression {',' expression} ')' for array subscripts.
  function parseIndex() {
    next();
    const args = [parseExpression()];
    while (isOp(peek(), ',')) { next(); args.push(parseExpression()); }
    if (!isOp(peek(), ')')) fail(`Expected ')' but found ${describe(peek())}.`);
    next();
    return args;
  }

  function parseArgs() {
    const args = [];
    if (isSeparator(peek()) || isOp(peek(), '}') || isWord(peek(), 'else')) return args;
    for (;;) {
      args.push(parseExpression());
      if (!isOp(peek(), ',')) break;
      next();
    }
    return args;
  }

  // Statements up to a stop token (not consumed). Separators are newlines and colons.
  function parseList(stop) {
    const body = [];
    for (;;) {
      skipSeparators();
      const token = peek();
      if (token.type === 'eof' || stop(token)) return body;
      body.push(parseStatement());
      const after = peek();
      if (!isSeparator(after) && !stop(after)) fail(`Unexpected ${describe(after)}.`, after);
    }
  }

  function parseBlock() {
    next();                                           // '{'
    const body = parseList(t => isOp(t, '}'));
    if (!isOp(peek(), '}')) fail('Missing closing }.');
    next();
    return body;
  }

  function parseIf() {
    const token = next();
    const cond = parseExpression();
    let thenBody, elseBody = null;
    if (isOp(peek(), '{')) {
      thenBody = parseBlock();
      if (isWord(peek(), 'else')) {
        next();
        elseBody = isOp(peek(), '{') ? parseBlock() : parseInlineBody();
      }
    } else {
      if (peek().type === 'colon') next();
      thenBody = parseInlineBody();
      if (isWord(peek(), 'else')) {
        next();
        elseBody = isOp(peek(), '{') ? parseBlock() : parseInlineBody();
      }
    }
    return { type: 'if', cond, then: thenBody, else: elseBody, token };
  }

  // The rest of the line, up to 'else' or a closing brace.
  function parseInlineBody() {
    const body = [];
    for (;;) {
      while (peek().type === 'colon') next();
      const token = peek();
      if (token.type === 'nl' || token.type === 'eof' || isOp(token, '}') || isWord(token, 'else')) return body;
      body.push(parseStatement());
      const after = peek();
      if (!(after.type === 'colon' || after.type === 'nl' || after.type === 'eof' || isOp(after, '}') || isWord(after, 'else'))) {
        fail(`Unexpected ${describe(after)}.`, after);
      }
    }
  }

  function parseLabelRef() {
    const star = next();
    const name = peek();
    if (!isOp(star, '*') || name.type !== 'ident' || name.offset !== star.end) {
      fail('Expected a label such as *name.', star);
    }
    next();
    return { name: name.value, token: name };
  }

  function parseStatement() {
    const token = peek();
    if (isOp(token, '*') && peek(1).type === 'ident' && peek(1).offset === token.end) {
      next();
      const name = next();
      return { type: 'label', name: name.value, token: name };
    }
    if (token.type !== 'ident') fail(`Unexpected ${describe(token)}.`, token);
    const word = token.value;
    switch (word) {
      case 'mes': case 'print': {
        next();
        const args = parseArgs();
        if (args.length === 0) fail("'mes' needs a value to print.", token);
        if (args.length > 1) fail("'mes' options are not supported yet.", token);
        return { type: 'mes', value: args[0], token };
      }
      case 'if': return parseIf();
      case 'else': fail("'else' without a matching 'if'.", token); break;
      case 'repeat': {
        next();
        const args = parseArgs();
        if (args.length > 2) fail("'repeat' takes at most a count and a start value.", token);
        const body = parseList(t => isWord(t, 'loop'));
        if (!isWord(peek(), 'loop')) fail("'repeat' without a matching 'loop'.", token);
        next();
        return { type: 'repeat', count: args[0] ?? null, start: args[1] ?? null, body, token };
      }
      case 'loop': fail("'loop' without a matching 'repeat'.", token); break;
      case 'break': case 'continue': next(); return { type: word, token };
      case 'goto': {
        next();
        return { type: 'goto', label: parseLabelRef(), token };
      }
      case 'gosub': {
        next();
        return { type: 'gosub', label: parseLabelRef(), token };
      }
      case 'return': {
        next();
        const after = peek();
        if (!(after.type === 'nl' || after.type === 'colon' || after.type === 'eof' || isOp(after, '}'))) {
          fail("'return' with a value is not supported yet.", after);
        }
        return { type: 'return', token };
      }
      case 'dim': case 'dim16': {
        next();
        const name = next();
        if (name.type !== 'ident') fail(`'${word}' needs an array name.`, name);
        const sizes = [];
        while (isOp(peek(), ',')) { next(); sizes.push(parseExpression()); }
        if (!sizes.length) fail(`'${word}' needs at least one size.`, token);
        if (sizes.length > 4) fail("Arrays have at most 4 dimensions.", token);
        return { type: 'dim', name: name.value, sizes, bits: word === 'dim16' ? 16 : 32, token };
      }
      case 'screen': case 'cls': case 'color': case 'palcolor': case 'pset': case 'boxf': case 'redraw': case 'sprload': case 'sprput': case 'scroll': case 'objdef': case 'objput': case 'objerase': case 'objsync': case 'objclear': case 'objdraw': case 'tileload': case 'tilerow': case 'terrain': case 'sfx': case 'palrgb': {
        next();
        return { type: 'gfx', name: word, args: parseArgs(), token };
      }
      case 'vsync': case 'await': case 'wait': case 'randomize': {
        next();
        const args = parseArgs();
        if (word === 'vsync' ? args.length > 0 : word === 'randomize' ? args.length > 1 : args.length !== 1) {
          fail(`'${word}' takes ${word === 'vsync' ? 'no arguments' : word === 'randomize' ? 'an optional seed' : 'one number'}.`, token);
        }
        return { type: 'sys', name: word, args, token };
      }
      case 'stick': case 'getkey': case 'cocojoy': {
        next();
        const args = parseArgs();
        if (!args.length || args[0].type !== 'var') fail(`'${word}' needs a variable to read the result into.`, token);
        return { type: 'input', name: word, target: args[0].name, args: args.slice(1), token };
      }
      case 'on': case 'onexit': case 'onerror': case 'onkey': case 'oncmd':
        fail(`'${word}' is not supported yet.`, token); break;
      case 'stop': case 'end': next(); return { type: 'end', token };
    }
    if (isOp(peek(1), '(')) {
      next();
      const args = parseIndex();
      const op = next();
      if (op.type !== 'op' || !assignOps.has(op.value)) fail(`Expected an assignment after '${token.text}(...)'.`, op);
      if (op.value === '++' || op.value === '--') {
        return { type: 'assign', name: word, index: args, op: op.value[0], value: { type: 'int', value: 1, token: op }, token };
      }
      return { type: 'assign', name: word, index: args, op: op.value === '=' ? '=' : op.value[0], value: parseExpression(), token };
    }
    const after = peek(1);
    if (after.type === 'op' && assignOps.has(after.value)) {
      next(); next();
      if (after.value === '++' || after.value === '--') {
        return { type: 'assign', name: word, op: after.value[0], value: { type: 'int', value: 1, token: after }, token };
      }
      const value = parseExpression();
      return { type: 'assign', name: word, op: after.value === '=' ? '=' : after.value[0], value, token };
    }
    fail(`Command '${token.text}' is not supported yet.`, token);
  }

  const body = parseList(() => false);
  if (peek().type !== 'eof') fail(`Unexpected ${describe(peek())}.`);
  return { type: 'program', body };
}
