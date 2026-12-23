// HSP preprocessor, working on tokens between the lexer and the parser (so strings and comments are never touched
// and every token keeps the line and column where it was written).
//   #define [global] [ctype] NAME [(%1[=default],...)] body    object macros and macros with parameters
//   #undef NAME
//   #const [global] [int] NAME expr    a constant, evaluated when it is defined (checked against real OpenHSP)
//   #enum NAME [= expr]                    consecutive constants
//   #include "file"                        (also #addition)
//   #ifdef / #ifndef / #if expr / #else / #endif
// A macro without 'ctype' is used like a command: its arguments are the rest of the statement (SHOW 1,2).
// A 'ctype' macro is used like a function: SQ(3). Parameters %1..%9 are replaced by the argument tokens as text.
//   #deffunc name [int|str|local] p, ...   a subroutine with parameters, called like a command: name 1,2
//   #defcfunc name [int|str|local] p, ...  the same, called in an expression: name(1,2); 'return value' hands the result back
// A function is compiled as a gosub subroutine: its parameters and locals become variables of their own (renamed
// __name_p), the call assigns them and does the gosub, and a result comes back in stat. A function may call itself (or
// another function that calls it back): the compiler then saves the caller's parameters and locals around each such call.
// The body runs from the #deffunc line to
// the next #deffunc or #defcfunc (or the end of the program), so put the main program first and end it with 'end'.
//   #module [name] ... #global          a module: its variables, labels, #const and #define (without 'global') are its own;
//                                        name@ is the global variable, name@module a module's. Execution skips over it.
// Not supported yet, with a named diagnostic: the %t tag macros of hspdef.as, var/array parameters, #modfunc and newmod.
import { CompileError, tokenize } from './hsp-lexer.js';
import { predefinedConstants } from './hsp-defs.js';

const ignored = new Set(['pack', 'epack', 'packopt', 'cmpopt', 'runtime', 'bootopt', 'regcmd', 'cmd', 'usecom', 'ahtmodel', 'ahtman', 'aht', 'version', 'pragma']);
const unsupported = {
  uselib: 'DLL imports are not supported (there are no DLLs on a CoCo).', func: 'DLL imports are not supported.', cfunc: 'DLL imports are not supported.',
  comfunc: 'COM is not supported.',
  modfunc: '#modfunc is not supported yet.', modcfunc: '#modcfunc is not supported yet.', modinit: '#modinit is not supported yet.', modterm: '#modterm is not supported yet.',
};
const maxDepth = 32, maxOutput = 20000;

const isIdentTok = t => t.type === 'ident';
const isOpTok = (t, v) => t.type === 'op' && t.value === v;

