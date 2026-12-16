// Reals are 16.16 fixed point. The exact-binary behavior is checked against real OpenHSP in
// conformance/hsp/reals.hsp; here the arithmetic is checked against BigInt arithmetic,
// printing against an exact decimal formatter, and the math functions against Math.*.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runImage } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const runs = source => {
  const r = buildHsp(source);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runImage(emu, r.linked, { maxCycles: 2_000_000_000 }).text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
};
// Big programs would overflow the image budget, so long lists of statements run in chunks.
const runLines = (lines, size = 12) => {
  const out = [];
  for (let i = 0; i < lines.length; i += size) out.push(...runs(lines.slice(i, i + size).join('\n') + '\n').split('\n').slice(0, Math.min(size, lines.length - i)));
  return out;
};
const rejected = (source, pattern) => {
  const r = buildHsp(source);
  assert.equal(r.ok, false, source);
  assert.match(r.diagnostics[0].message, pattern, source);
};
const rng = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// printf("%.<prec>f") of raw/65536, rounding half to even on the exact binary value
function format(raw, prec, { plus = false } = {}) {
  const negative = raw < 0n;
  const m = negative ? -raw : raw;
  const scale = 10n ** BigInt(prec);
  const scaled = m * scale;
  let q = scaled / 65536n;
  const r = scaled % 65536n;
  if (r > 32768n || (r === 32768n && q % 2n === 1n)) q += 1n;
  const whole = q / scale;
  const frac = prec ? '.' + (q % scale).toString().padStart(prec, '0') : '';
  return (negative ? '-' : plus ? '+' : '') + whole + frac;
}
const rawOf = text => BigInt(Math.round(Number(text) * 65536));
const literal = raw => (raw < 0n ? '-' : '') + (Number(raw < 0n ? -raw : raw) / 65536).toFixed(6);

test('real literals round to 16.16 and print like printf', { skip }, () => {
  const next = rng(7);
  const values = [];
  for (let i = 0; i < 60; i++) values.push((next() * 2000 - 1000).toFixed(6));
  const got = runLines(values.map(v => `mes strf("%f",${v.startsWith('-') ? '0.0-' + v.slice(1) : v})`), 25);
  values.forEach((v, i) => {
    const raw = v.startsWith('-') ? -rawOf(v.slice(1)) : rawOf(v);
    assert.equal(got[i], format(raw, 6), v);
  });
});

test('multiply and divide match exact 16.16 arithmetic (truncating toward zero)', { skip }, () => {
  const next = rng(11);
  const pairs = [];
  for (let i = 0; i < 80; i++) pairs.push([(next() * 300 - 150).toFixed(6), (next() * 30 - 15).toFixed(6)]);
  pairs.push(['0.000015', '30000.0'], ['0.5', '0.5'], ['181.0', '181.0'], ['0.0', '5.5']);
  const operand = v => (v.startsWith('-') ? `(0.0-${v.slice(1)})` : v);
  const lines = [];
  const expected = [];
  for (const [a, b] of pairs) {
    const ra = a.startsWith('-') ? -rawOf(a.slice(1)) : rawOf(a);
    const rb = b.startsWith('-') ? -rawOf(b.slice(1)) : rawOf(b);
    lines.push(`mes strf("%f",${operand(a)}*${operand(b)})`);
    expected.push(format((ra * rb) / 65536n, 6));
    if (rb !== 0n) {
      lines.push(`mes strf("%f",${operand(a)}/${operand(b)})`);
      expected.push(format((ra * 65536n) / rb, 6));
      lines.push(`mes strf("%f",${operand(a)}\\${operand(b)})`);
      expected.push(format(ra % rb, 6));
    }
  }
  const got = runLines(lines, 25);
  expected.forEach((e, i) => assert.equal(got[i], e, `line ${i + 1}`));
});

