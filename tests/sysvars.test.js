// System variables: the CoCo's answers (hspstat 0, empty folder names, refstr/refdval) and the refusals for a mouse or a
// window (conformance/hsp/sysvars.hsp checks refstr and refdval against real OpenHSP; lesson 72).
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

test('hspstat is 0, the folder names are empty and refstr / refdval start empty and 0.0', { skip }, () => {
  assert.equal(run('mes hspstat\nmes hspstat & 1\nmes "[" + dir_cur + "][" + dir_exe + "][" + dir_cmdline + "][" + dir_tv + "]"\nmes "[" + refstr + "]"\nmes refdval\n'),
    '0\n0\n[][][][]\n[]\n0.000000\n');
});

test('a mouse or window variable is refused with its reason, not read as 0', () => {
  for (const name of ['mousex', 'mousey', 'mousew', 'hwnd', 'hdc', 'hinstance']) {
    const r = buildHsp(`x = ${name}\nmes x\n`);
    assert.ok(!r.ok, name);
    assert.match(JSON.stringify(r.diagnostics), new RegExp(`System variable '${name}' is not applicable on a CoCo`));
    assert.ok(!buildHsp(`${name} = 1\n`).ok, `${name} cannot be a name of your own either`);
  }
});

test('lesson 72 prints what the real runtime printed', { skip }, () => {
  const read = name => readFileSync(new URL(`../tutorials/72-system-variables/${name}`, import.meta.url), 'utf8');
  assert.equal(run(read('sysvars.hsp')), read('expected.txt'));
});