export function preprocess(tokens, { readFile = null } = {}) {
  const macros = new Map();
  // The constants HSP defines for every program (M_PI, celid_auto, the ease_* family ...). A real is a 16.16 fixed-point token.
  for (const [name, value] of predefinedConstants) {
    const site = { line: 0, column: 0, offset: 0, end: 1 };
    const body = Number.isInteger(value) ? [{ type: 'int', value, ...site }] : [{ type: 'real', value: Math.round(value * 65536), ...site }];
    macros.set(name, { body, params: null, ctype: false, predefined: true });
  }
  // HSP refuses to define a name twice ('symbol in use'); here that is also the answer for the constants it defines itself.
  const claim = (name, key) => {
    if (macros.get(key)?.predefined) fail(`'${name.text ?? name.value}' is a constant HSP already defines; it cannot be defined again.`, name);
  };
  const out = [];
  const stack = [];       // open #if blocks: { active, parent, taken }
  const cfunctions = new Map();   // #defcfunc name -> { label, params: [{ mangled, str }], vars }, handed to the parser
  const procs = new Map();        // every #deffunc / #defcfunc label -> { label, params, vars } (vars: parameters and locals)
  let renames = null;     // inside a #deffunc body: parameter and local names -> their own variable names
  let module = null;      // the open #module's name
  let moduleCount = 0;
  const moduleNames = new Set();   // HSP refuses a second #module with the same name ('symbol in use')
  // A macro defined in a module without 'global' is the module's own: it is kept as name@module.
  const findMacro = name => (module && macros.get(`${name}@${module}`)) || macros.get(name);
  const macroKey = (name, global) => (module && !global ? `${name}@${module}` : name);
  const fail = (message, token) => { throw new CompileError(message, token); };

  const push = token => {
    out.push(token);
    if (out.length > maxOutput) fail('Macro expansion made the program too large.', token);
  };
  const active = () => stack.length === 0 || stack.at(-1).active;

  // Copies a macro body to a call site: every token gets a position near the call, with the body's own spacing, so errors
  // point at the place the macro was used and adjacent tokens (the '*' and name of a label) stay adjacent.
  const place = (body, site) => {
    if (!body.length) return [];
    const base = body[0].offset;
    return body.map(t => ({ ...t, line: site.line, column: site.column + (t.offset - base), offset: site.offset + (t.offset - base), end: site.offset + (t.end - base) }));
  };

  // Splits tokens (starting just after an opening parenthesis or at the start of a statement's arguments) into arguments
  // at top-level commas. Returns the arguments and the index after the last token used.
  function takeArgs(list, from, closing) {
    const args = [[]];
    let depth = 0, i = from;
    for (; i < list.length; i++) {
      const t = list[i];
      if (t.type === 'nl' || t.type === 'eof') { if (closing) fail("Missing ')' in a macro call.", t); break; }
      if (!closing && t.type === 'colon' && depth === 0) break;
      if (!closing && isOpTok(t, '}') && depth === 0) break;
      if (isOpTok(t, '(')) depth++;
      if (isOpTok(t, ')')) {
        if (depth === 0 && closing) { i++; return { args, next: i }; }
        depth--;
      }
      if (isOpTok(t, ',') && depth === 0) { args.push([]); continue; }
      args.at(-1).push(t);
    }
    if (closing) fail("Missing ')' in a macro call.", list[Math.min(from, list.length - 1)]);
    return { args, next: i };
  }

  function substitute(macro, args, site, name) {
    const values = macro.params.map((param, k) => {
      const given = args[k] ?? [];
      return given.length ? given : (param.default ? place(param.default, site) : []);
    });
    const body = [];
    for (const t of place(macro.body, site)) {
      if (t.type !== 'param') { body.push(t); continue; }
      if (t.value > macro.params.length) fail(`Macro '${name}' uses %${t.value} but has ${macro.params.length} parameter(s).`, site);
      body.push(...values[t.value - 1]);
    }
    return body;
  }

  // Expands macros in a token list. 'guard' holds the macros being expanded, so a macro never expands inside itself.
  function expand(list, guard = new Set()) {
    const result = [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const macro = isIdentTok(t) && !guard.has(t.value) ? findMacro(t.value) : null;
      if (!macro) { result.push(t); continue; }
      let produced;
      if (!macro.params) {
        produced = place(macro.body, t);
      } else if (macro.ctype) {
        if (!isOpTok(list[i + 1] ?? {}, '(')) { result.push(t); continue; }
        const { args, next } = takeArgs(list, i + 2, true);
        produced = substitute(macro, args, t, t.value);
        i = next - 1;
      } else {
        const { args, next } = takeArgs(list, i + 1, false);
        produced = substitute(macro, args.length === 1 && args[0].length === 0 ? [] : args, t, t.value);
        i = next - 1;
      }
      result.push(...expand(produced, new Set([...guard, t.value])));
    }
    return result;
  }

  // ---- constant expressions (#const, #enum, #if) ----
  function evaluate(list, where) {
    let k = 0;
    const peek = () => list[k] ?? { type: 'eof', value: '' };
    const levels = [['&', '|', '^'], ['==', '=', '!=', '!', '<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '\\']];
    const apply = (op, a, b, token) => {
      switch (op) {
        case '&': return a & b; case '|': return a | b; case '^': return a ^ b;
        case '==': case '=': return +(a === b); case '!=': case '!': return +(a !== b);
        case '<': return +(a < b); case '>': return +(a > b); case '<=': return +(a <= b); case '>=': return +(a >= b);
        case '<<': return a << b; case '>>': return a >> b;
        case '+': return (a + b) | 0; case '-': return (a - b) | 0; case '*': return Math.imul(a, b);
        case '/': case '\\':
          if (b === 0) fail('Division by zero in a constant expression.', token);
          return op === '/' ? (a / b) | 0 : a % b;
      }
      return fail(`Bad operator '${op}'.`, token);
    };
    function binary(level) {
      if (level === levels.length) return unary();
      let left = binary(level + 1);
      while (peek().type === 'op' && levels[level].includes(peek().value)) {
        const op = list[k++];
        left = apply(op.value, left, binary(level + 1), op);
      }
      return left;
    }
    function unary() {
      const t = list[k++] ?? where;
      if (isOpTok(t, '-')) return -unary() | 0;
      if (isOpTok(t, '+')) return unary();
      if (t.type === 'int') return t.value;
      if (isOpTok(t, '(')) {
        const v = binary(0);
        if (!isOpTok(peek(), ')')) fail("Expected ')' in a constant expression.", peek().type === 'eof' ? where : peek());
        k++;
        return v;
      }
      if (t.type === 'ident') return fail(`'${t.text ?? t.value}' is not a constant (only numbers and #const names are allowed here).`, t);
      return fail('Expected a constant expression.', t.type ? t : where);
    }
    if (!list.length) fail('Expected a constant expression.', where);
    const value = binary(0);
    if (k < list.length) fail(`Unexpected '${list[k].text ?? list[k].value}' in a constant expression.`, list[k]);
    return value;
  }

  function intToken(value, site) {
    return { type: 'int', value, line: site.line, column: site.column, offset: site.offset, end: site.end };
  }

  // ---- directives ----
  function define(line, hash) {
    let k = 1;                                          // line[0] is the directive name
    const skipWord = w => { if (line[k] && isIdentTok(line[k]) && line[k].value === w) { k++; return true; } return false; };
    const global = skipWord('global');
    const ctype = skipWord('ctype');
    const name = line[k++];
    if (!name || !isIdentTok(name)) fail('#define needs a name.', hash);
    let params = null;
    if (line[k] && isOpTok(line[k], '(') && line[k].offset === name.end) {
      k++;
      params = [];
      for (;;) {
        const p = line[k++];
        if (p && isOpTok(p, ')') && params.length === 0) break;
        if (!p || p.type !== 'param') fail('#define parameters are written %1, %2, ... (with an optional =default).', p ?? name);
        if (p.value !== params.length + 1) fail('#define parameters must be %1, %2, ... in order.', p);
        let def = null;
        if (line[k] && isOpTok(line[k], '=')) {
          k++;
          def = [];
          while (line[k] && !isOpTok(line[k], ',') && !isOpTok(line[k], ')')) def.push(line[k++]);
        }
        params.push({ default: def });
        const sep = line[k++];
        if (sep && isOpTok(sep, ')')) break;
        if (!sep || !isOpTok(sep, ',')) fail("Expected ',' or ')' in the #define parameter list.", sep ?? name);
      }
    }
    const body = line.slice(k);
    for (const t of body) if (t.type === 'tag') fail(`The macro tag %${t.value} is not supported yet.`, t);
    claim(name, macroKey(name.value, global));
    macros.set(macroKey(name.value, global), { body, params, ctype: ctype && params !== null });
  }

  function constant(line, hash, counter) {
    let k = 1;
    const skip = w => { if (line[k] && isIdentTok(line[k]) && line[k].value === w) { k++; return true; } return false; };
    const global = skip('global');
    if (skip('double')) fail('Real constants are not supported yet.', hash);
    skip('int');
    const name = line[k++];
    if (!name || !isIdentTok(name)) fail('#const needs a name.', hash);
    const expr = expand(line.slice(k));
    if (expr.some(t => t.type === 'string')) fail('A #const holds a number; use #define for text.', name);
    claim(name, macroKey(name.value, global));
    macros.set(macroKey(name.value, global), { body: [intToken(evaluate(expr, name), name)], params: null, ctype: false });
  }

  let enumNext = 0;
  function enumeration(line, hash) {
    let k = 1;
    const global = line[k] && isIdentTok(line[k]) && line[k].value === 'global';
    if (global) k++;
    const name = line[k++];
    if (!name || !isIdentTok(name)) fail('#enum needs a name.', hash);
    let value = enumNext;
    if (line[k] && isOpTok(line[k], '=')) value = evaluate(expand(line.slice(k + 1)), name);
    else if (k < line.length) fail("Expected '=' after the #enum name.", line[k]);
    enumNext = value + 1;
    claim(name, macroKey(name.value, global));
    macros.set(macroKey(name.value, global), { body: [intToken(value, name)], params: null, ctype: false });
  }

  // A function may be called before the line that defines it (as in HSP), so every #deffunc / #defcfunc is declared in a first
  // pass over the tokens; the body itself is entered when the directive is reached.
  const declared = new Map();
  function declare(line, hash, isC) {
    const kind = isC ? '#defcfunc' : '#deffunc';
    const nameToken = line[1];
    if (!nameToken || !isIdentTok(nameToken)) fail(`${kind} needs a function name.`, hash);
    const name = nameToken.value;
    if (declared.has(name)) fail(`'${nameToken.text}' is defined twice.`, nameToken);
    const label = `__f_${name}`;
    const params = [];
    const names = new Map();
    for (let k = 2; k < line.length;) {
      const type = line[k];
      if (!isIdentTok(type)) fail(`${kind} parameters are written like: int a, str b, local t.`, type);
      if (!['int', 'str', 'local'].includes(type.value)) fail(`Parameter type '${type.text}' is not supported yet (int, str and local are).`, type);
      const pname = line[k + 1];
      if (!pname || !isIdentTok(pname)) fail(`${kind} needs a name after '${type.text}'.`, type);
      const mangled = `__${name}_${pname.value}`;
      names.set(pname.value, mangled);
      if (type.value !== 'local') params.push({ mangled, str: type.value === 'str' });
      k += 2;
      if (k < line.length) {
        if (!isOpTok(line[k], ',')) fail(`Expected ',' between ${kind} parameters.`, line[k]);
        k++;
      }
    }
    const info = { name, label, names, params };
    declared.set(name, info);
    procs.set(label, { label, params, vars: [...names.values()] });
    if (isC) { cfunctions.set(name, { label, params, vars: [...names.values()] }); return info; }
    // The command form: assign the arguments to the parameters, then gosub the body.
    let at = 0;
    const tok = (type, value, extra = {}) => { const t = { type, value, line: 0, column: 0, offset: at, end: at + 1, ...extra }; at += 2; return t; };
    const body = [];
    body.push(tok('ident', '__fcall', { text: '__fcall' }));
    const star = tok('op', '*'); star.end = star.offset + 1;
    const lab = tok('ident', label, { text: label }); lab.offset = star.end;
    body.push(star, lab);
    params.forEach((p, k) => body.push(tok('op', ','), tok('param', k + 1)));
    macros.set(name, { body, params: params.map(p => ({ default: [{ type: p.str ? 'string' : 'int', value: p.str ? '' : 0, line: 0, column: 0, offset: 0, end: 1 }] })), ctype: false });
    return info;
  }

  function prescan(list) {
    let atStart = true;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t.type === 'nl') { atStart = true; continue; }
      if (atStart && t.type === 'hash' && list[i + 1] && isIdentTok(list[i + 1]) && (list[i + 1].value === 'deffunc' || list[i + 1].value === 'defcfunc')) {
        let end = i + 1;
        while (end < list.length && list[end].type !== 'nl' && list[end].type !== 'eof') end++;
        declare(list.slice(i + 1, end), t, list[i + 1].value === 'defcfunc');
      }
      atStart = false;
    }
  }

  function definition(line, hash, isC) {
    const nameToken = line[1];
    const info = (nameToken && isIdentTok(nameToken) && declared.get(nameToken.value)) || declare(line, hash, isC);
    renames = info.names;
    // The body starts with its label. (The label is written to the output here; the newline after the directive follows.)
    push({ type: 'op', value: '*', line: hash.line, column: hash.column, offset: hash.offset, end: hash.offset + 1 });
    push({ type: 'ident', value: info.label, text: info.label, line: hash.line, column: hash.column + 1, offset: hash.offset + 1, end: hash.offset + 1 + info.label.length });
  }

  // Code between #module and #global is skipped when the program runs into it (as in HSP): '#module' writes a goto to
  // a label that '#global' writes. A #deffunc body ends at #global too.
  function emitLabel(at, name, jump) {
    const p = { line: at.line, column: at.column, offset: at.offset };
    if (jump) push({ type: 'ident', value: 'goto', text: 'goto', ...p, end: p.offset + 1 });
    push({ type: 'op', value: '*', ...p, offset: p.offset + 2, end: p.offset + 3 });
    push({ type: 'ident', value: name, text: name, ...p, offset: p.offset + 3, end: p.offset + 3 + name.length });
    push({ type: 'nl', value: '', ...p, offset: p.offset + 3 + name.length, end: p.offset + 4 + name.length });
  }
  function openModule(line, hash) {
    if (module) fail('#module inside a module: end the first one with #global.', hash);
    const nameToken = line[1];
    let name;
    if (!nameToken) name = `_m${moduleCount + 1}`;
    else if (isIdentTok(nameToken) && !nameToken.value.includes('@')) name = nameToken.value;
    else if (nameToken.type === 'string' && /^[a-z_][a-z0-9_]*$/i.test(nameToken.value)) name = nameToken.value.toLowerCase();
    else fail('#module needs a plain name: #module name.', nameToken);
    if (line.length > 2) fail('Module variables (#module name v1,v2) belong to #modfunc and newmod, which are not supported yet.', line[2]);
    if (moduleNames.has(name)) fail(`Module '${name}' is defined twice.`, nameToken ?? hash);
    moduleNames.add(name);
    moduleCount++;
    module = name;
    renames = null;
    emitLabel(hash, `__module_end_${moduleCount}`, true);
  }
  function closeModule(at) {
    module = null;
    renames = null;
    emitLabel(at, `__module_end_${moduleCount}`, false);
  }

  function run(list, depth, files) {
    let atLineStart = true;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t.type === 'hash' && atLineStart) {
        let end = i + 1;
        while (end < list.length && list[end].type !== 'nl' && list[end].type !== 'eof') end++;
        const line = list.slice(i + 1, end);
        i = end - 1;
        directive(line, t, depth, files);
        continue;
      }
      if (t.type === 'hash') fail("'#' must be the first thing on a line.", t);
      if (t.type === 'nl') { atLineStart = true; push(t); continue; }
      if (t.type === 'eof') { if (depth === 0 && module) closeModule(t); push(t); continue; }
      atLineStart = false;
      if (!active()) continue;
      // Expand just this statement's worth of tokens, so a command macro sees the rest of its own line.
      let end = i;
      while (end < list.length && list[end].type !== 'nl' && list[end].type !== 'eof') end++;
      let statement = list.slice(i, end);
      if (renames) {
        // A name after '*' that starts a statement or follows goto, gosub, a comma or a colon is a label, not a parameter
        // (x*x is a multiplication).
        const isLabelName = at => at > 0 && isOpTok(statement[at - 1], '*') && statement[at - 1].end === statement[at].offset
          && (at === 1 || statement[at - 2].type === 'colon' || isOpTok(statement[at - 2], ',') || (isIdentTok(statement[at - 2]) && (statement[at - 2].value === 'goto' || statement[at - 2].value === 'gosub')));
        statement = statement.map((x, at) => (isIdentTok(x) && renames.has(x.value) && !isLabelName(at)
          ? { ...x, value: renames.get(x.value), text: renames.get(x.value) } : x));
      }
      const stray = statement.find(x => x.type === 'hash');
      if (stray) fail("'#' must be the first thing on a line.", stray);
      for (const e of expand(statement)) push(module && isIdentTok(e) ? { ...e, mod: module } : e);
      i = end - 1;
    }
  }

  function directive(line, hash, depth, files) {
    const nameToken = line[0];
    if (!nameToken || !isIdentTok(nameToken)) fail('Expected a directive name after #.', nameToken ?? hash);
    const name = nameToken.value;
    // conditionals are tracked even inside a skipped block
    if (name === 'ifdef' || name === 'ifndef' || name === 'if') {
      const parent = active();
      let cond = false;
      if (parent) {
        if (name === 'if') cond = evaluate(expand(line.slice(1)), nameToken) !== 0;
        else {
          if (!line[1] || !isIdentTok(line[1])) fail(`#${name} needs a name.`, nameToken);
          cond = Boolean(findMacro(line[1].value)) === (name === 'ifdef');
        }
      }
      stack.push({ active: parent && cond, parent, taken: cond });
      return;
    }
    if (name === 'else') {
      const top = stack.at(-1);
      if (!top) fail('#else without #if.', nameToken);
      top.active = top.parent && !top.taken;
      top.taken = true;
      return;
    }
    if (name === 'endif') {
      if (!stack.pop()) fail('#endif without #if.', nameToken);
      return;
    }
    if (!active()) return;
    if (name === 'define') return define(line, hash);
    if (name === 'undef') {
      if (!line[1] || !isIdentTok(line[1])) fail('#undef needs a name.', nameToken);
      if (!macros.delete(macroKey(line[1].value, false))) macros.delete(line[1].value);
      return;
    }
    if (name === 'const') return constant(line, hash);
    if (name === 'enum') return enumeration(line, hash);
    if (name === 'include' || name === 'addition') {
      const file = line[1];
      if (!file || file.type !== 'string') fail(`#${name} needs a file name in quotes.`, nameToken);
      if (depth >= 16) fail('#include is nested too deeply.', file);
      if (files.includes(file.value)) fail(`#include "${file.value}" includes itself.`, file);
      if (!readFile) fail(`#include needs a way to read files (build through tools/hsp.js).`, file);
      let text;
      try { text = readFile(file.value); } catch (error) { fail(`Cannot read '${file.value}': ${error.message}`, file); }
      const inner = tokenize(String(text));
      inner.pop();                                        // the included file's end marker
      prescan(inner);
      run(inner, depth + 1, [...files, file.value]);
      return;
    }
    if (ignored.has(name)) return;
    if (Object.hasOwn(unsupported, name)) fail(unsupported[name], nameToken);
    if (name === 'deffunc' || name === 'defcfunc') return definition(line, hash, name === 'defcfunc');
    if (name === 'module') return openModule(line, hash);
    if (name === 'global') {
      if (!module) fail('#global without #module.', nameToken);
      return closeModule(hash);
    }
    fail(`Unknown preprocessor command '#${nameToken.text ?? name}'.`, nameToken);
  }

  prescan(tokens);
  run(tokens, 0, []);
  if (stack.length) fail('#if without #endif.', tokens.at(-1));
  out.functions = cfunctions;
  out.procs = procs;
  return out;
}