test('%f honors precision, width, flags and ties to even', { skip }, () => {
  const next = rng(5);
  const lines = [];
  const expected = [];
  for (let i = 0; i < 50; i++) {
    const raw = BigInt(Math.floor((next() - 0.5) * 2 ** 31));
    const prec = Math.floor(next() * 9);
    const v = literal(raw);
    const text = raw < 0n ? `(0.0-${v.slice(1)})` : v;
    const exactRaw = raw < 0n ? -rawOf(v.slice(1)) : rawOf(v);
    lines.push(`mes strf("[%+.${prec}f|%12.${prec}f|%-12.${prec}f|%012.${prec}f]",${text},${text},${text},${text})`);
    const body = format(exactRaw, prec);
    const signed = format(exactRaw, prec, { plus: true });
    const pad = (s, w) => s.padStart(w);
    const zero = body.startsWith('-') ? '-' + body.slice(1).padStart(11, '0') : body.padStart(12, '0');
    expected.push(`[${signed}|${pad(body, 12)}|${body.padEnd(12)}|${zero}]`);
  }
  // exact ties: 0.5, 1.5, 2.5 and 0.125 at 2 digits (0.125 = 1/8)
  lines.push('mes strf("%.0f %.0f %.0f %.0f %.2f %.2f",0.5,1.5,2.5,3.5,0.125,0.375)');
  expected.push('0 2 2 4 0.12 0.38');
  const got = runLines(lines, 6);
  expected.forEach((e, i) => assert.equal(got[i], e, `line ${i + 1}`));
});

test('sin, cos, sqrt, atan, tan, deg2rad and rad2deg stay within a few steps of Math', { skip }, () => {
  const xs = [];
  for (let k = -40; k <= 40; k++) xs.push(k * 0.25);
  const lit = x => (x < 0 ? `(0.0-${(-x).toFixed(2)})` : x.toFixed(2));
  const got = runLines(xs.map(x => `mes strf("%.6f %.6f %.6f %.6f %.6f",sin(${lit(x)}),cos(${lit(x)}),sqrt(${lit(Math.abs(x))}),atan(${lit(x)}),atan(${lit(x)},1.0))`), 8);
  xs.forEach((x, i) => {
    const [s, c, q, a, a2] = got[i].split(' ').map(Number);
    assert.ok(Math.abs(s - Math.sin(x)) < 1e-4, `sin ${x}: ${s}`);
    assert.ok(Math.abs(c - Math.cos(x)) < 1e-4, `cos ${x}: ${c}`);
    assert.ok(Math.abs(q - Math.sqrt(Math.abs(x))) < 1e-3, `sqrt ${x}: ${q}`);
    assert.ok(Math.abs(a - Math.atan(x)) < 1e-4, `atan ${x}: ${a}`);
    assert.ok(Math.abs(a2 - Math.atan2(x, 1)) < 1e-4, `atan2 ${x}: ${a2}`);
  });
  const quadrants = runs('mes strf("%.5f %.5f %.5f %.5f %.5f %.5f %.5f",atan(1,1),atan(1,0.0-1),atan(0.0-1,0.0-1),atan(0.0-1,1),atan(1,0),atan(0.0-1,0),atan(0,0))\n').split(' ').map(Number);
  const wanted = [Math.atan2(1, 1), Math.atan2(1, -1), Math.atan2(-1, -1), Math.atan2(-1, 1), Math.PI / 2, -Math.PI / 2, 0];
  wanted.forEach((w, i) => assert.ok(Math.abs(quadrants[i] - w) < 1e-4, `atan2 case ${i}: ${quadrants[i]}`));
  const tan = runs('mes strf("%.5f %.5f %.5f",tan(0.5),tan(1.0),tan(0.0-0.5))\n').split(' ').map(Number);
  [Math.tan(0.5), Math.tan(1), Math.tan(-0.5)].forEach((w, i) => assert.ok(Math.abs(tan[i] - w) < 3e-4, `tan ${i}: ${tan[i]}`));
  const angles = runs('mes strf("%.4f %.4f %.4f",deg2rad(180.0),rad2deg(1.0),deg2rad(90))\n').split(' ').map(Number);
  assert.ok(Math.abs(angles[0] - Math.PI) < 2e-4 && Math.abs(angles[1] - 180 / Math.PI) < 1e-3 && Math.abs(angles[2] - Math.PI / 2) < 2e-4, angles.join());
});

