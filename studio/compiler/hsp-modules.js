// #module scopes, applied to the parsed program before it is lowered.
// The preprocessor marks every name token written between '#module name' and '#global' with that module. Here each
// variable and label such a token names is renamed name@module, as in HSP: a module has its own variables and labels,
// 'name@' inside a module is the global variable, and 'name@module' reaches a module's variable from anywhere.
// Commands, functions (#deffunc / #defcfunc are global), system variables and the built-in functions keep their names.

const systemVariables = new Set(['stat', 'strsize', 'refstr', 'cnt', 'looplev', 'sublev', 'err', 'iparam', 'wparam', 'lparam']);
const named = new Set(['var', 'index', 'assign', 'for', 'foreach', 'dim', 'sdim', 'typedinput', 'poke', 'label']);

export function scopeModules(program, { builtins }) {
  // Arrays a module dims may share a built-in function's name (dim abs,4); those uses are the module's own.
  const moduleArrays = new Set();
  const collect = node => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(collect); return; }
    if ((node.type === 'dim' || node.type === 'sdim') && node.token?.mod) moduleArrays.add(`${node.name}@${node.token.mod}`);
    for (const [key, value] of Object.entries(node)) if (key !== 'token') collect(value);
  };
  collect(program.body);

  const scoped = (name, mod, { label = false, call = false } = {}) => {
    if (name.includes('@')) return name.endsWith('@') ? name.slice(0, -1) : name;
    if (!mod || name.startsWith('__')) return name;
    if (!label && systemVariables.has(name)) return name;
    const local = `${name}@${mod}`;
    if (call && builtins.has(name) && !moduleArrays.has(local)) return name;
    return local;
  };
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const mod = node.token?.mod;
    if (named.has(node.type) && typeof node.name === 'string') node.name = scoped(node.name, mod, { label: node.type === 'label', call: node.type === 'index' || node.type === 'var' });
    if (node.type === 'input' && typeof node.target === 'string') node.target = scoped(node.target, mod);
    if ((node.type === 'goto' || node.type === 'gosub') && node.label) node.label.name = scoped(node.label.name, node.label.token?.mod, { label: true });
    for (const [key, value] of Object.entries(node)) if (key !== 'token' && key !== 'label') walk(value);
  };
  walk(program.body);
  return program;
}
