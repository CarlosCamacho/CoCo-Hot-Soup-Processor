#!/usr/bin/env node
// Usage: node tools/hsp.js program.hsp [--bin out.BIN] [--dsk out.DSK]
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { buildHsp } from '../studio/compiler/hsp-build.js';

const args = process.argv.slice(2);
const input = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--bin' && args[args.indexOf(a) - 1] !== '--dsk');
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
if (!input) { console.error('usage: hsp.js program.hsp [--bin out.BIN] [--dsk out.DSK] [--int16]'); process.exit(2); }

const r = buildHsp(readFileSync(input, 'utf8'), { intBits: args.includes('--int16') ? 16 : 32, baseDir: dirname(resolve(input)), diskName: basename(input).replace(/\.[^.]*$/, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'PROGRAM' });
if (!r.ok) {
  for (const d of r.diagnostics) console.error(`${input}:${d.line}:${d.column}: error: ${d.message}`);
  process.exit(1);
}
if (opt('--bin')) writeFileSync(opt('--bin'), r.bin);
if (opt('--dsk')) writeFileSync(opt('--dsk'), r.dsk);
console.log(`${input}: ${r.imageBytes} bytes image (${r.runtimeBytes} runtime)`);
