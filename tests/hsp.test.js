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

const inScope = ['arith', 'ifelse', 'primes', 'loops_basic', 'operators', 'precedence', 'strings', 'strings2', 'loops', 'gosub', 'arrays', 'switch', 'loops2', 'on_stat', 'preproc', 'functions'];
for (const name of inScope) {
  test(`conformance/${name}`, { skip }, () => {
    const r = buildHsp(read(`../conformance/hsp/${name}.hsp`), { baseDir: new URL('../conformance/hsp/', import.meta.url).pathname });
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

// #int16 (CoCo extension): programs whose values fit in 16 bits behave exactly like real HSP.
for (const name of ['arith', 'gosub', 'ifelse', 'loops', 'loops_basic', 'primes', 'strings']) {
  test(`int16 conformance/${name}`, { skip }, () => {
    const r = buildHsp(read(`../conformance/hsp/${name}.hsp`), { intBits: 16 });
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    assert.equal(norm(runImage(emu, r.linked).text), norm(read(`../conformance/golden/${name}.txt`)));
  });
}
test('int16 ints wrap at 16 bits', { skip }, () => {
  const run16 = source => runs('#int16\n' + source);
  assert.equal(run16('a=32767\na++\nmes a\nmes 65535\nmes 200*200\nmes 0-32768-1\nmes 7\\4*2\nmes -7/2\n'), '-32768\n-1\n-25536\n32767\n6\n-3\n');
  assert.equal(run16('x=300\nmes ""+(x*x)+"/"+(x<<7)\n'), '24464/-27136\n');
  assert.equal(run16('s="n="\nmes s+(30000+30000)\nmes s+30000+30000\n'), 'n=-5536\nn=3000030000\n');
  assert.equal(run16('dim a,3\na(1)=40000\nmes a(1)\ndim16 b,2\nb(0)=-1\nmes b(0)\nt="x"\nmes "x"+(t="x")\n'), '-25536\n-1\nx1\n');
});
test('#int16 keeps line numbers and can be commented', () => {
  const r = buildHsp('  #int16 ; fast ints\nmes 1\nmes bad\nmes "x"\n*end\nmes y(\n');
  assert.equal(r.ok, false);
  assert.equal(r.diagnostics[0].line, 6);
  rejected('#int16\nmes 70000\n', /does not fit in a 16-bit/);
});
test('int16 arrays use two bytes per element', { skip }, () => {
  const a = buildHsp('dim a,1000\nmes 1\n', { intBits: 32 });
  const b = buildHsp('#int16\ndim a,1000\nmes 1\n');
  assert.ok(a.ok && b.ok);
  assert.ok(a.linked.layout.bssEnd - b.linked.layout.bssEnd >= 1900, `${a.linked.layout.bssEnd} vs ${b.linked.layout.bssEnd}`);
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
  rejected('gosub *a\n*a\nreturn "x"\n', /'return' with a string/);
  rejected('wend\n', /without a matching 'while'/);
  rejected('while 1\n', /without a matching 'wend'/);
  rejected('do\n', /without a matching 'until'/);
  rejected('for i,0,3\n', /without a matching 'next'/);
  rejected('_break\n', /outside while, for or do/);
  rejected('repeat 2\n_continue\nloop\n', /outside while, for or do/);
  rejected('while 1\nbreak\nwend\n', /'break' outside repeat/);
  rejected('for 1,0,3\nnext\n', /'for' needs a variable/);
  rejected('switch 1\n', /without a matching 'swend'/);
  rejected('case 1\n', /must be directly inside a switch/);
  rejected('swbreak\n', /'swbreak' outside switch/);
  rejected('switch 1\nif 1 {\ncase 2\n}\nswend\n', /directly inside a switch/);
  rejected('switch 1\ncase "a"\nswend\n', /Operator|string/);
  rejected('foreach q\nloop\n', /needs an array made with dim/);
  rejected('on 1 goto\n', /Expected a label/);
  rejected('on 1 mes\n', /'goto' or 'gosub'/);
  rejected('#frobnicate\n', /Unknown preprocessor command/);
  rejected('#deffunc f var x\n', /Parameter type 'var' is not supported/);
  rejected('#deffunc f x\n', /not supported yet \(int, str and local/);
  rejected('#deffunc\n', /needs a function name/);
  rejected('#deffunc f int a\n#deffunc f int b\n', /defined twice/);
  rejected('#uselib "user32"\n', /DLL imports/);
  rejected('#module\n', /#module is not supported yet/);
  rejected('#defcfunc f int a\nreturn a\n#global\n', /#global is not supported yet/);
  rejected('mes f(1,2)\nstop\n#defcfunc f int a\nreturn a\n', /takes 1 argument/);
  rejected('while f(1)\nwend\nstop\n#defcfunc f int a\nreturn a\n', /cannot be used here/);
  rejected('i=0\nfor i,0,f(3)\nnext\nstop\n#defcfunc f int a\nreturn a\n', /cannot be used here/);
  rejected('switch 1\ncase f(1)\nswend\nstop\n#defcfunc f int a\nreturn a\n', /cannot be used here/);
  rejected('#if 1\nmes 1\n', /without #endif/);
  rejected('#endif\n', /#endif without #if/);
  rejected('#else\n', /#else without #if/);
  rejected('#define\n', /needs a name/);
  rejected('#define F(%1,%3) %1\n', /in order/);
  rejected('#define F(%1) %t%1\n', /tag %t is not supported/);
  rejected('#const X y+1\n', /'y' is not a constant/);
  rejected('#const X 1/0\n', /Division by zero/);
  rejected('#const X "s"\n', /holds a number/);
  rejected('#const double X 1\n', /Real constants/);
  rejected('#enum\n', /needs a name/);
  rejected('#include "nothing.as"\n', /Cannot read|needs a way/);
  rejected('#define ctype SQ(%1) ((%1)*(%1))\nmes SQ(2\n', /Missing '\)'/);
  rejected('#define ONE(%1) %2\nONE 1\n', /uses %2/);
  rejected('mes 1 #define X 1\n', /must be the first thing on a line/);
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
    assert.ok(existsSync(new URL(`${folder}/expected.txt`, tutorialRoot)) || existsSync(new URL(`${folder}/expected-screen.txt`, tutorialRoot)));
    assert.ok(existsSync(new URL(`${folder}/README.md`, tutorialRoot)));
  });
  for (const file of files.filter(() => existsSync(new URL(`${folder}/expected.txt`, tutorialRoot)))) {
    test(`tutorial ${folder}/${file}`, { skip }, () => {
      const r = buildHsp(readFileSync(new URL(`${folder}/${file}`, tutorialRoot), 'utf8'));
      assert.ok(r.ok, JSON.stringify(r.diagnostics));
      assert.equal(norm(runImage(emu, r.linked).text), norm(readFileSync(new URL(`${folder}/expected.txt`, tutorialRoot), 'utf8')));
    });
  }
}
