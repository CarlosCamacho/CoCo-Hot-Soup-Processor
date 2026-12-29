// memfile: a variable standing in for a file, read by bload "MEM:name". conformance/hsp/memfile.hsp is checked against real OpenHSP; these
// tests cover the one-load rule, int layout, a missing memfile and the refusals. Lesson 78.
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

test('a second MEM: load without a new memfile stops with a file I/O error, as in OpenHSP', { skip }, () => {
  const text = run('sdim a,16\na = "ABCDEF"\nsdim b,16\nmemfile a\nbload "MEM:x", b, 3\nmes b\nbload "MEM:x", b, 3\nmes "not reached"\n');
  assert.match(text, /^ABC\n/);
  assert.match(text, /FILE I\/O ERROR/);
  assert.doesNotMatch(text, /not reached/);
});

test('MEM: loads need a memfile first, and only bload reads a memory stream', () => {
  const bad = (src, re) => { const r = buildHsp(src); assert.ok(!r.ok, src); assert.match(JSON.stringify(r.diagnostics), re, src); };
  bad('sdim b,8\nbload "MEM:x", b, 3\n', /needs 'memfile' first/);
  bad('sdim a,8\nmemfile a\nexist "MEM:x"\n', /MEM:.*not supported/);
  bad('sdim a,8\nmemfile a\nbsave "MEM:x", a, 3\n', /MEM:.*not supported/);
  bad('memfile\n', /./);
});

test('lesson 78 prints what the real runtime printed', { skip }, () => {
  const read = name => readFileSync(new URL(`../tutorials/78-memfile/${name}`, import.meta.url), 'utf8');
  assert.equal(run(read('memfile.hsp')), read('expected.txt').replaceAll('\r\n', '\n'));
});
