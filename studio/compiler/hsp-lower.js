// Lowers the parsed HSP slice to Core's typed IR. HSP ints are 32-bit signed.
// Each variable has one static type, int or string, fixed by its first use
// (HSP's dynamic retyping is diagnosed). A string on the left of '+' converts
// an int on the right to text (HSP's left operand decides the type; verified).
// Strings are fixed-capacity buffers; see hsp-strings.js.
import { notApplicableMessage } from './hsp-dispositions.js';
import { parseMidi, midiToStream, DEVICES } from './hsp-music.js';
import { constantSizes } from './hsp-constants.js';
import { CompileError } from './hsp-lexer.js';
import { GlobalValue, IRBuilder, IRFunction, IRModule, IRType, Op, constInt } from '../../shared/core/sdk.js';
import { createConsole } from './hsp-native.js';
import { addStringRoutines } from './hsp-strings.js';
import { addZeroRoutine } from './hsp-arrays.js';
import { addFrameRoutines } from './hsp-frames.js';
import { addGraphics, compositeValue, gimeValue, nearestColor, paletteRGB, screenSizes } from './hsp-gime.js';
import { readGif } from '../gfx/gif.js';
import { addInput, keys as inputKeys, matrixKey } from './hsp-input.js';
import { addIntrinsics } from './hsp-intrinsics.js';
import { scopeModules } from './hsp-modules.js';
import { addRealRoutines, realsAssembly } from './hsp-reals.js';
import { inputAssembly } from './hsp-console.js';
import { diskAssembly, DISK_CTX_SIZE } from './hsp-disk.js';

const I32 = IRType.I32;
const I8 = IRType.I8;
const I16 = IRType.I16;
const k8 = value => constInt(I8, value);
const k16 = value => constInt(I16, value);
const k32 = value => constInt(I32, value | 0);
const stringCapacity = 64;
const gosubDepthPlain = 16;
const gosubDepthRecursive = 32;
const arithmetic = { '+': Op.ADD, '-': Op.SUB, '*': Op.MUL, '/': Op.SDIV, '\\': Op.SREM, '&': Op.AND, '|': Op.OR, '^': Op.XOR, '<<': Op.SHL, '>>': Op.ASHR };
const comparisons = { '==': 'eq', '!=': 'ne', '<': 'slt', '<=': 'sle', '>': 'sgt', '>=': 'sge' };

const symbolSafe = name => name.replace(/@/g, '_at_');   // module names (x@mod) in assembler symbols

