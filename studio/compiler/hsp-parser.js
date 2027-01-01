// HSP parser: integer and string variables and expressions, mes/print, if/else, the loops (repeat/loop, foreach,
// while/wend, do/until, for/next), switch/case, goto/gosub/return (with a value), on goto/gosub, labels, end/stop.
// In real HSP while, for, do and switch are macros from hspdef.as; here they are built in with the same behavior
// (tutorial 20). Everything else is recognized and rejected with a named diagnostic.
import { notApplicableMessage } from './hsp-dispositions.js';
import { CompileError, tokenize } from './hsp-lexer.js';
import { preprocess } from './hsp-preproc.js';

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

export function parse(text, options = {}) {
  const tokens = preprocess(tokenize(text.endsWith("\n") ? text : text + "\n"), options);
  const functions = tokens.functions;
  const procs = tokens.procs ?? new Map();
  let pos = 0;
  let depth = 0;
  let onCount = 0;

  const peek = (n = 0) => tokens[Math.min(pos + n, tokens.length - 1)];
  const next = () => tokens[pos < tokens.length - 1 ? pos++ : pos];
  const isOp = (t, v) => t.type === 'op' && t.value === v;
  const isWord = (t, v) => t.type === 'ident' && t.value === v;
  const isSeparator = t => t.type === 'nl' || t.type === 'colon' || t.type === 'eof';
  const endsStatement = t => isSeparator(t) || (t.type === 'op' && t.value === '}') || (t.type === 'ident' && t.value === 'else');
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
      if (peek().type === 'real' && peek().edge) { const real = next(); return { type: 'real', value: -2147483648, token: real }; }   // -32768.0
      return { type: 'unary', op: '-', value: parseUnary(), token };
    }
    if (isOp(token, '+')) { next(); return parseUnary(); }
    return parsePrimary();
  }

  function parsePrimary() {
    const token = next();
    // *name as a value: a label to keep in a variable or an array and jump to later (goto a(i), gosub lb).
    if (isOp(token, '*') && peek().type === 'ident' && peek().offset === token.end) { const name = next(); return { type: 'labelref', name: name.value, token: name }; }
    switch (token.type) {
      case 'int': return { type: 'int', value: token.value, token };
      case 'real':
        if (token.edge) throw new CompileError('This real constant is too large: a CoCo real holds about -32768 to 32767.99998.', token);
        return { type: 'real', value: token.value, token };
      case 'string': return { type: 'str', value: token.value, token };
      case 'ident': {
        if (functions.has(token.value) && isOp(peek(), '(')) {
          next();
          const args = [];
          if (isOp(peek(), ')')) next();
          else {
            for (;;) {
              args.push(parseExpression());
              if (isOp(peek(), ',')) { next(); continue; }
              if (!isOp(peek(), ')')) fail(`Expected ')' but found ${describe(peek())}.`);
              next();
              break;
            }
          }
          return { type: 'call', name: token.value, args, token };
        }
        if (isOp(peek(), '(')) return { type: 'index', name: token.value, args: parseIndex(), token };
        if (dotIndexAfter(token, peek())) return { type: 'index', name: token.value, args: parseDotIndex(), token };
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
  // HSP also writes an array index as name.index: v.0 is v(0), v.i uses a variable, v.2.1 is v(2,1).
  // The dot must touch the name, and each index is a number or a variable name.
  function dotIndexAfter(name, dot) {
    return isOp(dot, '.') && dot.offset === name.end;
  }
  function parseDotIndex() {
    const args = [];
    while (isOp(peek(), '.')) {
      const dot = next();
      const part = next();
      if (part.offset !== dot.end || (part.type !== 'int' && part.type !== 'ident')) fail("A '.' index is a number or a variable name written right after the dot: v.0, v.i or v.2.1.", part);
      args.push(part.type === 'int' ? { type: 'int', value: part.value, token: part } : part.value === 'cnt' ? { type: 'cnt', token: part } : { type: 'var', name: part.value, token: part });
    }
    return args;
  }

  // a = 1,2,3 sets consecutive elements from the target (a(2) = 7,8 sets a(2) and a(3)). Only '=' takes several values, as in HSP.
  function withMoreValues(node) {
    if (!isOp(peek(), ',')) return node;
    if (node.op !== '=') fail(`'${node.name}${node.op}=' takes one value; several values at once (a = 1,2,3) work only with '='.`, peek());
    node.rest = [];
    while (isOp(peek(), ',')) { next(); node.rest.push(parseExpression()); }
    return node;
  }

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

  // The drawing commands whose arguments HSP lets you leave out ('boxf' fills the window, 'pos ,50' keeps x). An omitted
  // one becomes a constant here, marked `omitted` where the real default is only known later (window size, current position).
  const optionalArgs = { color: 3, boxf: 4, circle: 5, pos: 2, pset: 2, pget: 2, line: 4 };
  function parseDrawArgs(command) {
    const ends = () => isSeparator(peek()) || isOp(peek(), '}') || isWord(peek(), 'else');
    const args = [], token = peek();
    const blank = index => ({ type: 'int', value: command === 'circle' && index === 4 ? 1 : 0, omitted: true, token });
    if (!ends()) {
      for (;;) {
        args.push(ends() || isOp(peek(), ',') ? blank(args.length) : parseExpression());
        if (!isOp(peek(), ',')) break;
        next();
      }
    }
    // fill in what was left off the end ('line x,y' keeps its two-argument form; 'pget' alone reads at the position)
    const need = command === 'line' ? (args.length <= 2 ? 2 : 4) : command === 'circle' ? 4 : command === 'pget' && !args.length ? 0 : optionalArgs[command];
    while (args.length < need) args.push(blank(args.length));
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
        if (args.length > 2) fail("'mes' takes a value and one option: mes text, mesopt_nocr.", token);
        return { type: 'mes', value: args[0], opt: args[1] ?? null, token };
      }
      case 'font': {
        next();
        const args = parseArgs();
        if (args.length < 1 || args.length > 3) fail("'font' takes a name, an optional size and an optional style: font \"MS Gothic\", 12, 1.", token);
        return { type: 'font', args, token };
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
      case 'break': case 'continue':
        next();
        if (word === 'continue' && !endsStatement(peek())) fail("'continue' with a new value for cnt is not supported: use 'continue' alone.", peek());
        return { type: word, token };
      case 'goto': case 'gosub': {
        next();
        // goto *label is fixed; goto expression (a variable or array element holding a label) is worked out when it runs.
        if (isOp(peek(), '*') && peek(1).type === 'ident' && peek(1).offset === peek().end) return { type: word, label: parseLabelRef(), token };
        return { type: word === 'goto' ? 'cgoto' : 'cgosub', value: parseExpression(), token };
      }
      case '__fcall': {          // a #deffunc call written by the preprocessor: __fcall *label, arg, arg
        next();
        const label = parseLabelRef();
        const args = [];
        while (isOp(peek(), ',')) { next(); args.push(parseExpression()); }
        return { type: 'fcall', label, args, token };
      }
      case 'return': {
        next();
        const after = peek();
        // 'return value' sets the system variable stat, which the caller reads after its gosub.
        if (after.type === 'nl' || after.type === 'colon' || after.type === 'eof' || isOp(after, '}') || isWord(after, 'else')) return { type: 'return', token };
        return { type: 'return', value: parseExpression(), token };
      }
      case 'while': {
        next();
        const args = parseArgs();
        if (args.length > 1) fail("'while' takes one condition.", token);
        const body = parseList(t => isWord(t, 'wend'));
        if (!isWord(peek(), 'wend')) fail("'while' without a matching 'wend'.", token);
        next();
        return { type: 'while', cond: args[0] ?? null, body, token };
      }
      case 'wend': fail("'wend' without a matching 'while'.", token); break;
      case 'do': {
        next();
        const body = parseList(t => isWord(t, 'until'));
        if (!isWord(peek(), 'until')) fail("'do' without a matching 'until'.", token);
        next();
        const args = parseArgs();
        if (args.length > 1) fail("'until' takes one condition.", token);
        return { type: 'dountil', cond: args[0] ?? null, body, token };
      }
      case 'until': fail("'until' without a matching 'do'.", token); break;
      case 'for': {
        next();
        const args = parseArgs();
        if (args.length < 1 || args.length > 4 || args[0].type !== 'var') fail("'for' needs a variable, then an optional start, end and step: for i,0,10,1.", token);
        const body = parseList(t => isWord(t, 'next'));
        if (!isWord(peek(), 'next')) fail("'for' without a matching 'next'.", token);
        next();
        const zero = { type: 'int', value: 0, token };
        return { type: 'for', name: args[0].name, start: args[1] ?? zero, end: args[2] ?? zero, step: args[3] ?? { type: 'int', value: 1, token }, body, token };
      }
      case 'next': fail("'next' without a matching 'for'.", token); break;
      case '_break': case '_continue': next(); return { type: word === '_break' ? 'mbreak' : 'mcontinue', token };
      case 'foreach': {
        next();
        const name = next();
        if (name.type !== 'ident') fail("'foreach' needs an array name.", name);
        const body = parseList(t => isWord(t, 'loop'));
        if (!isWord(peek(), 'loop')) fail("'foreach' without a matching 'loop'.", token);
        next();
        return { type: 'foreach', name: name.value, body, token };
      }
      case 'switch': {
        next();
        const args = parseArgs();
        if (args.length !== 1) fail("'switch' takes one value.", token);
        const body = parseList(t => isWord(t, 'swend'));
        if (!isWord(peek(), 'swend')) fail("'switch' without a matching 'swend'.", token);
        next();
        return { type: 'switch', value: args[0], body, token };
      }
      case 'case': {
        next();
        const args = parseArgs();
        if (args.length !== 1) fail("'case' takes one value.", token);
        return { type: 'case', value: args[0], token };
      }
      case 'default': next(); return { type: 'default', token };
      case 'swbreak': next(); return { type: 'swbreak', token };
      case 'swend': fail("'swend' without a matching 'switch'.", token); break;
      case 'on': {
        // on n goto *a,*b,*c  /  on n gosub *a,*b,*c: the n-th label (from 0) is taken; out of range falls through.
        next();
        const value = parseExpression();
        const how = next();
        if (!(isWord(how, 'goto') || isWord(how, 'gosub'))) fail("'on' needs 'goto' or 'gosub' after the number.", how);
        const labels = [parseLabelRef()];
        while (isOp(peek(), ',')) { next(); labels.push(parseLabelRef()); }
        const name = `_on${onCount++}`;
        const test = i => ({ type: 'binary', op: '==', left: { type: 'var', name, token }, right: { type: 'int', value: i, token }, token });
        let chain = null;
        for (let i = labels.length - 1; i >= 0; i--) {
          chain = { type: 'if', cond: test(i), then: [{ type: how.value, label: labels[i], token }], else: chain ? [chain] : null, token };
        }
        return { type: 'seq', body: [{ type: 'assign', name, op: '=', value, token }, chain], token };
      }
      case 'dim': case 'dim16': case 'ddim': case 'ldim': case 'newlab': {          // (ldim and newlab make arrays of labels: whole numbers here)
        next();
        const name = next();
        if (name.type !== 'ident') fail(`'${word}' needs an array name.`, name);
        const sizes = [];
        while (isOp(peek(), ',')) { next(); sizes.push(parseExpression()); }
        if (!sizes.length) fail(`'${word}' needs at least one size.`, token);
        if (sizes.length > 4) fail("Arrays have at most 4 dimensions.", token);
        return { type: 'dim', name: name.value, sizes, bits: word === 'dim16' ? 16 : 32, real: word === 'ddim', token };
      }
      case 'speed': {
        // speed fast | speed normal: the CPU speed (1.79 or 0.89 MHz). A CoCo extension; 'speed' is still a fine
        // variable name in HSP (speed=3, speed(i)), so anything that looks like an assignment is left alone.
        const mode = peek(1);
        if (mode.type === 'op' && mode.value !== ',') break;
        next(); next();
        const name = mode.type === 'ident' ? String(mode.value).toLowerCase() : '';
        if (name !== 'fast' && name !== 'normal') fail("'speed' takes 'fast' or 'normal': speed fast.", mode.type ? mode : token);
        if (isOp(peek(), ',')) fail("'speed' takes only 'fast' or 'normal'.", token);
        return { type: 'speed', fast: name === 'fast', token };
      }
      case 'memfile': {
        next();
        const args = [parseExpression()];
        while (isOp(peek(), ',')) { next(); args.push(parseExpression()); }
        return { type: 'memfile', args, token };
      }
      case 'exist': case 'bload': case 'bsave': case 'delete': {
        next();
        const args = [parseExpression()];
        while (isOp(peek(), ',')) { next(); args.push(parseExpression()); }
        return { type: 'file', command: word, args, token };
      }
      case 'input': {
        next();
        const name = next();
        if (name.type !== 'ident') fail("'input' needs a variable name.", name);
        if (isOp(peek(), ',')) fail("'input' takes only a variable on the CoCo (the box size and limit arguments are for a window).", token);
        return { type: 'typedinput', name: name.value, token };
      }
      case 'sdim': {
        next();
        const name = next();
        if (name.type !== 'ident') fail("'sdim' needs a variable name.", name);
        if (!isOp(peek(), ',')) fail("'sdim' needs a size: sdim name,size.", token);
        next();
        const size = parseExpression();
        const dims = [];
        while (isOp(peek(), ',')) { next(); dims.push(parseExpression()); }
        if (dims.length > 4) fail("String arrays have at most 4 dimensions.", token);
        return dims.length ? { type: 'sdim', name: name.value, size, dims, token } : { type: 'sdim', name: name.value, size, token };
      }
      case 'poke': case 'wpoke': case 'lpoke': {
        next();
        const name = next();
        if (name.type !== 'ident') fail(`'${word}' needs a variable name.`, name);
        if (!isOp(peek(), ',')) fail(`'${word}' needs an offset and a value: ${word} name,offset,value.`, token);
        next();
        const index = parseExpression();
        if (!isOp(peek(), ',')) fail(`'${word}' needs a value after the offset.`, token);
        next();
        const value = parseExpression();
        return { type: 'poke', width: word === 'poke' ? 1 : word === 'wpoke' ? 2 : 4, name: name.value, index, value, token };
      }
      case 'screen': case 'cls': case 'color': case 'palcolor': case 'hsvcolor': case 'rgbcolor': case 'pset': case 'boxf': case 'line': case 'circle': case 'pos': case 'redraw': case 'sprload': case 'sprput': case 'scroll': case 'objdef': case 'objput': case 'objerase': case 'objsync': case 'objclear': case 'objdraw': case 'objstamp': case 'tileload': case 'tilerow': case 'terrain': case 'terrmap': case 'terrcell': case 'terrback': case 'terrfill': case 'sfx': case 'palrgb': case 'palmode': case 'pget': case 'palette': case 'buffer': case 'picload': case 'gsel': case 'gmode': case 'gcopy': case 'gzoom': case 'celload': case 'celdiv': case 'celput': case 'mmload': case 'mmplay': case 'mmstop': {
        next();
        return { type: 'gfx', name: word, args: Object.hasOwn(optionalArgs, word) ? parseDrawArgs(word) : parseArgs(), token };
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
      case 'onerror': {
        // onerror goto *label: a run-time error jumps there (err, wparam = the HSP error number) instead of stopping the program.
        // onerror 0 switches it off. A handler entered with gosub could not return to the half-finished statement, so gosub is refused.
        next();
        if (isWord(peek(), 'gosub')) fail("'onerror gosub' is not supported: a CoCo run-time error leaves no place to return to. Use 'onerror goto *label'.", token);
        if (isWord(peek(), 'goto') || isOp(peek(), '*')) {
          if (isWord(peek(), 'goto')) next();
          return { type: 'onerror', label: parseLabelRef(), token };
        }
        const args = parseArgs();
        if (args.length !== 1) fail("'onerror' takes goto and a label, or 0 to switch it off.", token);
        return { type: 'onerror', label: null, token };
      }
      case 'onexit': case 'onkey': case 'onclick': case 'oncmd': {
        // Window events (closing the window, a key or click message, a Windows message) never happen on a CoCo: the handler is
        // checked (its label must exist) and then never runs. 'onexit 0' and the like only switch it off or on.
        next();
        if (isWord(peek(), 'goto') || isWord(peek(), 'gosub')) {
          next();
          const label = parseLabelRef();
          if (word === 'oncmd' && isOp(peek(), ',')) { next(); parseExpression(); }
          return { type: 'onevent', label, token };
        }
        const args = parseArgs();
        if (args.length !== 1) fail(`'${word}' takes goto/gosub and a label, or 0/1 to switch it off or on.`, token);
        return { type: 'onevent', token };
      }
      case 'stop': case 'end': next(); return { type: 'end', token };
      case '__modfull': next(); return { type: 'modfull', token };      // generated by a module's allocator when its pool is used up
    }
    if (isOp(peek(1), '(') || dotIndexAfter(token, peek(1))) {
      next();
      const args = isOp(peek(), '(') ? parseIndex() : parseDotIndex();
      const op = next();
      if (op.type === 'op' && (op.value === '+' || op.value === '-') && endsStatement(peek())) {
        return { type: 'assign', name: word, index: args, op: op.value, value: { type: 'int', value: 1, token: op }, token };
      }
      if (op.type !== 'op' || !assignOps.has(op.value)) fail(`Expected an assignment after '${token.text}(...)'.`, op);
      if (op.value === '++' || op.value === '--') {
        return { type: 'assign', name: word, index: args, op: op.value[0], value: { type: 'int', value: 1, token: op }, token };
      }
      return withMoreValues({ type: 'assign', name: word, index: args, op: op.value === '=' ? '=' : op.value[0], value: parseExpression(), token });
    }
    const after = peek(1);
    // 'x+' and 'x-' are HSP's short forms of 'x++' and 'x--' (on text, 'x+' appends "1").
    if (after.type === 'op' && (after.value === '+' || after.value === '-') && endsStatement(peek(2))) {
      next(); next();
      return { type: 'assign', name: word, op: after.value, value: { type: 'int', value: 1, token: after }, token };
    }
    if (after.type === 'op' && assignOps.has(after.value)) {
      next(); next();
      if (after.value === '++' || after.value === '--') {
        return { type: 'assign', name: word, op: after.value[0], value: { type: 'int', value: 1, token: after }, token };
      }
      const value = parseExpression();
      return withMoreValues({ type: 'assign', name: word, op: after.value === '=' ? '=' : after.value[0], value, token });
    }
    fail(notApplicableMessage(word) ?? `Command '${token.text}' is not supported yet.`, token);
  }

  const body = parseList(() => false);
  if (peek().type !== 'eof') fail(`Unexpected ${describe(peek())}.`);
  return { type: 'program', body, functions, procs, modules: tokens.modules ?? { members: new Map(), ends: [] } };
}
