// gradf: a rectangle filled with a gradient between two RGB codes, in bands of the nearest palette color. hsp3cl has no graphics, so
// the compiled program (Core's JS machine) is compared with an independent JS model of the documented rule. UNQUALIFIED against
// hardware and XRoar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { nearestColor } from '../studio/compiler/hsp-gime.js';
import { loadMachine, runGraphics } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const draw = (body, width = 256) => {   // (cls 0 is HSP's white, so the background is read from a run without the gradient)
  const r = buildHsp(`screen 0,${width},200\ncls 0\n${body}\n`, { exit: 'return' });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runGraphics(emu, r.linked, {}).screen;
};
// Whole-number arithmetic as the compiled library does it (the fraction in 128ths), then the nearest of the 16 colors.
const level = v => (v < 43 ? 0 : v < 128 ? 1 : v < 213 ? 2 : 3);
const stepColor = (c1, c2, i, n) => {
  const t = n > 1 ? Math.trunc(i * 128 / (n - 1)) : 0;
  const mix = (a, b) => a + Math.trunc((b - a) * t / 128);
  const ch = [16, 8, 0].map(s => mix((c1 >> s) & 255, (c2 >> s) & 255));
  return nearestColor(...ch.map(v => 85 * level(v)));
};

test('a horizontal gradient: each column is the nearest palette color of its step, and nothing else changes', { skip }, () => {
  const [x, y, w, h] = [20, 30, 100, 40], c1 = 0x000000, c2 = 0xffffff;
  const s = draw(`gradf ${x},${y},${w},${h},0,${c1},${c2}`), bg = draw('').pixels[0];
  for (let py = 0; py < 200; py++) for (let px = 0; px < 256; px++) {
    const inside = px >= x && px < x + w && py >= y && py < y + h;
    assert.equal(s.pixels[py * 256 + px], inside ? stepColor(c1, c2, px - x, w) : bg, `(${px},${py})`);
  }
  const used = new Set(); for (let i = 0; i < w; i++) used.add(s.pixels[y * 256 + x + i]);
  assert.ok(used.size >= 3, `a real gradient uses several colors (${used.size})`);
});

test('a vertical gradient runs top to bottom, on a 320-wide screen too', { skip }, () => {
  const [x, y, w, h] = [50, 10, 60, 150], c1 = 0x00ff00, c2 = 0xffff00;
  for (const width of [256, 320]) {
    const s = draw(`gradf ${x},${y},${w},${h},1,${c1},${c2}`, width);
    for (const row of [0, 1, 37, 74, 75, 148, 149]) assert.equal(s.pixels[(y + row) * width + x + 5], stepColor(c1, c2, row, h), `row ${row} at width ${width}`);
    assert.equal(s.pixels[(y + h) * width + x + 5], draw('', width).pixels[0], 'the row below is untouched');
  }
});

test('a one-step gradient is color 1; an empty one draws nothing; the same two colors make one flat color', { skip }, () => {
  assert.equal(draw('gradf 10,10,1,5,0,$ff0000,$0000ff').pixels[10 * 256 + 10], stepColor(0xff0000, 0x0000ff, 0, 1));
  const bg = draw('').pixels[0];
  assert.ok(draw('gradf 10,10,0,5,0,$ff0000,$0000ff').pixels.every(p => p === bg));
  const flat = draw('gradf 0,0,64,8,0,$00ff00,$00ff00'), want = stepColor(0x00ff00, 0x00ff00, 0, 64);
  for (let i = 0; i < 64; i++) assert.equal(flat.pixels[i], want);
});

test('a #int16 program cannot hold a 24-bit color code: the build says so', () => {
  const r = buildHsp('#int16\nscreen 0,256,200\ngradf 0,0,200,4,0,$ff0000,$0000ff\n');
  assert.ok(!r.ok);
  assert.match(r.diagnostics[0].message, /does not fit in a 16-bit int/);
});

test('gradf needs all seven arguments; leaving the colors out is explained', () => {
  const r = buildHsp('screen 0,256,200\ngradf 0,0,10,10\n');
  assert.ok(!r.ok);
  assert.match(r.diagnostics[0].message, /gradf needs/);
});
