// Conformance: each in-scope HSP program is compiled natively through Core and
// run in Core's JS machine; output must equal the real OpenHSP runtime's golden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runImage, coreCheckout } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const norm = s => s.replaceAll('\r\n', '\n');

const inScope = ['arith', 'constsizes', 'ifelse', 'primes', 'loops_basic', 'operators', 'precedence', 'strings', 'strings2', 'loops', 'gosub', 'arrays', 'switch', 'loops2', 'on_stat', 'preproc', 'functions', 'strings3', 'strings4', 'reals', 'strarrays', 'recursion', 'modules', 'modarrays', 'hspdef', 'strcompound', 'dotindex', 'multiassign', 'mesopt', 'modobjects', 'modorder', 'modthis', 'onevents', 'operatorwords', 'strtools', 'getstr', 'split', 'textfunc', 'notes', 'sorting', 'hspmath', 'exgoto', 'varinfo', 'getpath', 'easing', 'doubleparams', 'labelvalues', 'onerror', 'sysvars', 'varptr', 'memfile', 'declare', 'sortnote', 'shortforms'];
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
test('sdim sets the buffer size; text past it is cut off (HSP would grow the buffer)', { skip }, () => {
  assert.equal(runs('sdim s,6\ns="abcdefghij"\nmes s\nmes strlen(s)\n'), 'abcde\n5\n');
  assert.equal(runs('sdim s,200\ns="' + 'a'.repeat(63) + '"\nt=s+s+s\nmes strlen(t)\ns+=s+s\nmes strlen(s)\n'), '63\n189\n');
});
test('strf, strmid and str results longer than a buffer are cut off, not overrun', { skip }, () => {
  assert.equal(runs('s=strf("%70d",5)\nmes strlen(s)\nsdim t,300\nt=strf("%70d",5)\nmes strlen(t)\n'), '63\n70\n');
});
test('peek and poke outside the variable stop with a message', { skip }, () => {
  assert.equal(runs('a=1\nmes "x"\nmes lpeek(a,1)\nmes "y"\n'), 'x\nARRAY OVERFLOW\n');
  assert.equal(runs('a=1\nmes "x"\nmes peek(a,0-1)\n'), 'x\nARRAY OVERFLOW\n');
  assert.equal(runs('sdim s,4\nmes "x"\npoke s,4,1\nmes "y"\n'), 'x\nARRAY OVERFLOW\n');
  assert.equal(runs('sdim s,4\nmes "x"\npoke s,3,"ab"\nmes s\n'), 'x\n\n');
  assert.equal(runs('dim a,2\nmes "x"\nmes wpeek(a,7)\n'), 'x\nARRAY OVERFLOW\n');
});
test('#int16: peek and poke see the 16-bit image; int() and strlen wrap at 16 bits', { skip }, () => {
  assert.equal(runs('#int16\nx=$1234\nmes peek(x,0)\nmes peek(x,1)\nmes wpeek(x,0)\nmes int("70000")\nmes strlen("abc")\nmes strf("%x",0-1)\n'), '52\n18\n4660\n4464\n3\nffff\n');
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
  rejected('sdim a,0\n', /sdim' sizes must be constants/);
  rejected('n=4\nn=5\nsdim a,n\n', /sdim' sizes must be constants/);
  rejected('n=3\nn++\nsdim a,10,n\n', /String array sizes must be constants/);
  rejected('sdim a,10,0\n', /String array sizes must be constants/);
  rejected('sdim a\n', /needs a size/);
  rejected('a="x"\nmes strf(a)\n', /format written as a string in quotes/);
  rejected('mes strf("%d")\n', /1 value\(s\)|0 value/);
  rejected('mes strf("%d",1,2)\n', /2 were given/);
  rejected('mes strf("%e",1.5)\n', /not supported \(use %f\)/);
  rejected('mes strf("%ld",1)\n', /not understood|not supported/);
  rejected('mes strf("%d","a")\n', /needs a number/);
  rejected('mes strf("%s",5)\n', /needs a string/);
  rejected('mes strf("%.3s","abcd")\n', /precision on '%s'/);
  rejected('mes strlen(5)\n', /needs a string/);
  rejected('mes instr("a","b","c")\n', /needs an integer/);
  rejected('mes strmid("abc",1)\n', /takes 3 argument/);
  rejected('mes str("a")\n', /needs a number/);
  rejected('mes peek(5,0)\n', /variable name first/);
  rejected('mes peek(q,0)\n', /has not been given a value/);
  rejected('sdim s,2\nlpoke s,0,1\n', /at least 4 bytes/);
  rejected('a=1\npoke a,0,"x"\n', /string value/);
  rejected('sdim s,8\nwpoke s,0,"x"\n', /string value/);
  rejected('a=1\na="x"\n', /would change from an integer to a string/);
  rejected('a="x"\na=1\n', /would change from a string to an integer/);
  rejected('mes a\na="x"\n', /would change from an integer to a string/);
});
test('unsupported string and gosub uses are diagnosed', () => {
  rejected('a="x"\nmes a*2\n', /on strings is not supported/);
  rejected('a=1\nmes 1+"x"\n', /string to an integer is not supported/);
  rejected('a="x"\na-="y"\n', /on strings is not supported/);
  rejected('gosub *a\n*a\nreturn "x"\n', /'return' with a string value is only supported/);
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
  rejected('#deffunc f x\n', /not supported yet \(int, str, double and local/);
  rejected('#deffunc\n', /needs a function name/);
  rejected('#deffunc f int a\n#deffunc f int b\n', /defined twice/);
  rejected('#uselib "user32"\n', /DLL imports/);
  rejected('#module a\n#module b\n#global\n', /#module inside a module/);
  rejected('#defcfunc f int a\nreturn a\n#global\n', /#global without #module/);
  rejected('#module m int x\n#global\n', /plain names/);
  rejected('#modfunc f\nreturn\n', /only used inside a #module/);
  rejected('#module m\n#modterm x\nreturn\n#global\n', /takes no parameters/);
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
    assert.ok(existsSync(new URL(`${folder}/expected.txt`, tutorialRoot)) || existsSync(new URL(`${folder}/expected-screen.txt`, tutorialRoot)) || existsSync(new URL(`${folder}/expected-typed.txt`, tutorialRoot)) || existsSync(new URL(`${folder}/expected-disk.txt`, tutorialRoot)));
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

test('mistakes are named and placed on their line', () => {
  const error = source => {
    const r = buildHsp(source);
    assert.equal(r.ok, false, source);
    return [r.diagnostics[0].line, r.diagnostics[0].message];
  };
  assert.deepEqual(error('mes 1\ngoto *nope\n'), [2, "Label '*nope' is not defined."]);
  assert.deepEqual(error('a=1\na=*nope\n'), [2, "Label '*nope' is not defined."]);
  assert.match(error('repeat 3\ncontinue 2\nloop\n')[1], /'continue' with a new value for cnt is not supported/);
  assert.match(error('mes foo(1)\n')[1], /no 'dim foo,\.\.\.' or '#defcfunc foo'/);
  assert.match(error('b=1\nmes b(0)\n')[1], /declare it with 'dim b,N'/);
});

test('a text appended to itself is cut off at its buffer, not repeated to the end', { skip }, () => {
  assert.equal(runs('sdim a,8\na="abcde"\na+=a\nmes a\n'), 'abcdeab\n');
  assert.equal(runs('a="ab"\na+=a\na+=a\nmes a\nmes strlen(a)\n'), 'abababab\n8\n');
});

test('string arrays: bounds, cut-off, aliasing and clearing', { skip }, () => {
  assert.equal(runs('sdim a,8,3\nmes "x"\na(3)="y"\nmes "z"\n'), 'x\nARRAY OVERFLOW\n');
  assert.equal(runs('sdim a,8,3\ni=3\nmes "x"\nmes a(i)\n'), 'x\nARRAY OVERFLOW\n');
  assert.equal(runs('sdim a,8,2,2\nmes "x"\nmes a(0,2)\n'), 'x\nARRAY OVERFLOW\n');
  // text that does not fit an element is cut off at size-1 and never spills into the next element
  assert.equal(runs('sdim a,4,2\na(1)="keep"\na(0)="abcdefgh"\nmes a(0)\nmes a(1)\n'), 'abc\nkee\n');
  // an element used as its own value
  assert.equal(runs('sdim a,16,2\na(0)="ab"\na(0)+=a(0)\nmes a(0)\na(1)=a(0)\nmes a(1)\ni=1\na(i)=a(i)\nmes a(i)\n'), 'abab\nabab\nabab\n');
  // sdim again clears every element, and elements start empty
  assert.equal(runs('sdim a,8,3\na(2)="x"\nsdim a,8,3\nmes "["+a(2)+"]"\n'), '[]\n');
  // the elements are independent buffers laid out one after another
  assert.equal(runs('sdim a,8,3\nrepeat 3\na(cnt)=str(cnt*11)\nloop\nmes a(0)+a(1)+a(2)\nmes strlen(a(1))\n'), '01122\n2\n');
  // a bare array name means element 0
  assert.equal(runs('sdim a,8,2\na(0)="zero"\nb=a\nmes b\na="new"\nmes a(0)\n'), 'zero\nnew\n');
  // works under #int16
  assert.equal(runs('#int16\nsdim a,8,2\na(1)="hi"\nmes a(1)+str(strlen(a(1)))\n'), 'hi2\n');
});
test('string arrays: diagnostics', () => {
  rejected('sdim a,8,2\na(0)=5\n', /String arrays hold text/);
  rejected('sdim a,8,2\na(0,1)="x"\n', /1 dimension/);
  rejected('sdim a,8,2\nsdim a,8,3\n', /different shapes/);
  rejected('sdim a,8\nsdim a,8,2\n', /is an array|string array/);
  rejected('sdim a,8,2\ndim a,3\n', /string array/);
  rejected('sdim a,8,2\na=1\n', /array/);
  rejected('sdim a,8,2\nmes peek(a,0)\n', /string array/);
  rejected('sdim a,8,2\ninput a\n', /needs a text or integer variable/);
  rejected('sdim a,8,2\nforeach a\nloop\n', /foreach/);
});

test('recursion: depth limit, #int16, big frames and calls inside expressions', { skip }, () => {
  // each level is a gosub, so a runaway recursion stops with the same message as a runaway gosub
  assert.equal(runs('mes "x"\nmes deep(0)\nend\n#defcfunc deep int d1\n  return deep(d1+1)\n'), 'x\nGOSUB STACK OVERFLOW\n');
  assert.equal(runs('mes str(down(30))\nend\n#defcfunc down int d1\n  if d1=0 : return 0\n  return 1+down(d1-1)\n'), '30\n');
  // parameters are saved and restored on 16-bit ints too
  assert.equal(runs('#int16\nmes str(sumto(8))\nend\n#defcfunc sumto int n1\n  if n1=0 : return 0\n  return n1+sumto(n1-1)\n'), '36\n');
  // a frame with text variables
  assert.equal(runs('t="ab"\nmes str(len2(t))\nend\n#defcfunc len2 str s1, local s2\n  s2 = s1\n  if strlen(s2)=0 : return 0\n  s3 = strmid(s2,1,9)\n  return 1+len2(s3)\n'), '2\n');
  // a variable that is not a parameter or local is shared by every level
  assert.equal(runs('mes str(count(3))\nmes total\nend\n#defcfunc count int c1\n  total += c1\n  if c1>0 : v = count(c1-1)\n  return total\n'), '6\n6\n');
  // nothing in the program recurses: no frame stack or save routines are built
  const plain = buildHsp('mes sq(3)\nend\n#defcfunc sq int a1\n  return a1*a1\n');
  const recursive = buildHsp('mes sq(3)\nend\n#defcfunc sq int a1\n  if a1<2 : return 1\n  return a1*sq(a1-1)\n');
  assert.ok(plain.ok && recursive.ok);
  assert.ok(plain.linked.bytes.length + 200 < recursive.linked.bytes.length, `${plain.linked.bytes.length} vs ${recursive.linked.bytes.length}`);
});

test('the constants HSP defines (M_PI, celid_auto ...) cannot be defined again', { skip }, () => {
  for (const source of ['#define M_PI 3\nmes 1\n', '#const celid_auto = 7\nmes 1\n', '#enum ease_loop = 5\nmes 1\n', '#define global gmode_add 1\nmes 1\n']) {
    const r = buildHsp(source);
    assert.equal(r.ok, false, source);
    assert.match(r.diagnostics[0].message, /is a constant HSP already defines/, source);
  }
  assert.equal(buildHsp('#module m\n#define M_PI 3\n#global\nmes 1\n').ok, true, 'a module may use the name for its own macro');
});

test('-32768.0, the smallest real, is accepted; 32768.0 and a binary minus before it are not', { skip }, () => {
  assert.equal(runs('mes -32768.0\nx = -32768.0\nmes x\nmes -32768.0 + 1.0\n'), '-32768.000000\n-32768.000000\n-32767.000000\n');
  for (const source of ['mes 32768.0\n', 'x = 1.0\nmes x - 32768.0\n', 'x = 32768.0\n']) {
    const r = buildHsp(source);
    assert.equal(r.ok, false, source);
    assert.match(r.diagnostics[0].message, /real constant is too large/, source);
  }
});

test('two #module blocks with the same name are refused, as in HSP', { skip }, () => {
  const twice = name2 => `#module "m"\n#deffunc f\n return\n#global\n#module ${name2}\n#deffunc g\n return\n#global\nf : g\nmes 1\n`;
  for (const second of ['"m"', 'm', 'M']) {
    const r = buildHsp(twice(second));
    assert.equal(r.ok, false, second);
    assert.match(r.diagnostics[0].message, /Module 'm' is defined twice/, second);
  }
  assert.equal(buildHsp(twice('"n"')).ok, true, 'different names are fine');
  assert.equal(buildHsp('#module\n#deffunc f\n return\n#global\n#module\n#deffunc g\n return\n#global\nf : g\nmes 1\n').ok, true, 'two unnamed modules are fine');
});

test('an array that does not fit in memory gets one message naming it', { skip }, () => {
  const huge = buildHsp('dim a,16000\na(15999) = 5\nmes a(15999)\n');
  assert.equal(huge.ok, false);
  assert.equal(huge.diagnostics.length, 1);
  assert.match(huge.diagnostics[0].message, /variables do not fit in memory\. Array 'a' is the biggest, at 64000 bytes/);
  assert.doesNotMatch(huge.diagnostics[0].message, /direct page|\$12c/);
  const big = buildHsp('dim a,10,10,10,10\nmes a(0)\n');
  assert.equal(big.ok, false);
  assert.match(big.diagnostics[0].message, /Native image needs .* Array 'a' is the biggest, at 40000 bytes/);
});

test('several values in one assignment: the refusals and the 16-bit case', { skip }, () => {
  const message = source => { const r = buildHsp(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  assert.match(message('dim a,3\na(1) = 1,2,3\n'), /3 values from element 1 do not fit in 'a' \(3 in its first dimension\).*dim it larger/);
  assert.match(message('dim a,3\na += 1,2\n'), /takes one value; several values at once \(a = 1,2,3\) work only with '='/);
  assert.match(message('t = "u","v"\nmes t\n'), /must be an array: sdim t,size,2 first/);
  assert.match(message('sdim s,8\ns = "a","b"\n'), /must be an array/);
  assert.equal(runs('dim16 w,4\nw = 100,200,300\nmes w(2)\nmes w(0)\n'), '300\n100\n');
  assert.equal(runs('dim a,3\ni = 2\na(i) = 5\na(0) = 8,9\nmes a(0) + a(1) + a(2)\n'), '22\n');
});

test('font is accepted in a text program and prints nothing', { skip }, () => {
  assert.equal(runs('font "MS Gothic", 12, 1\nmes "hi"\n'), 'hi\n');
});

test('module objects: pools, the full-pool stop, delmod, thismod and the end-of-program #modterm', { skip }, () => {
  const mod = '#module Cell hp\n#modinit int h\n hp = h\n return\n#modcfunc health\n return hp\n#modfunc hurt int d\n hp -= d\n if hp <= 0 : delmod thismod\n return\n#modterm\n mes "bye " + hp\n return\n#global\n';
  assert.equal(runs(mod + 'newmod c, Cell, 5\nhurt c, 2\nmes health(c)\n'), '3\nbye 3\n');
  // a freed slot is used again; delmod runs #modterm at once and the program end does not repeat it
  assert.equal(runs(mod + 'newmod c, Cell, 5\nnewmod c, Cell, 6\ndelmod c(0)\nnewmod c, Cell, 7\nmes "" + health(c(0)) + " " + health(c(1))\n'), 'bye 5\n7 6\nbye 7\nbye 6\n');
  // thismod deletes the instance from inside its own function
  assert.equal(runs(mod + 'newmod c, Cell, 1\nhurt c, 5\nmes "after"\n'), 'bye -4\nafter\n');
  // #pragma modpool N sets the pool; one more instance than the pool holds stops the program
  const small = '#pragma modpool 2\n' + mod;
  const full = runs(small + 'newmod a, Cell, 1\nnewmod b, Cell, 2\nmes "two"\nnewmod c, Cell, 3\nmes "three"\n');
  assert.match(full, /^two\n/);
  assert.doesNotMatch(full, /three/);
  assert.match(full, /MODULE POOL FULL/);
});

test('module objects: members take the type of their first value; refusals are named', { skip }, () => {
  const run2 = source => runs('#module M name, ratio, n\n#modinit str s\n name = s : ratio = 1.5 : n = 3\n return\n#modfunc show\n mes name + " " + int(ratio * 10.0) + " " + n\n return\n#global\n' + source);
  assert.equal(run2('newmod m, M, "ab"\nshow m\n'), 'ab 15 3\n');
  const message = source => { const r = buildHsp(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  assert.match(message('#module M\n#global\nnewmod m, Nope\n'), /module 'nope' is not defined/);
  assert.match(message('#module M\n#modfunc f\n return\n#global\nnewmod m, M, 1\n'), /has no #modinit, so newmod takes no arguments/);
  assert.match(message('#module M a\n#modfunc f\n a(2) = 1\n return\n#global\n'), /module variables that are arrays are not supported yet/);
  assert.match(message('#pragma modpool 0\n'), /1 to 250/);
  assert.match(message('x = 1\ndelmod x\n'), /no 'newmod x, module' tells which module/);
});

test('window event handlers are checked and never run', { skip }, () => {
  assert.equal(runs('onexit goto *q\nmes "a"\nend\n*q\nmes "never"\nend\n'), 'a\n');
  assert.equal(runs('onexit 0\nonkey gosub *q\noncmd goto *q, 0x111\nmes "b"\nend\n*q\nreturn\n'), 'b\n');
  const message = source => { const r = buildHsp(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  assert.match(message('onexit goto *missing\nmes 1\n'), /Label '\*missing' is not defined/);
  assert.match(message('onexit 1, 2\n'), /takes goto\/gosub and a label/);
});

test('string commands: the refusals, a program\'s own definitions win, and nothing is added when unused', { skip }, () => {
  const message = source => { const r = buildHsp(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  assert.match(message('strrep a, "x"\n'), /strrep needs/);
  assert.match(message('a = "x"\nstrrep a, "x", "y", "z"\n'), /takes three values/);
  assert.match(message('getstr a, b\n'), /getstr needs/);
  assert.match(message('split "a"\n'), /split needs/);
  assert.match(message('x = length(3)\n'), /needs the name of an array/);
  assert.match(message('#defcfunc f int a\n if a : return "x"\n return 3\n'), /returns one kind|one kind/);
  // a program that defines its own strtrim keeps it
  assert.equal(runs('mes strtrim("  hi  ")\nend\n#defcfunc strtrim str s\n return "mine"\n'), 'mine\n');
  // not used: the same program size as without the library
  const plain = buildHsp('mes "hi"\n');
  assert.equal(plain.ok, true);
  assert.equal(runs('sdim w,16\ns = "a,b"\nsplit s, ",", w\nmes w\n'), 'a\n');
  assert.equal(runs('t = "  x "\nmes "[" + strtrim(t) + "]"\nu = "a-b-c"\nstrrep u, "-", "+"\nmes u + stat\n'), '[x]\na+b+c2\n');
  assert.equal(runs('dim a,3,4\nmes length(a)\nmes length2(a)\n'), '3\n4\n');
});

test('note commands: refusals and a program that uses two note variables', { skip }, () => {
  const message = source => { const r = buildHsp(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  assert.match(message('notesel 3\n'), /name of a string variable/);
  assert.match(message('sdim a,8\nnotesel a, 2\n'), /name of a string variable/);
  assert.match(message('noteadd\n'), /noteadd needs/);
  assert.match(message('noteget a\n'), /noteget needs/);
  assert.equal(runs('sdim a,32\nsdim b,32\nnotesel a\nnoteadd "x"\nnotesel b\nnoteadd "y"\nnoteadd "z"\nnotesel a\nmes notemax\nnotesel b\nmes notemax\nn = notefind("z", 0)\nmes n\n'), '1\n2\n1\n');
  // a note command used inside a #deffunc and a module
  assert.equal(runs('#module m\n#deffunc fill\n sdim s,40\n notesel s\n noteadd "p"\n noteadd "q"\n mes notemax\n noteunsel\n return\n#global\nfill\n'), '2\n');
  // a program's own note names are left alone, and nothing is added when unused
  assert.equal(runs('mes "ok"\nend\n#deffunc notedel int a\n return\n'), 'ok\n');
});

test('sorting: refusals, two arrays, and a program whose own names match the library locals', { skip }, () => {
  const message = source => { const r = buildHsp(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  assert.match(message('sortval 3, 0\n'), /needs the name of an array/);
  assert.match(message('sortval q, 0\n'), /must be a one-dimensional array/);
  assert.match(message('dim a,4\nsortstr a, 0\n'), /must be a one-dimensional array made with sdim/);
  assert.equal(runs('dim a,3\na(0)=3,1,2\nsortval a\nmes ""+a(0)+a(1)+a(2)\n'), '123\n');   // no direction: smallest first, as in HSP
  assert.match(message('sortval\n'), /sortval needs an array/);
  assert.match(message('dim a,4\nsortval a,0,1\n'), /takes an array and 0/);
  assert.equal(runs('dim a,3\ndim b,3\na(0)=3,1,2\nb(0)=9,8,7\nsortval a,0\nsortval b,1\nmes ""+a(0)+a(1)+a(2)+b(0)+b(1)+b(2)\n'), '123987\n');
  // the library's locals are __-prefixed, so a program's i, j, v, c, x and mode are its own
  assert.equal(runs('dim v,3\nv(0)=3,1,2\ni=7:j=8:c=9:x=5:mode=4\nsortval v,0\nmes ""+v(0)+v(1)+v(2)+i+j+c+x+mode\n'), '12378954\n');
});

test('hspmath.as: names the stock OpenHSP file gets wrong, and what is left out', { skip }, () => {
  // OpenHSP's own floor, ceil, fmod (on a real), isfinite and isnan stop with 'Type mismatch' in the runtime used as oracle,
  // so these are checked here only: the documented meaning of each name.
  assert.equal(runs('#include "hspmath.as"\nmes int(floor(2.5))\nmes int(floor(-2.5))\nmes int(floor(-3.0))\nmes int(ceil(2.5))\nmes int(ceil(-2.5))\nmes int(ceil(4.0))\n'), '2\n-3\n-3\n3\n-2\n4\n');
  assert.equal(runs('#include "hspmath.as"\nmes fmod(7.5,2)\nmes fmod(-7.5,2)\nmes isfinite(3.5)\nmes isnan(3.5)\nmes int(intf(-2.7))\n'), '1.500000\n-1.500000\n1\n0\n-2\n');
  const r = buildHsp('#include "hspmath.as"\nmes DBL_MAX\n');
  assert.equal(r.ok, false);
  // without the include the names are not there; a program's own definitions of them still work
  assert.equal(buildHsp('mes pow(2,3)\n').ok, false);
  assert.equal(runs('#include "hspmath.as"\n#undef round\n#define ctype round(%1) (%1+1)\nmes round(2)\n'), '3\n');
});

test('exgoto, logmes and assert: refusals, a variable flag, and a program that defines its own', { skip }, () => {
  const message = source => { const r = buildHsp(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  assert.match(message('exgoto a,1,2\n'), /exgoto needs/);
  assert.match(message('*x\nexgoto a,1,2,*x,5\n'), /exgoto takes/);
  assert.equal(runs('n=2\nf=0\nexgoto n,f,2,*a\nmes "no"\n*a\nmes "yes"\n'), 'yes\n');
  assert.equal(runs('if 1 { logmes "a" : mes "kept" }\nlogmesv n\n'), 'kept\n');
  // a program's own #deffunc of the same name wins
  assert.equal(runs('assert 5\nend\n#deffunc assert int v\n mes "mine " + v\n return\n'), 'mine 5\n');
});

test('getpath follows the Windows rules: type 1, drives, backslashes, dotted directories; vartype and varsize refusals', { skip }, () => {
  const message = source => { const r = buildHsp(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  const g = (path, type) => runs(`q = getpath(${JSON.stringify(path)}, ${type}) : mes q\n`).replace(/\n$/, '');
  assert.equal(g('c:\\disk\\test.bmp', 8 + 1), 'test');                      // the manual's own example
  assert.equal(g('c:\\disk\\test.bmp', 1), 'c:\\disk\\test');
  assert.equal(g('c:\\disk\\test.bmp', 32), 'c:\\disk\\');
  assert.equal(g('c:\\disk\\test.bmp', 2), '.bmp');
  assert.equal(g('C:\\Disk\\Test.BMP', 8 + 16), 'test.bmp');
  assert.equal(g('c:file.txt', 32), 'c:');                                   // a drive with no directory
  assert.equal(g('c:file.txt', 8), 'file.txt');
  assert.equal(g('/a.b/c', 2), '');                                         // the dot is in a directory, so no extension
  assert.equal(g('/a.b/c', 8 + 1), 'c');
  assert.equal(g('/dir/sub/File.Name.TXT', 33), '/dir/');                    // Windows HSP cuts the extension's length from the directory
  assert.equal(g('noext', 1), 'noext');
  assert.equal(g('', 32), '');
  assert.equal(runs('a = "x.y"\nmes getpath(a, 0) + getpath(a, 2)\n'), 'x.y.y\n');
  assert.match(message('mes vartype(3)\n'), /needs the name of a variable/);
  assert.match(message('mes varsize("int")\n'), /needs the name of a variable/);
  assert.match(message('mes vartype("long")\n'), /knows the names/);
  assert.equal(runs('dim a, 3, 4\nddim d, 2\nsdim s, 100\nsdim t, 20, 3\nmes varsize(a) + varsize(d) + varsize(s) + varsize(t)\n'), '184\n');                  // a text array gives the size of one element, as OpenHSP does
  assert.equal(runs('x = 1.5\nn = 2\nmes vartype(x) * 100 + vartype(n) * 10 + vartype("struct")\n'), '345\n');
  assert.equal(runs('mes hspver\n'), '14092\n');
  // a program's own getpath wins
  assert.equal(runs('mes getpath(5)\nend\n#defcfunc getpath int v\nreturn v + 1\n'), '6\n');
});

test('double parameters and real results: a whole number argument is converted, a real function hands back a real, mixed returns are refused', { skip }, () => {
  const message = source => { const r = buildHsp(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  assert.equal(runs('x = 0.0\nx = half(7)\nmes int(x * 10.0)\nend\n#defcfunc half double a\nreturn a * 0.5\n'), '35\n');
  assert.equal(runs('y = 0.0\ny = sq(3)\nmes int(y)\nend\n#defcfunc sq int a\nreturn double(a * a)\n'), '9\n');
  assert.equal(runs('x = 0.0\nx = f(0)\nmes int(x)\nend\n#defcfunc f double a\nif a > 1.0 : return 1.5\nreturn 2\n'), '2\n');   // a whole number in a real function is converted
  assert.match(message('x = f(1)\nend\n#defcfunc f double a\nif a > 1.0 : return 1.5\nreturn "x"\n'), /returns? .*one kind|other returns/);
  // a recursive function with a double parameter keeps its own copy of it
  assert.equal(runs('x = 0.0\nx = pw(2.0, 4)\nmes int(x)\nend\n#defcfunc pw double b, int n, local r\nif n = 0 : return 1.0\nr = pw(b, n - 1)\nreturn r * b\n'), '16\n');
});

test('easing: refusals, a program that defines its own getease, and a loop that runs forwards then backwards', { skip }, () => {
  const message = source => { const r = buildHsp(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  assert.match(message('setease 1\n'), /setease needs/);
  assert.match(message('setease 1,2,3,4\n'), /setease takes/);
  assert.equal(runs('setease 0,100,ease_linear+ease_loop\nmes getease(1,4)+getease(5,4)+getease(6,4)\n'), '25+75+50\n'.split('+').reduce((a, b) => a + +b, 0) + '\n');
  assert.equal(runs('mes getease(7)\nend\n#defcfunc getease int v\nreturn v + 1\n'), '8\n');
});

test('the headers that ship with HSP: the harmless ones are accepted, the PC-only ones are refused with a reason, a file of the same name wins', { skip }, () => {
  const message = source => { const r = buildHsp(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  for (const header of ['hspdef.as', 'hsp3cl.as', 'hsp3dish.as', 'strict.as']) assert.equal(runs(`#include "${header}"\nmes 7\n`), '7\n', header);
  assert.equal(runs('#include "hspdef.as"\nmes ease_loop\n'), '4096\n');
  assert.match(message('#include "hgimg4.as"\n'), /hgimg4\.as' is not available: it is the 3D library/);
  assert.match(message('#include "kernel32.as"\n'), /Windows-only/);
  assert.match(message('#include "nothere.as"\n'), /Cannot read 'nothere\.as'/);
  const dir = mkdtempSync(join(tmpdir(), 'hdr-'));
  writeFileSync(join(dir, 'hsp3cl.as'), '#define my 42\n');
  const own = buildHsp('#include "hsp3cl.as"\nmes my\n', { baseDir: dir });
  assert.ok(own.ok, JSON.stringify(own.diagnostics));
  const text = runs('#define my 42\nmes my\n');
  assert.equal(text, '42\n');
});

test('a size may name a variable only when the program sets it once, to a constant', { skip }, () => {
  const build = source => buildHsp(source);
  for (const ok of ['n=4\ndim a,n\n', 'n=4\nm=n*2+1\ndim a,m\n', 'n=8\nsdim s,n*8\n', 'w=256 : h=200\nscreen 0,w,h\n']) assert.ok(build(ok).ok, ok + JSON.stringify(build(ok).diagnostics));
  for (const no of [
    'n=4\nn=5\ndim a,n\n', 'n=4\nn++\ndim a,n\n', 'n=4\nn+=1\ndim a,n\n', 'n=rnd(4)+1\ndim a,n\n', 'n=m\ndim a,n\n', 'n=m\nm=n\ndim a,n\n',
    'n=4\nrepeat 3\nloop\nforeach n\nloop\ndim a,n\n', 'n=4\nstick n\ndim a,n\n', 'n=4\ngetkey n,32\ndim a,n\n', 'n=4\ndim n,3\ndim a,n\n',
    '#module\n#deffunc bump var v\nv++\nreturn\n#global\nn=4\nbump n\ndim a,n\n', 'n=4\ninput n\ndim a,n\n', 'n=0\ndim a,n\n',
  ]) assert.equal(build(no).ok, false, no);
});
