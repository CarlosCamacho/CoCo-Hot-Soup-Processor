// rnd, abs, limit, randomize, vsync, await/wait, and half-size sprites.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runImage, runGraphics } from './run-native.js';
import { writeGif } from './gif-writer.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const run = (source, options = {}) => {
  const r = buildHsp(source, options);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runImage(emu, r.linked);
};

test('abs and limit follow HSP, in both int sizes', { skip }, () => {
  const src = 'mes abs(5)\nmes abs(0-7)\nmes abs(0)\nmes limit(5,1,9)\nmes limit(0-5,1,9)\nmes limit(50,1,9)\nx=0-3\nmes abs(x)+limit(x,0-10,0-5)\n';
  const want = '5\n7\n0\n5\n1\n9\n-2\n';   // 3 + (-5)
  assert.equal(run(src).text, want);
  assert.equal(run('#int16\n' + src).text, want);
  assert.equal(run('mes abs(0-100000)\nmes limit(100000,0,70000)\n').text, '100000\n70000\n');
});

test('rnd stays in range, covers it, and randomize makes it repeatable', { skip }, () => {
  const src = (seed) => `${seed}dim c,10\nrepeat 2000\nv=rnd(10)\nc(v)+=1\nloop\nbad=0\nrepeat 10\nif c(cnt)<120 : bad=bad+1\nif c(cnt)>280 : bad=bad+1\nloop\nmes bad\nmes rnd(0)\nmes rnd(0-5)\nmes rnd(1)\n`;
  assert.equal(run(src('')).text, '0\n0\n0\n0\n', 'every value 0-9 shows up about 200 times in 2000; rnd(0) and rnd(-5) are 0; rnd(1) is 0');
  const a = run('randomize 1234\nmes rnd(1000)\nmes rnd(1000)\nmes rnd(1000)\n').text;
  const b = run('randomize 1234\nmes rnd(1000)\nmes rnd(1000)\nmes rnd(1000)\n').text;
  const c = run('randomize 99\nmes rnd(1000)\nmes rnd(1000)\nmes rnd(1000)\n').text;
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(run('#int16\nrepeat 500\nv=rnd(32767)\nif v<0 : mes "negative"\nloop\nmes "ok"\n').text, 'ok\n');
  // n < 256 takes the high byte times n (no division): every value 0 to n-1 comes up, nothing at n or above.
  assert.equal(run('#int16\ndim c,255\nrepeat 6000\nc(rnd(255))+=1\nloop\nz=0\nrepeat 255\nif c(cnt)=0 : z+=1\nloop\nmes z\nhi=0\nrepeat 600\nv=rnd(3)\nif v>hi : hi=v\nloop\nmes hi\n').text, '0\n2\n');
});

test('vsync and wait take about one video field each in the model', { skip }, () => {
  const base = run('mes "x"\n').cycles;
  const one = run('vsync\nmes "x"\n').cycles;
  const five = run('repeat 5\nvsync\nloop\nmes "x"\n').cycles;
  assert.ok(one - base > 100 && one - base < 16000, `one field: ${one - base}`);
  assert.ok(five - base > 4 * 14000, `five fields: ${five - base}`);
  const wait3 = run('await 50\nmes "x"\n').cycles;       // 50 ms is 3 fields
  assert.ok(wait3 - base > 2 * 14000 && wait3 - base < 4 * 15000, `await 50: ${wait3 - base}`);
  const wait10 = run('wait 10\nmes "x"\n').cycles;       // 100 ms is 6 fields
  assert.ok(wait10 - base > 5 * 14000 && wait10 - base < 7 * 15000, `wait 10: ${wait10 - base}`);
});

test('built-in diagnostics', () => {
  const rejects = (source, pattern) => {
    const r = buildHsp(source);
    assert.equal(r.ok, false, source);
    assert.match(r.diagnostics[0].message, pattern);
  };
  rejects('mes rnd()\n', /Expected an expression/);
  rejects('mes rnd(1,2)\n', /'rnd' takes 1 argument/);
  rejects('mes limit(1,2)\n', /'limit' takes 3/);
  rejects('s="a"\nmes abs(s)\n', /needs numbers/);
  rejects('wait 1,2\n', /'wait' takes one number/);
  rejects('vsync 1\n', /'vsync' takes no arguments/);
  rejects('randomize 1,2\n', /optional seed/);
});

