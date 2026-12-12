// Conformance: each in-scope HSP program is compiled natively through Core and
// run in Core's JS machine; output must equal the real OpenHSP runtime's golden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runImage, coreCheckout } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const norm = s => s.replaceAll('\r\n', '\n');

const inScope = ['arith', 'ifelse', 'primes', 'loops_basic', 'operators', 'precedence'];
for (const name of inScope) {
  test(`conformance/${name}`, { skip }, () => {
    const r = buildHsp(read(`../conformance/hsp/${name}.hsp`));
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    const out = runImage(emu, r.linked);
    assert.equal(norm(out.text), norm(read(`../conformance/golden/${name}.txt`)));
  });
}

for (const [name, needle] of [['strings', 'strings'], ['loops', 'gosub']]) {
  test(`conformance/${name} is rejected with a diagnostic (not supported yet)`, () => {
    const r = buildHsp(read(`../conformance/hsp/${name}.hsp`));
    assert.equal(r.ok, false);
    assert.ok(r.diagnostics[0].line > 0);
  });
}
