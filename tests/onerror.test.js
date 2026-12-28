// onerror: a run-time error jumps to a handler with err / wparam set (conformance/hsp/onerror.hsp checks the four errors a text
// program can raise against real OpenHSP; the disk error and the CoCo-only stops are checked here).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runImage } from './run-native.js';
import { blankDisk, installDisk } from './decb-disk.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const run = source => {
  const r = buildHsp(source);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runImage(emu, r.linked, { setup: m => installDisk(m, blankDisk(), []) }).text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
};

test('a missing file raises error 12 into the handler', { skip }, () => {
  assert.equal(run('onerror goto *bad\nsdim t, 8, 2\narrayload "nothing.txt", t\nmes "no"\nend\n*bad\nmes "err " + err\nend\n'), 'err 12\n');
});

test('without onerror, after onerror 0, or with no handler a run-time error still stops the program with its message', { skip }, () => {
  assert.equal(run('mes "a"\nzero = 0\nmes 1 / zero\nmes "no"\nend\n'), 'a\nDIVISION BY ZERO\n');
  assert.equal(run('onerror goto *h\nonerror 0\nzero = 0\nmes 1 / zero\nmes "no"\nend\n*h\nmes "caught"\nend\n'), 'DIVISION BY ZERO\n');
});

test('err, wparam, lparam and iparam: only the ones a program reads are set; lparam and iparam are 0', { skip }, () => {
  assert.equal(run('onerror goto *h\nzero = 0\nmes 1 / zero\nend\n*h\nmes "" + err + " " + wparam + " " + lparam + " " + iparam\nend\n'), '19 19 0 0\n');
});

test('the handler can fix things up and carry on (and the handler stays set for the next error)', { skip }, () => {
  const text = run(['onerror goto *h', 'zero = 0', 'n = 0', '*again', 'n++', 'if n <= 2 : mes "try " + n : x = 5 / zero', 'mes "done after " + (n - 1) + " errors"', 'end',
    '*h', 'goto *again'].join('\n') + '\n');
  assert.equal(text, 'try 1\ntry 2\ndone after 2 errors\n');
});

test('onerror gosub is refused with the reason; a missing handler label stops the build', () => {
  const g = buildHsp('onerror gosub *h\nend\n*h\nreturn\n');
  assert.ok(!g.ok && /no place to return to/.test(g.diagnostics[0].message), JSON.stringify(g.diagnostics));
  const m = buildHsp('onerror goto *nowhere\nend\n');
  assert.ok(!m.ok && /nowhere/.test(JSON.stringify(m.diagnostics)), JSON.stringify(m.diagnostics));
});
