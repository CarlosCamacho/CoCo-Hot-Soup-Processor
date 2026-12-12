// Conformance: each in-scope HSP program is compiled natively through Core and
// run in Core's JS machine; output must equal the real OpenHSP runtime's golden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runImage, coreCheckout } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const norm = s => s.replaceAll('\r\n', '\n');

const inScope = ['arith', 'ifelse', 'primes', 'loops_basic', 'operators', 'precedence', 'strings', 'strings2', 'loops', 'gosub', 'arrays'];
for (const name of inScope) {
  test(`conformance/${name}`, { skip }, () => {
    const r = buildHsp(read(`../conformance/hsp/${name}.hsp`));
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    const out = runImage(emu, r.linked);
    assert.equal(norm(out.text), norm(read(`../conformance/golden/${name}.txt`)));
  });
}

// Behavior with no OpenHSP oracle (HSP shows dialogs or grows buffers); documented in HANDOFF.md.
const runs = (source) => {
  const r = buildHsp(source);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return norm(runImage(emu, r.linked).text);
};
test('division by zero prints a message and ends', { skip }, () => {
  assert.equal(runs('z=0\nmes 1\nmes 5/z\nmes 2\n'), '1\nDIVISION BY ZERO\n');
});
test('return without gosub prints a message and ends', { skip }, () => {
  assert.equal(runs('mes 1\nreturn\n'), '1\nRETURN WITHOUT GOSUB\n');
  assert.equal(runs('mes 1\ngosub *a\nreturn\n*a\nreturn\n'), '1\nRETURN WITHOUT GOSUB\n');
});
test('gosub nested deeper than 16 stops with a message', { skip }, () => {
  assert.equal(runs('n=0\ngosub *a\nmes "no"\nstop\n*a\nn++\nmes n\ngosub *a\nreturn\n').split('\n').at(-2), 'GOSUB STACK OVERFLOW');
});
test('strings are truncated to 63 characters', { skip }, () => {
  const text = runs('s="' + 'a'.repeat(40) + '"\nt=s+s\nmes t\n');
  assert.equal(text, 'a'.repeat(63) + '\n');
});

test('array subscripts out of range stop with a message', { skip }, () => {
  for (const bad of ['5', '0-1', 'i', '3+i']) {
    assert.equal(runs(`dim a,5\ni=5\nmes "x"\nmes a(${bad})\nmes "y"\n`), 'x\nARRAY OVERFLOW\n', bad);
    assert.equal(runs(`dim a,5\ni=5\nmes "x"\na(${bad})=1\nmes "y"\n`), 'x\nARRAY OVERFLOW\n', bad);
  }
  assert.equal(runs('dim a,2,3\nmes "x"\nmes a(2,0)\n'), 'x\nARRAY OVERFLOW\n');
  assert.equal(runs('dim a,2,3\nmes "x"\nmes a(0,3)\n'), 'x\nARRAY OVERFLOW\n');
  assert.equal(runs('dim a,2,3\nmes a(1,2)\n'), '0\n');
});
test('dim16 stores 16-bit elements (an extension to HSP)', { skip }, () => {
  assert.equal(runs('dim16 a,3\na(0)=70000\na(1)=0-5\na(2)=32767\na(2)++\nmes a(0)\nmes a(1)\nmes a(2)\n'), '4464\n-5\n-32768\n');
  assert.equal(runs('dim16 a,2,2\na(1,1)=9\nmes a(1,1)+a(0,0)\n'), '9\n');
});
test('dim clears the array again when it runs', { skip }, () => {
  assert.equal(runs('dim a,3\nrepeat 2\n  dim a,3\n  mes a(1)\n  a(1)=9\nloop\n'), '0\n0\n');
});
test('an array can be used from a subroutine placed above its dim', { skip }, () => {
  assert.equal(runs('gosub *set\nmes a(2)\nstop\n*set\ndim a,4\na(2)=8\nreturn\n'), '8\n');
});

const rejected = (source, pattern) => {
  const r = buildHsp(source);
  assert.equal(r.ok, false);
  assert.match(r.diagnostics[0].message, pattern);
  assert.ok(r.diagnostics[0].line > 0);
};
test('retyping a variable is diagnosed', () => {
  rejected('a=1\na="x"\n', /would change from an integer to a string/);
  rejected('a="x"\na=1\n', /would change from a string to an integer/);
  rejected('mes a\na="x"\n', /would change from an integer to a string/);
});
test('unsupported string and gosub uses are diagnosed', () => {
  rejected('a="x"\nmes a*2\n', /on strings is not supported/);
  rejected('a=1\nmes 1+"x"\n', /string to an integer is not supported/);
  rejected('a="x"\na-="y"\n', /on strings is not supported/);
  rejected('gosub *a\n*a\nreturn 5\n', /'return' with a value/);
  rejected('gosub *nowhere\n', /not defined/);
  rejected('dim a,n\n', /constants/);
  rejected('dim a,0\n', /constants/);
  rejected('dim a,2\ndim a,3\n', /different shapes/);
  rejected('dim a,2\ndim16 a,2\n', /different shapes/);
  rejected('dim a,2,2\nmes a(1,1,1)\n', /2 dimension/);
  rejected('mes b(1)\n', /not an array/);
  rejected('b=1\nmes b(0)\n', /is a variable, not an array/);
  rejected('dim a,2\na="x"\n', /string arrays are not supported/);
  rejected('dim a,2\na("x")=1\n', /subscripts must be integers/);
  rejected('s="x"\ndim a,2\nmes a(s)\n', /subscripts must be integers/);
  rejected('dim a,2,2,2,2,2\n', /at most 4/);
  rejected('gosub *a\nstop\n*a\nmes cnt\nreturn\n', /'cnt' inside a gosub/);
});

// Tutorials are tested like conformance programs: they must compile, run, and match expected.txt.
const tutorialRoot = new URL('../tutorials/', import.meta.url);
for (const folder of readdirSync(tutorialRoot).filter(n => /^\d\d-/.test(n)).sort()) {
  const files = readdirSync(new URL(`${folder}/`, tutorialRoot)).filter(n => n.endsWith('.hsp'));
  test(`tutorial ${folder} has a program and expected.txt`, () => {
    assert.equal(files.length, 1);
    assert.ok(existsSync(new URL(`${folder}/expected.txt`, tutorialRoot)));
    assert.ok(existsSync(new URL(`${folder}/README.md`, tutorialRoot)));
  });
  for (const file of files) {
    test(`tutorial ${folder}/${file}`, { skip }, () => {
      const r = buildHsp(readFileSync(new URL(`${folder}/${file}`, tutorialRoot), 'utf8'));
      assert.ok(r.ok, JSON.stringify(r.diagnostics));
      assert.equal(norm(runImage(emu, r.linked).text), norm(readFileSync(new URL(`${folder}/expected.txt`, tutorialRoot), 'utf8')));
    });
  }
}