test('expf, logf and powf stay close to Math and are exact for whole powers', { skip }, () => {
  const lit = x => x.toFixed(4);
  const xs = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5, 7.25, 10, 100, 1000, 20000];
  const logs = runLines(xs.map(x => `mes strf("%.6f",logf(${lit(x)}))`), 8).map(Number);
  xs.forEach((x, i) => assert.ok(Math.abs(logs[i] - Math.log(x)) < 1e-4, `log ${x}: ${logs[i]}`));
  const es = [-11, -8, -5, -2.5, -1, -0.5, -0.1, 0, 0.1, 0.5, 1, 2, 3.3, 5, 8, 10];
  const lite = x => (x < 0 ? `(0.0-${(-x).toFixed(4)})` : x.toFixed(4));
  const exps = runLines(es.map(x => `mes strf("%.6f",expf(${lite(x)}))`), 8).map(Number);
  es.forEach((x, i) => assert.ok(Math.abs(exps[i] - Math.exp(x)) < 2e-5 + Math.exp(x) * 4e-5, `exp ${x}: ${exps[i]}`));
  // non-whole powers go through exp(y*log x)
  const cases = [[9, 0.5], [2, 0.5], [2, 1.5], [10, 1.5], [0.5, 2.5], [1.5, 7.5], [100, 0.25], [3, 3.5]];
  const pows = runLines(cases.map(([x, y]) => `mes strf("%.6f",powf(${lit(x)},${lit(y)}))`), 8).map(Number);
  cases.forEach(([x, y], i) => assert.ok(Math.abs(pows[i] - x ** y) < 1e-4 + x ** y * 6e-4, `pow ${x} ${y}: ${pows[i]}`));
  // whole exponents multiply exactly, including negative bases and exponents
  assert.equal(runs('mes powf(2,3)\nmes powf(10,2)\nmes powf(2,0-1)\nmes powf(0-2,2)\nmes powf(0-2,3)\nmes powf(0.5,2)\nmes powf(5,0)\nmes powf(1.5,4)\nmes powf(2,0-3)\n'),
    '8.000000\n100.000000\n0.500000\n4.000000\n-8.000000\n0.250000\n1.000000\n5.062500\n0.125000\n');
  assert.equal(runs('a=2\nb=3\nmes powf(a,b)\nmes powf(0,0)\nmes powf(0,2)\nmes powf(1,40)\n'), '8.000000\n1.000000\n0.000000\n1.000000\n');
  // out of range: the 16.16 type saturates where a PC would print inf or nan
  assert.equal(runs('mes logf(0)\nmes logf(0-1)\nmes expf(20)\nmes expf(0-20)\nmes powf(0-8,0.5)\nmes powf(0,0-1)\n'),
    '-32768.000000\n-32768.000000\n32767.999985\n0.000000\n0.000000\n32767.999985\n');
});

test('reals: errors at run time and the type rules', { skip }, () => {
  assert.equal(runs('a=1.0\nz=0.0\nmes 1\nmes a/z\nmes 2\n'), '1\nDIVISION BY ZERO\n');
  assert.equal(runs('a=1.0\nmes 1\nmes a\\0\nmes 2\n'), '1\nDIVISION BY ZERO\n');
  assert.equal(runs('mes tan(1.5707)\n').startsWith('2'), false);   // no crash near pi/2
  assert.equal(runs('ddim p,2\np(0)=1.5\nmes p(0)+p(1)\np(2)=1.0\nmes "x"\n'), '1.500000\nARRAY OVERFLOW\n');
  assert.equal(runs('a=2.5\nmes int(a)+1\nmes a>2\nmes a<2\nmes a=2.5\nrepeat a : mes cnt : loop\n'), '3\n1\n0\n1\n0\n1\n');
});

test('reals: unsupported uses are diagnosed', { skip }, () => {
  rejected('#int16\nmes 1.5\n', /32-bit ints/);
  rejected('a=1\na=1.5\n', /would change from an integer to a real/);
  rejected('a=1.5\na=2\n', /would change from a real to an integer/);
  rejected('ddim d,2\nd(0)=2\n', /write 2\.0/);
  rejected('dim d,2\nd(0)=1.5\n', /use ddim/);
  rejected('a=1.5\nmes a&1\n', /not supported on reals/);
  rejected('a=1.5\nb=a|1\n', /not supported on reals/);
  rejected('a=1.5\na^=1\n', /not supported on reals/);
  rejected('mes powf(2)\n', /takes 2 arguments/);
  rejected('mes expf(1,2)\n', /takes 1 argument/);
  rejected('mes logf("a")\n', /needs numbers/);
  rejected('#int16\nmes expf(1.0)\n', /32-bit ints/);
  rejected('mes double("2.5")\n', /double\(\) of text/);
  rejected('mes sin("a")\n', /needs numbers/);
  rejected('mes 99999.5\n', /too large/);
  rejected('mes strf("%e",1.5)\n', /not supported \(use %f\)/);
  rejected('mes strf("%d","a")\n', /needs a number/);
  rejected('a=1.5\nmes peek(a,0)\n', /on reals is not supported/);
  rejected('dim a,2\nmes a(1.5)\n', /subscripts must be integers/);
  rejected('mes 1.5e\n', /Malformed number/);
});