test('half-size sprites average each 2x2 block', { skip }, () => {
  // 4x4: a block with three opaque pixels (colors 5, 5, 7) -> 5; a block with one opaque pixel -> see-through;
  // an all-opaque block of 9s -> 9; a block with two opaque pixels (3 and 4, a tie) -> 3 (the lower index).
  const px = [5, 5, 0, 0, 7, 0, 0, 8, 9, 9, 3, 4, 9, 9, 0, 0];
  const assets = new Map([['a.gif', writeGif(4, 4, Uint8Array.from(px), [[255, 0, 255]])]]);
  const r = buildHsp('#int16\nscreen 0,256,200\ncls 4\nsprload 1,"a.gif",0,0,4,4,2\nsprput 1,10,10\n', { exit: 'return', readAsset: n => assets.get(n) });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const g = runGraphics(emu, r.linked);
  const at = (x, y) => g.screen.pixels[y * 256 + x];
  assert.equal(at(10, 10), 5);
  assert.equal(at(11, 10), 0, 'one opaque pixel of four: see-through (the background is color 0)');
  assert.equal(at(10, 11), 9);
  assert.equal(at(11, 11), 3);
  const odd = buildHsp('screen 0,256,200\nsprload 1,"a.gif",0,0,3,4,2\n', { exit: 'return', readAsset: n => assets.get(n) });
  assert.equal(odd.ok, false);
  assert.match(odd.diagnostics[0].message, /even width and height/);
  const flags = buildHsp('screen 0,256,200\nsprload 1,"a.gif",0,0,4,4,32\n', { exit: 'return', readAsset: n => assets.get(n) });
  assert.match(flags.diagnostics[0].message, /flags are 1/);
});

test('half width (sprload flag 16) keeps the left pixel of each pair, or the right one if the left is see-through', { skip }, () => {
  // Row 0: 5 7, 0 8, 6 -> 5 8 6 (odd width: the last pixel stands alone). Row 1: 0 0, 9 0, 0 -> see-through, 9, see-through.
  const px = [5, 7, 0, 8, 6, 0, 0, 9, 0, 0];
  const assets = new Map([['a.gif', writeGif(5, 2, Uint8Array.from(px), [[255, 0, 255]])]]);
  const r = buildHsp('#int16\nscreen 0,256,200\ncls 4\nsprload 1,"a.gif",0,0,5,2,16\nsprput 1,10,10\n', { exit: 'return', readAsset: n => assets.get(n) });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const g = runGraphics(emu, r.linked);
  const row = y => [10, 11, 12, 13].map(x => g.screen.pixels[y * 256 + x]).join(' ');
  assert.equal(row(10), '5 8 6 0', 'cls 4 (black, entry 0) past the 3-pixel sprite');
  assert.equal(row(11), '0 9 0 0');
});

test('the outline flag puts a one-pixel black ring (entry 1) around a sprite', { skip }, () => {
  // A 2x2 block of color 7 with one see-through pixel in the corner. Outlined it is 4x4 at (10,10): the shape keeps its
  // colors and every see-through pixel touching it (even diagonally, even the one inside the corner) turns 1; only the
  // far corner, touching nothing, stays see-through (the background, color 0).
  const px = [7, 7, 7, 0];
  const assets = new Map([['a.gif', writeGif(2, 2, Uint8Array.from(px), [[255, 0, 255]])]]);
  const r = buildHsp('#int16\nscreen 0,256,200\ncls 4\nsprload 1,"a.gif",0,0,2,2,4\nsprput 1,10,10\n', { exit: 'return', readAsset: n => assets.get(n) });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const g = runGraphics(emu, r.linked);
  const at = (x, y) => g.screen.pixels[y * 256 + x];
  const rows = [10, 11, 12, 13].map(y => [10, 11, 12, 13].map(x => at(x, y)).join(' '));
  assert.deepEqual(rows, ['1 1 1 1', '1 7 7 1', '1 7 1 1', '1 1 1 0']);
});

test('thick half size shows a 2x2 block when any pixel of it is opaque', { skip }, () => {
  const px = [5, 5, 0, 0, 7, 0, 0, 8, 9, 9, 3, 4, 9, 9, 0, 0];     // the same picture as the half-size test
  const assets = new Map([['a.gif', writeGif(4, 4, Uint8Array.from(px), [[255, 0, 255]])]]);
  const r = buildHsp('#int16\nscreen 0,256,200\ncls 4\nsprload 1,"a.gif",0,0,4,4,10\nsprput 1,10,10\n', { exit: 'return', readAsset: n => assets.get(n) });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const g = runGraphics(emu, r.linked);
  const at = (x, y) => g.screen.pixels[y * 256 + x];
  assert.equal(at(10, 10), 5);
  assert.equal(at(11, 10), 8, 'one opaque pixel of four is enough');
  assert.equal(at(10, 11), 9);
  assert.equal(at(11, 11), 3);
});
