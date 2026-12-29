// gettime, getdatestr and gettimestr: a CoCo has no clock, so zeros in HSP's formats (owner's decision). Lesson 79.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runImage } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const run = source => {
  const r = buildHsp(source);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runImage(emu, r.linked).text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
};

test('gettime is 0 for every type and the strings have HSP\'s formats', { skip }, () => {
  const text = run('sdim d,32\nsdim t,32\ngetdatestr d\ngettimestr t\nmes d\nmes t\nrepeat 8\nmes gettime(cnt)\nloop\nmes strlen(d) + strlen(t)\n');
  assert.equal(text, '0000/00/00\n00:00:00\n0\n0\n0\n0\n0\n0\n0\n0\n18\n');
});

test('the commands can be used inside expressions and with variables', { skip }, () => {
  assert.equal(run('n = 3\nsdim a,32\ngetdatestr a\nmes gettime(n) + 5\nmes strmid(a, 0, 4)\n'), '5\n0000\n');
});

test('gettime needs a number, and the strings need a variable', () => {
  assert.match(JSON.stringify(buildHsp('mes gettime("a")\n').diagnostics), /gettime.*number/);
  assert.match(JSON.stringify(buildHsp('getdatestr\n').diagnostics), /getdatestr takes one variable/);
});

test('lesson 79 prints the zeros', { skip }, () => {
  const text = run(readFileSync(new URL('../tutorials/79-no-clock/noclock.hsp', import.meta.url), 'utf8'));
  assert.match(text, /^0000\/00\/00 00:00:00\nyear 0 month 0 day 0\nhour 0 minute 0 second 0\nno clock/);
});
