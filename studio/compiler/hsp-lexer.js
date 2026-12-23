// HSP lexer. Identifiers are case-insensitive; spans are one-based line/column
// with zero-based source offsets and an exclusive end.
export class CompileError extends Error {
  constructor(message, token = null) {
    super(message);
    this.name = 'CompileError';
    this.line = token?.line ?? null;
    this.column = token?.column ?? null;
    this.offset = token?.offset ?? null;
  }
}

const twoChar = new Set(['==', '!=', '<=', '>=', '<<', '>>', '+=', '-=', '*=', '/=', '\\=', '&=', '|=', '^=', '++', '--']);
const oneChar = new Set(['+', '-', '*', '/', '\\', '&', '|', '^', '=', '<', '>', '!', '(', ')', ',', '{', '}', '.', '?']);
export const limits = Object.freeze({ sourceBytes: 128 * 1024, tokens: 16384 });

const isDigit = c => c >= '0' && c <= '9';
const isHex = c => isDigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
const isIdentStart = c => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_';
const isIdent = c => isIdentStart(c) || isDigit(c);

const escapes = { n: '\r\n', r: '\r', t: '\t', '\\': '\\', '"': '"', "'": "'", 0: '\0' };

export function tokenize(text) {
  if (text.length > limits.sourceBytes) throw new CompileError('Source exceeds 128 KiB.');
  const source = text.replace(/\r\n?/g, '\n');
  const tokens = [];
  let i = 0, line = 1, lineStart = 0;
  let directive = false;                           // inside a '#' line, where %1..%9 are macro parameters

  const begin = () => ({ line, column: i - lineStart + 1, offset: i });
  const emit = (type, value, start, extra = {}) => {
    const token = { type, value, line: start.line, column: start.column, offset: start.offset, end: i, ...extra };
    tokens.push(token);
    if (tokens.length > limits.tokens) throw new CompileError('Source exceeds 16,384 tokens.', token);
    return token;
  };

  while (i < source.length) {
    const c = source[i];
    const start = begin();
    if (c === ' ' || c === '\t') { i++; continue; }
    if (c === '\n') { i++; emit('nl', '\n', start); line++; lineStart = i; directive = false; continue; }
    if (c === '\\') {                                // line continuation: backslash then end of line
      let j = i + 1;
      while (source[j] === ' ' || source[j] === '\t') j++;
      if (source[j] === '\n') { i = j + 1; line++; lineStart = i; continue; }
    }
    if (c === ';' || (c === '/' && source[i + 1] === '/')) {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      const close = source.indexOf('*/', i + 2);
      if (close < 0) throw new CompileError('Unterminated /* comment.', start);
      for (let k = i; k < close + 2; k++) if (source[k] === '\n') { line++; lineStart = k + 1; }
      i = close + 2;
      continue;
    }
    if (c === '"') {
      let value = '';
      i++;
      for (;;) {
        const d = source[i];
        if (d === undefined || d === '\n') throw new CompileError('Unterminated string.', start);
        if (d === '"') { i++; break; }
        if (d === '\\') {
          const e = source[i + 1];
          if (!Object.hasOwn(escapes, e)) throw new CompileError(`Unsupported string escape '\\${e ?? ''}'.`, { line, column: i - lineStart + 1, offset: i });
          value += escapes[e];
          i += 2;
          continue;
        }
        if (d < ' ' && d !== '\t' || d > '~') throw new CompileError('Only printable ASCII is supported in strings.', { line, column: i - lineStart + 1, offset: i });
        value += d;
        i++;
      }
      emit('string', value, start);
      continue;
    }
    if (c === "'") {                                  // character constant: its code, as an integer
      let value;
      i++;
      if (source[i] === '\\') {
        const e = source[i + 1];
        if (!Object.hasOwn(escapes, e)) throw new CompileError(`Unsupported escape '\\${e ?? ''}'.`, start);
        value = escapes[e].charCodeAt(0);
        i += 2;
      } else if (source[i] !== undefined && source[i] !== '\n' && source[i] >= ' ' && source[i] <= '~') {
        value = source.charCodeAt(i++);
      } else throw new CompileError('Bad character constant.', start);
      if (source[i] !== "'") throw new CompileError('Unterminated character constant.', start);
      i++;
      emit('int', value, start);
      continue;
    }
    if (directive && c === '%' && /[1-9tipos]/.test(source[i + 1] ?? '') && !isDigit(source[i + 2] ?? '')) {
      // macro parameter %1..%9, or a tag (%t %i %o %p %s: not supported, reported by the preprocessor)
      const d = source[i + 1];
      i += 2;
      emit(isDigit(d) ? 'param' : 'tag', isDigit(d) ? Number(d) : d, start);
      continue;
    }
    if (isDigit(c) || c === '$' || (c === '%' && /[01]/.test(source[i + 1] ?? ''))) {
      let value;
      if (c === '$' || (c === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X'))) {
        i += c === '$' ? 1 : 2;
        const from = i;
        while (isHex(source[i] ?? '')) i++;
        if (i === from) throw new CompileError('Malformed hexadecimal literal.', start);
        value = parseInt(source.slice(from, i), 16);
      } else if (c === '%') {
        i++;
        const from = i;
        while (source[i] === '0' || source[i] === '1') i++;
        value = parseInt(source.slice(from, i), 2);
      } else {
        const from = i;
        while (isDigit(source[i] ?? '')) i++;
        // After v. (a dot touching a name) the number is an array index, so v.2.1 is the index 2 then 1, never the real 2.1.
        const dot = tokens.at(-1), name = tokens.at(-2);
        const indexPart = dot && dot.type === 'op' && dot.value === '.' && dot.end === start.offset && name && name.type === 'ident' && name.end === dot.offset;
        const fraction = !indexPart && source[i] === '.' && isDigit(source[i + 1] ?? '');
        let end = i;
        if (fraction) { end++; while (isDigit(source[end] ?? '')) end++; }
        const exponent = !indexPart && /^[eE][+-]?\d/.test(source.slice(end, end + 3));
        if (fraction || exponent) {
          // A real constant: stored as a 16.16 fixed-point number (see hsp-reals.js).
          i = end;
          if (exponent) { i += 2; while (isDigit(source[i] ?? '')) i++; }
          if (isIdent(source[i] ?? '')) throw new CompileError('Malformed number.', start);
          const real = Number(source.slice(from, i));
          const raw = Math.round(real * 65536);
          // 32768.0 is one past the largest real, but -32768.0 is the smallest: the parser takes the 'edge' value only under a minus.
          if (raw === 2147483648) { emit('real', raw, start, { edge: true }); continue; }
          if (!(raw >= -2147483648 && raw <= 2147483647)) {
            throw new CompileError('This real constant is too large: a CoCo real holds about -32768 to 32767.99998.', start);
          }
          emit('real', raw, start);
          continue;
        }
        value = parseInt(source.slice(from, i), 10);
      }
      if (isIdent(source[i] ?? '')) throw new CompileError('Malformed number.', start);
      if (value > 0xFFFFFFFF) throw new CompileError('Integer literal does not fit 32 bits.', start);
      emit('int', value | 0, start);
      continue;
    }
    if (isIdentStart(c)) {
      let j = i + 1;
      while (isIdent(source[j] ?? '')) j++;
      // name@module names a module's variable or label; name@ (nothing after the @) the global one.
      if (source[j] === '@') { j++; while (isIdent(source[j] ?? '')) j++; }
      const word = source.slice(i, j);
      i = j;
      emit('ident', word.toLowerCase(), start, { text: word });
      continue;
    }
    if (c === '#') { i++; directive = true; emit('hash', '#', start); continue; }
    const pair = source.slice(i, i + 2);
    if (twoChar.has(pair)) { i += 2; emit('op', pair, start); continue; }
    if (c === ':') { i++; emit('colon', ':', start); continue; }
    if (oneChar.has(c)) { i++; emit('op', c, start); continue; }
    throw new CompileError(`Unexpected character '${c}'.`, start);
  }
  const eofStart = { line, column: i - lineStart + 1, offset: i };
  emit('eof', '', eofStart);
  return tokens;
}
