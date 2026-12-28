#!/usr/bin/env node
// Usage: node tools/hsp.js program.hsp [--bin out.BIN] [--dsk out.DSK] [--int16] [--no-splash]
// A graphics program starts with the "MADE WITH COCO HSP" screen unless --no-splash is given.
// Exit codes: 0 built, 1 the program or a file could not be handled, 2 a bad command line.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { buildHsp } from '../studio/compiler/hsp-build.js';

const usage = 'usage: hsp.js program.hsp [--bin out.BIN] [--dsk out.DSK] [--int16] [--no-splash]';
const usageError = message => { console.error(`hsp.js: ${message}\n${usage}`); process.exit(2); };

const withValue = new Set(['--bin', '--dsk']);
const flags = new Set(['--int16', '--no-splash']);
const options = new Map();
const inputs = [];
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (withValue.has(arg)) {
    const value = args[i + 1];
    if (value === undefined || value.startsWith('--')) usageError(`${arg} needs a file name`);
    options.set(arg, value);
    i++;
  } else if (flags.has(arg)) options.set(arg, true);
  else if (arg.startsWith('--')) usageError(`unknown option ${arg}`);
  else inputs.push(arg);
}
if (inputs.length === 0) usageError('no program given');
if (inputs.length > 1) usageError(`more than one program given (${inputs.join(', ')})`);
const input = inputs[0];

let source;
try { source = readFileSync(input, 'utf8'); } catch (error) { console.error(`${input}: cannot read file (${error.code ?? error.message})`); process.exit(1); }

const r = buildHsp(source, { intBits: options.has('--int16') ? 16 : 32, splash: !options.has('--no-splash'), baseDir: dirname(resolve(input)), diskName: basename(input).replace(/\.[^.]*$/, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'PROGRAM' });
if (!r.ok) {
  for (const d of r.diagnostics) console.error(`${input}:${d.line}:${d.column}: error: ${d.message}`);
  process.exit(1);
}
for (const [name, data] of [['--bin', r.bin], ['--dsk', r.dsk]]) {
  if (!options.has(name)) continue;
  try { writeFileSync(options.get(name), data); } catch (error) { console.error(`${options.get(name)}: cannot write file (${error.code ?? error.message})`); process.exit(1); }
}
console.log(`${input}: ${r.imageBytes} bytes image (${r.runtimeBytes} runtime)`);
