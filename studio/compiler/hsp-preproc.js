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
// Not supported yet, with a named diagnostic: the %t tag macros of hspdef.as, var/array parameters, module members that are arrays.
import { CompileError, tokenize } from './hsp-lexer.js';
import { predefinedConstants, ginfoNames, stringConstants, realConstants, refusedSystemVariables } from './hsp-defs.js';
import { mathLibrary, hypotRoutine } from './hsp-math.js';
import { stringLibrary, sortRoutine, sortHeader, arrayRoutine, arrayHeader, noteArrayRoutine, noteArrayHeader } from './hsp-strlib.js';

const ignored = new Set(['pack', 'epack', 'packdir', 'epackdir', 'ahtmes', 'packopt', 'cmpopt', 'runtime', 'bootopt', 'regcmd', 'cmd', 'usecom', 'ahtmodel', 'ahtman', 'aht', 'version', 'pragma']);
const unsupported = {
  uselib: 'DLL imports are not supported (there are no DLLs on a CoCo).', func: 'DLL imports are not supported.', cfunc: 'DLL imports are not supported.',
  comfunc: 'COM is not supported.',
  use: "'#use' loads HSP3Dish extension libraries (3D, sprites, plugins); none of them exist on a CoCo.",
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
  for (const name of stringConstants) macros.set(name, { body: [{ type: 'string', value: '', text: '""', line: 0, column: 0, offset: 0, end: 1 }], params: null, ctype: false, predefined: true });
  for (const name of realConstants) macros.set(name, { body: [{ type: 'real', value: 0, line: 0, column: 0, offset: 0, end: 1 }], params: null, ctype: false, predefined: true });
  for (const [name, n] of Object.entries(ginfoNames)) {
    const site = { line: 0, column: 0, offset: 0, end: 1 };
    macros.set(`ginfo_${name}`, { body: [{ type: 'ident', value: 'ginfo', text: 'ginfo', ...site }, { type: 'op', value: '(', text: '(', ...site }, { type: 'int', value: n, ...site }, { type: 'op', value: ')', text: ')', ...site }], params: null, ctype: false, predefined: true });
  }
  // hspdef.as also defines the words and, or, xor and not as the operators & | ^ and !.
  for (const [name, op] of [['and', '&'], ['or', '|'], ['xor', '^'], ['not', '!']]) {
    const site = { line: 0, column: 0, offset: 0, end: 1 };
    macros.set(name, { body: [{ type: 'op', value: op, text: op, ...site }], params: null, ctype: false, predefined: true });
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
  // Module objects (#module name member1,member2 ... #modfunc, newmod). Each member becomes an array indexed by an instance
  // handle (1..pool), a handle is what a module variable holds, and the instances of a module live in a fixed pool.
  const modules = new Map();       // module name -> { members: Set, pool, init, term, token }
  let noteCapacity = 64;
  let mathIncluded = false;
  const libraryUsed = [];          // string commands the program uses (hsp-strlib.js)
  const noteStatements = ['notesel', 'noteunsel', 'noteadd', 'notedel', 'noteget', 'noteload', 'notesave', 'sortnote', 'note2array', 'array2note'];
  const noteBuffers = new Map();   // qualified variable name -> id, for every notesel (the buffer __nsel selects)
  const sdimCaps = new Map();      // sdim name -> capacity, to size the note buffer
  const arrayFiles = new Map();    // text array a program saves or loads -> { n, cap, save, load }; routines are written for each
  let noteFiles = false;           // noteload or notesave is used
  const noteArrays = new Map();    // text array -> { n, split: note2array is used, join: array2note is used }
  let noteTextSize = 0;            // the longest text sortnote, note2array or array2note handles, to size the note buffer
  const sdimCounts = new Map();    // sdim name,cap,N -> N
  const sortArrays = new Map();    // array a program sorts -> { kind, n }; one routine is written for each
  let defaultPool = 16;            // #pragma modpool N
  const newmodTargets = new Map(); // variable that newmod fills -> its module (found in a first pass)
  const userDims = new Set();      // names the program dimensions itself
  const implicitDims = new Map();  // handle array -> { pool, mod } to declare at the start of the program
  const moduleEnds = [];           // the routine that ends every live instance when the program ends
  const firstSeen = new Map();     // identifier -> where it first appears (HSP ends module variables in this order)
  const declaredVariables = new Set();   // '#var' names, to refuse a second declaration
  const typedVariables = [];       // '#varint', '#varstr', '#vardouble': assignments for the start of the program
  const loadModes = new Map();      // mmload id -> mode, for mmstat
  const userDimSizes = new Map();  // dim name, N written with a constant N
  const endList = new Map();       // handle array (as written in the program) -> { module, size } for the routine above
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
      if (isIdentTok(t) && refusedSystemVariables.has(t.value)) fail(`System variable '${t.value}' is not applicable on a CoCo: ${refusedSystemVariables.get(t.value)}.`, t);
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
  // Headers that come with HSP. hspdef.as is built in (see hsp-defs.js); hsp3cl.as and hsp3dish.as only pick a runtime, and
  // strict.as asks for stricter checks; none of them adds a command a CoCo program needs.
  const standardHeaders = new Set(['hspdef.as', 'hsp3cl.as', 'hsp3dish.as', 'strict.as', 'hsp3util.as']);
  const unavailableHeaders = new Map([
    ['hgimg4.as', 'it is the 3D library for the PC and mobile runtimes'], ['hgimg3.as', 'it is the 3D library for the PC runtime'],
    ['obaq.as', 'it is the physics library for the PC and mobile runtimes'], ['dotfw.as', 'it is the HSPdish framework for the PC and mobile runtimes'],
    ['hspinet.as', 'a CoCo has no network'], ['hspsock.as', 'a CoCo has no network'], ['hspext.as', 'it is a Windows plugin'],
    ['hspcv.as', 'it is a Windows plugin'], ['hspda.as', 'it is a Windows plugin'], ['kernel32.as', 'it is Windows-only'], ['user32.as', 'it is Windows-only'],
    ['gdi32.as', 'it is Windows-only'], ['mmsystem.as', 'it is Windows-only'],
  ]);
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
      if (!['int', 'str', 'double', 'local'].includes(type.value)) fail(`Parameter type '${type.text}' is not supported yet (int, str, double and local are).`, type);
      const pname = line[k + 1];
      if (!pname || !isIdentTok(pname)) fail(`${kind} needs a name after '${type.text}'.`, type);
      const mangled = `__${name}_${pname.value}`;
      names.set(pname.value, mangled);
      const param = { mangled, str: type.value === 'str', real: type.value === 'double' };
      if (type.value !== 'local') params.push(param);
      k += 2;
      // The library's own functions (names starting with two underscores) may give a trailing parameter a default: 'int n = 4096'.
      if (name.startsWith('__') && type.value !== 'local' && line[k] && isOpTok(line[k], '=')) {
        const neg = isOpTok(line[k + 1], '-');
        const lit = line[k + 1 + (neg ? 1 : 0)];
        if (!lit || (lit.type !== 'int' && lit.type !== 'real')) fail('A default value is a number.', line[k]);
        param.defaultValue = { type: lit.type, value: neg ? -lit.value : lit.value };
        k += 2 + (neg ? 1 : 0);
      }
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
    macros.set(name, { body, params: params.map(p => ({ default: [{ type: p.defaultValue ? p.defaultValue.type : p.str ? 'string' : p.real ? 'real' : 'int', value: p.defaultValue ? p.defaultValue.value : p.str ? '' : 0, line: 0, column: 0, offset: 0, end: 1 }] })), ctype: false });
    return info;
  }

  // The tokens of '#deffunc name int __this, rest...' for a module function: the instance is its first parameter.
  function moduleFunctionLine(line, name, rest, template) {
    const at = { line: template.line, column: template.column, offset: template.offset, end: template.end };
    const word = (value, extra = {}) => ({ type: 'ident', value, text: value, ...at, ...extra });
    const head = [word('deffunc'), name ?? word('?'), word('int'), word('__this')];
    return rest.length ? [...head, { type: 'op', value: ',', ...at }, ...rest] : head;
  }

  function prescan(list) {
    let atStart = true;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (isIdentTok(t) && t.value === 'newmod' && isIdentTok(list[i + 1] ?? {}) && isOpTok(list[i + 2] ?? {}, ',')) {
        const m = list[i + 3];
        if (m && (isIdentTok(m) || m.type === 'string')) newmodTargets.set(list[i + 1].value.replace(/@$/, ''), String(m.value).toLowerCase());
      }
      if (isIdentTok(t) && !firstSeen.has(t.value)) firstSeen.set(t.value, firstSeen.size);
      if (isIdentTok(t) && t.value === 'sdim' && isIdentTok(list[i + 1] ?? {}) && isOpTok(list[i + 2] ?? {}, ',') && (list[i + 3] ?? {}).type === 'int') {
        sdimCaps.set(list[i + 1].value, list[i + 3].value);
        if (isOpTok(list[i + 4] ?? {}, ',') && (list[i + 5] ?? {}).type === 'int' && !isOpTok(list[i + 6] ?? {}, ',')) sdimCounts.set(list[i + 1].value, list[i + 5].value);
      }
      if (isIdentTok(t) && ['dim', 'dim16', 'ddim', 'sdim', 'ldim', 'newlab'].includes(t.value) && isIdentTok(list[i + 1] ?? {})) {
        userDims.add(list[i + 1].value);
        if (t.value !== 'sdim' && isOpTok(list[i + 2] ?? {}, ',') && (list[i + 3] ?? {}).type === 'int' && !isOpTok(list[i + 4] ?? {}, ',')) userDimSizes.set(list[i + 1].value, list[i + 3].value);
      }
      if (t.type === 'nl') { atStart = true; continue; }
      if (atStart && t.type === 'hash' && list[i + 1] && isIdentTok(list[i + 1]) && (list[i + 1].value === 'modfunc' || list[i + 1].value === 'modcfunc')) {
        let end = i + 1;
        while (end < list.length && list[end].type !== 'nl' && list[end].type !== 'eof') end++;
        const line = list.slice(i + 1, end);
        if (line[1] && isIdentTok(line[1])) declare(moduleFunctionLine(line, line[1], line.slice(2), line[0]), t, line[0].value === 'modcfunc');
      }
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

  // #modfunc / #modcfunc / #modinit / #modterm: a function whose first parameter is the instance (an int handle); inside it a
  // member name means that member of the instance, and 'thismod' is the instance.
  function moduleDefinition(kind, line, hash) {
    if (!module) fail(`#${kind} is only used inside a #module.`, hash);
    const info = modules.get(module);
    let nameToken;
    if (kind === 'modinit') { nameToken = { ...hash, type: 'ident', value: `__modinit_${module}`, text: `__modinit_${module}` }; info.init = true; }
    else if (kind === 'modterm') {
      if (line.length > 1) fail('#modterm takes no parameters.', line[1]);
      nameToken = { ...hash, type: 'ident', value: `__modterm_${module}`, text: `__modterm_${module}` }; info.term = true;
    } else {
      nameToken = line[1];
      if (!nameToken || !isIdentTok(nameToken)) fail(`#${kind} needs a function name.`, hash);
    }
    const rest = kind === 'modinit' ? line.slice(1) : line.slice(kind === 'modterm' ? 1 : 2);
    const isC = kind === 'modcfunc';
    const synthetic = moduleFunctionLine(line, nameToken, rest, hash);
    const declaredAlready = declared.get(nameToken.value);
    const fn = declaredAlready ?? declare(synthetic, hash, isC);
    fn.names.set('thismod', fn.names.get('__this'));
    renames = fn.names;
    push({ type: 'op', value: '*', line: hash.line, column: hash.column, offset: hash.offset, end: hash.offset + 1 });
    push({ type: 'ident', value: fn.label, text: fn.label, line: hash.line, column: hash.column + 1, offset: hash.offset + 1, end: hash.offset + 1 + fn.label.length });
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
    const members = new Set();
    for (let k = 2; k < line.length; k++) {
      const m = line[k];
      if (!isIdentTok(m) || (k > 2 && !isOpTok(line[k - 1], ','))) fail("A module's variables are plain names: #module name member1, member2 (no types).", m);
      members.add(m.value);
      if (line[k + 1]) { if (!isOpTok(line[k + 1], ',')) fail("A module's variables are plain names: #module name member1, member2 (no types).", line[k + 1]); k++; }
    }
    if (moduleNames.has(name)) fail(`Module '${name}' is defined twice.`, nameToken ?? hash);
    moduleNames.add(name);
    modules.set(name, { members, pool: defaultPool, init: false, term: false, token: nameToken ?? hash });
    // The module's own routines are declared now, so a function inside the module can already use delmod (see generateModule).
    const declarations = tokenize([`#deffunc __moddecl_${name}`, `#defcfunc __modnew_${name} local i`, `#deffunc __moddel_${name} int h`].join('\n') + '\n');
    declarations.pop();
    prescan(declarations);
    moduleCount++;
    module = name;
    renames = null;
    emitLabel(hash, `__module_end_${moduleCount}`, true);
  }
  function closeModule(at) {
    if (module) generateModule(module);
    module = null;
    renames = null;
    emitLabel(at, `__module_end_${moduleCount}`, false);
  }

  // A name after '*' that starts a statement or follows goto, gosub, a comma or a colon is a label, not a parameter
  // (x*x is a multiplication).
  const isLabelName = (statement, at) => at > 0 && isOpTok(statement[at - 1], '*') && statement[at - 1].end === statement[at].offset
    && (at === 1 || statement[at - 2].type === 'colon' || isOpTok(statement[at - 2], ',') || (isIdentTok(statement[at - 2]) && (statement[at - 2].value === 'goto' || statement[at - 2].value === 'gosub')));

  // Inside a module function a member name is that member of the instance: x becomes x@module(instance).
  function rewriteMembers(statement) {
    const info = module && modules.get(module);
    if (!info || !renames || !renames.has('__this') || !info.members.size) return statement;
    const thisName = renames.get('__this');
    const result = [];
    statement.forEach((x, at) => {
      if (!isIdentTok(x) || !info.members.has(x.value) || isLabelName(statement, at)) { result.push(x); return; }
      if (isOpTok(statement[at + 1] ?? {}, '(')) fail(`'${x.text ?? x.value}' is a module variable; module variables that are arrays are not supported yet.`, x);
      const pos = { line: x.line, column: x.column, offset: x.offset, end: x.end };
      const qualified = `${x.value}@${module}`;
      result.push({ ...x, value: qualified, text: qualified }, { type: 'op', value: '(', ...pos }, { type: 'ident', value: thisName, text: thisName, ...pos }, { type: 'op', value: ')', ...pos });
    });
    return result;
  }

  // Tokens for a piece of generated source, placed at 'site' so errors point at the statement that caused them.
  const piece = (text, site) => tokenize(text).filter(x => x.type !== 'eof' && x.type !== 'nl').map(x => ({ ...x, line: site.line, column: site.column, offset: site.offset, end: site.end }));
  const joinWith = (lists, separator) => lists.flatMap((list, k) => (k ? [separator, ...list] : list));

  // Is the word before this token a command, not a variable being assigned to or indexed?
  const commandForm = next => !next || !(next.type === 'op' && /^(\(|=|\+\+|--|[-+*\/\\&|^]=|<<=|>>=)$/.test(next.value));

  // newmod var, module, args... and delmod var become calls to the module's generated routines (see generateModule).
  function rewriteModuleStatements(statement) {
    const heads = ['newmod', 'delmod', ...['exgoto', 'logmes', 'logmesv', 'logmesva', 'assert', 'varprop', 'getdatestr', 'gettimestr', 'mmvol', 'mmpan', 'mmstat'].filter(n => !declared.has(n)), ...libraryUsed.filter(name => name !== 'pcopy' && name !== 'strtrim' && name !== 'getpath' && name !== 'notes' && name !== 'ease' && name !== 'shapes' && name !== 'emes').map(name => name), ...(libraryUsed.includes('emes') ? ['emes', 'textmode', 'text'] : []), ...(libraryUsed.includes('grotate') || libraryUsed.includes('pcopy') ? ['gmode'] : []), ...(libraryUsed.includes('pcopy') ? ['gcopy', 'gzoom'] : []), ...(libraryUsed.includes('ease') ? ['setease'] : []), ...(libraryUsed.includes('shapes') ? ['grect', 'gsquare'] : []), ...(libraryUsed.includes('arrayfiles') ? ['arraysave', 'arrayload'] : []), ...(libraryUsed.includes('notes') ? noteStatements : [])];
    if (!statement.some(x => isIdentTok(x) && heads.includes(x.value))) return statement;
    const pieces = [[]];
    const colons = [];
    let depth = 0;
    for (const x of statement) {
      if (isOpTok(x, '(')) depth++;
      if (isOpTok(x, ')')) depth--;
      if (x.type === 'colon' && depth === 0) { pieces.push([]); colons.push(x); continue; }
      pieces.at(-1).push(x);
    }
    const result = [];
    pieces.forEach((tokens, k) => {
      if (k) result.push(colons[k - 1]);
      let lead = 0;
      while (isOpTok(tokens[lead] ?? {}, '{')) lead++;
      let head = tokens[lead];
      if (head && ['emes', 'textmode', 'text'].includes(head.value) && !commandForm(tokens[lead + 1])) { result.push(...tokens); return; }
      if (!head || !isIdentTok(head) || !heads.includes(head.value)) {
        // a command right after 'if cond {' or '} else {' on the same line
        const at = tokens.findIndex((x, q) => isOpTok(x, '{') && isIdentTok(tokens[q + 1] ?? {}) && heads.includes(tokens[q + 1].value));
        if (at < 0) { result.push(...tokens); return; }
        lead = at + 1;
        head = tokens[lead];
      }
      const rewritten = head.value === 'newmod' ? newModule(tokens.slice(lead), head) : head.value === 'delmod' ? deleteModule(tokens.slice(lead), head) : libraryStatement(head.value, tokens.slice(lead), head);
      result.push(...tokens.slice(0, lead), ...rewritten);
    });
    return result;
  }

  // strrep, getstr and split are commands in HSP that write their results into variables. Here each becomes assignments from
  // the routines of hsp-strlib.js, plus a call that sets stat the way HSP does.
  // A routine written while the program is being read: declared now so the call that needs it can be expanded, defined at the end.
  function lateDeclare(text) {
    const stub = tokenize(text);
    stub.pop();
    prescan(stub);
  }

  function libraryStatement(name, tokens, site) {
    const { args } = takeArgs(tokens, 1, false);
    const colon = { ...site, type: 'colon', value: ':', text: ':' };
    const comma = { ...site, type: 'op', value: ',', text: ',' };
    const paren = (value) => ({ ...site, type: 'op', value, text: value });
    const equals = { ...site, type: 'op', value: '=', text: '=' };
    const group = (...lists) => [paren('('), ...joinWith(lists, comma), paren(')')];
    const need = (count, usage) => { if (args.length < count || args.slice(0, count).some(a => !a.length)) fail(`${name} needs ${usage}.`, site); };
    if (name === 'logmes' || name === 'logmesv' || name === 'logmesva' || name === 'assert' || name === 'varprop') return piece('stat = stat', site);   // debug output and debug-only checks: nothing on a CoCo
    if (name === 'emes') {
      need(1, 'a text: emes "hello"');
      if (args.length > 1) fail('emes takes one text.', site);
      return [...piece('__emes', site), ...args[0]];
    }
    if (name === 'textmode') {
      if (args.length > 2) fail('textmode takes a mode (0 plain, 1 shadow, 2 outline) and an adjustment.', site);
      return [...piece('__textmode', site), ...joinWith([args[0]?.length ? args[0] : piece('0', site), args[1]?.length ? args[1] : piece('0', site)], comma)];
    }
    if (name === 'text') {
      if (args.length > 1) fail('text takes the wait in milliseconds for each character.', site);
      return [...piece('__textwait', site), ...(args[0]?.length ? args[0] : piece('0', site))];
    }
    if (name === 'mmvol' || name === 'mmpan') {
      // The only music here is MIDI, and HSP cannot set the volume or pan of MIDI either: accepted, nothing happens.
      need(1, `a media id: ${name} 0, 0`);
      if (args.length > 2) fail(`${name} takes a media id and a value.`, site);
      return piece('stat = stat', site);
    }
    if (name === 'mmstat') {
      // Mode 0 the mmload mode, 1 volume and 2 pan (0, the defaults, as nothing changes them), 3 playback rate (0, the original).
      need(1, 'a variable: mmstat v, id, mode');
      if (args.length > 3) fail('mmstat takes a variable, a media id and a mode.', site);
      const constant = (list, fallback) => (!list?.length ? fallback : list.length === 1 && list[0].type === 'int' ? list[0].value : null);
      const id = constant(args[1], 0), mode = constant(args[2], 0);
      if (mode === 16) fail("'mmstat' mode 16 (is it playing) is not supported: the CoCo player does not report it.", site);
      if (id === null || ![0, 1, 2, 3].includes(mode)) fail("'mmstat' needs a constant media id and a mode of 0, 1, 2 or 3.", site);
      let value = 0;
      if (mode === 0) value = loadModes.get(id) ?? 0;
      return [...args[0], equals, ...piece(String(value), site)];
    }
    if (name === 'getdatestr' || name === 'gettimestr') {
      // A CoCo has no clock (RS-DOS reads none): the date is 0000/00/00 and the time 00:00:00, in HSP's formats.
      if (args.length !== 1 || !args[0].length) fail(`${name} takes one variable: ${name} s.`, site);
      return [...args[0], ...piece(name === 'getdatestr' ? '= "0000/00/00"' : '= "00:00:00"', site)];
    }
    if (name === 'exgoto') {
      // exgoto var,flag,value,*label: jump when var >= value (flag >= 0) or var <= value (flag < 0).
      need(4, 'a variable, a flag, a value and a label: exgoto i,1,10,*done');
      if (args.length > 4) fail('exgoto takes a variable, a flag, a value and a label.', site);
      const [v, f, c, l] = args;
      return [...piece('if (', site), ...f, ...piece(') >= 0 { if (', site), ...v, ...piece(') >= (', site), ...c, ...piece(') { goto ', site), ...l, ...piece(' } } else { if (', site), ...v, ...piece(') <= (', site), ...c, ...piece(') { goto ', site), ...l, ...piece(' } }', site)];
    }
    if (name === 'gmode') {
      // gmode mode[,w,h]: the ordinary gmode, plus the mode and the copy size kept where the library routines (grotate, and gcopy and gzoom
      // off the map screen) can read them.
      if (args.length < 1 || args.length > 3 || !args[0].length) fail('gmode takes a mode and an optional copy size.', site);
      const size = args.length === 3 ? [colon, ...piece('__gmw = (', site), ...args[1], ...piece(') : __gmh = (', site), ...args[2], ...piece(')', site)] : [];
      return [...piece('gmode ', site), ...args[0], ...size, colon, ...piece('__gmm = (', site), ...args[0], ...piece(')', site)];
    }
    if (name === 'gcopy') {
      need(5, 'a picture and an area: gcopy id,x,y,width,height');
      if (args.length > 5) fail('gcopy takes the picture id, the source x and y and the size.', site);
      return [...piece('__gcopy', site), ...joinWith(args, comma)];
    }
    if (name === 'gzoom') {
      need(7, 'a size, a picture and an area: gzoom dw,dh,id,sx,sy,sw,sh');
      if (args.length > 8) fail('gzoom takes the size, the picture, the area and an optional mode.', site);
      return [...piece('__gzoom', site), ...joinWith(args.slice(0, 7), comma)];
    }
    if (name === 'grotate') {
      // grotate id,sx,sy,angle[,dw,dh]
      need(4, 'a picture, a source corner and an angle: grotate 1,0,0,0.5');
      if (args.length > 6) fail('grotate takes the picture id, the source x and y, the angle and an optional size.', site);
      return [...piece('__grotate', site), ...joinWith(args, comma)];
    }
    if (name === 'gradf') {
      // gradf x,y,w,h,mode,color1,color2: all seven are needed (HSP's defaults for the colors are the drawing color, which a CoCo program cannot read back).
      need(7, 'a position, a size, a mode and two color codes: gradf x,y,w,h,mode,$rrggbb,$rrggbb');
      if (args.length > 7) fail('gradf takes x, y, width, height, mode and two colors.', site);
      return [...piece('__gradf', site), ...joinWith(args, comma)];
    }
    if (name === 'grect') {
      need(5, 'a center, an angle and a size: grect x,y,angle,width,height');
      if (args.length > 5) fail('grect takes x, y, angle, width and height.', site);
      return [...piece('__grect', site), ...joinWith(args, comma)];
    }
    if (name === 'gsquare') {
      // gsquare -n,xs,ys: fill with palette entry n-1 (HSP: -1 to -256 are palette codes). Copying a picture and gradients are not supported.
      need(3, 'a fill code and two arrays: gsquare -1,xs,ys');
      const id = args[0];
      const negative = id.length === 2 && isOpTok(id[0], '-') && id[1].type === 'int';
      if (!negative || id[1].value < 1 || id[1].value > 256) fail("gsquare here only fills: it needs a constant code from -1 to -256 (palette entry n-1). Copying a picture (a window id) and gradient fills (gsquare_grad) are not supported.", id[0] ?? site);
      if (args.length > 3 && args[3].length) fail('gsquare with a fill code takes only the two destination arrays.', site);
      const name2 = list => (list.length === 1 && isIdentTok(list[0]) ? list[0] : null);
      const xs = name2(args[1]), ys = name2(args[2]);
      if (!xs || !ys) fail('gsquare needs the names of two arrays holding the four corners: gsquare -1,xs,ys.', site);
      const element = (arr, k) => [{ ...arr }, paren('('), { ...site, type: 'int', value: k, text: String(k) }, paren(')')];
      const coords = [];
      for (const arr of [xs, ys]) for (let k = 0; k < 4; k++) coords.push(element(arr, k));
      return [...piece('__gsquare', site), ...joinWith([id, ...coords], comma)];
    }
    if (name === 'setease') {
      need(2, 'a low value, a high value and a type: setease 100,200,ease_cubic_inout');
      if (args.length > 3) fail('setease takes a low value, a high value and a type.', site);
      return [...piece('__setease', site), ...joinWith(args.filter(a => a.length), comma)];
    }
    if (noteStatements.includes(name)) {
      if (name === 'notesel') {
        need(1, 'a string variable: notesel buf');
        if (args.length > 1 || args[0].length !== 1 || !isIdentTok(args[0][0])) fail('notesel needs the name of a string variable: notesel buf.', site);
        const written = args[0][0].value;
        const qualified = written.includes('@') || !module ? written : `${written}@${module}`;
        if (!noteBuffers.has(qualified)) noteBuffers.set(qualified, { id: noteBuffers.size + 1, cap: sdimCaps.get(written.replace(/@.*$/, '')) ?? 64, token: args[0][0] });
        return piece(`__nsel = ${noteBuffers.get(qualified).id}`, site);
      }
      if (name === 'noteunsel') return piece('__nsel = 0', site);
      if (name === 'noteload' || name === 'notesave') {
        need(1, `a file name: ${name} "notes.txt"`);
        if (args.length > (name === 'noteload' ? 2 : 1)) fail(name === 'noteload' ? 'noteload takes a file name and an optional size limit.' : 'notesave takes a file name.', site);
        const loadArgs = name === 'noteload' ? [args[0], args[1]?.length ? args[1] : piece('-1', site)] : [args[0]];
        return [...piece(name === 'noteload' ? '__note_loadfile' : '__note_savefile', site), ...joinWith(loadArgs, comma)];
      }
      // sortnote, note2array and array2note use the note buffer as work space (the selected note is reloaded before each use).
      if (name === 'sortnote') {
        need(1, 'a text variable: sortnote text[, 1]');
        if (args.length > 2 || args[0].length !== 1 || !isIdentTok(args[0][0])) fail('sortnote takes a text variable and 0 (ascending) or 1 (descending).', site);
        noteTextSize = Math.max(noteTextSize, sdimCaps.get(args[0][0].value) ?? 64);
        return [...piece('__note =', site), ...args[0], colon, ...piece('__sortnote', site), ...(args[1]?.length ? args[1] : piece('0', site)), colon, ...args[0], equals, ...piece('__note', site)];
      }
      if (name === 'note2array' || name === 'array2note') {
        const split = name === 'note2array';
        const form = split ? 'note2array names, text' : 'array2note text, names';
        need(2, `a text array and a text variable: ${form}`);
        if (args.length > 2) fail(`${name} takes two names: ${form}.`, site);
        const [arrayArg, textArg] = split ? [args[0], args[1]] : [args[1], args[0]];
        const array = arrayArg.length === 1 && isIdentTok(arrayArg[0]) ? arrayArg[0].value : null;
        const n = sdimCounts.get(array), cap = sdimCaps.get(array);
        if (!n || !cap) fail(`${name}: the array must be a one-dimensional text array made with sdim names, size, N (constants) before it is used here.`, arrayArg[0] ?? site);
        if (n * cap > 2000) fail(`${name}: '${array}' holds ${n} x ${cap} = ${n * cap} characters; the note buffer takes 2000. Use fewer or shorter elements.`, arrayArg[0]);
        if (!split && (textArg.length !== 1 || !isIdentTok(textArg[0]))) fail('array2note puts the text in a variable: array2note text, names.', textArg[0] ?? site);
        noteTextSize = Math.max(noteTextSize, n * cap + 1, textArg.length === 1 ? sdimCaps.get(textArg[0].value) ?? 64 : 64);
        const kind = split ? 'split' : 'join';
        const entry = noteArrays.get(array) ?? { n, split: false, join: false };
        if (!entry[kind]) { entry[kind] = true; noteArrays.set(array, entry); lateDeclare(`${noteArrayHeader(array, kind)}\n`); }
        return split ? [...piece('__note =', site), ...textArg, colon, ...piece(`__n2a_${array}`, site)]
          : [...piece(`__a2n_${array}`, site), colon, ...textArg, equals, ...piece('__note', site)];
      }
      const load = [...piece('__note_load', site), colon];
      const store = [colon, ...piece('__note_store', site)];
      if (name === 'noteadd') {
        need(1, 'a text: noteadd "text"[, line[, 1]]');
        if (args.length > 3) fail('noteadd takes a text, a line number and a mode.', site);
        return [...load, ...piece('__noteadd', site), ...joinWith([args[0], args[1]?.length ? args[1] : piece('-1', site), args[2]?.length ? args[2] : piece('0', site)], comma), ...store];
      }
      if (name === 'notedel') {
        need(1, 'a line number: notedel 3');
        if (args.length > 1) fail('notedel takes one line number.', site);
        return [...load, ...piece('__notedel', site), ...args[0], ...store];
      }
      need(2, 'a variable and a line number: noteget text, 2');
      if (args.length > 2) fail('noteget takes a variable and a line number.', site);
      return [...args[0], equals, ...piece('__noteget', site), ...group(args[1])];
    }
    if (name === 'arraysave' || name === 'arrayload') {
      need(2, `a file name and a text array: ${name} "scores.txt", names`);
      if (args.length > 2) fail(`${name} takes a file name and a text array.`, site);
      if (args[1].length !== 1 || !isIdentTok(args[1][0])) fail(`${name} needs the name of a text array: ${name} "scores.txt", names.`, site);
      const array = args[1][0].value;
      const n = sdimCounts.get(array), cap = sdimCaps.get(array);
      if (!n || !cap) fail(`${name}: '${array}' must be a one-dimensional text array made with sdim ${array}, size, N (constants) before it is used here.`, args[1][0]);
      if (n * cap > 2000) fail(`${name}: '${array}' holds ${n} x ${cap} = ${n * cap} characters; the file buffer takes 2000. Use fewer or shorter elements.`, args[1][0]);
      const kind = name === 'arraysave' ? 'save' : 'load';
      const entry = arrayFiles.get(array) ?? { n, cap, save: false, load: false };
      if (!entry[kind]) { entry[kind] = true; arrayFiles.set(array, entry); lateDeclare(`${arrayHeader(array, kind)}\n`); }
      return [...piece(`__a${kind}_${array}`, site), ...args[0]];
    }
    if (name === 'bcopy') {
      need(2, 'two file names: bcopy "a.dat","b.dat"');
      if (args.length > 2) fail('bcopy takes a source and a destination file name.', site);
      return [...piece('__bcopy', site), ...joinWith([args[0], args[1]], comma)];
    }
    if (name === 'sortval' || name === 'sortstr') {
      need(1, `an array: ${name} scores, or ${name} scores, 1 for largest first`);
      if (args.length > 2) fail(`${name} takes an array and 0 (ascending) or 1 (descending).`, site);
      if (args[0].length !== 1 || !isIdentTok(args[0][0])) fail(`${name} needs the name of an array: ${name} scores, 0.`, site);
      const array = args[0][0].value;
      const kind = name === 'sortval' ? 'val' : 'str';
      const n = kind === 'val' ? userDimSizes.get(array) : sdimCounts.get(array);
      if (!n) fail(`${name}: '${array}' must be a one-dimensional array made with ${kind === 'val' ? 'dim array, N' : 'sdim array, size, N'} (a constant N) before it is sorted.`, args[0][0]);
      if (sortArrays.has(array)) { if (sortArrays.get(array).kind !== kind) fail(`${array} cannot be sorted by both sortval and sortstr.`, site); }
      else {
        sortArrays.set(array, { kind, n });
        lateDeclare(`${sortHeader(array)}\n`);
      }
      return [...piece(`__sort_${array}`, site), ...(args[1]?.length ? args[1] : piece('0', site))];
    }
    if (name === 'sortget') {
      need(2, 'a variable and a position: sortget index, 0');
      if (args.length > 2) fail('sortget takes a variable and a position.', site);
      return [...args[0], equals, ...piece('__sortget', site), ...group(args[1])];
    }
    if (name === 'strrep') {
      need(3, 'a variable, the text to find and the text to put in its place: strrep var, "find", "replace"');
      if (args.length > 3) fail('strrep takes three values.', site);
      return [...args[0], equals, ...piece('__strrep', site), ...group(args[0], args[1], args[2]), colon, ...piece('__strrep_stat', site)];
    }
    if (name === 'getstr') {
      need(3, 'a variable, a text and a position: getstr var, text, index[, delimiter]');
      if (args.length > 4) fail('getstr takes up to four values.', site);
      return [...args[0], equals, ...piece('__getstr', site), ...group(args[1], args[2], args[3]?.length ? args[3] : piece('0', site)), colon,
        ...piece('strsize = __gsize', site), colon, ...piece('__getstr_stat', site)];
    }
    need(3, 'a text, a delimiter and at least one variable: split text, ",", a, b');
    const result = [...piece('__sp_s', site), equals, ...args[0], colon, ...piece('__sp_d', site), equals, ...args[1], colon];
    // 'split text, ",", r' with a string array fills its elements, one for each part (those with no part are left alone).
    const into = args.length === 3 && args[2].length === 1 && isIdentTok(args[2][0]) ? args[2][0].value : null;
    if (into && sdimCounts.has(into)) {
      return [...result, ...piece(`__splitcount __sp_s, __sp_d : repeat ${sdimCounts.get(into)} : if stat > cnt {`, site), ...args[2],
        ...piece('(cnt) = __splitn(__sp_s, __sp_d, cnt) } : loop', site)];
    }
    args.slice(2).forEach((target, k) => {
      if (!target.length) fail('split: a variable is missing.', site);
      result.push(...target, equals, ...piece('__splitn(__sp_s, __sp_d,', site), ...piece(String(k), site), paren(')'), colon);
    });
    return [...result, ...piece('__splitcount __sp_s, __sp_d', site)];
  }

  function newModule(tokens, site) {
    const { args } = takeArgs(tokens, 1, false);
    if (args.length < 2 || !args[0].length || !args[1].length) fail('newmod needs a variable and a module: newmod var, module[, arguments].', site);
    const [target, named, ...extra] = args;
    const nameToken = named[0];
    const modName = String(nameToken.value).toLowerCase();
    const info = modules.get(modName);
    if (!info) fail(`newmod: module '${modName}' is not defined (a module comes before the code that makes its instances).`, nameToken);
    if (extra.length && !info.init) fail(`Module '${modName}' has no #modinit, so newmod takes no arguments.`, site);
    const handle = piece(`__mh = __modnew_${modName}()`, site);
    const init = info.init ? [{ ...site, type: 'colon', value: ':', text: ':' }, ...piece(`__modinit_${modName} __mh`, site), ...(extra.length ? [{ ...site, type: 'op', value: ',', text: ',' }, ...joinWith(extra, { ...site, type: 'op', value: ',', text: ',' })] : [])] : [];
    const colon = { ...site, type: 'colon', value: ':', text: ':' };
    if (target.length === 1 && isIdentTok(target[0])) {
      const written = target[0].value;
      const plain = written.replace(/@$/, '');
      // name@ is the program's own variable (from inside a module); a bare name in a module is the module's.
      const qualified = written.endsWith('@') ? plain : written.includes('@') ? written : module ? `${written}@${module}` : written;
      if (!userDims.has(plain)) implicitDims.set(qualified, { pool: info.pool, name: qualified });
      if (!endList.has(qualified)) endList.set(qualified, { module: modName, size: userDims.has(plain) ? (userDimSizes.get(plain) ?? 1) : info.pool, order: firstSeen.get(plain) ?? 0 });
      return [...handle, colon, ...piece('__mk = 0', site), colon, ...piece('while', site), ...target, ...piece('(__mk) != 0', site), colon, ...piece('__mk++', site), colon,
        ...piece('wend', site), colon, ...target, ...piece('(__mk) = __mh', site), ...init];
    }
    return [...handle, colon, ...target, ...piece('= __mh', site), ...init];
  }

  function deleteModule(tokens, site) {
    const { args } = takeArgs(tokens, 1, false);
    if (args.length !== 1 || !args[0].length) fail('delmod needs one module variable: delmod var.', site);
    const [target] = args;
    const info = module && modules.get(module);
    if (target.length === 1 && info && renames?.get('thismod') === target[0].value) return piece(`__moddel_${module} ${target[0].value}`, site);
    if (!isIdentTok(target[0])) fail('delmod needs a module variable: delmod var or delmod var(index).', target[0]);
    const modName = newmodTargets.get(target[0].value);
    if (!modName) fail(`delmod ${target[0].text ?? target[0].value}: no 'newmod ${target[0].text ?? target[0].value}, module' tells which module it holds.`, target[0]);
    if (!modules.has(modName)) fail(`delmod: module '${modName}' is not defined.`, target[0]);
    return [...piece(`__moddel_${modName}`, site), ...target, { ...site, type: 'colon', value: ':', text: ':' }, ...target, ...piece('= 0', site)];
  }

  // The routines every module gets, as HSP source in the module's own scope: __modnew (a free instance, or an error),
  // __moddel (run #modterm, free the instance) and, when the module has #modterm, __modend (end every live instance).
  function generateModule(name) {
    const info = modules.get(name);
    const n = info.pool;
    const alive = `__alive@${name}`;
    const lines = [
      `#deffunc __moddecl_${name}`, `  dim ${alive}, ${n + 1}`, '  return',
      `#defcfunc __modnew_${name} local i`, '  i = 1', `  while i <= ${n}`, `    if ${alive}(i) = 0 : ${alive}(i) = 1 : return i`, '    i++', '  wend', '  __modfull', '  return 0',
      `#deffunc __moddel_${name} int h`, '  if h < 1 : return', `  if h > ${n} : return`, `  if ${alive}(h) = 0 : return`, `  ${alive}(h) = 0`,
      ...(info.term ? [`  __modterm_${name} h`] : []), '  return',
    ];
    const generated = tokenize(lines.join('\n') + '\n');
    generated.pop();
    run(generated, 1, []);
  }

  // Two functions that need no run-time code. dirinfo(n) is an empty string (RS-DOS has no folders). varuse(v) tells whether
  // a module variable holds an instance: its handle is not zero. (Real HSP gives an error for an ordinary variable.)
  function rewriteCalls(statement) {
    for (let at = 0; at < statement.length; at++) {
      const x = statement[at];
      if (!isIdentTok(x) || (x.value !== 'dirinfo' && x.value !== 'varuse') || declared.has(x.value) || !isOpTok(statement[at + 1] ?? {}, '(')) continue;
      let close = at + 2;
      for (let d = 0; close < statement.length; close++) {
        if (isOpTok(statement[close], '(')) d++;
        else if (isOpTok(statement[close], ')') && d-- === 0) break;
      }
      const inner = statement.slice(at + 2, close);
      if (close === statement.length || !inner.length) fail(`${x.value} takes one argument: ${x.value}(${x.value === 'dirinfo' ? 'n' : 'module_variable'}).`, x);
      if (x.value === 'dirinfo') statement.splice(at, close - at + 1, { type: 'string', value: '', text: '""', line: x.line, column: x.column, offset: x.offset, end: statement[close].end });
      else {
        if (!isIdentTok(inner[0]) || !newmodTargets.has(inner[0].value.replace(/@.*$/, ''))) fail(`varuse needs a module variable, one that 'newmod' fills.`, inner[0]);
        statement.splice(at, close - at + 1, ...piece('(', x), ...inner, ...piece('!= 0)', x));
      }
    }
    return statement;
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
        statement = statement.map((x, at) => (isIdentTok(x) && renames.has(x.value) && !isLabelName(statement, at)
          ? { ...x, value: renames.get(x.value), text: renames.get(x.value) } : x));
      }
      statement = rewriteMembers(rewriteModuleStatements(statement));
      const stray = statement.find(x => x.type === 'hash');
      if (stray) fail("'#' must be the first thing on a line.", stray);
      for (const e of rewriteCalls(expand(statement))) push(module && isIdentTok(e) ? { ...e, mod: module } : e);
      i = end - 1;
    }
  }

  // '#var a,b' declares variables. A variable here already has a single type and starts at zero, so '#var' and '#varlabel'
  // add nothing; '#varint', '#varstr' and '#vardouble' give the variable its type at the start of the program.
  function declareVariables(directiveName, line, hash) {
    const list = line.slice(1);
    if (!list.length) fail(`#${directiveName} needs variable names: #${directiveName} a,b.`, hash);
    for (let k = 0; k < list.length; k++) {
      const x = list[k];
      if (k % 2 ? !isOpTok(x, ',') || k === list.length - 1 : !isIdentTok(x)) fail(`#${directiveName} takes variable names separated by commas.`, x);
      if (k % 2) continue;
      const key = module ? `${x.value}@${module}` : x.value;
      if (declaredVariables.has(key)) fail(`Already defined variable '${x.text ?? x.value}'.`, x);
      declaredVariables.add(key);
      const zero = { varint: '0', varstr: '""', vardouble: '0.0' }[directiveName];
      if (zero !== undefined) typedVariables.push(`${x.value} = ${zero}`);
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
    if (name === 'var' || name === 'varint' || name === 'varstr' || name === 'vardouble' || name === 'varlabel') return declareVariables(name, line, hash);
    if (name === 'enum') return enumeration(line, hash);
    if (name === 'include' || name === 'addition') {
      const file = line[1];
      if (!file || file.type !== 'string') fail(`#${name} needs a file name in quotes.`, nameToken);
      if (depth >= 16) fail('#include is nested too deeply.', file);
      if (files.includes(file.value)) fail(`#include "${file.value}" includes itself.`, file);
      let text;
      if (file.value.toLowerCase().replace(/^.*[\\/]/, '') === 'hspmath.as') { text = mathLibrary; mathIncluded = true; }       // the math names, written for 16.16 reals (hsp-math.js)
      else {
        if (!readFile) fail(`#include needs a way to read files (build through tools/hsp.js).`, file);
        try { text = readFile(file.value); } catch (error) {
          // The headers that ship with HSP are not files here. A program's own file of that name still wins (read above).
          const base = file.value.toLowerCase().replace(/^.*[\\/]/, '');
          if (standardHeaders.has(base)) text = '';
          else if (unavailableHeaders.has(base)) fail(`'${file.value}' is not available: ${unavailableHeaders.get(base)}.`, file);
          else fail(`Cannot read '${file.value}': ${error.message}`, file);
        }
      }
      const inner = tokenize(String(text));
      inner.pop();                                        // the included file's end marker
      prescan(inner);
      run(inner, depth + 1, [...files, file.value]);
      return;
    }
    if (name === 'pragma' && line[1] && isIdentTok(line[1]) && line[1].value === 'modpool') {
      const size = line[2];
      if (!size || size.type !== 'int' || size.value < 1 || size.value > 250) fail('#pragma modpool N sets how many instances each following module can have (1 to 250).', size ?? nameToken);
      defaultPool = size.value;
      return;
    }
    if (name === 'modfunc' || name === 'modcfunc' || name === 'modinit' || name === 'modterm') return moduleDefinition(name, line, hash);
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
  // The string commands HSP has built in (strtrim, strrep, getstr, split) are added from hsp-strlib.js when the program uses
  // one and does not define its own. They are ordinary HSP functions, declared now so a call may come before them.
  // Is the screen the 160x200 map screen (screen id,160,...)? Only then do gcopy and gzoom use the fast assembly routines.
  const mapScreen = tokens.some((x, k) => isIdentTok(x) && x.value === 'screen' && (k === 0 || tokens[k - 1].type === 'nl' || tokens[k - 1].type === 'colon')
    && (() => { let d = 0, n = 0, at = -1; for (let q = k + 1; q < tokens.length && tokens[q].type !== 'nl' && tokens[q].type !== 'colon'; q++) { if (isOpTok(tokens[q], ',') && !d) { if (++n === 1) { at = q + 1; break; } } } return at > 0 && tokens[at].type === 'int' && tokens[at].value === 160; })());
  const libraryText = [];
  tokens.forEach((x, k) => {
    // mmload "tune.mid",id,mode
    if (isIdentTok(x) && x.value === 'mmload' && tokens[k + 1]?.type === 'string' && tokens[k + 3]?.type === 'int') loadModes.set(tokens[k + 3].value, tokens[k + 5]?.type === 'int' && isOpTok(tokens[k + 4] ?? {}, ',') ? tokens[k + 5].value : 0);
  });
  const usedAsCommand = word => tokens.some((x, k) => isIdentTok(x) && x.value === word
    && (k === 0 || tokens[k - 1].type === 'nl' || tokens[k - 1].type === 'colon' || isOpTok(tokens[k - 1], '{')) && commandForm(tokens[k + 1]));
  const noteWords = [...noteStatements, 'notemax', 'notesize', 'noteinfo', 'notefind'];
  for (const name of Object.keys(stringLibrary)) {
    const words = name === 'arrayfiles' ? ['arraysave', 'arrayload'] : name === 'notes' ? noteWords : name === 'ease' ? ['setease', 'getease', 'geteasef'] : name === 'shapes' ? ['grect', 'gsquare'] : name === 'gradf' ? ['gradf'] : name === 'grotate' ? ['grotate'] : name === 'pcopy' ? ['gcopy', 'gzoom'] : [name];
    if (name === 'pcopy' && mapScreen) continue;     // the 160x200 map screen has the fast assembly gcopy and gzoom
    if (name === 'emes') {
      // 'text' is a common variable name, so these count only where one is written as a command.
      if (!['emes', 'textmode', 'text'].some(usedAsCommand) || ['__emes', '__textmode', '__textwait'].some(w => declared.has(w))) continue;
      if (usedAsCommand('emes') && !tokens.some(x => isIdentTok(x) && x.value === 'screen')) fail("'emes' needs a graphics screen: use 'screen' first.", tokens.find(x => isIdentTok(x) && x.value === 'emes'));
      libraryUsed.push(name);
      libraryText.push(stringLibrary[name]);
      continue;
    }
    if (!tokens.some(x => isIdentTok(x) && words.includes(x.value)) || words.some(w => declared.has(w)) || declared.has(`__${name}`)) continue;
    libraryUsed.push(name);
    libraryText.push(stringLibrary[name]);
  }
  if (tokens.some(x => isIdentTok(x) && x.value === 'distance2')) libraryText.push(hypotRoutine);
  if (libraryUsed.includes('notes')) {
    // The note variables read like HSP's: notemax and notesize are values, noteinfo and notefind are functions.
    const parenSite = x => ({ line: x.line, column: x.column, offset: x.offset, end: x.end });
    for (let k = 0; k < tokens.length; k++) {
      const x = tokens[k];
      if (!isIdentTok(x)) continue;
      if (x.value === 'notemax' || x.value === 'notesize') {
        const call = [{ ...x, value: `__${x.value}`, text: `__${x.value}` }, { type: 'op', value: '(', text: '(', ...parenSite(x) }, { type: 'op', value: ')', text: ')', ...parenSite(x) }];
        tokens.splice(k, 1, ...call);
        k += 2;
      } else if (x.value === 'noteinfo' || x.value === 'notefind') { x.value = `__${x.value}`; x.text = `__${x.value}`; }
    }
    // __note_load and __note_store are declared now and written at the end, when every notesel variable is known.
    // The file routines come only with noteload or notesave: disk files work in text mode, and the other note commands anywhere.
    const fileUse = tokens.find(x => isIdentTok(x) && (x.value === 'noteload' || x.value === 'notesave'));
    noteFiles = !!fileUse;
    if (fileUse && tokens.some(x => isIdentTok(x) && x.value === 'screen')) fail(`'${fileUse.value}' works in text mode only: a program with a screen cannot reach the disk yet.`, fileUse);
    const stubs = tokenize(`#deffunc __note_load\n#deffunc __note_store\n${noteFiles ? '#deffunc __note_loadfile str __f, int __lim\n#deffunc __note_savefile str __f\n' : ''}`);
    stubs.pop();
    prescan(stubs);
  }
  if (libraryUsed.includes('ease')) for (const x of tokens) if (isIdentTok(x) && (x.value === 'getease' || x.value === 'geteasef')) { x.value = `__${x.value}`; x.text = x.value; }
  for (const word of ['strtrim', 'getpath']) if (libraryUsed.includes(word)) for (const x of tokens) if (isIdentTok(x) && x.value === word) { x.value = `__${word}`; x.text = `__${word}`; }
  const libraryTokens = tokenize(libraryText.join('\n') + '\n');
  libraryTokens.pop();
  prescan(libraryTokens);
  run(tokens, 0, []);
  if (stack.length) fail('#if without #endif.', tokens.at(-1));
  // At the end of the program every instance still alive gets its #modterm, in the order HSP uses: the module variables in
  // order of first appearance, each one's elements in order. (An instance no variable holds any more is not ended.)
  const ending = [...endList].filter(([, e]) => modules.get(e.module)?.term).sort((a, b) => a[1].order - b[1].order);
  if (ending.length || libraryText.length) {
    const site = { line: 0, column: 0, offset: 0, end: 1 };
    const last = out.at(-1)?.type === 'eof' ? out.pop() : null;
    emitLabel(site, '__module_end_all', true);
    if (libraryUsed.includes('notes')) {
      const buffers = [...noteBuffers];
      const lines = ['#deffunc __note_load', ...buffers.map(([name, b]) => `  if __nsel = ${b.id} : __note = ${name}`), '  return',
        '#deffunc __note_store', ...buffers.map(([name, b]) => `  if __nsel = ${b.id} : ${name} = __note`), '  return'];
      // noteload replaces the whole text with the file (at most the size limit, and what the buffer holds); notesave writes the text.
      noteCapacity = Math.min(2048, Math.max(64, noteTextSize, ...buffers.map(([, b]) => b.cap)));
      if (noteFiles) lines.push('#deffunc __note_loadfile str __f, int __lim, local __n', '  exist __f', '  __n = strsize', `  if __n > ${noteCapacity - 1} : __n = ${noteCapacity - 1}`,
        '  if __lim >= 0 : if __lim < __n : __n = __lim', '  __note = ""', '  if __n > 0 : bload __f, __note, __n', '  if __n < 0 : bload __f, __note', '  poke __note, __n, 0', '  __note_store', '  stat = 0', '  return',
        '#deffunc __note_savefile str __f, local __n', '  __note_load', '  __n = strlen(__note)', '  bsave __f, __note, __n', '  return');
      const generated = tokenize(lines.join('\n') + '\n');
      generated.pop();
      run(generated, 1, []);
    }
    if (ending.length) {
      const lines = ['#deffunc __modend_all local i, local h'];
      for (const [name, { module: m, size }] of ending) lines.push('  i = 0', `  while i < ${size}`, `    if ${name}(i) != 0 : h = ${name}(i) : ${name}(i) = 0 : __moddel_${m} h`, '    i++', '  wend');
      lines.push('  return');
      const generated = tokenize(lines.join('\n') + '\n');
      generated.pop();
      run(generated, 1, []);
      moduleEnds.push('__f___modend_all');
    }
    for (const [array, { n, cap, save, load }] of arrayFiles) for (const kind of [save && 'save', load && 'load'].filter(Boolean)) {
      const generated = tokenize(arrayRoutine(array, n, cap, kind));
      generated.pop();
      run(generated, 1, []);
    }
    for (const [array, { n, split, join }] of noteArrays) for (const kind of [split && 'split', join && 'join'].filter(Boolean)) {
      const generated = tokenize(noteArrayRoutine(array, n, kind));
      generated.pop();
      run(generated, 1, []);
    }
    for (const [array, { kind, n }] of sortArrays) {
      const generated = tokenize(sortRoutine(array, n, kind));
      generated.pop();
      run(generated, 1, []);
    }
    run(libraryTokens, 1, []);
    emitLabel(site, '__module_end_all', false);
    if (last) out.push(last);
  }
  out.functions = cfunctions;
  out.procs = procs;
  // The arrays of handles that newmod fills are declared at the very start of the program (they hold zero until then).
  const sortSize = Math.max(1, ...[...sortArrays.values()].map(a => a.n));
  const noteDims = [...(libraryUsed.includes('notes') ? [`sdim __note, ${noteCapacity}`, `sdim __nsort, ${noteCapacity}`, `sdim __nline, ${noteCapacity}`, `sdim __nbest, ${noteCapacity}`, '__nsel = 0'] : []), ...(['sortval', 'sortstr', 'sortget'].some(n => libraryUsed.includes(n)) ? [`dim __sidx, ${sortSize}`] : []), ...(libraryUsed.includes('bcopy') ? ['dim __bcbuf, 576'] : []), ...(arrayFiles.size ? [`sdim __abuf, ${Math.max(...[...arrayFiles.values()].map(a => a.n * a.cap)) + 1}`] : []), ...(libraryUsed.includes('ease') ? ['__ez_start = 0.0', '__ez_diff = 0.0', '__ez_type = 0'] : []), ...(libraryUsed.includes('shapes') ? ['dim __gpx, 4', 'dim __gpy, 4'] : [])];
  if (mathIncluded) {
    for (const x of out) {
      if (isIdentTok(x) && /^DBL_/i.test(x.value)) fail(`'${x.value}' of hspmath.as is not provided: a 16.16 real has no 64-bit double limits.`, x);
    }
  }
  const preludeSite = { line: 0, column: 0, offset: 0, end: 1 };
  const prelude = [...noteDims, ...[...implicitDims.values()].map(({ pool, name }) => `dim ${name}, ${pool}`), ...typedVariables].flatMap(text => piece(text, preludeSite).concat([{ type: 'nl', value: '', ...preludeSite }]));
  out.unshift(...prelude);
  out.modules = { members: new Map([...modules].flatMap(([name, info]) => [...info.members].map(member => [`${member}@${name}`, info.pool + 1]))), ends: moduleEnds };
  return out;
}
