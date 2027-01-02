// Sizes named by a variable: `emax=16 : dim ex,emax` and `screen 0,wx,wy`.
//
// Arrays, string buffers and the screen are laid out when the program is built, so their sizes must be known then. A
// variable counts as a constant here when the whole program writes it exactly once, by a plain `=` with a constant value
// (numbers and other such variables). Anything else that could change it (a second assignment, ++, a command or function
// that is given the variable itself and might fill it) disqualifies it, and the size keeps its "must be constant" error.
// Only sizes are replaced; everywhere else the variable stays a variable.

// Nodes whose direct arguments are only read.
const readers = new Set(['dim', 'sdim', 'gfx', 'repeat', 'for', 'mes', 'index']);

export function constantSizes(program) {
  const values = new Map();       // name -> the expression of its one assignment
  const spoiled = new Set();
  const sizes = [];               // [array, index] places to fill in
  const visit = node => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== 'object') return;
    if (node.type === 'assign') {
      if (node.op === '=' && !node.index && !node.rest && !values.has(node.name)) values.set(node.name, node.value);
      else spoiled.add(node.name);
    } else if (node.type !== 'var') {
      // anything else that carries a variable's name does something to it: foreach, input, poke, a parameter, ...
      if (typeof node.name === 'string') spoiled.add(node.name);          // (a 'dim n' too: n is then an array)
      if (typeof node.target === 'string') spoiled.add(node.target);
      if (Array.isArray(node.args) && !readers.has(node.type)) for (const arg of node.args) if (arg?.type === 'var') spoiled.add(arg.name);
    }
    if (node.type === 'dim') node.sizes.forEach((_, i) => sizes.push([node.sizes, i]));
    if (node.type === 'sdim') { sizes.push([node, 'size']); node.dims?.forEach((_, i) => sizes.push([node.dims, i])); }
    if (node.type === 'gfx' && node.name === 'screen') node.args.forEach((_, i) => sizes.push([node.args, i]));
    for (const [key, child] of Object.entries(node)) if (key !== 'token') visit(child);
  };
  visit(program);

  const evaluate = (node, seen) => {
    if (node.type === 'int') return node.value;
    if (node.type === 'unary' && node.op === '-') { const v = evaluate(node.value, seen); return v === null ? null : -v | 0; }
    if (node.type === 'var') {
      if (spoiled.has(node.name) || !values.has(node.name) || seen.has(node.name)) return null;
      return evaluate(values.get(node.name), new Set(seen).add(node.name));
    }
    if (node.type !== 'binary') return null;
    const a = evaluate(node.left, seen), b = evaluate(node.right, seen);
    if (a === null || b === null) return null;
    switch (node.op) {
      case '+': return a + b | 0;
      case '-': return a - b | 0;
      case '*': return Math.imul(a, b);
      case '/': return b === 0 ? null : Math.trunc(a / b) | 0;
      case '\\': return b === 0 ? null : a % b | 0;
      default: return null;
    }
  };
  for (const [holder, key] of sizes) {
    const node = holder[key];
    if (!node || node.type === 'int') continue;
    const value = evaluate(node, new Set());
    if (value !== null) holder[key] = { type: 'int', value, token: node.token };
  }
}
