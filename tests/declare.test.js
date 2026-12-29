// '#var', '#varint', '#varstr', '#vardouble', '#varlabel', distance2, dirinfo and varuse. conformance/hsp/declare.hsp and
// lesson 80 check the printed results against real OpenHSP; here are the refusals and what OpenHSP cannot show.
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

test('declaring refuses a second declaration and a list that is not names', () => {
  for (const [source, message] of [['#var a\n#var a\n', /Already defined variable 'a'/], ['#var a,a\n', /Already defined variable/], ['#var\n', /needs variable names/], ['#var a,\n', /separated by commas/], ['#varint c\nc="s"\n', /from an integer to a string/]])
    assert.match(JSON.stringify(buildHsp(source).diagnostics), message, source);
});

test('#var and #varlabel add no code: the program builds as if they were not there', () => {
  const bytes = source => Buffer.from(buildHsp(source).linked.bytes);
  assert.deepEqual(bytes('#var a,b\n#varlabel c\na=1\nmes a\n'), bytes('a=1\nmes a\n'));
});

test('dirinfo gives an empty string and varuse needs a module variable', { skip }, () => {
  assert.equal(run('mes "["+dirinfo(0)+dirinfo(65536)+"]"\n'), '[]\n');
  assert.match(JSON.stringify(buildHsp('a=1\nmes varuse(a)\n').diagnostics), /varuse needs a module variable/);
});

test('distance2 of points hundreds of pixels apart does not overflow, either way round', { skip }, () => {
  const text = run('#include "hspmath.as"\na=0,0 : b=319,199\nmes int(distance2(a,b))\nmes int(distance2(b,a))\nc=5,5\nmes int(distance2(c,c))\n');
  assert.equal(text, '375\n375\n0\n');
});
