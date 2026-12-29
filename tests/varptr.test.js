// varptr(var): the address of a variable's first byte (conformance/hsp/varptr.hsp checks the portable facts against real OpenHSP; here the
// number is compared with the linker's own address for the variable, read from the emulator's memory). Lesson 74.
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
  const text = runImage(emu, r.linked).text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const at = name => r.linked.symbols.get([...r.linked.symbols.keys()].find(k => new RegExp(`^hsp_(var|arr)_\\d+_${name}$`).test(k)));
  return { text, at };
};

test('varptr is the address the linker gave the variable: a number, an array and a text variable', { skip }, () => {
  const { text, at } = run('dim a, 4\nsdim s, 16\nn = 5\nmes varptr(a)\nmes varptr(s)\nmes varptr(n)\n');
  assert.deepEqual(text.trim().split('\n').map(Number), [at('a'), at('s'), at('n')]);
});

test('the address can be used in arithmetic and compared; a #int16 program gets an unsigned 16-bit address', { skip }, () => {
  const { text, at } = run('#int16\ndim a, 4\ndim b, 4\nmes varptr(b) - varptr(a)\nmes varptr(a) > 0\n');
  assert.equal(Number(text.split('\n')[0]), (at('b') - at('a')) | 0);
  assert.equal(text.split('\n')[1], '1');
});

test('varptr refuses what it cannot give: a string array, an element, a real, a number', () => {
  for (const [source, message] of [['sdim t, 8, 3\nmes varptr(t)\n', /string array/], ['dim a, 4\nmes varptr(a(2))\n', /needs the name of a variable/], ['x = 1.5\nmes varptr(x)\n', /reals/], ['mes varptr(5)\n', /needs the name of a variable/]])
    assert.match(JSON.stringify(buildHsp(source).diagnostics), message, source);
});

test('lesson 74 prints what the real runtime printed', { skip }, () => {
  const read = name => readFileSync(new URL(`../tutorials/74-varptr/${name}`, import.meta.url), 'utf8');
  assert.equal(run(read('varptr.hsp')).text, read('expected.txt'));
});
