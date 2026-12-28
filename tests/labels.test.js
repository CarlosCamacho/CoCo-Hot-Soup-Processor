// Label values: *name kept in a variable or array and used with goto/gosub (conformance/hsp/labelvalues.hsp and lesson 69
// check the normal use against real OpenHSP; the stop messages below are this compiler's).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runImage } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const run = source => {
  const r = buildHsp(source);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runImage(emu, r.linked).text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
};

test('a label that was never given a value stops the program with INVALID LABEL', { skip }, () => {
  assert.equal(run('mes "a"\nlb = *x\nlb = 0\ngoto lb\n*x\nmes "no"\nend\n'), 'a\nINVALID LABEL\n');
  assert.equal(run('ldim t, 2\nt(0) = *x\ngosub t(1)\nmes "no"\nend\n*x\nreturn\n'), 'INVALID LABEL\n');
});

test('label numbers start at 1 and follow first use, so a stray 0 never jumps', { skip }, () => {
  assert.equal(run('a = *p : b = *q\nmes "" + a + b\nend\n*p\n*q\n'), '12\n');
});

test('goto and gosub through a variable behave like the fixed forms (return, nesting, loops)', { skip }, () => {
  const text = run([
    'ldim t, 2 : t(0) = *one, *two',
    'repeat 4 : i = cnt \\ 2 : gosub t(i) : loop',
    'x = *inner : gosub x',
    'end',
    '*one', 'mes "one"', 'return',
    '*two', 'mes "two"', 'return',
    '*inner', 'y = *one : gosub y', 'y = *two : gosub y', 'return',
  ].join('\n'));
  assert.equal(text, 'one\ntwo\none\ntwo\none\ntwo\n');
});

test('a label used as a value must exist, and cnt is refused inside a routine reached by gosub through a variable', { skip }, () => {
  const missing = buildHsp('lb = *nowhere\ngoto lb\nend\n');
  assert.ok(!missing.ok && /nowhere/.test(JSON.stringify(missing.diagnostics)), JSON.stringify(missing.diagnostics));
  const inside = buildHsp('lb = *r\nrepeat 2\ngosub lb\nloop\nend\n*r\nmes cnt\nreturn\n');
  assert.ok(!inside.ok && /cnt/.test(JSON.stringify(inside.diagnostics)), JSON.stringify(inside.diagnostics));
});

test('ldim and newlab make arrays of labels, 1-D to 4-D, with the same size rules as dim', { skip }, () => {
  assert.equal(run('newlab t, 2, 2\nt(1, 1) = *k\ngoto t(1, 1)\nmes "no"\n*k\nmes "k"\nend\n'), 'k\n');
  const big = buildHsp('ldim t, 100000\nend\n');
  assert.ok(!big.ok, 'an array too big for memory is refused, as dim is');
});

test('a program whose last line has no newline builds even when library routines are added after it', { skip }, () => {
  assert.equal(run('dim a, 3\na = 3, 1, 2\nsortval a, 0\nmes a(0)\nstop'), '1\n');
  assert.equal(run('mes 1\nend'), '1\n');
});