export function lower(program, { intBits = 32, nocheck = false, exit = 'reset', readAsset = null, terrainPage = null } = {}) {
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
  const narrow = value => (INT === I16 ? value : ir.convert(Op.TRUNC, I16, value));
  // A program that uses 'speed' hands the machine back at the normal speed, however it ends (BASIC and the disk ROM expect it).
  const restoreSpeed = () => { if (usesSpeed) ir.call(IRType.VOID, speedRoutines().slow, []); };
  // The program ends: every module instance still alive gets its #modterm first (as in HSP), then the machine is handed back.
  const finish = () => {
    for (const label of program.modules?.ends ?? []) {
      const site = { line: 0, column: 0, offset: 0, end: 1 };
      statementOf({ type: 'fcall', label: { name: label, token: site }, args: [], token: site });
    }
    restoreSpeed();
    if (graphics) ir.call(IRType.VOID, graphics.hsp_exit, []);
  };

  // #module scopes first: every pass below (gosub analysis, sdim, dim, lowering) then sees the renamed name@module symbols.
  const intrinsics = { rnd: 1, abs: 1, limit: 3 };
  // String and memory functions. strmid, str and strf give strings; the rest give ints.
  const builtins = {
    strlen: 1, instr: 3, strmid: 3, str: 1, int: 1, strf: -1, peek: 2, wpeek: 2, lpeek: 2, varptr: 1, __picget: 3, __picinfo: 3, __gcrect: 6, __gzrow: 4, gettime: 1, __gcolor: 1, __gsetcolor: 1, length: 1, length2: 1, length3: 1, length4: 1, ginfo: 1, vartype: 1, varsize: 1,
    double: 1, sin: 1, cos: 1, tan: 1, atan: -1, sqrt: 1, deg2rad: 1, rad2deg: 1, absf: 1, limitf: 3, powf: -1, expf: -1, logf: -1,
  };
  scopeModules(program, { builtins: new Set([...Object.keys(builtins), ...Object.keys(intrinsics)]) });

  const variables = new Map();
  const labels = new Map();
  const loops = [];            // repeat loops: break, continue and cnt
  const macroLoops = [];       // while, for and do loops: _break and _continue (they do not change cnt)
  const switches = [];         // open switch statements: swbreak
  let switchCount = 0;
  let loopCount = 0;
  let routines = null;
  const fatals = new Map();
  const gosubSites = [];
  let returnBlock = null;
  let labelJump = null;                      // computed goto/gosub: { global (the label's number), block (the shared jump) }
  let errorSlot = null;
  const errorHandler = () => (errorSlot ??= module.addGlobal(new GlobalValue('hsp_errh', { size: 2, linkage: 'internal' })));    // onerror's label number (0 = none)
  const jumpTable = () => (labelJump ??= { global: module.addGlobal(new GlobalValue('hsp_lab', { size: 2, linkage: 'internal' })), block: main.createBlock('label_jump') });
  let stackGlobals = null;
  // 'cnt' is dynamic in HSP: a subroutine sees the innermost loop of its caller.
  // That is not modeled yet, so 'cnt' is refused where a subroutine is being lowered.
  const subroutines = new Set();
  const labelIds = new Map();              // label name -> the number its value has (*name used as a value)
  let computedGosub = false;
  let usesOnerror = false;                 // the program has onerror: a run-time error jumps to its label instead of stopping
  const errorExtras = new Set();           // wparam / lparam / iparam, when the program reads them
  const functions = program.functions ?? new Map();   // #defcfunc functions: called as name(args) inside expressions
  let callCount = 0;
  let usesSpeed = false;
  const scan = value => {
    if (Array.isArray(value)) value.forEach(scan);
    else if (value && typeof value === 'object') {
      if (value.type === 'gosub' || value.type === 'fcall') subroutines.add(value.label.name);
      if (value.type === 'labelref' && !labelIds.has(value.name)) labelIds.set(value.name, labelIds.size + 1);      // label values: 1, 2, 3... (0 is no label)
      if (value.type === 'cgosub') computedGosub = true;
      if (value.type === 'onerror') { usesOnerror = true; if (value.label && !labelIds.has(value.label.name)) labelIds.set(value.label.name, labelIds.size + 1); }
      if (value.type === 'var' && (value.name === 'wparam' || value.name === 'lparam' || value.name === 'iparam')) errorExtras.add(value.name);
      if (value.type === 'call') subroutines.add(functions.get(value.name).label);
      if (value.type === 'speed') usesSpeed = true;
      for (const [key, child] of Object.entries(value)) if (key !== 'token') scan(child);
    }
  };
  scan(program);
  // A label value can be the target of a gosub whose label cannot be seen (gosub lb), so with one in the program every label
  // taken as a value counts as a subroutine ('cnt' inside is refused there, as in any subroutine).
  if (computedGosub) for (const name of labelIds.keys()) subroutines.add(name);
  for (const fn of functions.values()) scan(fn);

  // Recursion: which function can call which. A call from F to G needs F's parameters and locals saved when G can get back
  // into F (G = F, or G calls F, directly or through others).
  const procs = program.procs ?? new Map();       // label -> { label, params, vars }, for #deffunc and #defcfunc

  // The library's own routines (hsp-strlib.js, names starting with two underscores) hand a number back through __retv, not stat: a
  // program's stat (the result of its last bload, noteload, instr-like command ...) must not change because it used notemax.
  let usesLibraryReturn = false;
  const libraryFunction = label => { const is = typeof label === 'string' && label.startsWith('__f___') && !setsStat.has(label); if (is) usesLibraryReturn = true; return is; };
  const setsStat = new Set(['__f___strrep_stat', '__f___getstr_stat', '__f___splitcount']);   // these three exist to set stat, as the HSP commands do
  // A #defcfunc or #deffunc whose 'return' gives text hands it back through the string variable __rets (a number goes to stat).
  // The type is found by reading the function's return statements: text literals, text functions, a + that starts with text, and
  // variables the function itself sets to text or takes as str parameters.
  const textFunctions = new Set();
  {
    const bodies = new Map();       // label -> { returns: [], assigns: [] }
    let current = null;
    const walk = value => {
      if (Array.isArray(value)) { value.forEach(walk); return; }
      if (!value || typeof value !== 'object') return;
      if (value.type === 'label' && typeof value.name === 'string') {
        if (value.name.startsWith('__f_')) { current = value.name; bodies.set(current, { returns: [], assigns: [] }); }
        else if (value.name.startsWith('__module_end')) current = null;
      }
      if (current && value.type === 'return' && value.value) bodies.get(current).returns.push(value.value);
      if (current && value.type === 'assign' && value.op && !value.rest) bodies.get(current).assigns.push(value);
      for (const [key, child] of Object.entries(value)) if (key !== 'token') walk(child);
    };
    walk(program.body);
    const strNames = ['str', 'strmid', 'strf', 'getpath', 'strtrim'];
    for (let pass = 0; pass < 3; pass++) {
      for (const [label, body] of bodies) {
        const proc = (program.procs ?? new Map()).get(label);
        const textVars = new Set((proc?.params ?? []).filter(p => p.str).map(p => p.mangled));
        const looksText = node => {
          switch (node?.type) {
            case 'str': return true;
            case 'var': return textVars.has(node.name);
            case 'index': return strNames.includes(node.name);
            case 'call': return textFunctions.has(functions.get(node.name)?.label);
            case 'binary': return node.op === '+' && looksText(node.left);
            default: return false;
          }
        };
        for (let again = 0; again < 3; again++) for (const a of body.assigns) if (!a.index && looksText(a.value)) textVars.add(a.name);
        if (body.returns.some(looksText)) textFunctions.add(label);
      }
    }
  }

  // A function whose returns give reals (a real literal, a double parameter, a real function, double(), sqrt()...) hands it back
  // through the real variable __retd.
  const realReturners = new Set();
  {
    const bodies = new Map();
    let current = null;
    const walk = value => {
      if (Array.isArray(value)) { value.forEach(walk); return; }
      if (!value || typeof value !== 'object') return;
      if (value.type === 'label' && typeof value.name === 'string') {
        if (value.name.startsWith('__f_')) { current = value.name; bodies.set(current, { returns: [], assigns: [] }); }
        else if (value.name.startsWith('__module_end')) current = null;
      }
      if (current && value.type === 'return' && value.value) bodies.get(current).returns.push(value.value);
      if (current && value.type === 'assign' && value.op === '=' && !value.rest) bodies.get(current).assigns.push(value);
      for (const [key, child] of Object.entries(value)) if (key !== 'token') walk(child);
    };
    walk(program.body);
    const realCalls = new Set(['double', 'sin', 'cos', 'tan', 'atan', 'sqrt', 'absf', 'limitf', 'powf', 'expf', 'logf', 'deg2rad', 'rad2deg']);
    for (let pass = 0; pass < 3; pass++) {
      for (const [label, body] of bodies) {
        const proc = (program.procs ?? new Map()).get(label);
        const realVars = new Set((proc?.params ?? []).filter(p => p.real).map(p => p.mangled));
        const looksReal = node => {
          switch (node?.type) {
            case 'real': return true;
            case 'var': return realVars.has(node.name);
            case 'index': return realCalls.has(node.name);
            case 'call': return realReturners.has(functions.get(node.name)?.label);
            case 'unary': return looksReal(node.value);
            case 'binary': return '+-*/'.includes(node.op) && looksReal(node.left);
            default: return false;
          }
        };
        for (let again = 0; again < 3; again++) for (const a of body.assigns) if (!a.index && looksReal(a.value)) realVars.add(a.name);
        if (body.returns.some(looksReal) && !textFunctions.has(label)) realReturners.add(label);
      }
    }
  }

  const reach = new Map();
  {
    let current = null;
    const edge = to => { if (current) { if (!reach.has(current)) reach.set(current, new Set()); reach.get(current).add(to); } };
    const walk = value => {
      if (Array.isArray(value)) { value.forEach(walk); return; }
      if (!value || typeof value !== 'object') return;
      if (value.type === 'label' && value.name.startsWith('__f_')) current = value.name;
      if (value.type === 'call') edge(functions.get(value.name).label);
      if (value.type === 'fcall') edge(value.label.name);
      for (const [key, child] of Object.entries(value)) if (key !== 'token') walk(child);
    };
    walk(program);
    for (const label of procs.keys()) if (!reach.has(label)) reach.set(label, new Set());
    for (const k of reach.keys()) for (const i of reach.keys()) if (reach.get(i).has(k)) for (const j of reach.get(k)) reach.get(i).add(j);
  }
  const anyRecursion = [...reach].some(([label, to]) => to.has(label));
  const gosubDepth = anyRecursion ? gosubDepthRecursive : gosubDepthPlain;
  let currentFn = null;                           // the function whose body is being lowered
  const fnTemps = new Map();                      // label -> compiler temporaries created in its body (call results, switch values)
  const fnLoops = new Map();                      // label -> repeat counters created in its body
  const frames = new Map();                       // label -> { save, restore, fn pieces }, made when a recursive call needs them

  constantSizes(program);                         // `emax=16 : dim ex,emax` and `screen 0,wx,wy`
  // sdim sizes are constants, so every string buffer can be allocated before lowering.
  const sdimCaps = new Map();
  // String arrays (sdim name,size,n1[,n2...]): n elements of 'size' bytes each, text cut off at size-1 characters.
  const sarrays = new Map();
  function defineStringArray(node) {
    const sizes = node.dims.map(size => {
      if (size.type !== 'int' || size.value < 1 || size.value > 32767) {
        throw new CompileError('String array sizes must be constants from 1 to 32767 (a variable set once to a constant counts); run-time sizes are not supported yet.', size.token ?? node.token);
      }
      return size.value;
    });
    const cap = node.size.value;
    const old = sarrays.get(node.name);
    if (old) {
      if (old.sizes.join() !== sizes.join() || old.cap !== cap) throw new CompileError(`String array '${node.name}' is dimensioned twice with different shapes.`, node.token);
      return;
    }
    const bytes = cap * sizes.reduce((a, b) => a * b, 1);
    if (bytes > 0xfffe) throw new CompileError(`String array '${node.name}' needs ${bytes} bytes; the limit is 65534.`, node.token);
    sarrays.set(node.name, {
      sizes, cap, bytes, str: true,
      global: module.addGlobal(new GlobalValue(`hsp_sarr_${sarrays.size}_${symbolSafe(node.name)}`, { size: bytes, linkage: 'internal' })),
    });
  }
  const findSdims = value => {
    if (Array.isArray(value)) value.forEach(findSdims);
    else if (value && typeof value === 'object') {
      if (value.type === 'sdim') {
        if (value.size.type !== 'int' || value.size.value < 1 || value.size.value > 2048) {
          throw new CompileError("'sdim' sizes must be constants from 1 to 2048; run-time sizes are not supported yet.", value.size.token ?? value.token);
        }
        sdimCaps.set(value.name, Math.max(sdimCaps.get(value.name) ?? 0, value.size.value));
        if (value.dims) defineStringArray(value);
        else if (sarrays.has(value.name)) throw new CompileError(`'${value.name}' is a string array; it cannot also be a plain sdim variable.`, value.token);
      }
      for (const [key, child] of Object.entries(value)) if (key !== 'token') findSdims(child);
    }
  };
  findSdims(program);
  const scratchCapacity = Math.max(stringCapacity, ...sdimCaps.values());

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
        throw new CompileError("Array sizes must be constants from 1 to 32767 (a variable set once to a constant counts); run-time sizes are not supported yet.", size.token);
      }
      return size.value;
    });
    const bits = intBits === 16 ? 16 : node.bits;      // ddim: node.bits is 32
    const elements = sizes.reduce((a, b) => a * b, 1);
    const bytes = elements * (bits / 8);
    if (bytes > 0xfffe) throw new CompileError(`Array '${node.name}' needs ${bytes} bytes; the limit is 65534.`, node.token);
    if (sarrays.has(node.name)) throw new CompileError(`'${node.name}' is a string array; use a different name for a numeric array.`, node.token);
    const old = arrays.get(node.name);
    if (old) {
      if (old.sizes.join() !== sizes.join() || old.bits !== bits) {
        throw new CompileError(`Array '${node.name}' is dimensioned twice with different shapes.`, node.token);
      }
      return;
    }
    if (node.real && intBits !== 32) throw new CompileError('Real numbers need 32-bit ints (not #int16).', node.token);
    if (old && old.real !== !!node.real) throw new CompileError(`Array '${node.name}' is dimensioned twice with different types.`, node.token);
    arrays.set(node.name, {
      sizes, bits, bytes, real: !!node.real,
      global: module.addGlobal(new GlobalValue(`hsp_arr_${arrays.size}_${symbolSafe(node.name)}`, { size: bytes, linkage: 'internal' })),
    });
  }
  findDims(program);
  // A variable that is never dimensioned but gets several values (q = 1,2,3) is an array of that many numbers, as in HSP.
  const implicit = new Map();       // name -> the most values any such statement gives it
  const findImplicit = value => {
    if (Array.isArray(value)) value.forEach(findImplicit);
    else if (value && typeof value === 'object') {
      if (value.type === 'assign' && value.rest && !value.index && !arrays.has(value.name) && !sarrays.has(value.name)
        && ![value.value, ...value.rest].some(v => v.type === 'str') && !sdimCaps.has(value.name)) {
        implicit.set(value.name, { count: Math.max(value.rest.length + 1, implicit.get(value.name)?.count ?? 0), token: value.token });
      }
      for (const [key, child] of Object.entries(value)) if (key !== 'token') findImplicit(child);
    }
  };
  findImplicit(program);
  // Module variables (#module name a,b): each member is an array with one element per instance of the module's pool. A member
  // has the type of the first value assigned to it, as variables do; one never assigned is a number.
  {
    const strParams = new Set();
    for (const proc of (program.procs ?? new Map()).values()) for (const p of proc.params) if (p.str) strParams.add(p.mangled);
    const memberTypes = new Map();
    const strFunctions = new Set(['str', 'strmid', 'strf']);
    const realNames = new Set(['double', 'sin', 'cos', 'tan', 'atan', 'sqrt', 'deg2rad', 'rad2deg', 'absf', 'limitf', 'powf', 'expf', 'logf']);
    const infer = node => {
      switch (node.type) {
        case 'str': return 'str';
        case 'real': return 'dbl';
        case 'var': return strParams.has(node.name) ? 'str' : (memberTypes.get(node.name) ?? 'int');
        case 'index': return memberTypes.get(node.name) ?? (strFunctions.has(node.name) ? 'str' : realNames.has(node.name) ? 'dbl' : 'int');
        case 'unary': return infer(node.value);
        case 'binary': { const left = infer(node.left); return left === 'str' && node.op === '+' ? 'str' : left === 'dbl' && '+-*/'.includes(node.op) ? 'dbl' : 'int'; }   // the left operand decides, as in HSP
        default: return 'int';
      }
    };
    const members = program.modules?.members ?? new Map();
    for (let pass = 0; pass < 2; pass++) {
      const scan = value => {
        if (Array.isArray(value)) value.forEach(scan);
        else if (value && typeof value === 'object') {
          if (value.type === 'assign' && members.has(value.name) && value.op === '=' && !memberTypes.has(value.name)) memberTypes.set(value.name, infer(value.value));
          else if (value.type === 'assign' && members.has(value.name) && !memberTypes.has(value.name) && pass === 1) memberTypes.set(value.name, 'int');
          for (const [key, child] of Object.entries(value)) if (key !== 'token') scan(child);
        }
      };
      scan(program.body);
    }
    for (const [name, size] of members) {
      const type = memberTypes.get(name) ?? 'int';
      const token = program.body?.[0]?.token ?? { line: 0, column: 0, offset: 0, end: 1 };
      const sizeNode = { type: 'int', value: size, token };
      if (type === 'str') defineStringArray({ name, size: { type: 'int', value: stringCapacity, token }, dims: [sizeNode], token });
      else defineArray({ type: 'dim', name, sizes: [sizeNode], bits: 32, real: type === 'dbl', token });
    }
  }
  for (const [name, { count, token }] of implicit) defineArray({ type: 'dim', name, sizes: [{ type: 'int', value: count, token }], bits: 32, token });

  // The first 'screen' fixes the bitmap size for the whole program; graphics code is
  // generated for exactly that size. After a screen, mes draws on it (graphicsMes).
  let graphics = null;
  let graphicsAdded = null;
  let paletteChanged = false;   // palrgb / palette used: ginfo_r/g/b would no longer be the standard colors
  let paletteInfoUsed = false;
  let inputRefs = null;
  let intrinsicRefs = null;
  const realFunctions = new Set(['double', 'sin', 'cos', 'tan', 'atan', 'sqrt', 'deg2rad', 'rad2deg', 'absf', 'limitf', 'powf', 'expf', 'logf']);
  const isBuiltin = node => Object.hasOwn(builtins, node.name) && !arrays.has(node.name) && !sarrays.has(node.name);
  const peekWidths = { peek: 1, wpeek: 2, lpeek: 4 };
  const isIntrinsic = node => Object.hasOwn(intrinsics, node.name) && !arrays.has(node.name) && !sarrays.has(node.name);
  let sprites = () => new Map();
  let assemblyObjects = [];
  let screenNode = null;
  let usesMes = null;
  let readsMesSize = false;    // ginfo(14) or ginfo(15), which make 'mes' record the size it drew
  const spriteNodes = [];
  const pictureNodes = [];
  const musicNodes = [], playNodes = [];
  const sprputIds = new Set();      // sprites drawn with sprput (the others are drawn only by objects)
  const objectNodes = [];
  const tileNodes = [];
  const terrainNodes = [];
  let usesTerrmap = null;
  let usesSfx = null;
  const findScreen = value => {
    if (Array.isArray(value)) value.forEach(findScreen);
    else if (value && typeof value === 'object') {
      if (value.type === 'gfx' && value.name === 'screen') {
        const [id, w, h, v, pg] = value.args;
        const constant = arg => arg && arg.type === 'int';
        if (value.args.length > 5) throw new CompileError("'screen' takes id, width, height, an optional buffer height and an optional page count (2 = double buffered).", value.token);
        if (!constant(w) || !constant(h) || (id && !constant(id)) || (v && !constant(v)) || (pg && !constant(pg))) throw new CompileError("'screen' needs constant id, width, height, buffer height and page count.", value.token);
        if (pg && pg.value !== 1 && pg.value !== 2) throw new CompileError("'screen' page count is 1 or 2.", pg.token ?? value.token);
        if (pg?.value === 2 && w.value === 160 && (h.value !== 200 || !v || v.value < 8 || v.value > 48)) {
          throw new CompileError('A 160-wide double-buffered screen is 160x200 and its buffer height is the tile height of its map, 8 to 48 rows: screen 0,160,200,24,2.', value.token);
        }
        if (pg?.value === 2 && w.value !== 160 && (w.value !== 256 || h.value !== 200 || !v || v.value < 2 || v.value > 24)) {
          throw new CompileError('A double-buffered screen is 256x200 and its buffer height (the terrain period) is 2 to 24 rows: screen 0,256,200,24,2.', value.token);
        }
        if (id.value !== 0) throw new CompileError("Only screen 0 is supported.", value.token);
        if (!screenSizes.some(([sw, sh]) => sw === w.value && sh === h.value)) {
          throw new CompileError(`Screen size ${w.value}x${h.value} is not supported; use 256 or 320 wide by 200 or 225 high, or 160x200 double buffered.`, value.token);
        }
        if (w.value === 160 && pg?.value !== 2) {
          throw new CompileError('The 160x200 screen is double buffered with a tile map: screen 0,160,200,24,2.', value.token);
        }
        if (v && pg?.value !== 2 && (v.value < h.value || (v.value + h.value) * (w.value / 2) > 65536)) {
          const room = Math.floor(65536 / (w.value / 2)) - h.value;
          throw new CompileError(`The scrolling buffer must be at least ${h.value} rows and fit in 64K with the ${h.value}-row screen mirrored: ${w.value}x${h.value} allows ${h.value} to ${room} rows${room < h.value ? ' (none: use a shorter or narrower screen)' : ''}.`, value.token);
        }
        if (screenNode && (screenNode.args[1].value !== w.value || screenNode.args[2].value !== h.value || (screenNode.args[3]?.value ?? 0) !== (v?.value ?? 0) || (screenNode.args[4]?.value ?? 1) !== (pg?.value ?? 1))) {
          throw new CompileError('A program can use one screen size only.', value.token);
        }
        screenNode ??= value;
      }
      if (value.type === 'gfx' && value.name === 'sprload') spriteNodes.push(value);
      if (value.type === 'gfx' && value.name === 'sprput' && value.args[0]?.type === 'int') sprputIds.add(value.args[0].value);
      if (value.type === 'gfx' && value.name === 'objdef') objectNodes.push(value);
      if (value.type === 'gfx' && value.name === 'tileload') tileNodes.push(value);
      if (value.type === 'gfx' && value.name === 'terrain') terrainNodes.push(value);
      if (value.type === 'gfx' && value.name === 'terrmap') usesTerrmap ??= value;
      if (value.type === 'gfx' && value.name === 'sfx') usesSfx ??= value;
      if (value.type === 'gfx' && value.name === 'mmload') musicNodes.push(value);
      if (value.type === 'gfx' && (value.name === 'mmplay' || value.name === 'mmstop')) usesSfx ??= value;
      if (value.type === 'gfx' && value.name === 'mmplay') playNodes.push(value);
      if (value.type === 'gfx' && ['buffer', 'picload', 'gsel', 'gmode', 'gcopy', 'gzoom', 'celload', 'celdiv', 'celput'].includes(value.name)) pictureNodes.push(value);
      if (value.type === 'mes') usesMes ??= value;
      if (value.name === 'ginfo' && (value.args?.[0]?.value === 14 || value.args?.[0]?.value === 15)) readsMesSize = true;
      for (const [key, child] of Object.entries(value)) if (key !== 'token') findScreen(child);
    }
  };
  findScreen(program);
  // HSP always has a window to draw in. A program that draws without a 'screen' command gets one here, 256x200 (the 640x480
  // of the PC does not fit a CoCo), set up before its first statement.
  if (!screenNode) {
    const drawing = new Set(['redraw', 'pos', 'color', 'palcolor', 'hsvcolor', 'rgbcolor', 'pset', 'boxf', 'line', 'circle', 'pget', 'palette', 'palrgb', 'palmode', 'gmode', 'gcopy', 'gzoom', 'gsel', 'buffer', 'picload', 'scroll']);
    let first = null;
    const look = value => {
      if (first || !value || typeof value !== 'object') return;
      if (Array.isArray(value)) { value.forEach(look); return; }
      if (value.type === 'gfx' && drawing.has(value.name)) { first = value; return; }
      for (const [key, child] of Object.entries(value)) if (key !== 'token') look(child);
    };
    look(program.body);
    if (first) {
      const int = value => ({ type: 'int', value, token: first.token });
      const implicit = { type: 'gfx', name: 'screen', args: [int(0), int(256), int(200)], token: first.token };
      program.body.unshift(implicit);
      findScreen(implicit);
    }
  }
  // mmload "tune.mid",id[,mode]: a MIDI file converted at build time (hsp-music.js); mode 1 loops it.
  let music = null;
  for (const node of musicNodes) {
    const [file, id, mode] = node.args;
    if (!file || file.type !== 'str') throw new CompileError("'mmload' needs the file name as a string in quotes.", node.token);
    if (!/\.midi?$/i.test(file.value)) throw new CompileError("'mmload' plays MIDI files (.mid) here; sound files need the sound chip a CoCo 3 does not have.", node.token);
    if (!id || id.type !== 'int' || id.value < 0 || id.value > 15) throw new CompileError("'mmload' needs a constant id from 0 to 15.", node.token);
    if (mode && (mode.type !== 'int' || ![0, 1].includes(mode.value))) throw new CompileError("'mmload' modes are 0 (play once) and 1 (loop).", node.token);
    if (!readAsset) throw new CompileError("'mmload' needs a way to read files (build through tools/hsp.js).", node.token);
    music ??= { tunes: new Map() };
    if (music.tunes.has(id.value)) throw new CompileError(`Music ${id.value} is already loaded.`, node.token);
    try { music.tunes.set(id.value, { ...midiToStream(parseMidi(readAsset(file.value))), loop: mode?.value === 1 }); }
    catch (error) { throw new CompileError(`Cannot read '${file.value}' as MIDI: ${error.message}`, file.token); }
  }
  if (music && !usesSfx) usesSfx = musicNodes[0];
  // mmplay id[,device[,slot]] (CoCo extension): the device is Kit audio's (0 DAC, 1 CoCo PSG, 2 Speech/Sound Cartridge,
  // 3 Orchestra-90, 4 Game Master Cartridge), the slot a Multi-Pak slot 1-4 (0: none). Only the players a program can
  // ask for are linked: a constant device links that one, any other expression all five.
  if (music) {
    music.devices = new Set([0]);
    for (const node of playNodes) {
      const device = node.args[1];
      if (!device) continue;
      if (device.type !== 'int') { for (let d = 0; d < DEVICES.length; d++) music.devices.add(d); continue; }
      if (device.value < 0 || device.value >= DEVICES.length) throw new CompileError(`'mmplay' devices are 0-${DEVICES.length - 1}: ${DEVICES.join(', ')}.`, device.token);
      music.devices.add(device.value);
    }
  }
  if (screenNode) {
    const added = addGraphics(module, { width: screenNode.args[1].value, height: screenNode.args[2].value, virtual: screenNode.args[3]?.value ?? 0, pages: screenNode.args[4]?.value ?? 1, sound: !!usesSfx, music, exit, terrainPage: (screenNode.args[4]?.value ?? 1) === 2 ? terrainPage : null });
    if (usesSfx && (screenNode.args[4]?.value ?? 1) !== 2) throw new CompileError(usesSfx.name !== 'sfx' ? `'${usesSfx.name}' needs a double-buffered screen (screen 0,256,200,24,2): the music's events step once a 'redraw'.` : "'sfx' needs a double-buffered screen (screen 0,256,200,24,2): an effect steps once a 'redraw'.", usesSfx.token);
    graphics = added.refs;
    graphicsAdded = added;
    sprites = () => added.sprites;
    assemblyObjects = added.objects;
    for (const node of spriteNodes) loadSprite(node, added);
    for (const node of tileNodes) loadTile(node, added);
    if (added.paged) loadTerrain(terrainNodes, added, screenNode);
    else if (terrainNodes.length) throw new CompileError("'terrain' needs a double-buffered screen: screen 0,256,200,24,2.", terrainNodes[0].token);
    if (usesTerrmap && !added.paged) throw new CompileError("'terrmap' needs a double-buffered screen with 'terrain' tiles.", usesTerrmap.token);
    for (const node of objectNodes) defineObjects(node, added);
    loadPictures(added);
  }
  if (!screenNode && pictureNodes.length) throw new CompileError(`'${pictureNodes[0].name}' needs a screen (screen 0,160,200,24,2).`, pictureNodes[0].token);
  let inSubroutine = false;
  let nesting = 0;

  const strings = () => (routines ??= addStringRoutines(module));
  let realRoutines = null;
  const reals = () => {
    if (!realRoutines) {
      realRoutines = addRealRoutines(module, strings());
      assemblyObjects.push({ name: 'hsp_ffrac.asm', text: realsAssembly() });
    }
    return realRoutines;
  };
  const kind = name => ({ str: 'a string', int: 'an integer', dbl: 'a real' })[name];

  // A variable's type is fixed by its first use; reading one first makes it an int.
  const declare = (name, type, token = null) => {
    if (arrays.has(name) || sarrays.has(name)) throw new CompileError(`'${name}' is an array; use a different name for a plain variable.`, token);
    if (!variables.has(name)) {
      if (currentFn && /^__(call|switch)\d/.test(name)) { if (!fnTemps.has(currentFn)) fnTemps.set(currentFn, new Set()); fnTemps.get(currentFn).add(name); }
      const capacity = type === 'str' ? (sdimCaps.get(name) ?? stringCapacity) : 0;
      const size = type === 'str' ? capacity : intBytes;
      variables.set(name, {
        type, capacity,
        global: module.addGlobal(new GlobalValue(`hsp_var_${variables.size}_${symbolSafe(name)}`, { size, linkage: 'internal' })),
      });
    }
    return variables.get(name);
  };
  const slot = name => declare(name, 'int').global;
  const bindTarget = (name, type, token) => {
    const variable = declare(name, type, token);
    if (variable.type !== type) {
      throw new CompileError(`Variable '${name}' would change from ${kind(variable.type)} to ${kind(type)}; that is not supported.`, token);
    }
    return variable;
  };

  // Scratch string buffers, handed out like a stack so nested expressions never share one.
  const scratch = [];
  let scratchDepth = 0;
  const acquire = () => {
    if (scratchDepth === scratch.length) {
      scratch.push(module.addGlobal(new GlobalValue(`hsp_scratch_${scratch.length}`, { size: scratchCapacity, linkage: 'internal' })));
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
      case 'labelref': return 'int';
      case 'real':
        if (INT !== I32) bad('Real numbers need 32-bit ints (not #int16).', node);
        return 'dbl';
      case 'var':
        if (sarrays.has(node.name)) return 'str';
        return arrays.has(node.name) ? (arrays.get(node.name).real ? 'dbl' : 'int') : declare(node.name, 'int').type;
      case 'index': {
        if (sarrays.has(node.name)) {
          stringArrayOf(node);
          node.args.forEach(arg => { if (typeOf(arg) !== 'int') bad('Array subscripts must be integers.', arg); });
          return 'str';
        }
        if (isIntrinsic(node)) {
          if (node.args.length !== intrinsics[node.name]) bad(`'${node.name}' takes ${intrinsics[node.name]} argument(s).`, node);
          node.args.forEach(arg => { if (typeOf(arg) === 'str') bad(`'${node.name}' needs numbers.`, arg); });
          return 'int';
        }
        if (isBuiltin(node)) return builtinType(node);
        arrayOf(node);
        node.args.forEach(arg => { if (typeOf(arg) !== 'int') bad('Array subscripts must be integers.', arg); });
        return arrays.get(node.name).real ? 'dbl' : 'int';
      }
      case 'call': return bad(`A call to '${node.name}(...)' cannot be used here (loop conditions and case values are tested again and again); assign the result to a variable first.`, node);
      case 'unary': return typeOf(node.value) === 'str' ? bad('Strings cannot be negated.', node) : typeOf(node.value);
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
        if (left === 'dbl') {
          // HSP: the left operand decides the type; a real on the left keeps the math real.
          if (Object.hasOwn(comparisons, node.op)) return 'int';
          if (!'+-*/\\'.includes(node.op)) bad(`Operator '${node.op}' is not supported on reals.`, node);
          return 'dbl';
        }
        return 'int';
      }
    }
    return bad(`Unsupported expression '${node.type}'.`, node);
  }
  function bad(message, node) { throw new CompileError(message, node.token); }

  // A graphics coordinate is a 32-bit HSP int, but the screen routines take 16 bits. A value outside that range is off the screen
  // either way, so it saturates instead of wrapping back onto the screen (pset 65541,5 draws nothing, not a pixel at x=5).
  // A constant is clamped when the program is built, so the usual pset 10,20 costs nothing extra.
  function coord(arg) {
    if (INT === I16 || typeOf(arg) !== 'int') return narrow(expression(arg));
    if (arg.type === 'int') return k16(Math.max(-32768, Math.min(32767, arg.value)));
    intrinsicRefs ??= addIntrinsics(module, INT);
    return narrow(ir.call(INT, intrinsicRefs.hsp_limit, [expression(arg), imm(-32768), imm(32767)]));
  }

  // rnd(n), abs(x), limit(x,lo,hi): see hsp-intrinsics.js (rnd is not HSP's generator).
  function intrinsic(node) {
    typeOf(node);
    intrinsicRefs ??= addIntrinsics(module, INT);
    const values = node.args.map(arg => expression(arg));
    if (node.name === 'abs') {
      const mask = ir.binary(Op.ASHR, INT, values[0], imm(INT === I16 ? 15 : 31));
      return ir.binary(Op.SUB, INT, ir.binary(Op.XOR, INT, values[0], mask), mask);
    }
    if (node.name === 'rnd') {
      const value = ir.call(I16, intrinsicRefs.hsp_rnd, [INT === I16 ? values[0] : ir.convert(Op.TRUNC, I16, values[0])]);
      return INT === I16 ? value : ir.convert(Op.ZEXT, INT, value);
    }
    return ir.call(INT, intrinsicRefs.hsp_limit, values);
  }

  // vsync / await ms / wait n (n x 10 ms) / randomize [seed]
  function sys(node) {
    const args = node.args;
    args.forEach(arg => { if (typeOf(arg) !== 'int') bad(`'${node.name}' needs a number.`, arg); });
    if (node.name === 'randomize') {
      intrinsicRefs ??= addIntrinsics(module, INT);
      return ir.call(IRType.VOID, intrinsicRefs.hsp_randomize, [args[0] ? narrow(expression(args[0])) : k16(0)]);
    }
    inputRefs ??= addInput(module, { objects: assemblyObjects });
    if (node.name === 'vsync') return ir.call(IRType.VOID, inputRefs.hsp_vsync, []);
    // await ms (or wait n = 10n ms): about one video field per 17 ms, at least one.
    const ms = narrow(expression(node.name === 'wait' ? { type: 'binary', op: '*', left: args[0], right: { type: 'int', value: 10, token: node.token }, token: node.token } : args[0]));
    const fields = ir.binary(Op.SDIV, I16, ir.binary(Op.ADD, I16, ms, k16(8)), k16(17));
    return ir.call(IRType.VOID, inputRefs.hsp_wait, [ir.binary(Op.ADD, I16, fields, k16(0))]);
  }

  function arrayOf(node) {
    const array = arrays.get(node.name);
    if (!array) bad(variables.has(node.name) ? `'${node.name}' is a variable, not an array: declare it with 'dim ${node.name},N' (or 'sdim ${node.name},size,N' for text).` : notApplicableMessage(node.name)?.replace(/^Command/, 'Function') ?? `'${node.name}' is not an array (no 'dim ${node.name},...' or '#defcfunc ${node.name}' found).`, node);
    if (node.args && node.args.length > array.sizes.length) bad(`Array '${node.name}' has ${array.sizes.length} dimension(s), but ${node.args.length} subscripts were given.`, node);
    return array;
  }

  function stringArrayOf(node) {
    const array = sarrays.get(node.name);
    if (node.args && node.args.length > array.sizes.length) bad(`String array '${node.name}' has ${array.sizes.length} dimension(s), but ${node.args.length} subscripts were given.`, node);
    return array;
  }
  const stringElement = node => elementAddress(sarrays.get(node.name), node.args ?? []);
  const isStringElement = node => (node.type === 'var' || node.type === 'index') && sarrays.has(node.name);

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
      } else if (nocheck) {
        const raw = expression(arg);
        value = INT === I16 ? raw : ir.convert(Op.TRUNC, I16, raw);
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
    if (array.str) return ir.binary(Op.ADD, IRType.PTR, array.global, ir.binary(Op.MUL, I16, offset, k16(array.cap)));
    const scaled = array.bits === 32 ? ir.binary(Op.SHL, I16, offset, k16(2)) : ir.binary(Op.SHL, I16, offset, k16(1));
    return ir.binary(Op.ADD, IRType.PTR, array.global, scaled);
  }
  const loadElement = (array, pointer) => (array.bits === intBits
    ? ir.load(INT, pointer)
    : ir.convert(Op.SEXT, INT, ir.load(I16, pointer)));
  const storeElement = (array, value, pointer) => ir.store(array.bits === intBits ? value : ir.convert(Op.TRUNC, I16, value), pointer);

  function expression(node) {
    const type = typeOf(node);
    if (type === 'str') bad('A string cannot be used where an integer is needed.', node);
    if (type === 'dbl') return truncReal(realValue(node));      // a real where an int is needed: cut off the fraction
    switch (node.type) {
      case 'int':
        if (intBits === 16 && (node.value < -32768 || node.value > 65535)) bad('This constant does not fit in a 16-bit int (#int16).', node);
        return imm(node.value);
      case 'labelref': labelOf(node.name, node.token ?? node); return imm(labelIds.get(node.name));
      case 'var':
        if (arrays.has(node.name)) { const array = arrays.get(node.name); return loadElement(array, elementAddress(array, [])); }
        return ir.load(INT, slot(node.name));
      case 'index': {
        if (isIntrinsic(node)) return intrinsic(node);
        if (isBuiltin(node)) return builtinValue(node);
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
        if (typeOf(node.left) === 'dbl') {
          return ir.convert(Op.ZEXT, INT, ir.icmp(comparisons[node.op], realValue(node.left), realOf(node.right)));
        }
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
  const errorCodes = { 'ARRAY OVERFLOW': 7, 'RETURN WITHOUT GOSUB': 10, 'FILE I/O ERROR': 12, 'DIVISION BY ZERO': 19, 'GOSUB STACK OVERFLOW': 29, 'INVALID LABEL': 8, 'MODULE POOL FULL': 26, 'BAD OBJECT': 30 };
  function fatal(message) {
    if (!fatals.has(message)) {
      const origin = ir.block;
      const block = main.createBlock('fatal');
      ir.setBlock(block);
      if (usesOnerror) {
        // onerror: with a handler set, store the HSP error number and jump to it; with none (or after onerror 0) stop as usual.
        const handler = ir.load(I16, errorHandler());
        const caught = main.createBlock('caught');
        const stop = main.createBlock('uncaught');
        ir.condbr(ir.icmp('ne', handler, k16(0)), caught, stop);
        ir.setBlock(caught);
        const code = INT === I16 ? k16(errorCodes[message] ?? 1) : k32(errorCodes[message] ?? 1);
        const token = program.body[0]?.token ?? null;
        ir.store(code, bindTarget('err', 'int', token).global);
        if (errorExtras.has('wparam')) ir.store(code, bindTarget('wparam', 'int', token).global);
        for (const extra of ['lparam', 'iparam']) if (errorExtras.has(extra)) ir.store(INT === I16 ? k16(0) : k32(0), bindTarget(extra, 'int', token).global);
        ir.store(handler, jumpTable().global);
        ir.br(jumpTable().block);
        ir.setBlock(stop);
      }
      if (graphics) ir.call(IRType.VOID, graphics.hsp_fatal, []);     // the ROM is paged out: no printing
      else { out.text(message + '\r'); restoreSpeed(); }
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
    if (typeOf(node) === 'dbl') return [{ real: node }];
    if (node.type === 'str') return [{ text: node.value }];
    if (isStringElement(node)) return [{ element: node }];
    if (node.type === 'var') return [{ variable: node.name }];
    if (node.type === 'index') return [{ call: node }];
    const right = typeOf(node.right) === 'str' ? parts(node.right) : typeOf(node.right) === 'dbl' ? [{ real: node.right }] : [{ value: node.right }];
    return [...parts(node.left), ...right];
  }

  // mes on a graphics screen: the text is built in a scratch buffer and drawn at 'pos' (hsp_gmes, Kit text's font). Only
  // the glyphs the program can show are linked: the characters of its quoted texts, digits and signs for numbers, and
  // the whole font once a string variable or a string function is shown.
  let textCodes = null, gmes = null;
  function graphicsMes(node, nocr) {
    if (!textCodes) { textCodes = new Set(); gmes = graphicsAdded.defineText(textCodes, readsMesSize); }
    const add = text => { for (const ch of text) textCodes.add(ch.charCodeAt(0)); };
    for (const part of parts(node.value)) {
      if (part.text !== undefined) add(part.text);
      else if (part.real !== undefined) add('-.0123456789');
      else if (part.value !== undefined) add('-0123456789');
      else for (let c = 32; c <= 126; c++) textCodes.add(c);
    }
    const buffer = acquire();
    ir.store(k8(0), buffer);
    appendTo(buffer, node.value, scratchCapacity);
    ir.call(IRType.VOID, gmes, [buffer, k16(nocr ? 1 : 0)]);
    release();
  }

  // Appends the text of a string-typed expression to a buffer holding cap bytes.
  function appendTo(buffer, node, cap) {
    for (const part of parts(node)) {
      if (part.text !== undefined) {
        if (part.text.replaceAll('\n', '')) ir.call(IRType.VOID, strings().hsp_sappend, [buffer, out.constant(part.text), k16(cap)]);
      } else if (part.variable !== undefined) {
        ir.call(IRType.VOID, strings().hsp_sappend, [buffer, variables.get(part.variable).global, k16(cap)]);
      } else if (part.element !== undefined) {
        ir.call(IRType.VOID, strings().hsp_sappend, [buffer, stringElement(part.element), k16(cap)]);
      } else if (part.call !== undefined) {
        appendCall(buffer, part.call, cap);
      } else if (part.real !== undefined) {
        ir.call(IRType.VOID, reals().hsp_sfix, [buffer, realOf(part.real), k16(6), k16(1), k16(0), k16(cap)]);
      } else {
        ir.call(IRType.VOID, strings().hsp_sint, [buffer, wide(expression(part.value)), k16(cap)]);
      }
    }
  }

  // The address of a string expression's text; temporary buffers are released by the caller.
  function addressOf(node) {
    if (isStringElement(node)) return { pointer: stringElement(node), temporary: false };
    if (node.type === 'var') return { pointer: variables.get(node.name).global, temporary: false };
    if (node.type === 'str') return { pointer: out.constant(node.value), temporary: false };
    const buffer = acquire();
    appendTo(buffer, node, scratchCapacity);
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

  // A #defcfunc call inside an expression is done BEFORE the statement that uses it: its arguments go into the function's
  // parameter variables, the body is run by gosub, and the result (stat) is copied to a temporary variable that takes the
  // call's place. (A gosub in the middle of an expression would lose the values computed so far.) Calls in a loop condition
  // or a case value would run once instead of every time, so those are refused.
  const containsCall = value => {
    if (Array.isArray(value)) return value.some(containsCall);
    if (!value || typeof value !== 'object') return false;
    if (value.type === 'call') return true;
    return Object.entries(value).some(([key, child]) => key !== 'token' && containsCall(child));
  };
  const statementLists = new Set(['body', 'then', 'else']);
  function hoistCalls(node, skip = []) {
    const visit = value => {
      if (Array.isArray(value)) { value.forEach(visit); return; }
      if (!value || typeof value !== 'object') return;
      for (const [key, child] of Object.entries(value)) {
        if (key === 'token' || (value === node && (statementLists.has(key) || skip.includes(key)))) continue;
        visit(child);
      }
      if (value.type !== 'call') return;
      const fn = functions.get(value.name);
      if (value.args.length > fn.params.length) bad(`'${value.name}' takes ${fn.params.length} argument(s).`, value);
      callFunction(fn, value.args, value.token);
      const temp = `__call${callCount++}`;
      statementOf({ type: 'assign', name: temp, op: '=', value: { type: 'var', name: textFunctions.has(fn.label) ? '__rets' : realReturners.has(fn.label) ? '__retd' : libraryFunction(fn.label) ? '__retv' : 'stat', token: value.token }, token: value.token });
      for (const key of Object.keys(value)) delete value[key];
      Object.assign(value, { type: 'var', name: temp, token: node.token });
    };
    visit(node);
  }

  // The save and restore routines of a function whose calls can come back into it: they copy its parameters, locals and
  // temporaries to the frame stack and back. Their bodies are written at the end, when every variable is known.
  function frameOf(label) {
    if (!frames.has(label)) {
      const make = name => {
        const fn = module.addFunction(new IRFunction(name, { returnType: IRType.VOID, params: [], linkage: 'internal' }));
        return { fn, ref: module.addGlobal(new GlobalValue(name, { isFunction: true, linkage: 'internal' })) };
      };
      frames.set(label, { save: make(`hsp_fsave_${frames.size}`), restore: make(`hsp_frest_${frames.size}`) });
    }
    return frames.get(label);
  }

  // A call: arguments into the parameter variables, gosub, result in stat. Inside a function that the callee can call back
  // into, the caller's own variables are saved first and put back afterwards. When a function calls itself the arguments are
  // all worked out before any parameter changes, so gcd(b, a mod b) sees the old a and b.
  function callFunction(fn, args, token) {
    const recursive = currentFn !== null && reach.get(fn.label)?.has(currentFn);
    const frame = recursive ? frameOf(currentFn) : null;
    if (frame) ir.call(IRType.VOID, frame.save.ref, []);
    const given = fn.params.map((param, k) => {
      const value = args[k] ?? (param.defaultValue ? { ...param.defaultValue, token } : param.str ? { type: 'str', value: '', token } : { type: param.real ? 'real' : 'int', value: 0, token });
      return param.real && typeOf(value) === 'int' ? { type: 'index', name: 'double', args: [value], token } : value;   // an int argument becomes a real
    });
    if (fn.label === currentFn && fn.params.length > 1) {
      const staged = given.map((value, k) => {
        const name = `__arg${k}${fn.params[k].str ? 's' : fn.params[k].real ? 'd' : 'i'}`;
        statementOf({ type: 'assign', name, op: '=', value, token });
        return { type: 'var', name, token };
      });
      fn.params.forEach((param, k) => statementOf({ type: 'assign', name: param.mangled, op: '=', value: staged[k], token }));
    } else {
      fn.params.forEach((param, k) => statementOf({ type: 'assign', name: param.mangled, op: '=', value: given[k], token }));
    }
    statementOf({ type: 'gosub', label: { name: fn.label, token }, token });
    if (frame) ir.call(IRType.VOID, frame.restore.ref, []);
  }

  function statementOf(node) {
    if (functions.size) {
      const repeated = { while: ['cond'], dountil: ['cond'], for: ['end', 'step'] }[node.type];
      if (repeated) for (const key of repeated) if (containsCall(node[key])) typeOf({ type: 'call', name: 'a function', token: node.token });
      if (node.type === 'switch') for (const item of node.body) if (item.type === 'case' && containsCall(item.value)) typeOf({ type: 'call', name: 'a function', token: item.token });
      hoistCalls(node, repeated ?? []);
    }
    switch (node.type) {
      case 'mes': {
        // The option is a constant: only mesopt_nocr (1, no line feed) acts. The others (shadow, outline, light, gmode) only
        // decorate text on a PC; the CoCo font is drawn plain, so they are accepted and have no effect.
        const fold = n => {
          if (n.type === 'int') return n.value;
          if (n.type === 'binary' && (n.op === '|' || n.op === '+')) { const a = fold(n.left), b = fold(n.right); return a === null || b === null ? null : (n.op === '|' ? a | b : a + b); }
          return null;
        };
        const option = node.opt ? fold(node.opt) : 0;
        if (option === null) bad("The 'mes' option must be a constant, such as mesopt_nocr.", node.opt);
        // Text mode follows the real console runtime (hsp3cl), where any non-zero option leaves out the line feed; a graphics
        // screen follows HSP's documented bit, mesopt_nocr = 1 (hsp3cl has no graphics to check it against).
        if (graphicsAdded) { graphicsMes(node, (option & 1) !== 0); return; }
        const nocr = option !== 0;
        let pending = '';
        for (const part of parts(node.value)) {
          if (part.text !== undefined) { pending += part.text; continue; }
          out.text(pending);
          pending = '';
          if (part.variable !== undefined) out.string(variables.get(part.variable).global);
          else if (part.element !== undefined) out.string(stringElement(part.element));
          else if (part.call !== undefined || part.real !== undefined) {
            const buffer = acquire();
            if (part.call !== undefined) appendCall(buffer, part.call, scratchCapacity);
            else ir.call(IRType.VOID, reals().hsp_sfix, [buffer, realOf(part.real), k16(6), k16(1), k16(0), k16(scratchCapacity)]);
            out.string(buffer);
            release();
          } else out.integer(wide(expression(part.value)));
        }
        out.text(pending + (nocr ? '' : '\r'));
        return;
      }
      case 'font': {
        // The CoCo has one font (Kit text's 5x7), so a program's font choice has no effect; the arguments are still checked.
        if (typeOf(node.args[0]) !== 'str') bad("The first argument of 'font' is the font's name, in quotes.", node.args[0]);
        node.args.slice(1).forEach(arg => { if (typeOf(arg) !== 'int') bad("The size and style of 'font' are whole numbers.", arg); });
        return;
      }
      case 'dim': {
        const array = arrays.get(node.name);
        zeroArray(array);
        return;
      }
      case 'sdim': {
        if (node.dims) {
          const array = sarrays.get(node.name);
          zeroRoutine ??= addZeroRoutine(module);
          ir.call(IRType.VOID, zeroRoutine, [array.global, k16(array.bytes)]);
          return;
        }
        ir.store(k8(0), bindTarget(node.name, 'str', node.token).global);
        return;
      }
      case 'fcall': {
        const proc = procs.get(node.label.name);
        if (node.args.length > proc.params.length) bad(`'${node.label.name.slice(4)}' takes ${proc.params.length} argument(s).`, node);
        return callFunction(proc, node.args, node.token);
      }
      case 'poke': return poke(node);
      case 'typedinput': return inputStatement(node);
      case 'file': return fileStatement(node);
      case 'memfile': return memfileStatement(node);
      case 'speed': return speedStatement(node);
      case 'assign': {
        if (node.rest) return assignSeveral(node);
        // In HSP the variable on the left decides the type: s += 5 appends "5" and n += "2" adds 2.
        if (node.op === '+' && !arrays.has(node.name)) {
          const known = sarrays.has(node.name) ? { type: 'str' } : (node.index ? null : variables.get(node.name));
          const valueType = known ? typeOf(node.value) : null;
          const convert = name => { node.value = { type: 'index', name, args: [node.value], token: node.value.token ?? node.token }; };
          if (known?.type === 'str' && valueType !== 'str') convert('str');
          else if (known?.type === 'int' && valueType === 'str') convert('int');
        }
        if (sarrays.has(node.name)) return assignStringElement(node);
        if (node.index || arrays.has(node.name)) return assignElement(node);
        const valueType = typeOf(node.value);
        if (valueType === 'str') return assignString(node);
        const known = variables.get(node.name);
        if (known ? known.type === 'dbl' : (node.op === '=' && valueType === 'dbl')) return assignReal(node, valueType);
        if (valueType === 'dbl' && node.op === '=') bad(`Variable '${node.name}' would change from an integer to a real; that is not supported.`, node);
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
        const label = labelOf(node.name, node.token ?? node);
        if (label.defined) bad(`Label '*${node.name}' is defined twice.`, node);
        label.defined = true;
        if (node.name.startsWith('__f_')) currentFn = node.name;
        inSubroutine = subroutines.has(node.name);
        ir.br(label.block);
        ir.setBlock(label.block);
        return;
      }
      case 'seq': for (const inner of node.body) statementOf(inner); return;
      case 'while': return whileLoop(node);
      case 'dountil': return doLoop(node);
      case 'for': return forLoop(node);
      case 'mbreak':
        if (!macroLoops.length) bad("'_break' outside while, for or do.", node);
        return jump(macroLoops.at(-1).exit);
      case 'mcontinue':
        if (!macroLoops.length) bad("'_continue' outside while, for or do.", node);
        return jump(macroLoops.at(-1).latch);
      case 'foreach': {
        const array = arrays.get(node.name);
        if (!array) bad(`'foreach' needs an array made with dim; '${node.name}' is not one.`, node);
        // foreach a = repeat length(a): the size of the first dimension.
        return repeat({ type: 'repeat', count: { type: 'int', value: array.sizes[0], token: node.token }, start: null, body: node.body, token: node.token });
      }
      case 'switch': return switchStatement(node);
      case 'swbreak':
        if (!switches.length) bad("'swbreak' outside switch.", node);
        return jump(switches.at(-1).end);
      case 'case': case 'default': bad(`'${node.type}' must be directly inside a switch (not inside if or a loop).`, node); break;
      case 'gosub': return gosub(node);
      case 'return':
        if (node.value) {
          let value = node.value;
          const kind = typeOf(value);
          const text = kind === 'str';
          if ((text || kind === 'dbl') && !currentFn) bad(`'return' with ${text ? 'a string' : 'a real'} value is only supported inside a #deffunc or #defcfunc (a gosub subroutine returns whole numbers).`, node);
          const wantReal = realReturners.has(currentFn);
          if (wantReal && kind === 'int') value = { type: 'index', name: 'double', args: [value], token: node.token };   // an int in a real function
          else if (text !== textFunctions.has(currentFn) || (!text && (kind === 'dbl') !== wantReal)) bad(`'return' gives ${text ? 'text' : kind === 'dbl' ? 'a real' : 'a whole number'} here, but this function's other returns give ${textFunctions.has(currentFn) ? 'text' : wantReal ? 'reals' : 'whole numbers'}; a function returns one kind.`, node);
          // A number goes to the system variable stat, text to __rets, a real to __retd; the caller reads it after its gosub.
          statementOf({ type: 'assign', name: text ? '__rets' : wantReal ? '__retd' : libraryFunction(currentFn) ? '__retv' : 'stat', op: '=', value, token: node.token });
        }
        if (nesting === 0) inSubroutine = false;
        returnBlock ??= main.createBlock('return');
        return jump(returnBlock);
      case 'goto': return jump(labelOf(node.label.name, node.label.token).block);
      case 'onerror':
        if (node.label) labelOf(node.label.name, node.label.token);
        ir.store(k16(node.label ? labelIds.get(node.label.name) : 0), errorHandler());
        return;
      case 'cgoto': case 'cgosub': {
        // goto/gosub a label held in a variable: its number goes to hsp_lab and one shared block (made at the end, when every label
        // taken as a value is known) jumps to the label with that number.
        const value = expression(node.value);
        ir.store(INT === I16 ? value : ir.convert(Op.TRUNC, I16, value), jumpTable().global);
        if (node.type === 'cgoto') return jump(jumpTable().block);
        return gosub({ type: 'gosub', block: jumpTable().block });
      }
      case 'end': if (nesting === 0) inSubroutine = false; finish(); ir.ret(); dead(); return;
      case 'onevent': if (node.label) labelOf(node.label.name, node.label.token); return;
      case 'modfull': ir.br(fatal('MODULE POOL FULL')); dead(); return;
      case 'gfx': return graphic(node);
      case 'input': return input(node);
      case 'sys': return sys(node);
    }
    bad(`Unsupported statement '${node.type}'.`, node);
  }

  // sprload id,"file.gif",sx,sy,w,h[,evenOnly]: crop a rectangle of an indexed GIF at compile time and compile it
  // into a draw routine. The GIF's palette indexes are used as they are (index 0 is see-through).
  function loadSprite(node, added) {
    const [id, file, sx, sy, w, h, even] = node.args;
    if (node.args.length < 6 || node.args.length > 7) throw new CompileError("'sprload' takes id, \"file.gif\", x, y, width, height and an optional even-only flag.", node.token);
    if (file.type !== 'str') throw new CompileError("'sprload' needs the GIF file name as a string in quotes.", file.token);
    for (const arg of [id, sx, sy, w, h, even].filter(Boolean)) {
      if (arg.type !== 'int') throw new CompileError("'sprload' needs constant numbers.", arg.token);
    }
    if (added.sprites.has(id.value)) throw new CompileError(`Sprite ${id.value} is already defined.`, node.token);
    if (!readAsset) throw new CompileError("'sprload' needs a way to read files (build through tools/hsp.js).", node.token);
    let gif;
    try { gif = readGif(readAsset(file.value)); } catch (error) { throw new CompileError(`Cannot read '${file.value}': ${error.message}`, file.token); }
    if (sx.value < 0 || sy.value < 0 || sx.value + w.value > gif.width || sy.value + h.value > gif.height) {
      throw new CompileError(`The rectangle is outside the ${gif.width}x${gif.height} image.`, node.token);
    }
    const pixels = new Uint8Array(w.value * h.value);
    for (let row = 0; row < h.value; row++) {
      for (let column = 0; column < w.value; column++) pixels[row * w.value + column] = gif.pixels[(sy.value + row) * gif.width + sx.value + column];
    }
    // Flags: 1 = even x only, 2 = half size (each 2x2 block becomes one pixel: opaque when at least two of its four
    // pixels are, with the most common opaque color), 4 = a one-pixel black outline (palette entry 1) around the shape,
    // which makes the sprite 2 pixels wider and higher, 8 = thick half size (a 2x2 block is shown when even one of its four pixels is,
    // so thin wings and antennae survive). Add them: 7 = the first three, 15 = all four. The art is 48x56 ships; at full size one
    // costs ~28K cycles to move.
    // 16 = half width (each pair of pixels side by side becomes one: the left one, or the right one if the left is see-through),
    // for the 160-wide screen, whose pixels are twice as wide as they are high. It is applied after half size and before
    // the outline, so the outline is one (wide) pixel all round; narrowing after it dropped the outline on the right side.
    const flags = even?.value ?? 0;
    if (flags < 0 || flags > 31) throw new CompileError("'sprload' flags are 1 (even x only), 2 (half size), 4 (outline), 8 (thick half size) and 16 (half width); add them together.", node.token);
    let width = w.value, height = h.value, shown = pixels;
    const transparent = gif.transparent ?? 0;
    if (flags & 2) {
      if (width % 2 || height % 2) throw new CompileError('A half-size sprite needs an even width and height.', node.token);
      width /= 2; height /= 2;
      shown = new Uint8Array(width * height);
      for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
          const counts = new Map();
          for (const [dy, dx] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
            const v = pixels[(2 * row + dy) * w.value + 2 * column + dx];
            if (v !== transparent) counts.set(v, (counts.get(v) ?? 0) + 1);
          }
          const opaque = [...counts.values()].reduce((a, b) => a + b, 0);
          if (opaque >= ((flags & 8) ? 1 : 2)) shown[row * width + column] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
          else shown[row * width + column] = transparent;
        }
      }
    }
    if (flags & 16) {
      const half = Math.ceil(width / 2);
      const narrow = new Uint8Array(half * height).fill(transparent);
      for (let r = 0; r < height; r++) for (let c = 0; c < half; c++) {
        const left = shown[r * width + 2 * c], right = 2 * c + 1 < width ? shown[r * width + 2 * c + 1] : transparent;
        narrow[r * half + c] = left !== transparent ? left : right;
      }
      shown = narrow; width = half;
    }
    if (flags & 4) {
      // Pad by one pixel all round, then every see-through pixel that touches (even diagonally) a shown one becomes black.
      const outlined = new Uint8Array((width + 2) * (height + 2)).fill(transparent);
      const shownAt = (r, c) => r >= 0 && c >= 0 && r < height && c < width && shown[r * width + c] !== transparent;
      for (let r = -1; r <= height; r++) {
        for (let c = -1; c <= width; c++) {
          let value = transparent;
          if (shownAt(r, c)) value = shown[r * width + c];
          else if ([-1, 0, 1].some(dr => [-1, 0, 1].some(dc => shownAt(r + dr, c + dc)))) value = 1;
          outlined[(r + 1) * (width + 2) + c + 1] = value;
        }
      }
      shown = outlined; width += 2; height += 2;
    }
    try {
      added.defineSprite({ id: id.value, width, height, pixels: shown, transparent, evenOnly: Boolean(flags & 1), withPut: sprputIds.has(id.value) });
    } catch (error) { throw new CompileError(error.message, node.token); }
  }

  // stick / getkey / cocojoy: read the keyboard or joystick into a variable.
  //   stick v[,nontrigger]  HSP's key bits (left 1, up 2, right 4, down 8, space 16, enter 32, ...). A key not in the
  //                         non-trigger mask is reported only on the frame it goes down, as HSP does.
  //   getkey v,code         1 while the key with that Windows key code is held (arrows, space, enter, ctrl, esc, Z X C A W).
  //   cocojoy v[,port]      the joystick (port 0 right, 1 left) in the same bits, plus 16 fire and 32 second fire. Extension.
  function input(node) {
    inputRefs ??= addInput(module, { objects: assemblyObjects });
    const args = node.args;
    args.forEach(arg => { if (typeOf(arg) !== 'int') bad('Input arguments must be integers.', arg); });
    const widen = value => (INT === I16 ? value : ir.convert(Op.ZEXT, INT, value));
    let result;
    if (node.name === 'stick') {
      if (args.length > 2) bad("'stick' takes a variable, a non-trigger mask and an optional window-check flag.", node);
      const keysNow = ir.call(I16, inputRefs.hsp_keys, []);
      const before = ir.load(I16, inputRefs.previous);
      const mask = args[0] ? narrow(expression(args[0])) : k16(0);
      const fresh = ir.binary(Op.AND, I16, keysNow, ir.binary(Op.XOR, I16, before, k16(-1)));
      result = ir.binary(Op.OR, I16, ir.binary(Op.AND, I16, keysNow, mask), fresh);
      ir.store(keysNow, inputRefs.previous);
    } else if (node.name === 'getkey') {
      if (args.length !== 1 || args[0].type !== 'int') bad("'getkey' needs a variable and a constant key code.", node);
      const key = inputKeys.find(k => k.code === args[0].value);
      if (args[0].value === 1 || args[0].value === 2) result = k16(0);        // mouse buttons: none on a CoCo
      else if (!key && matrixKey(args[0].value)) {
        const place = matrixKey(args[0].value);
        result = ir.call(I16, inputRefs.hsp_keyat, [k16(place.col), k16(place.row)]);
      }
      else if (!key) bad(`Key code ${args[0].value} is not available on the CoCo keyboard yet (arrows 37-40, space 32, enter 13, ctrl 17, esc 27, letters 65-90, digits 48-57).`, args[0]);
      else result = ir.convert(Op.ZEXT, I16, ir.icmp('ne', ir.binary(Op.AND, I16, ir.call(I16, inputRefs.hsp_keys, []), k16(key.bit)), k16(0)));
    } else {
      if (args.length > 1 || (args[0] && (args[0].type !== 'int' || args[0].value < 0 || args[0].value > 1))) bad("'cocojoy' takes a variable and an optional constant port, 0 (right) or 1 (left).", node);
      result = ir.call(I16, inputRefs.hsp_joy, [k16(args[0]?.value ?? 0)]);
    }
    ir.store(widen(result), bindTarget(node.target, 'int', node.token).global);
  }

  // tileload id,"file.gif",sx,sy,w,h: crop an opaque tile (even width) out of a GIF at compile time.
  function loadTile(node, added) {
    const [id, file, sx, sy, w, h, flags] = node.args;
    if (node.args.length < 6 || node.args.length > 7) throw new CompileError("'tileload' takes id, \"file.gif\", x, y, width, height and an optional flags number.", node.token);
    if (file.type !== 'str') throw new CompileError("'tileload' needs the GIF file name as a string in quotes.", file.token);
    for (const arg of [id, sx, sy, w, h, flags].filter(Boolean)) if (arg.type !== 'int') throw new CompileError("'tileload' needs constant numbers.", arg.token);
    if (flags && (flags.value < 0 || flags.value > 1)) throw new CompileError("'tileload' flag 1 mutes the tile (see the manual); no other flags exist.", flags.token);
    if (added.tiles.has(id.value)) throw new CompileError(`Tile ${id.value} is already defined.`, node.token);
    if (!readAsset) throw new CompileError("'tileload' needs a way to read files (build through tools/hsp.js).", node.token);
    let gif;
    try { gif = readGif(readAsset(file.value)); } catch (error) { throw new CompileError(`Cannot read '${file.value}': ${error.message}`, file.token); }
    if (sx.value < 0 || sy.value < 0 || sx.value + w.value > gif.width || sy.value + h.value > gif.height) {
      throw new CompileError(`The rectangle is outside the ${gif.width}x${gif.height} image.`, node.token);
    }
    const pixels = new Uint8Array(w.value * h.value);
    for (let row = 0; row < h.value; row++) {
      for (let column = 0; column < w.value; column++) pixels[row * w.value + column] = gif.pixels[(sy.value + row) * gif.width + sx.value + column];
    }
    // Flag 1 mutes the tile: the near-black cracks and the bright speckles are pulled into the two middle grays (palette
    // entries 2 and 3), so a busy picture becomes a calm background that sprites stand out against.
    if (flags?.value === 1) {
      const muted = [0, 2, 2, 3, 3, 3, 3];
      for (let i = 0; i < pixels.length; i++) if (pixels[i] < muted.length) pixels[i] = muted[pixels[i]];
    }
    try { added.defineTile({ id: id.value, width: w.value, height: h.value, pixels }); } catch (error) { throw new CompileError(error.message, node.token); }
  }

  // terrain "file.gif",x,y,w,h[,flags]: the repeating background of a double-buffered screen, a map of tiles. Each terrain
  // command is one tile of the map, placed left to right (put several for a varied background); together they are laid out
  // across the 256-pixel width and repeated until it is full. Each is mirrored top to bottom, so the map repeats every 2h rows
  // with no seam; 2h must equal the screen's buffer height. Every other tile is shifted down by half its height. Flag 1
  // mutes a tile like tileload. Flag 2 uses the tile whole (h = the buffer height, no mirror): for art that is already
  // seamless top to bottom. With 'terrmap' in the program every tile is also kept on its own so the map can change.
  // buffer id / picload "file.gif": a picture loaded at build time (gcopy copies from it); gsel 0 goes back to the screen.
  // gmode 0, 2, 5 or 6 (constant) sets how gcopy draws. See hsp-pictures.js.
  // celload "f.gif"[,id] loads a picture like buffer+picload (an unused id when the id is left out or negative; -2 or no id reuses
  // the id of the same file); celdiv id,w,h[,cx,cy] cuts it into w x h cells; celput id,no draws cell `no` at pos, moved by the
  // center (cx,cy), like gcopy at 1:1, and moves pos right by the cell width. No zoom or rotation (the CoCo has no room for it).
  function loadPictures(added) {
    const pictures = new Map(), modes = new Set();
    let current = null;
    const cels = new Map(), celFiles = new Map();
    const taken = new Set();
    let zoomUsed = false;
    const seekName = name => (function seek(v) { return v && typeof v === 'object' && (v.name === name || Object.values(v).some(c => c && typeof c === 'object' && c !== v.token && seek(c))); })(program);
    const rotateUsed = seekName('__picget'), fastUsed = seekName('__gcrect');
    for (const node of pictureNodes) {
      if (node.name === 'buffer' && node.args[0]?.type === 'int') taken.add(node.args[0].value);
      if (node.name === 'celload' && node.args[1]?.type === 'int' && node.args[1].value >= 1) taken.add(node.args[1].value);
    }
    for (const node of pictureNodes) {
      const [a] = node.args;
      const constant = (arg, what) => { if (!arg || arg.type !== 'int') throw new CompileError(`'${node.name}' needs ${what} as a constant number.`, node.token); return arg.value; };
      if (node.name === 'buffer') {
        const id = constant(a, 'the buffer id');
        if (id < 1 || id > 31) throw new CompileError("'buffer' ids are 1 to 31 (0 is the screen).", node.token);
        if (node.args.length > 1) throw new CompileError("'buffer' takes only an id here: its size comes from the picture 'picload' loads into it.", node.token);
        current = id;
      } else if (node.name === 'picload') {
        if (current === null) throw new CompileError("'picload' loads into the buffer chosen by 'buffer id' just before it.", node.token);
        if (!a || a.type !== 'str') throw new CompileError("'picload' needs the GIF file name as a string in quotes.", node.token);
        if (node.args.length > 1 && (node.args[1].type !== 'int' || node.args[1].value !== 0)) throw new CompileError("'picload' takes only a file name (mode 0).", node.token);
        if (!readAsset) throw new CompileError("'picload' needs a way to read files (build through tools/hsp.js).", node.token);
        let gif;
        try { gif = readGif(readAsset(a.value)); } catch (error) { throw new CompileError(`Cannot read '${a.value}': ${error.message}`, a.token); }
        if (gif.width % 2 || gif.width > 254 || gif.height > 255) throw new CompileError(`A picture must be an even width up to 254 and up to 255 high; '${a.value}' is ${gif.width}x${gif.height}.`, node.token);
        if (pictures.has(current)) throw new CompileError(`Buffer ${current} already has a picture.`, node.token);
        pictures.set(current, { width: gif.width, height: gif.height, pixels: gif.pixels });
      } else if (node.name === 'celload') {
        if (!a || a.type !== 'str' || node.args.length > 3) throw new CompileError("'celload' takes the GIF file name in quotes, then an optional window id: celload \"logo.gif\",1.", node.token);
        const [, want, mode] = node.args;
        if (want && want.type !== 'int') throw new CompileError("'celload' needs a constant window id (1 to 31, or celid_auto / celid_reuse).", want.token ?? node.token);
        if (mode && (mode.type !== 'int' || mode.value !== 0)) throw new CompileError("'celload' takes only mode 0 (full color): the CoCo picture is already palette based.", node.token);
        if (current !== null) throw new CompileError("'celload' cannot be used between 'buffer' and 'gsel 0'.", node.token);
        if (!readAsset) throw new CompileError("'celload' needs a way to read files (build through tools/hsp.js).", node.token);
        const reuse = !want || want.value === -2;
        if (reuse && celFiles.has(a.value)) { node.celId = celFiles.get(a.value); continue; }
        let id;
        if (want && want.value >= 1) {
          id = want.value;
          if (id > 31) throw new CompileError("'celload' window ids are 1 to 31 (0 is the screen).", node.token);
          if (pictures.has(id)) throw new CompileError(`Window ${id} already has a picture.`, node.token);
        } else {
          id = 1;
          while (id <= 31 && (pictures.has(id) || taken.has(id))) id++;
          if (id > 31) throw new CompileError("'celload' found no unused window id (1 to 31).", node.token);
        }
        let gif;
        try { gif = readGif(readAsset(a.value)); } catch (error) { throw new CompileError(`Cannot read '${a.value}': ${error.message}`, a.token); }
        if (gif.width % 2 || gif.width > 254 || gif.height > 255) throw new CompileError(`A picture must be an even width up to 254 and up to 255 high; '${a.value}' is ${gif.width}x${gif.height}.`, node.token);
        pictures.set(id, { width: gif.width, height: gif.height, pixels: gif.pixels });
        if (!celFiles.has(a.value)) celFiles.set(a.value, id);       // celid_reuse finds the first picture of that file
        node.celId = id;
        cels.set(id, { width: gif.width, height: gif.height, cw: gif.width, ch: gif.height, cx: 0, cy: 0 });
      } else if (node.name === 'celdiv') {
        const id = constant(a, 'the window id');
        const picture = pictures.get(id);
        if (!picture) throw new CompileError(`Window ${id} has no picture: 'celdiv' comes after 'celload'.`, node.token);
        if (node.args.length < 3 || node.args.length > 5 || node.args.some(arg => arg.type !== 'int')) throw new CompileError("'celdiv' takes constant numbers: celdiv id,width,height[,centerx,centery].", node.token);
        const [, w, h, cx = 0, cy = 0] = node.args.map(arg => arg.value);
        const cw = w > 0 ? w : picture.width, ch = h > 0 ? h : picture.height;
        if (cw % 2) throw new CompileError('A cell is an even number of pixels wide (two pixels share a byte).', node.token);
        if (cw > picture.width || ch > picture.height) throw new CompileError(`A ${cw}x${ch} cell does not fit in the ${picture.width}x${picture.height} picture.`, node.token);
        cels.set(id, { width: picture.width, height: picture.height, cw, ch, cx, cy });
      } else if (node.name === 'celput') {
        const id = constant(a, 'the window id');
        const cel = cels.get(id) ?? (pictures.get(id) ? { width: pictures.get(id).width, height: pictures.get(id).height, cw: pictures.get(id).width, ch: pictures.get(id).height, cx: 0, cy: 0 } : null);
        if (!cel) throw new CompileError(`Window ${id} has no picture ('celload' it first).`, node.token);
        if (node.args.length < 2) throw new CompileError("'celput' takes the window id and the cell number: celput 1,3.", node.token);
        if (node.args.length > 2) throw new CompileError("'celput' draws at 1:1 here: leave out zoomx, zoomy and angle (the CoCo has no room for scaling or turning).", node.token);
        node.cel = { id, ...cel, cols: Math.floor(cel.width / cel.cw), rows: Math.floor(cel.height / cel.ch) };
      } else if (node.name === 'gsel') {
        if (constant(a, 'the window id') !== 0) throw new CompileError("'gsel' can only go back to the screen (gsel 0): drawing into a buffer is not supported.", node.token);
        current = null;
      } else if (node.name === 'gmode') {
        const mode = constant(a, 'the mode');
        if (![0, 2, 5, 6].includes(mode)) throw new CompileError("'gmode' supports 0 (copy), 2 (see-through), 5 (add) and 6 (subtract) here.", node.token);
        if (node.args.length > 1) throw new CompileError("'gmode' takes only the mode here: gcopy names its width and height.", node.token);
        modes.add(mode);
      } else if (node.name === 'gzoom') {
        // gzoom dw,dh,id,sx,sy,sw,sh[,mode]: the picture's rectangle (sx,sy,sw,sh) scaled to dw x dh at pos, nearest pixel.
        if (node.args.length < 7 || node.args.length > 8) throw new CompileError("'gzoom' takes the size, the buffer and the area: gzoom dw,dh,id,sx,sy,sw,sh.", node.token);
        const id = constant(node.args[2], 'the buffer id');
        if (!pictures.has(id)) throw new CompileError(`Buffer ${id} has no picture ('buffer ${id}' then 'picload' first).`, node.token);
        const quality = node.args[7];
        if (quality && (quality.type !== 'int' || (quality.value !== 0 && quality.value !== 1))) throw new CompileError("'gzoom' mode is 0 or 1 (a CoCo has no halftone: both copy the nearest pixel).", node.token);
        zoomUsed = true;
      } else if (node.name === 'gcopy') {
        if (node.args.length !== 5) throw new CompileError("'gcopy' takes the buffer and the area: gcopy id,x,y,width,height.", node.token);
        if (!pictures.has(constant(a, 'the buffer id'))) throw new CompileError(`Buffer ${a.value} has no picture ('buffer ${a.value}' then 'picload' first).`, node.token);
      }
    }
    if (current !== null) throw new CompileError("After 'buffer' and 'picload', use 'gsel 0' to draw on the screen again.", pictureNodes.at(-1).token);
    if (pictures.size) {
      try { added.definePictures(pictures, modes, zoomUsed, rotateUsed, fastUsed); } catch (error) { throw new CompileError(error.message, pictureNodes[0].token); }
    }
  }

  function loadTerrain(nodes, added, screen) {
    const period = screen.args[3].value;
    const mapMode = screen.args[1].value === 160;
    if (!nodes.length && mapMode) { added.defineTerrain({}); return; }
    if (!nodes.length) {
      if (usesTerrmap) throw new CompileError("'terrmap' needs 'terrain' tiles to choose from.", usesTerrmap.token);
      added.defineTerrain({ pattern: null }); return;
    }
    const tiles = [];
    for (const node of nodes) {
      const [file, sx, sy, w, h, flags] = node.args;
      if (node.args.length < 5 || node.args.length > 6) throw new CompileError("'terrain' takes \"file.gif\", x, y, width, height and an optional flags number.", node.token);
      if (file.type !== 'str') throw new CompileError("'terrain' needs the GIF file name as a string in quotes.", file.token);
      for (const arg of [sx, sy, w, h, flags].filter(Boolean)) if (arg.type !== 'int') throw new CompileError("'terrain' needs constant numbers.", arg.token);
      if (flags && (flags.value < 0 || flags.value > (mapMode ? 11 : 3) || (flags.value & 4))) throw new CompileError(mapMode ? "'terrain' flags: 1 mutes the picture, 2 uses it whole (not mirrored), 8 makes color 0 see-through (it shows the ground 'terrback' sets); add them to combine." : "'terrain' flags: 1 mutes the picture, 2 uses it whole (not mirrored); add them for both.", flags.token);
      const whole = !!(flags && flags.value & 2);
      if (whole && h.value !== period) throw new CompileError(`A whole terrain tile (flag 2) must be the buffer height (${period} rows); this one is ${h.value}.`, node.token);
      if (!whole && h.value * 2 !== period) throw new CompileError(`Each terrain tile must be half the buffer height (${period / 2} rows) because it is mirrored; this one is ${h.value}.`, node.token);
      if (!readAsset) throw new CompileError("'terrain' needs a way to read files (build through tools/hsp.js).", node.token);
      let gif;
      try { gif = readGif(readAsset(file.value)); } catch (error) { throw new CompileError(`Cannot read '${file.value}': ${error.message}`, file.token); }
      if (sx.value < 0 || sy.value < 0 || w.value < 1 || sx.value + w.value > gif.width || sy.value + h.value > gif.height) {
        throw new CompileError(`The rectangle is outside the ${gif.width}x${gif.height} image.`, node.token);
      }
      tiles.push({ gif, sx: sx.value, sy: sy.value, w: w.value, h: h.value, muted: !!(flags && flags.value & 1), whole, see: !!(flags && flags.value & 8), node });
    }
    const total = tiles.reduce((sum, tile) => sum + tile.w, 0);
    const mute = [0, 2, 2, 3, 3, 3, 3];
    if (mapMode) {
      // The 160-wide map: every tile is 16 pixels wide; 'terrmap row,col,tile' places them (10 to a map row).
      const odd = tiles.find(tile => tile.w !== 16);
      if (odd) throw new CompileError(`On the 160-wide screen every terrain tile is 16 pixels wide (this one is ${odd.w}).`, odd.node.token);
      if (tiles.length > 64) throw new CompileError("The map can choose from at most 64 terrain tiles.", tiles[64].node.token);
      // See-through tiles (flag 8) come after all the others: 'terrback' redraws them over a ground tile, and the erase
      // treats them as never equal to a neighbor.
      const see = tiles.findIndex(tile => tile.see);
      const late = see >= 0 ? tiles.slice(see).find(tile => !tile.see) : null;
      if (late) throw new CompileError("See-through terrain tiles (flag 8) must come after all the others.", late.node.token);
      const data = new Uint8Array(tiles.length * period * 8);
      tiles.forEach((tile, t) => {
        for (let m = 0; m < period; m++) for (let k = 0; k < 8; k++) {
          const p = c => { const sourceRow = tile.whole || m < tile.h ? m : period - 1 - m; const v = tile.gif.pixels[(tile.sy + sourceRow) * tile.gif.width + tile.sx + c]; return tile.muted && v < mute.length ? mute[v] : v; };
          data[(t * period + m) * 8 + k] = ((p(2 * k) & 15) << 4) | (p(2 * k + 1) & 15);
        }
      });
      added.defineTerrain({ map: { count: tiles.length, data, see: see >= 0 ? see : tiles.length } });
      return;
    }
    // Pixel c of row m (0 <= m < period) of a tile, unshifted: a half-height tile is mirrored, a whole one is used as is.
    const tilePixel = (tile, m, c) => {
      const sourceRow = tile.whole || m < tile.h ? m : period - 1 - m;
      const value = tile.gif.pixels[(tile.sy + sourceRow) * tile.gif.width + tile.sx + c];
      return tile.muted && value < mute.length ? mute[value] : value;
    };
    const pixelAt = (row, column) => {
      let c = column % total;
      let k = 0;
      while (c >= tiles[k].w) { c -= tiles[k].w; k++; }
      const tile = tiles[k];
      const copy = Math.floor(column / total) * tiles.length + k;      // which placement of the map this is: every other one is shifted
      const m = (((copy & 1 ? row + (tile.h >> 1) : row) % period) + period) % period;
      return tilePixel(tile, m, c);
    };
    const pattern = new Uint8Array(period * 128);
    for (let r = 0; r < period; r++) for (let k = 0; k < 128; k++) pattern[r * 128 + k] = ((pixelAt(r, 2 * k) & 15) << 4) | (pixelAt(r, 2 * k + 1) & 15);
    let mapTiles = null;
    if (usesTerrmap) {
      // terrmap slot,tile needs tiles of one size that divide the 256-pixel width into slots of whole bytes.
      const { w, h } = tiles[0];
      const odd = tiles.find(tile => tile.w !== w || tile.h !== h);
      if (odd) throw new CompileError(`With 'terrmap' every terrain tile must be the same size (${w}x${h}).`, odd.node.token);
      if (w % 2 || 256 % w) throw new CompileError(`With 'terrmap' the tile width must be even and divide 256 (this one is ${w}).`, tiles[0].node.token);
      if (tiles.length > 64) throw new CompileError("'terrmap' can choose from at most 64 terrain tiles.", tiles[64].node.token);
      const cw = w / 2;
      const columns = new Uint8Array(tiles.length * period * cw);
      tiles.forEach((tile, t) => {
        for (let m = 0; m < period; m++) for (let k = 0; k < cw; k++) {
          columns[(t * period + m) * cw + k] = ((tilePixel(tile, m, 2 * k) & 15) << 4) | (tilePixel(tile, m, 2 * k + 1) & 15);
        }
      });
      mapTiles = { count: tiles.length, cw, shift: h >> 1, columns };
    }
    added.defineTerrain({ pattern, tiles: mapTiles });
  }

  // objdef group,sprite,count: `count` save-under objects that draw `sprite` (see hsp-gime.js defineObjects).
  function defineObjects(node, added) {
    if (node.args.length < 3 || node.args.length > 4 || node.args.some(arg => arg.type !== 'int')) throw new CompileError("'objdef' takes constant numbers: group, sprite, count and an optional number of frames.", node.token);
    const [group, id, count, frames = 1] = node.args.map(arg => arg.value);
    if (frames < 1 || frames > 32) throw new CompileError('An object group has 1 to 32 frames.', node.token);
    if (group < 0 || group > 15) throw new CompileError('Object groups are numbered 0 to 15.', node.token);
    try { added.defineObjects({ group, id, count, frames }); } catch (error) { throw new CompileError(error.message, node.token); }
  }

  // Graphics commands. Arguments that become pixel coordinates are narrowed to 16 bits.
  function graphic(node) {
    if (!graphics) bad(`'${node.name}' needs a 'screen' command first.`, node);
    const args = node.args;
    // An omitted coordinate: the current position (axis 0 x, 1 y); for a box's far corner, the window's size.
    const here = axis => ir.load(I16, axis ? graphics.hsp_gfx_posy : graphics.hsp_gfx_posx);
    const corner = (arg, i) => (arg.omitted && i >= 2 ? k16(i === 2 ? graphicsAdded.geometry.width : graphicsAdded.geometry.height) : coord(arg));
    const need = (min, max) => {
      if (args.length < min || args.length > max) {
        bad(`'${node.name}' takes ${min === max ? min : `${min} to ${max}`} argument(s).`, node);
      }
      args.forEach(arg => { if (typeOf(arg) !== 'int') bad('Graphics arguments must be integers.', arg); });
    };
    const call = (name, values) => ir.call(IRType.VOID, graphics[name], values);
    switch (node.name) {
      case 'screen': need(3, 5); return call('hsp_screen', []);
      case 'scroll': {
        need(1, 1);
        if (!graphics.hsp_scroll) bad("'scroll' needs a scrolling screen: give 'screen' a buffer height, e.g. screen 0,320,200,208.", node);
        return call('hsp_scroll', [narrow(expression(args[0]))]);
      }
      case 'objdef': return;                                    // built up front
      case 'tileload': return;
      case 'tilerow': {
        need(4, 4);
        if (graphicsAdded.paged) bad("'tilerow' is not used on a double-buffered screen: the 'terrain' pattern is already in both pages.", node);
        if (args[0].type !== 'int') bad("'tilerow' needs a constant tile number.", args[0]);
        const tile = graphicsAdded.tiles.get(args[0].value);
        if (!tile) bad(`Tile ${args[0].value} has not been defined with 'tileload'.`, args[0]);
        return ir.call(IRType.VOID, tile.ref, args.slice(1).map(arg => narrow(expression(arg))));
      }
      case 'objclear': {
        // objclear group: put back the background under every object of the group, last first.
        if (args.length !== 1 || args[0].type !== 'int') bad("'objclear' takes a constant object group number.", node);
        const group = graphicsAdded.groups.get(args[0].value);
        if (!group) bad(`Object group ${args[0].value} has not been defined with 'objdef'.`, args[0]);
        return ir.call(IRType.VOID, group.clear, []);
      }
      case 'objsync': case 'objdraw': {
        // objdraw group,xs,ys,n: draw objects 0..n-1 at (xs(i), ys(i)); they must have been cleared. objsync = objclear + objdraw.
        if (args.length !== 4) bad(`'${node.name}' takes a group, two array names and a count.`, node);
        if (args[0].type !== 'int') bad(`'${node.name}' needs a constant object group number.`, args[0]);
        const group = graphicsAdded.groups.get(args[0].value);
        if (!group) bad(`Object group ${args[0].value} has not been defined with 'objdef'.`, args[0]);
        const [xs, ys] = [args[1], args[2]].map(arg => {
          const array = arg.type === 'var' ? arrays.get(arg.name) : null;
          if (!array || array.sizes.length !== 1) bad(`'${node.name}' needs the names of two one-dimensional arrays (dim or dim16).`, arg);
          return array;
        });
        if (xs.bits !== ys.bits) bad(`'${node.name}' needs both arrays to have the same element size.`, node);
        if (typeOf(args[3]) !== 'int') bad('Graphics arguments must be integers.', args[3]);
        const count = narrow(expression(args[3]));
        const room = Math.min(group.count, xs.sizes[0], ys.sizes[0]);
        const ok = main.createBlock('sync_ok');
        ir.condbr(ir.icmp('ule', count, k16(room)), ok, fatal(room === group.count ? 'BAD OBJECT' : 'ARRAY OVERFLOW'));
        ir.setBlock(ok);
        if (node.name === 'objsync') ir.call(IRType.VOID, group.clear, []);
        return ir.call(IRType.VOID, group.draw, [xs.global, ys.global, count, k16(xs.bits / 8)]);
      }
      case 'objput': case 'objerase': {
        if (args[0].type !== 'int') bad(`'${node.name}' needs a constant object group number.`, args[0]);
        const group = graphicsAdded.groups.get(args[0].value);
        if (!group) bad(`Object group ${args[0].value} has not been defined with 'objdef'.`, args[0]);
        const putArgs = group.frames > 1 ? 5 : 4;
        need(node.name === 'objput' ? putArgs : 2, node.name === 'objput' ? putArgs : 2);
        const index = coord(args[1]);
        const ok = main.createBlock('obj_ok');
        ir.condbr(ir.icmp('ult', index, k16(group.count)), ok, fatal('BAD OBJECT'));
        ir.setBlock(ok);
        return ir.call(IRType.VOID, node.name === 'objput' ? group.put : group.erase, [index, ...args.slice(2).map(coord)]);
      }
      case 'objstamp': {
        // objstamp g,x,y[,frame] (CoCo extension, double-buffered screens): draw a frame of group g with no erase record.
        // Nothing takes it away later, so use it where something else puts the ground back every frame (HUD digits
        // over a see-through object that covers them).
        if (args[0]?.type !== 'int') bad("'objstamp' needs a constant object group number.", args[0] ?? node);
        const group = graphicsAdded.groups.get(args[0].value);
        if (!group) bad(`Object group ${args[0].value} has not been defined with 'objdef'.`, args[0]);
        if (!group.stamp) bad("'objstamp' needs a double-buffered screen: screen 0,256,200,24,2 or screen 0,160,200,24,2.", node);
        need(group.frames > 1 ? 4 : 3, group.frames > 1 ? 4 : 3);
        return ir.call(IRType.VOID, group.stamp, args.slice(1).map(coord));
      }
      case 'sprload': return;                                   // compiled up front
      case 'sprput': {
        need(3, 3);
        if (args[0].type !== 'int') bad("'sprput' needs a constant sprite number.", args[0]);
        const sprite = sprites().get(args[0].value);
        if (!sprite) bad(`Sprite ${args[0].value} has not been defined with 'sprload'.`, args[0]);
        return ir.call(IRType.VOID, sprite.ref, [coord(args[1]), coord(args[2])]);
      }
      case 'redraw': need(0, 2); if (graphics.hsp_redraw) return call('hsp_redraw', []); return;
      case 'sfx': {
        need(1, 1);
        return call('hsp_sfx', [narrow(expression(args[0]))]);
      }
      case 'palrgb': {
        need(4, 4);
        if (paletteInfoUsed) bad("'palrgb' changes the palette after 'ginfo_r/g/b' reported the standard one.", node);
        paletteChanged = true;
        if (args.some(arg => arg.type !== 'int')) bad("'palrgb' needs constant numbers: entry 0-15 and red, green, blue 0-255.", node);
        if (args[0].value < 0 || args[0].value > 15 || args.slice(1).some(arg => arg.value < 0 || arg.value > 255)) bad("'palrgb' takes an entry 0-15 and red, green, blue 0-255.", node);
        return call('hsp_palrgb', [k16(args[0].value), k16(gimeValue([args[1].value, args[2].value, args[3].value])), k16(compositeValue([args[1].value, args[2].value, args[3].value]))]);
      }
      case 'pget': {
        // pget x,y makes the pixel's palette entry the drawing color; with no arguments it reads the 'pos' position.
        need(0, 2);
        if (!graphics.hsp_pget) bad("'pget' needs a graphics screen: use 'screen' first.", node);
        const [px, py] = args.length ? args.map((arg, i) => (arg.omitted ? here(i) : coord(arg))) : [here(0), here(1)];
        return call('hsp_pget', [px, py]);
      }
      case 'palette': {
        // palette n,r,g,b[,update]: palrgb for the CoCo's 16 entries; the screen follows at once, so the update switch does nothing.
        need(4, 5);
        if (args[0].type === 'unary' && args[0].op === '-' && args[0].value.type === 'int') return;   // HSP ignores a negative entry
        if (args.slice(0, 4).some(arg => arg.type !== 'int')) bad("'palette' needs constant numbers: entry 0-15 and red, green, blue 0-255.", node);
        if (args[0].value > 15 || args.slice(1, 4).some(arg => arg.value < 0 || arg.value > 255)) bad("'palette' takes an entry 0-15 and red, green, blue 0-255.", node);
        if (paletteInfoUsed) bad("'palette' changes the palette after 'ginfo_r/g/b' reported the standard one.", node);
        paletteChanged = true;
        return call('hsp_palrgb', [k16(args[0].value), k16(gimeValue(args.slice(1, 4).map(a => a.value))), k16(compositeValue(args.slice(1, 4).map(a => a.value)))]);
      }
      case 'palmode': {
        // palmode n (CoCo extension): 0 = colors for an RGB monitor (the start), 1 = colors matched for a TV (composite).
        need(1, 1);
        return call('hsp_palmode', [narrow(expression(args[0]))]);
      }
      case 'terrain': return;                                   // built up front; 'screen' fills both pages with it
      case 'buffer': case 'picload': case 'gsel': return;       // pictures are loaded at build time (loadPictures)
      case 'mmload': return;                                    // converted at build time
      case 'mmplay': {
        // stat: 0 playing, 1 the device did not answer (nothing plays), 2 no such tune or device
        need(1, 3);
        if (!graphics.hsp_mmplay) { ir.store(INT === I16 ? k16(2) : k32(2), bindTarget('stat', 'int', node.token).global); return; }   // no 'mmload': no tune
        const result = ir.call(I16, graphics.hsp_mmplay, [narrow(expression(args[0])), args[1] ? narrow(expression(args[1])) : k16(0), args[2] ? narrow(expression(args[2])) : k16(0)]);
        ir.store(INT === I16 ? result : ir.convert(Op.SEXT, I32, result), bindTarget('stat', 'int', node.token).global);
        return;
      }
      case 'mmstop': need(0, 0); if (!graphics.hsp_mmstop) return; return call('hsp_mmstop', []);   // nothing loaded: nothing to stop
      case 'gmode': if (graphics.hsp_gfx_gmode) ir.store(constInt(I8, args[0].value), graphics.hsp_gfx_gmode); return;
      case 'gcopy': return call('hsp_gcopy', [k16(args[0].value), ...args.slice(1).map(coord)]);
      case 'gzoom': return call('hsp_gzoom', [coord(args[0]), coord(args[1]), k16(args[2].value), ...args.slice(3, 7).map(coord)]);
      case 'celload': {
        // stat = the window id the picture went to
        ir.store(INT === I16 ? k16(node.celId) : k32(node.celId), bindTarget('stat', 'int', node.token).global);
        return;
      }
      case 'celdiv': return;
      case 'celput': {
        if (!graphics.hsp_gcopy) bad("'celput' needs the 160x200 map screen (screen 0,160,200,24,2).", node);
        const cel = node.cel, count = cel.cols * cel.rows;
        const n = coord(args[1]);
        const draw = main.createBlock('cel_draw'), done = main.createBlock('cel_done');
        ir.condbr(ir.icmp('ult', n, k16(count)), draw, done);          // a cell number outside the sheet draws nothing
        ir.setBlock(draw);
        const x0 = ir.load(I16, graphics.hsp_gfx_posx), y0 = ir.load(I16, graphics.hsp_gfx_posy);
        const col = ir.binary(Op.SREM, I16, n, k16(cel.cols)), row = ir.binary(Op.SDIV, I16, n, k16(cel.cols));
        if (cel.cx || cel.cy) { call('hsp_posx', [ir.binary(Op.SUB, I16, x0, k16(cel.cx))]); call('hsp_posy', [ir.binary(Op.SUB, I16, y0, k16(cel.cy))]); }
        call('hsp_gcopy', [k16(cel.id), ir.binary(Op.MUL, I16, col, k16(cel.cw)), ir.binary(Op.MUL, I16, row, k16(cel.ch)), k16(cel.cw), k16(cel.ch)]);
        call('hsp_posx', [ir.binary(Op.ADD, I16, x0, k16(cel.cw))]);   // pos moves right by the cell width, as in HSP
        call('hsp_posy', [y0]);
        ir.br(done);
        ir.setBlock(done);
        return;
      }
      case 'terrmap': {
        if (graphicsAdded.geometry.width === 160) {
          // terrmap row,col,tile: put tile `tile` in column `col` (0-9) of map row `row` (the rows of the map are tile-high
          // bands of the world: row r is world rows r*h to r*h+h-1; only the last few rows are kept, so set rows just ahead
          // of the scroll). The screen changes when the scroll reaches the row (or at 'terrfill').
          need(3, 3);
          return call('hsp_terrmap', [narrow(expression(args[0])), narrow(expression(args[1])), narrow(expression(args[2]))]);
        }
        // terrmap slot,tile: put terrain tile `tile` (0 = the first 'terrain' command) in map slot `slot` (0 = left).
        // The screen does not change until 'terrfill'; objects erased before then already show the new tile.
        need(2, 2);
        return call('hsp_terrmap', [narrow(expression(args[0])), narrow(expression(args[1]))]);
      }
      case 'terrcell': {
        // terrcell row,col[,r0,r1] (160x200 map screen): draw map cell (row,col) again wherever it is in view, so a terrmap
        // change to a row already on the screen shows (a destroyed building, a station's next frame). Only tile rows r0 to
        // r1-1 when given. The page being drawn gets it at once, the shown page just after the next redraw.
        need(2, 4);
        if (args.length === 3) bad("'terrcell' takes row,col or row,col,first row,end row.", node);
        if (graphicsAdded.geometry.width !== 160) bad("'terrcell' needs the tile-map screen: screen 0,160,200,24,2.", node);
        const rows = args.length === 4 ? [narrow(expression(args[2])), narrow(expression(args[3]))] : [k16(0), k16(255)];
        return call('hsp_terrcell', [narrow(expression(args[0])), narrow(expression(args[1])), ...rows]);
      }
      case 'terrback': {
        // terrback tile (CoCo extension, 160x200 map screen): redraw every see-through tile (terrain flag 8) over ground
        // tile `tile`, so stations and the like stand on the stage's own ground. It changes the tiles, not the screen: call
        // it while none of them is in view (about 0.1 s for 25 tiles of 24 rows).
        need(1, 1);
        if (graphicsAdded.geometry.width !== 160) bad("'terrback' needs the tile-map screen: screen 0,160,200,24,2.", node);
        if (!graphics.hsp_terrback) bad("'terrback' needs see-through terrain tiles (terrain flag 8).", node);
        return call('hsp_terrback', [narrow(expression(args[0]))]);
      }
      case 'terrfill': {
        // terrfill: copy the terrain map into every row of both pages (about 0.3 s at 1.79 MHz).
        need(0, 0);
        if (!graphicsAdded.paged) bad("'terrfill' needs a double-buffered screen: screen 0,256,200,24,2.", node);
        return call('hsp_terrain', []);
      }
      case 'cls': {
        need(0, 1);
        // cls 0..4 are white .. black in HSP; they pick the closest palette entry.
        const shade = [6, 5, 4, 2, 0];
        if (args[0] && args[0].type !== 'int') bad("'cls' needs a constant 0 to 4.", args[0]);
        const mode = args[0]?.value ?? 0;
        if (mode < 0 || mode > 4) bad("'cls' modes are 0 to 4.", args[0]);
        return call('hsp_cls', [k16(shade[mode])]);
      }
      case 'color': {
        need(3, 3);
        if (args.some(arg => typeOf(arg) !== 'int')) bad("'color' needs whole-number red, green and blue.", node);
        if (args.every(arg => arg.type === 'int')) return call('hsp_color', [k16(nearestColor(args[0].value, args[1].value, args[2].value))]);
        graphicsAdded.defineColor3();                            // a value known only at run time: the closest of the palette colors is looked up then
        return call('hsp_color3', args.map(coord));
      }
      case 'hsvcolor': {
        // hue 0-191 (six steps of 32, wrapping), saturation and value 0-255: worked out at build time, then the nearest palette entry.
        need(3, 3);
        if (args.some(arg => arg.type !== 'int')) bad("'hsvcolor' needs constant hue, saturation and value; use 'palcolor' to pick a palette entry by number.", node);
        const [hue, sat, val] = args.map(arg => arg.value);
        const v = val & 255, s = sat & 255, h = ((hue % 192) + 192) % 192;
        const sector = Math.floor(h / 32), t = h % 32;
        const level = k => Math.floor((v * (8160 - k) + 4080) / 8160);
        const low = level(s * 32), rising = level(s * t), falling = level(s * (32 - t));
        const [r, g, b] = [[v, falling, low], [rising, v, low], [low, v, falling], [low, rising, v], [falling, low, v], [v, low, rising]][sector];
        return call('hsp_color', [k16(nearestColor(r, g, b))]);
      }
      case 'rgbcolor': {
        need(1, 1);
        if (args[0].type !== 'int') bad("'rgbcolor' needs a constant color code such as $ff8000; use 'palcolor' to pick a palette entry by number.", node);
        const code = args[0].value;
        return call('hsp_color', [k16(nearestColor((code >> 16) & 255, (code >> 8) & 255, code & 255))]);
      }
      case 'palcolor': need(1, 1); return call('hsp_color', [narrow(expression(args[0]))]);
      case 'pset': need(2, 2); return call('hsp_pset', args.map((arg, i) => (arg.omitted ? here(i) : coord(arg))));
      case 'boxf': need(4, 4); return call('hsp_boxf', args.map(corner));
      case 'pos': {
        need(2, 2);
        if (!args[0].omitted) call('hsp_posx', [coord(args[0])]);
        if (!args[1].omitted) call('hsp_posy', [coord(args[1])]);
        return;
      }
      case 'line': {
        need(2, 4);
        const values = args.map(coord);
        if (args[2] && !args[2].omitted) call('hsp_posx', [values[2]]);
        if (args[3] && !args[3].omitted) call('hsp_posy', [values[3]]);
        return call('hsp_lineto', [values[0], values[1]]);
      }
      case 'circle': {
        need(4, 5);
        const values = args.map((arg, i) => (i < 4 ? corner(arg, i) : coord(arg)));
        return call('hsp_circle', [...values.slice(0, 4), values[4] ?? k16(1)]);
      }
    }
    return bad(`Unsupported graphics command '${node.name}'.`, node);
  }

  function zeroArray(array) {
    zeroRoutine ??= addZeroRoutine(module);
    ir.call(IRType.VOID, zeroRoutine, [array.global, k16(array.bytes)]);
  }

  // ---- reals: 16.16 fixed point in an int (see hsp-reals.js) ----
  const truncReal = raw => {
    const bias = ir.binary(Op.LSHR, I32, ir.binary(Op.ASHR, I32, raw, k32(31)), k32(16));   // 0xFFFF when negative
    return ir.binary(Op.ASHR, I32, ir.binary(Op.ADD, I32, raw, bias), k32(16));
  };
  // The raw 16.16 value of any numeric expression (an int is shifted up).
  const realOf = node => (typeOf(node) === 'dbl' ? realValue(node) : ir.binary(Op.SHL, I32, expression(node), k32(16)));
  const realMath = (op, left, right) => {
    switch (op) {
      case '+': return ir.binary(Op.ADD, I32, left, right);
      case '-': return ir.binary(Op.SUB, I32, left, right);
      case '*': return ir.call(I32, reals().hsp_fmul, [left, right]);
      case '/': guardDivisor(right); return ir.call(I32, reals().hsp_fdiv, [left, right]);
      case '\\': guardDivisor(right); return ir.binary(Op.SREM, I32, left, right);
    }
    throw new CompileError(`Operator '${op}' is not supported on reals.`, null);
  };

  function realValue(node) {
    switch (node.type) {
      case 'real': return constInt(I32, node.value);
      case 'var': {
        if (arrays.has(node.name)) { const array = arrays.get(node.name); return loadElement(array, elementAddress(array, [])); }
        return ir.load(I32, variables.get(node.name).global);
      }
      case 'index': {
        if (isBuiltin(node)) return realFunction(node);
        const array = arrayOf(node);
        return loadElement(array, elementAddress(array, node.args));
      }
      case 'unary': return ir.unary(Op.NEG, I32, realOf(node.value));
      case 'binary': {
        const left = realValue(node.left);
        return realMath(node.op, left, realOf(node.right));
      }
    }
    return bad(`Unsupported expression '${node.type}'.`, node);
  }

  function realFunction(node) {
    const r = reals();
    const args = node.args.map(arg => realOf(arg));
    switch (node.name) {
      case 'double': return args[0];
      case 'sin': return ir.call(I32, r.hsp_fsin, [args[0]]);
      case 'cos': return ir.call(I32, r.hsp_fcos, [args[0]]);
      case 'tan': {
        const cosine = ir.call(I32, r.hsp_fcos, [args[0]]);
        guardDivisor(cosine);
        return ir.call(I32, r.hsp_fdiv, [ir.call(I32, r.hsp_fsin, [args[0]]), cosine]);
      }
      case 'atan': return args.length === 1 ? ir.call(I32, r.hsp_fatan, [args[0]]) : ir.call(I32, r.hsp_fatan2, [args[0], args[1]]);
      case 'sqrt': return ir.call(I32, r.hsp_fsqrt, [args[0]]);
      case 'powf': return ir.call(I32, r.hsp_fpow, [args[0], args[1]]);
      case 'expf': return ir.call(I32, r.hsp_fexp, [args[0]]);
      case 'logf': return ir.call(I32, r.hsp_flog, [args[0]]);
      case 'deg2rad': return ir.binary(Op.SDIV, I32, ir.call(I32, r.hsp_fmul, [args[0], k32(205887)]), k32(180));
      case 'rad2deg': return ir.call(I32, r.hsp_fdiv, [ir.binary(Op.MUL, I32, args[0], k32(180)), k32(205887)]);
      case 'absf': {
        const mask = ir.binary(Op.ASHR, I32, args[0], k32(31));
        return ir.binary(Op.SUB, I32, ir.binary(Op.XOR, I32, args[0], mask), mask);
      }
      case 'limitf': return ir.call(I32, r.hsp_flimit, args);
    }
    return bad(`'${node.name}' does not give a real.`, node);
  }

  function assignReal(node, valueType) {
    if (node.op === '=' && valueType !== 'dbl') bad(`Variable '${node.name}' would change from a real to an integer; that is not supported.`, node);
    if (!'=+-*/\\'.includes(node.op)) bad(`Operator '${node.op}=' is not supported on reals.`, node);
    const target = bindTarget(node.name, 'dbl', node.token).global;
    let value = realOf(node.value);
    if (node.op !== '=') value = realMath(node.op, ir.load(I32, target), value);
    ir.store(value, target);
  }

  function assignRealElement(node, array, valueType) {
    if (node.op === '=' && valueType !== 'dbl') bad('A ddim array holds reals; write 2.0 instead of 2 (HSP refuses this too).', node.value);
    if (!'=+-*/\\'.includes(node.op)) bad(`Operator '${node.op}=' is not supported on reals.`, node);
    let value = realOf(node.value);
    const pointer = elementAddress(array, node.index ?? []);
    if (node.op !== '=') value = realMath(node.op, loadElement(array, pointer), value);
    storeElement(array, value, pointer);
  }

  function assignElement(node) {
    const array = arrays.get(node.name);
    if (node.index) arrayOf({ name: node.name, args: node.index, token: node.token });
    const valueType = typeOf(node.value);
    if (valueType === 'str') bad('Arrays hold numbers; string arrays are not supported yet.', node.value);
    node.index?.forEach(arg => { if (typeOf(arg) !== 'int') bad('Array subscripts must be integers.', arg); });
    if (array.real) return assignRealElement(node, array, valueType);
    if (valueType === 'dbl') bad("This array holds integers; use ddim for reals (HSP refuses this too).", node.value);
    let value = expression(node.value);
    const pointer = elementAddress(array, node.index ?? []);
    if (node.op !== '=') {
      if ((node.op === '/' || node.op === '\\') && !(node.value.type === 'int' && node.value.value !== 0)) guardDivisor(value);
      value = ir.binary(arithmetic[node.op], INT, loadElement(array, pointer), value);
    }
    storeElement(array, value, pointer);
  }

  const toI16 = value => (INT === I16 ? value : ir.convert(Op.TRUNC, I16, value));
  const fromI16 = (value, signed) => (INT === I16 ? value : ir.convert(signed ? Op.SEXT : Op.ZEXT, INT, value));

  // strf's format is parsed at build time: %[flags][width][.precision]type with
  // type d i u x X o c s, or %%. Anything else is refused with a clear message.
  function parseFormat(text, token) {
    const items = [];
    let literal = '';
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== '%') { literal += text[i]; continue; }
      const match = /^%([-+ 0#]*)(\d*)(?:\.(\d*))?([a-zA-Z%])/.exec(text.slice(i));
      if (!match) throw new CompileError('strf: this format specifier is not understood.', token);
      const [all, flags, width, precision, type] = match;
      if (type === '%') { literal += '%'; i += all.length - 1; continue; }
      if (flags.includes('#')) throw new CompileError("strf: the '#' flag is not supported.", token);
      if ('eEgGa'.includes(type)) throw new CompileError("strf: '%" + type + "' is not supported (use %f).", token);
      if (!'diuxXocsf'.includes(type)) throw new CompileError(`strf: '%${type}' is not supported.`, token);
      if (type === 's' && precision !== undefined) throw new CompileError("strf: a precision on '%s' is not supported.", token);
      if (literal) items.push({ literal });
      literal = '';
      items.push({
        type, left: flags.includes('-'), zero: flags.includes('0'), plus: flags.includes('+'), space: flags.includes(' '),
        width: width ? Number(width) : 0, precision: precision === undefined ? null : Number(precision || 0),
      });
      i += all.length - 1;
    }
    if (literal) items.push({ literal });
    return items;
  }
  function formatOf(node) {
    const [format, ...args] = node.args;
    if (format.type !== 'str') bad('strf needs its format written as a string in quotes.', node);
    const items = parseFormat(format.value, node.token);
    const specs = items.filter(item => item.type);
    if (specs.length !== args.length) bad(`strf: the format has ${specs.length} value(s) but ${args.length} were given.`, node);
    specs.forEach((spec, k) => {
      const given = typeOf(args[k]);
      if (spec.type === 's' ? given === 'int' : given === 'str') bad(`strf: '%${spec.type}' needs ${spec.type === 's' ? 'a string' : 'a number'}.`, args[k]);
      if (spec.width > 255) bad('strf: widths above 255 are not supported.', node);
    });
    return { items, args };
  }

  function builtinType(node) {
    const arity = builtins[node.name];
    if (arity >= 0 && node.args.length !== arity) bad(`'${node.name}' takes ${arity} argument(s).`, node);
    const want = (arg, kind) => { if (typeOf(arg) !== kind) bad(`'${node.name}' needs ${kind === 'str' ? 'a string' : 'an integer'} here.`, arg); };
    switch (node.name) {
      case 'strlen': want(node.args[0], 'str'); return 'int';
      case 'ginfo': case '__gcolor': case '__gsetcolor': return 'int';
      case '__picget': case '__picinfo': case '__gcrect': case '__gzrow': return 'int';
      case 'gettime': if (typeOf(node.args[0]) !== 'int') bad("'gettime' takes a number from 0 to 7.", node.args[0]); return 'int';
      case 'varptr':
        if (node.args[0].type !== 'var') bad("'varptr' needs the name of a variable: varptr(a).", node.args[0]);
        return 'int';
      case 'vartype': case 'varsize':
        if (!(node.name === 'vartype' && node.args[0].type === 'str') && node.args[0].type !== 'var') bad(`'${node.name}' needs the name of a variable${node.name === 'vartype' ? ' or a type name in quotes' : ''}: ${node.name}(a).`, node.args[0]);
        return 'int';
      case 'length': case 'length2': case 'length3': case 'length4':
        if (node.args[0].type !== 'var') bad(`'${node.name}' needs the name of an array: ${node.name}(a).`, node.args[0]);
        return 'int';
      case 'instr': want(node.args[0], 'str'); want(node.args[1], 'int'); want(node.args[2], 'str'); return 'int';
      case 'strmid': want(node.args[0], 'str'); want(node.args[1], 'int'); want(node.args[2], 'int'); return 'str';
      case 'str': if (typeOf(node.args[0]) === 'str') bad("'str' needs a number here.", node.args[0]); return 'str';
      case 'int': typeOf(node.args[0]); return 'int';
      case 'powf': case 'expf': case 'logf': {
        const count = node.name === 'powf' ? 2 : 1;
        if (INT !== I32) bad('Real numbers need 32-bit ints (not #int16).', node);
        if (node.args.length !== count) bad(`'${node.name}' takes ${count} argument${count > 1 ? 's' : ''}.`, node);
        node.args.forEach(arg => { if (typeOf(arg) === 'str') bad(`'${node.name}' needs numbers.`, arg); });
        return 'dbl';
      }
      case 'atan':
        if (node.args.length < 1 || node.args.length > 2) bad("'atan' takes one or two arguments.", node);
        node.args.forEach(arg => { if (typeOf(arg) === 'str') bad("'atan' needs numbers.", arg); });
        return 'dbl';
      case 'double':
        if (INT !== I32) bad('Real numbers need 32-bit ints (not #int16).', node);
        if (typeOf(node.args[0]) === 'str') bad("double() of text is not supported yet.", node.args[0]);
        return 'dbl';
      case 'sin': case 'cos': case 'tan': case 'sqrt': case 'deg2rad': case 'rad2deg': case 'absf': case 'limitf':
        if (INT !== I32) bad('Real numbers need 32-bit ints (not #int16).', node);
        node.args.forEach(arg => { if (typeOf(arg) === 'str') bad(`'${node.name}' needs numbers.`, arg); });
        return 'dbl';
      case 'strf': if (!node.args.length) bad("'strf' needs a format string.", node); formatOf(node); return 'str';
      default: peekTarget(node.args[0], node.name); want(node.args[1], 'int'); return 'int';
    }
  }

  function builtinValue(node) {
    typeOf(node);
    switch (node.name) {
      case 'length': case 'length2': case 'length3': case 'length4': {
        // The sizes are fixed when the program is built, so this is a constant. A name that is not an array has one element.
        const name = node.args[0].name;
        const shape = arrays.get(name)?.sizes ?? sarrays.get(name)?.sizes ?? [1];
        const at = Number(node.name.slice(6) || 1) - 1;
        return imm(shape[at] ?? 0);
      }
      case 'vartype': {
        // The type number of a variable, or of a type name: 1 label, 2 str, 3 double, 4 int, 5 struct (what HSP reports).
        const arg = node.args[0];
        if (arg.type === 'str') {
          const number = { label: 1, str: 2, double: 3, int: 4, struct: 5 }[arg.value];
          if (number === undefined) bad(`'vartype' knows the names "label", "str", "double", "int" and "struct", not "${arg.value}".`, arg);
          return imm(number);
        }
        return imm({ str: 2, dbl: 3, int: 4 }[typeOf(arg)]);
      }
      case 'gettime': return imm(0);       // no clock on a CoCo: year, month, day, hour and the rest are all 0
      case '__picinfo': {
        if (!graphics?.hsp_picinfo) bad("'gcopy' needs a picture: 'buffer', 'picload', 'gsel 0' first.", node);
        ir.call(IRType.VOID, graphics.hsp_picinfo, node.args.map(coord));
        return fromI16(ir.load(I16, graphics.hsp_pickv), false);
      }
      case '__gzrow': {
        if (!graphics?.hsp_gzrow) bad("'gzoom' needs a picture: 'buffer', 'picload', 'gsel 0' first.", node);
        ir.call(IRType.VOID, graphics.hsp_gzrow, node.args.map(coord));
        return fromI16(ir.load(I16, graphics.hsp_pickv), false);
      }
      case '__gcrect': {
        if (!graphics?.hsp_gcrect) bad("'gcopy' needs a picture: 'buffer', 'picload', 'gsel 0' first.", node);
        return fromI16(ir.call(I16, graphics.hsp_gcrect, node.args.map(coord)), true);
      }
      case '__picget': {
        // The palette entry of pixel (x,y) of picture id, or -1 outside the picture (used by grotate's library routine).
        if (!graphics?.hsp_picget) bad("'grotate' needs a picture: 'buffer', 'picload', 'gsel 0' first, on the 160x200 map screen.", node);
        ir.call(IRType.VOID, graphics.hsp_picget, node.args.map(coord));
        return fromI16(ir.load(I16, graphics.hsp_pickv), true);
      }
      case 'varptr': {
        // Where a variable lives, as a 16-bit address (0 to 65535): its first byte. The 6809 keeps an int with its high byte
        // first, so peek and wpeek turn that around for you (as they do from a variable's name); a raw read at this address sees the 6809's order.
        const name = node.args[0].name;
        if (sarrays.has(name)) bad("'varptr' on a string array is not supported; use a plain sdim variable.", node.args[0]);
        const target = peekTarget(node.args[0], 'varptr');
        return fromI16(ir.convert(Op.PTRTOINT, I16, target.base), false);
      }
      case 'varsize': {
        // The bytes a variable holds, as HSP counts them: 4 for an int and 8 for a real (an array is that times its elements).
        // A text variable gives its buffer, which is what the program asked for: HSP never makes one smaller than 64 bytes, this compiler does.
        const name = node.args[0].name;
        const count = shape => shape.reduce((a, b) => a * b, 1);
        if (arrays.has(name)) return imm(count(arrays.get(name).sizes) * (arrays.get(name).real ? 8 : 4));
        if (sarrays.has(name)) return imm(sarrays.get(name).cap);
        const type = typeOf(node.args[0]);
        return imm(type === 'str' ? variables.get(name).capacity : type === 'dbl' ? 8 : 4);
      }
      case '__gcolor': case '__gsetcolor': {
        // For emes (hsp-strlib.js): the drawing color as it is stored, so it can be put back.
        if (!graphicsAdded) bad("'emes' and 'textmode' need a graphics screen: use 'screen' first.", node);
        if (node.name === '__gcolor') return fromI16(ir.convert(Op.ZEXT, I16, ir.load(I8, graphics.hsp_gfx_cur)), true);
        ir.store(ir.convert(Op.TRUNC, I8, narrow(expression(node.args[0]))), graphics.hsp_gfx_cur);
        return imm(0);
      }
      case 'ginfo': {
        // ginfo(n) with a constant n. What a CoCo screen has to report: its size (as the window and the display too) and the
        // drawing position and color. The mouse, windows, object ids and the like give 0: there are none.
        if (node.args[0].type !== 'int') bad("'ginfo' needs a constant number: ginfo(10) is the screen width.", node.args[0]);
        const n = node.args[0].value;
        const screen = what => { if (!graphicsAdded) bad(`'ginfo(${n})' needs a graphics screen: use 'screen' first.`, node); return graphicsAdded.geometry[what]; };
        if ([10, 12, 20, 26].includes(n)) return imm(screen('width') * (screen('width') === 160 ? 1 : 1));
        if ([11, 13, 21, 27].includes(n)) return imm(screen('height'));
        if (n === 22 || n === 23) { screen('width'); return fromI16(ir.load(I16, graphics[n === 22 ? 'hsp_gfx_posx' : 'hsp_gfx_posy']), true); }
        if (n >= 16 && n <= 18) {
          screen('width');
          if (paletteChanged) bad("'ginfo_r', 'ginfo_g' and 'ginfo_b' report the standard palette; this program changes it with 'palrgb' or 'palette'.", node);
          paletteInfoUsed = true;
          const levels = paletteRGB.map(c => Math.min(3, Math.round(c[n - 16] / 85)));
          let packed = 0;
          levels.forEach((level, index) => { packed |= level << (2 * index); });
          const entry = ir.convert(Op.ZEXT, I32, ir.binary(Op.AND, I16, ir.convert(Op.ZEXT, I16, ir.binary(Op.UDIV, I8, ir.load(I8, graphics.hsp_gfx_cur), constInt(I8, 17))), k16(15)));
          const shifted = ir.binary(Op.LSHR, I32, constInt(I32, packed | 0), ir.binary(Op.SHL, I32, entry, constInt(I32, 1)));
          return ir.binary(Op.MUL, I32, ir.binary(Op.AND, I32, shifted, constInt(I32, 3)), constInt(I32, 85));
        }
        if (n === 14 || n === 15) { screen('width'); return fromI16(ir.load(I16, graphicsAdded.mesSize()[n - 14]), true); }
        if (n === 19 || n === 2 || n === 3 || (n >= 0 && n <= 9) || [24, 25].includes(n)) {
          // 3 (the selected screen) is 0, the only one.
          return imm(0);
        }
        bad(`'ginfo(${n})' is not available on a CoCo.`, node);
      }
      case 'strlen': {
        const text = addressOf(node.args[0]);
        const length = ir.call(I16, strings().hsp_slen, [text.pointer]);
        if (text.temporary) release();
        return fromI16(length, false);
      }
      case 'instr': {
        const text = addressOf(node.args[0]);
        const start = toI16(expression(node.args[1]));
        const pattern = addressOf(node.args[2]);
        const at = ir.call(I16, strings().hsp_sinstr, [text.pointer, start, pattern.pointer]);
        if (pattern.temporary) release();
        if (text.temporary) release();
        return fromI16(at, true);
      }
      case 'int': {
        if (typeOf(node.args[0]) !== 'str') return expression(node.args[0]);
        const text = addressOf(node.args[0]);
        const value = ir.call(I32, strings().hsp_satoi, [text.pointer]);
        if (text.temporary) release();
        return INT === I32 ? value : ir.convert(Op.TRUNC, I16, value);
      }
      default: return peek(node);
    }
  }

  // Appends the text of a string function (strmid, str, strf) to a buffer.
  function appendCall(buffer, node, cap) {
    typeOf(node);
    if (node.name === 'str') {
      if (typeOf(node.args[0]) === 'dbl') ir.call(IRType.VOID, reals().hsp_sfix, [buffer, realValue(node.args[0]), k16(6), k16(1), k16(0), k16(cap)]);
      else ir.call(IRType.VOID, strings().hsp_sint, [buffer, wide(expression(node.args[0])), k16(cap)]);
    } else if (node.name === 'strmid') {
      const text = addressOf(node.args[0]);
      const start = toI16(expression(node.args[1]));
      const length = toI16(expression(node.args[2]));
      ir.call(IRType.VOID, strings().hsp_smid, [buffer, text.pointer, start, length, k16(cap)]);
      if (text.temporary) release();
    } else if (node.name === 'strf') {
      appendFormat(buffer, node, cap);
    } else {
      bad(`'${node.name}' does not give a string.`, node);
    }
  }

  function appendFormat(buffer, node, cap) {
    const { items, args } = formatOf(node);
    let next = 0;
    // Appends a ready-made field, padded with spaces to the width.
    const field = (pointer, item) => {
      if (!item.width) { ir.call(IRType.VOID, strings().hsp_sappend, [buffer, pointer, k16(cap)]); return; }
      const gap = ir.binary(Op.SUB, I16, k16(item.width), ir.call(I16, strings().hsp_slen, [pointer]));
      if (!item.left) ir.call(IRType.VOID, strings().hsp_spad, [buffer, gap, k8(32), k16(cap)]);
      ir.call(IRType.VOID, strings().hsp_sappend, [buffer, pointer, k16(cap)]);
      if (item.left) ir.call(IRType.VOID, strings().hsp_spad, [buffer, gap, k8(32), k16(cap)]);
    };
    for (const item of items) {
      if (item.literal !== undefined) {
        ir.call(IRType.VOID, strings().hsp_sappend, [buffer, out.constant(item.literal), k16(cap)]);
        continue;
      }
      const arg = args[next++];
      if (item.type === 's') {
        const text = addressOf(arg);
        field(text.pointer, item);
        if (text.temporary) release();
      } else if (item.type === 'f') {
        const raw = realOf(arg);
        const sign = item.plus ? 2 : item.space ? 3 : 1;
        const zeroWidth = item.zero && !item.left ? item.width : 0;
        const call = target => ir.call(IRType.VOID, reals().hsp_sfix, [target, raw, k16(item.precision ?? 6), k16(sign), k16(zeroWidth), k16(target === buffer ? cap : scratchCapacity)]);
        if (!item.width) call(buffer);
        else {
          const holder = acquire();
          call(holder);
          field(holder, item);
          release();
        }
      } else if (item.type === 'c') {
        const holder = acquire();
        ir.call(IRType.VOID, strings().hsp_sputc, [holder, ir.convert(Op.TRUNC, I8, wide(expression(arg))), k16(scratchCapacity)]);
        field(holder, item);
        release();
      } else {
        const signed = item.type === 'd' || item.type === 'i';
        const radix = { d: 10, i: 10, u: 10, x: 16, X: 16, o: 8 }[item.type];
        const raw = expression(arg);
        const value = !signed && INT === I16 ? ir.convert(Op.ZEXT, I32, raw) : wide(raw);
        const sign = signed ? (item.plus ? 2 : item.space ? 3 : 1) : 0;
        const precision = item.precision ?? 0;
        const zeroWidth = item.precision === null && item.zero && !item.left ? item.width : 0;
        const call = target => ir.call(IRType.VOID, strings().hsp_snum, [target, value, k16(radix), k16(item.type === 'X' ? 1 : 0), k16(sign), k16(precision), k16(zeroWidth), k16(target === buffer ? cap : scratchCapacity)]);
        if (!item.width) call(buffer);
        else {
          const holder = acquire();
          call(holder);
          field(holder, item);
          release();
        }
      }
    }
  }

  // peek/poke address a variable's bytes the way HSP lays them out: a string is its
  // text, an int or array is its little-endian image. The 6809 stores ints big-endian,
  // so each byte offset is mapped into its element (eb bytes per element).
  function peekTarget(node, command) {
    if (node.type !== 'var') bad(`'${command}' needs a variable name first.`, node);
    if (sarrays.has(node.name)) bad(`'${command}' on a string array is not supported; use a plain sdim variable.`, node);
    const array = arrays.get(node.name);
    if (array) return { base: array.global, bytes: array.bytes, eb: array.bits / 8 };
    const variable = variables.get(node.name);
    if (!variable) bad(`'${command}': '${node.name}' has not been given a value yet.`, node);
    if (variable.type === 'dbl') bad(`'${command}' on reals is not supported.`, node);
    return variable.type === 'str'
      ? { base: variable.global, bytes: variable.capacity, eb: 1, text: true }
      : { base: variable.global, bytes: intBytes, eb: intBytes };
  }
  function byteAddress(target, offset) {
    if (target.eb === 1) return ir.binary(Op.ADD, IRType.PTR, target.base, offset);
    const within = ir.binary(Op.AND, I16, offset, k16(target.eb - 1));
    const swapped = ir.binary(Op.SUB, I16, ir.binary(Op.ADD, I16, offset, k16(target.eb - 1)), ir.binary(Op.SHL, I16, within, k16(1)));
    return ir.binary(Op.ADD, IRType.PTR, target.base, swapped);
  }
  function checkedOffset(target, indexNode, width, command) {
    if (target.bytes < width) bad(`'${command}' needs at least ${width} bytes; this variable has ${target.bytes}.`, indexNode);
    const raw = expression(indexNode);
    const ok = main.createBlock('offset_ok');
    ir.condbr(ir.icmp('ult', raw, imm(target.bytes - width + 1)), ok, fatal('ARRAY OVERFLOW'));
    ir.setBlock(ok);
    return toI16(raw);
  }
  function peek(node) {
    const width = peekWidths[node.name];
    const target = peekTarget(node.args[0], node.name);
    const offset = checkedOffset(target, node.args[1], width, node.name);
    let total = null;
    for (let k = 0; k < width; k++) {
      const at = k ? ir.binary(Op.ADD, I16, offset, k16(k)) : offset;
      let byte = ir.convert(Op.ZEXT, I32, ir.load(I8, byteAddress(target, at)));
      if (k) byte = ir.binary(Op.SHL, I32, byte, k32(8 * k));
      total = total ? ir.binary(Op.OR, I32, total, byte) : byte;
    }
    return INT === I32 ? total : ir.convert(Op.TRUNC, I16, total);
  }
  function poke(node) {
    const command = { 1: 'poke', 2: 'wpoke', 4: 'lpoke' }[node.width];
    const target = peekTarget({ type: 'var', name: node.name, token: node.token }, command);
    if (typeOf(node.value) === 'str') {
      if (node.width !== 1 || !target.text) bad("Only 'poke' into a string variable can take a string value.", node.value);
      const offset = checkedOffset(target, node.index, 1, command);
      const text = addressOf(node.value);
      const room = ir.binary(Op.SUB, I16, k16(target.bytes), offset);
      ir.call(IRType.VOID, strings().hsp_spoke, [byteAddress(target, offset), text.pointer, room]);
      if (text.temporary) release();
      return;
    }
    const offset = checkedOffset(target, node.index, node.width, command);
    const value = wide(expression(node.value));
    for (let k = 0; k < node.width; k++) {
      const at = k ? ir.binary(Op.ADD, I16, offset, k16(k)) : offset;
      const part = k ? ir.binary(Op.LSHR, I32, value, k32(8 * k)) : value;
      ir.store(ir.convert(Op.TRUNC, I8, part), byteAddress(target, at));
    }
  }

  // input name: one typed line (text mode only; the ROM is paged out under a screen). A string variable takes the
  // text; an int variable takes its number (int() rules). A new variable becomes a string.
  let inputRef = null;
  function inputStatement(node) {
    if (graphics) bad("'input' works in text mode only: a program with a screen cannot read a typed line yet.", node);
    if (!inputRef) {
      assemblyObjects.push({ name: 'hsp_input.asm', text: inputAssembly() });
      inputRef = module.addGlobal(new GlobalValue('hsp_input', { isFunction: true }));
    }
    const known = variables.get(node.name);
    if (arrays.has(node.name) || sarrays.has(node.name) || known?.type === 'dbl') bad(`'input' needs a text or integer variable; '${node.name}' is not one.`, node);
    if (known?.type === 'int') {
      const buffer = acquire();
      ir.call(IRType.VOID, inputRef, [buffer, k16(scratchCapacity)]);
      const value = ir.call(I32, strings().hsp_satoi, [buffer]);
      release();
      ir.store(INT === I32 ? value : ir.convert(Op.TRUNC, I16, value), known.global);
      return;
    }
    const target = bindTarget(node.name, 'str', node.token);
    ir.call(IRType.VOID, inputRef, [target.global, k16(target.capacity)]);
  }

  // exist / bsave / bload on a Disk BASIC disk (text mode only: the disk ROM is paged out under a screen).
  // Sizes and offsets are clamped to what the variable holds, like HSP; a missing file, a full disk or a
  // disk error stops the program with FILE I/O ERROR (HSP's error 12).
  // speed fast | speed normal: a write to the SAM's speed registers ($FFD9 fast, $FFD8 normal). The disk commands slow
  // the CPU for each sector and put it back to fast afterwards when the program asked for fast.
  let speedFlag = null;
  // Two tiny assembly routines (a call is cheaper for the optimizer than inline assembly in a big function).
  let speedRefs = null;
  function speedRoutines() {
    if (!speedRefs) {
      assemblyObjects.push({
        name: 'hsp_speed.asm',
        text: ['        SECTION .text', '        EXPORT  hsp_spd_fast', '        EXPORT  hsp_spd_slow', 'hsp_spd_fast', '        STA     $FFD9', '        RTS', 'hsp_spd_slow', '        STA     $FFD8', '        RTS', ''].join('\n'),
      });
      speedRefs = {
        fast: module.addGlobal(new GlobalValue('hsp_spd_fast', { isFunction: true })),
        slow: module.addGlobal(new GlobalValue('hsp_spd_slow', { isFunction: true })),
      };
    }
    return speedRefs;
  }
  function speedStatement(node) {
    speedFlag ??= module.addGlobal(new GlobalValue('hsp_fastflag', { size: 1, linkage: 'internal' }));
    ir.call(IRType.VOID, node.fast ? speedRoutines().fast : speedRoutines().slow, []);
    ir.store(k8(node.fast ? 1 : 0), speedFlag);
  }
  let diskRefs = null;
  function disk() {
    if (!diskRefs) {
      assemblyObjects.push({ name: 'hsp_disk.asm', text: diskAssembly() });
      const routine = name => module.addGlobal(new GlobalValue(name, { isFunction: true }));
      const data = (name, size) => module.addGlobal(new GlobalValue(name, { size, linkage: 'internal' }));
      diskRefs = {
        ctx: data('hsp_dctx', DISK_CTX_SIZE), size: data('hsp_dsize', 4), count: data('hsp_dcount', 2),
        exist: routine('hsp_dexist'), save: routine('hsp_dbsave'), load: routine('hsp_dbload'), remove: routine('hsp_ddelete'),
      };
    }
    return diskRefs;
  }
  // A count or offset expression kept between 0 and `limit`, as an I16. A negative one becomes `whenNegative`: 0 for an offset,
  // the whole variable for a bsave/bload size (HSP's -1, "automatic"; real HSP takes any negative size that way).
  function clamped(node, limit, refs, whenNegative = 0) {
    const value = wide(expression(node));
    const negative = main.createBlock('file_neg');
    const check = main.createBlock('file_chk');
    const big = main.createBlock('file_big');
    const fits = main.createBlock('file_fit');
    const done = main.createBlock('file_done');
    ir.condbr(ir.icmp('slt', value, k32(0)), negative, check);
    ir.setBlock(negative); ir.store(k16(whenNegative), refs.count); ir.br(done);
    ir.setBlock(check); ir.condbr(ir.icmp('sgt', value, k32(limit)), big, fits);
    ir.setBlock(big); ir.store(k16(limit), refs.count); ir.br(done);
    ir.setBlock(fits); ir.store(ir.convert(Op.TRUNC, I16, value), refs.count); ir.br(done);
    ir.setBlock(done);
    return ir.load(I16, refs.count);
  }
  const fastNow = () => (speedFlag ? ir.convert(Op.ZEXT, I16, ir.load(I8, speedFlag)) : k16(0));
  // memfile var[,offset[,size]]: the variable stands in for a file named "MEM:something" (bload only here). The state is four values kept
  // at run time: where the variable starts, how its integers are laid out, where reading starts and how many bytes there are.
  let memRefs = null;
  const memState = () => (memRefs ??= {
    base: module.addGlobal(new GlobalValue('hsp_mf_base', { size: 2, linkage: 'internal' })), mask: module.addGlobal(new GlobalValue('hsp_mf_mask', { size: 2, linkage: 'internal' })),
    off: module.addGlobal(new GlobalValue('hsp_mf_off', { size: 2, linkage: 'internal' })), len: module.addGlobal(new GlobalValue('hsp_mf_len', { size: 2, linkage: 'internal' })),
    count: module.addGlobal(new GlobalValue('hsp_mf_tmp', { size: 2, linkage: 'internal' })),
  });
  function memfileStatement(node) {
    if (node.args.length > 3) bad("'memfile' takes a variable, an offset and a size.", node);
    const source = peekTarget(node.args[0], 'memfile');
    const mem = memState();
    const off = node.args[1] ? clamped(node.args[1], source.bytes, mem) : k16(0);
    ir.store(off, mem.off);
    // a size of 0 or none means the rest of the variable; a bigger one is cut to it
    const rest = ir.binary(Op.SUB, I16, k16(source.bytes), off);
    let len = rest;
    if (node.args[2]) {
      const asked = clamped(node.args[2], source.bytes, mem);
      const useRest = main.createBlock('mf_rest'), useAsked = main.createBlock('mf_asked'), done = main.createBlock('mf_done');
      ir.condbr(ir.binary(Op.OR, IRType.I1, ir.icmp('eq', asked, k16(0)), ir.icmp('ugt', asked, rest)), useRest, useAsked);
      ir.setBlock(useRest); ir.store(rest, mem.count); ir.br(done);
      ir.setBlock(useAsked); ir.store(asked, mem.count); ir.br(done);
      ir.setBlock(done);
      len = ir.load(I16, mem.count);
    }
    ir.store(ir.convert(Op.PTRTOINT, I16, source.base), mem.base);
    ir.store(k16(source.eb - 1), mem.mask);
    ir.store(len, mem.len);
  }
  // bload "MEM:name", var, size: copy up to `size` bytes (and no more than the stream holds) from the memfile variable; the rest of var stays.
  function memLoad(node) {
    if (node.args.length < 2 || node.args.length > 4) bad("'bload' takes a file name, a variable, a size and a file offset.", node);
    if (!memRefs) bad("'bload' from \"MEM:\" needs 'memfile' first.", node);
    const target = node.args[1].type === 'var' ? peekTarget(node.args[1], 'bload') : bad("'bload' needs a variable to load into.", node.args[1]);
    const mem = memState();
    const asked = node.args[2] ? clamped(node.args[2], target.bytes, mem, target.bytes) : k16(target.bytes);
    const length = ir.load(I16, mem.len);
    const none = ir.icmp('eq', ir.load(I16, mem.base), k16(0));
    const ready = main.createBlock('mf_ready');
    ir.condbr(none, fatal('FILE I/O ERROR'), ready);
    ir.setBlock(ready);
    const index = ir.alloca(2, 'mf_i'), limit = ir.alloca(2, 'mf_n');
    ir.store(k16(0), index);
    const useLen = main.createBlock('mf_uselen'), useAsk = main.createBlock('mf_useask'), loopHead = main.createBlock('mf_head'), body = main.createBlock('mf_body'), done = main.createBlock('mf_end');
    ir.condbr(ir.icmp('ult', length, asked), useLen, useAsk);
    ir.setBlock(useLen); ir.store(length, limit); ir.br(loopHead);
    ir.setBlock(useAsk); ir.store(asked, limit); ir.br(loopHead);
    ir.setBlock(loopHead);
    ir.condbr(ir.icmp('ult', ir.load(I16, index), ir.load(I16, limit)), body, done);
    ir.setBlock(body);
    const i = ir.load(I16, index);
    const at = ir.binary(Op.ADD, I16, ir.load(I16, mem.off), i);
    const within = ir.binary(Op.AND, I16, at, ir.load(I16, mem.mask));
    const swapped = ir.binary(Op.SUB, I16, ir.binary(Op.ADD, I16, at, ir.load(I16, mem.mask)), ir.binary(Op.SHL, I16, within, k16(1)));
    const from = ir.convert(Op.INTTOPTR, IRType.PTR, ir.binary(Op.ADD, I16, ir.load(I16, mem.base), swapped));
    ir.store(ir.load(I8, from), byteAddress(target, i));
    ir.store(ir.binary(Op.ADD, I16, i, k16(1)), index);
    ir.br(loopHead);
    ir.setBlock(done);
    ir.store(k16(0), mem.base);          // as in HSP, a memfile serves one load: the next "MEM:" load needs a new memfile
    statementOf({ type: 'assign', name: 'stat', op: '=', value: { type: 'int', value: 0, token: node.token }, token: node.token });
  }
  function fileStatement(node) {
    const command = node.command;
    if (node.args[0]?.type === 'str' && /^MEM:/i.test(node.args[0].value)) {
      if (command !== 'bload') bad(`'${command}' with a "MEM:" file is not supported (only 'bload' reads from a memfile).`, node.args[0]);
      return memLoad(node);
    }
    if (graphics) bad(`'${command}' works in text mode only: a program with a screen cannot reach the disk ROM yet.`, node);
    const [low, high] = { exist: [1, 1], delete: [1, 1], bload: [2, 4], bsave: [2, 4] }[command];
    if (node.args.length < low || node.args.length > high) {
      bad(command === 'exist' || command === 'delete' ? `'${command}' takes one file name.` : `'${command}' takes a file name, a variable, a size${command === 'bload' ? ' and a file offset' : ''}.`, node);
    }
    if (typeOf(node.args[0]) !== 'str') bad(`'${command}' needs the file name as text.`, node.args[0]);
    const refs = disk();
    const name = addressOf(node.args[0]);
    const check = result => {
      const ok = main.createBlock('file_ok');
      ir.condbr(ir.icmp('ne', result, k16(0)), fatal('FILE I/O ERROR'), ok);
      ir.setBlock(ok);
    };
    if (command === 'exist') {
      check(ir.call(I16, refs.exist, [refs.ctx, name.pointer, refs.size, fastNow()]));
      if (name.temporary) release();
      const value = ir.load(I32, refs.size);
      ir.store(INT === I32 ? value : ir.convert(Op.TRUNC, I16, value), bindTarget('strsize', 'int', node.token).global);
    } else if (command === 'delete') {
      check(ir.call(I16, refs.remove, [refs.ctx, name.pointer, fastNow()]));
      if (name.temporary) release();
    } else {
      const target = node.args[1].type === 'var' ? peekTarget(node.args[1], command) : bad(`'${command}' needs a variable to ${command === 'bsave' ? 'save' : 'load into'}.`, node.args[1]);
      const count = node.args[2] ? clamped(node.args[2], target.bytes, refs, target.bytes) : k16(target.bytes);
      const mask = k16(target.eb - 1);
      if (command === 'bsave') {
        const at = node.args[3];                              // HSP's default, -1, is "no offset"
        if (at && !(at.type === 'unary' && at.op === '-' && at.value?.type === 'int') && !(at.type === 'int' && at.value < 0)) bad("'bsave' with a file offset is not supported.", at);
        check(ir.call(I16, refs.save, [refs.ctx, name.pointer, target.base, count, mask, fastNow()]));
      } else {
        const skip = node.args[3] ? clamped(node.args[3], 65535, refs) : k16(0);
        check(ir.call(I16, refs.load, [refs.ctx, name.pointer, target.base, count, mask, skip, fastNow()]));
      }
      if (name.temporary) release();
    }
    statementOf({ type: 'assign', name: 'stat', op: '=', value: { type: 'int', value: 0, token: node.token }, token: node.token });
  }

  function assignStringElement(node) {
    const array = sarrays.get(node.name);
    if (node.index) stringArrayOf({ name: node.name, args: node.index, token: node.token });
    node.index?.forEach(arg => { if (typeOf(arg) !== 'int') bad('Array subscripts must be integers.', arg); });
    if (typeOf(node.value) !== 'str') bad('String arrays hold text; this value is not text.', node.value);
    if (node.op !== '=' && node.op !== '+') bad(`Operator '${node.op}=' on strings is not supported.`, node);
    // A value that is itself an element could be the very element being changed, so it goes through a temporary copy.
    let source;
    if (isStringElement(node.value)) {
      const buffer = acquire();
      appendTo(buffer, node.value, scratchCapacity);
      source = { pointer: buffer, temporary: true };
    } else source = addressOf(node.value);
    const target = elementAddress(array, node.index ?? []);
    if (node.op === '=') ir.store(k8(0), target);
    ir.call(IRType.VOID, strings().hsp_sappend, [target, source.pointer, k16(array.cap)]);
    if (source.temporary) release();
  }

  // a = 1,2,3: the values go to consecutive elements, counting up the first index (b(0,1) = 7,8 sets b(0,1) and b(1,1)).
  function assignSeveral(node) {
    const values = [node.value, ...node.rest];
    const array = arrays.get(node.name) ?? sarrays.get(node.name);
    if (!array) bad(`'${node.name} = ...,...' sets several elements, so '${node.name}' must be an array: ${typeOf(node.value) === 'str' ? `sdim ${node.name},size,${values.length}` : `dim ${node.name},${values.length}`} first.`, node);
    const first = node.index ?? [];
    const index = array.sizes.map((_, d) => first[d] ?? { type: 'int', value: 0, token: node.token });
    if (index[0].type === 'int' && index[0].value + values.length > array.sizes[0]) {
      bad(`${values.length} values from element ${index[0].value} do not fit in '${node.name}' (${array.sizes[0]} in its first dimension). HSP would grow the array; this compiler cannot, so dim it larger.`, node);
    }
    const at = k => (k === 0 ? index[0] : { type: 'binary', op: '+', left: index[0], right: { type: 'int', value: k, token: node.token }, token: node.token });
    statementOf({ type: 'seq', body: values.map((value, k) => ({ type: 'assign', name: node.name, op: '=', index: [at(k), ...index.slice(1)], value, token: node.token })) });
  }

  function assignString(node) {
    const target = bindTarget(node.name, 'str', node.token).global;
    if (node.op !== '=' && node.op !== '+') bad(`Operator '${node.op}=' on strings is not supported.`, node);
    const value = node.value;
    const self = value.type === 'var' && !sarrays.has(value.name) && variables.get(value.name).global === target;
    if (node.op === '=' && self) return;
    if (self) {
      // s += s: the text grows while it is read, so only the length it had is copied.
      const length = ir.call(I16, strings().hsp_slen, [target]);
      ir.call(IRType.VOID, strings().hsp_sappendn, [target, target, length, k16(variables.get(node.name).capacity)]);
      return;
    }
    const source = addressOf(value);
    if (node.op === '=') ir.store(k8(0), target);
    ir.call(IRType.VOID, strings().hsp_sappend, [target, source.pointer, k16(variables.get(node.name).capacity)]);
    if (source.temporary) release();
  }

  // gosub pushes a small return-site id; every 'return' jumps to one shared
  // block that pops the id and branches to the matching site.
  function gosub(node) {
    stackGlobals ??= {
      stack: module.addGlobal(new GlobalValue('hsp_gosub_stack', { size: gosubDepth, linkage: 'internal' })),
      depth: module.addGlobal(new GlobalValue('hsp_gosub_depth', { size: 2, linkage: 'internal' })),
    };
    const target = node.block ? { block: node.block } : labelOf(node.label.name, node.label.token);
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
    if (!labels.has(name)) labels.set(name, { block: main.createBlock('label_' + symbolSafe(name)), defined: false, token });
    return labels.get(name);
  }

  // repeat count,start: cnt runs start .. start+count-1. No count, or a negative
  // one, loops forever; a zero count skips the body (documented in HSP's help).
  // while [cond] ... wend: the condition is tested before every pass (no condition = forever).
  function whileLoop(node) {
    const header = main.createBlock('while');
    const body = main.createBlock('wbody');
    const exit = main.createBlock('wend');
    ir.br(header);
    ir.setBlock(header);
    if (node.cond) ir.condbr(truth(node.cond), body, exit); else ir.br(body);
    ir.setBlock(body);
    macroLoops.push({ exit, latch: header });
    statements(node.body);
    macroLoops.pop();
    ir.br(header);
    ir.setBlock(exit);
  }

  // do ... until [cond]: the body runs once, then again until the condition is true (no condition = stop after one pass).
  function doLoop(node) {
    const top = main.createBlock('do');
    const test = main.createBlock('until');
    const exit = main.createBlock('done');
    ir.br(top);
    ir.setBlock(top);
    macroLoops.push({ exit, latch: test });
    statements(node.body);
    macroLoops.pop();
    ir.br(test);
    ir.setBlock(test);
    if (node.cond) ir.condbr(truth(node.cond), exit, top); else ir.br(exit);
    ir.setBlock(exit);
  }

  // for v,start,end,step ... next: v = start; before every pass the loop continues while v < end (step >= 0) or
  // v > end (step < 0), with end and step re-evaluated each time, as in HSP (checked against the real runtime).
  function forLoop(node) {
    const constant = n => (n.type === 'int' ? n.value : n.type === 'unary' && n.value.type === 'int' ? -n.value.value : null);
    statementOf({ type: 'assign', name: node.name, op: '=', value: node.start, token: node.token });
    const variable = { type: 'var', name: node.name, token: node.token };
    const header = main.createBlock('for');
    const body = main.createBlock('fbody');
    const latch = main.createBlock('next');
    const exit = main.createBlock('fend');
    ir.br(header);
    ir.setBlock(header);
    const step = constant(node.step);
    if (step !== null) {
      const test = ir.icmp(step >= 0 ? 'slt' : 'sgt', expression(variable), expression(node.end));
      ir.condbr(test, body, exit);
    } else {
      const up = main.createBlock('up');
      const down = main.createBlock('down');
      ir.condbr(ir.icmp('slt', expression(node.step), imm(0)), down, up);
      ir.setBlock(up);
      ir.condbr(ir.icmp('slt', expression(variable), expression(node.end)), body, exit);
      ir.setBlock(down);
      ir.condbr(ir.icmp('sgt', expression(variable), expression(node.end)), body, exit);
    }
    ir.setBlock(body);
    macroLoops.push({ exit, latch });
    statements(node.body);
    macroLoops.pop();
    ir.br(latch);
    ir.setBlock(latch);
    statementOf({ type: 'assign', name: node.name, op: '+', value: node.step, token: node.token });
    ir.br(header);
    ir.setBlock(exit);
  }

  // switch v / case x / default / swbreak / swend, with HSP's behavior: a body that does not end in swbreak falls through
  // into the next body (a case's own test is skipped), and 'default' runs whenever control reaches it.
  function switchStatement(node) {
    const name = `__switch${switchCount++}`;
    statementOf({ type: 'assign', name, op: '=', value: node.value, token: node.token });
    const end = main.createBlock('swend');
    let test = main.createBlock('swtest');
    ir.br(test);
    dead();                                   // statements before the first case can never run
    switches.push({ end });
    for (const item of node.body) {
      if (item.type === 'case') {
        const body = main.createBlock('case');
        ir.br(body);                          // falling through from the body above
        ir.setBlock(test);
        const next = main.createBlock('swtest');
        const same = { type: 'binary', op: '==', left: { type: 'var', name, token: item.token }, right: item.value, token: item.token };
        ir.condbr(truth(same), body, next);
        test = next;
        ir.setBlock(body);
      } else if (item.type === 'default') {
        const body = main.createBlock('default');
        ir.br(body);
        ir.setBlock(test);
        ir.br(body);
        test = main.createBlock('swtest');    // a case after default is reached only by falling through
        ir.setBlock(body);
      } else {
        statementOf(item);
      }
    }
    switches.pop();
    ir.br(end);
    ir.setBlock(test);
    ir.br(end);
    ir.setBlock(end);
  }

  function repeat(node) {
    const id = loopCount++;
    const cnt = module.addGlobal(new GlobalValue(`hsp_cnt_${id}`, { size: intBytes, linkage: 'internal' }));
    const limit = module.addGlobal(new GlobalValue(`hsp_end_${id}`, { size: intBytes, linkage: 'internal' }));
    if (currentFn) { if (!fnLoops.has(currentFn)) fnLoops.set(currentFn, []); fnLoops.get(currentFn).push(cnt, limit); }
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
  // A function's parameters take their declared types first, so a body written before its first call (as in a #module at
  // the top of a program) reads a str parameter as text.
  for (const proc of procs.values()) for (const p of proc.params) declare(p.mangled, p.str ? 'str' : p.real ? 'dbl' : 'int');
  if (textFunctions.size) declare('__rets', 'str');
  if (realReturners.size) declare('__retd', 'dbl');
  if (usesLibraryReturn) declare('__retv', 'int');
  statements(program.body);
  finish();
  ir.ret();
  for (const [name, label] of labels) {
    if (!label.defined) throw new CompileError(`Label '*${name}' is not defined.`, label.token);
  }
  if (labelJump) {
    ir.setBlock(labelJump.block);
    ir.switchOn(ir.load(I16, labelJump.global), fatal('INVALID LABEL'), [...labelIds].map(([name, id]) => ({ value: id, block: labelOf(name, null).block })));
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
  if (frames.size) {
    const kept = new Map();       // label -> [{ global, bytes }]
    let biggest = 0;
    for (const label of frames.keys()) {
      const items = [];
      for (const name of [...(procs.get(label)?.vars ?? []), ...(fnTemps.get(label) ?? [])]) {
        const variable = variables.get(name);
        if (variable) items.push({ global: variable.global, bytes: variable.type === 'str' ? variable.capacity : intBytes });
      }
      for (const global of fnLoops.get(label) ?? []) items.push({ global, bytes: intBytes });
      kept.set(label, items);
      biggest = Math.max(biggest, items.reduce((total, item) => total + item.bytes, 0));
    }
    const { push, pop } = addFrameRoutines(module, Math.max(2, (gosubDepth + 1) * biggest));
    for (const [label, frame] of frames) {
      const items = kept.get(label);
      const save = new IRBuilder(frame.save.fn);
      save.setBlock(frame.save.fn.createBlock('entry'));
      for (const item of items) save.call(IRType.VOID, push, [item.global, k16(item.bytes)]);
      save.ret();
      const restore = new IRBuilder(frame.restore.fn);
      restore.setBlock(frame.restore.fn.createBlock('entry'));
      for (const item of [...items].reverse()) restore.call(IRType.VOID, pop, [item.global, k16(item.bytes)]);
      restore.ret();
    }
  }
  // HSP variables start at zero. Core's program start clears .bss, so every
  // variable, array and counter is already zero when main runs.
  ir.setBlock(init);
  ir.br(main.blocks[1]);
  return { module, helpers: out.helpers, objects: assemblyObjects, screenBytes: graphics ? graphicsAdded.geometry.total : 0 };
}
