// line, circle and pos: the compiled program runs in Core's JS machine and the screen is decoded from RAM; the pixels are
// compared with an independent rasterizer written from the definitions in docs (Bresenham line with both ends drawn; an
// ellipse inscribed in the rectangle whose rows are sampled at their centers). Windows' own circle may differ by a pixel.
// UNQUALIFIED against hardware and XRoar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const draw = (source, options = {}) => {
  const r = buildHsp(source, { exit: 'return', ...options });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runGraphics(emu, r.linked, {});
};
const n = v => (v < 0 ? `0-${-v}` : String(v));
const sizes = [[256, 200], [256, 225], [320, 200], [320, 225]];

const isqrt = v => { let r = Math.floor(Math.sqrt(v)); while (r * r > v) r--; while ((r + 1) * (r + 1) <= v) r++; return r; };
function reference(width, height, ops) {
  const px = new Uint8Array(width * height);
  let color = 0, cx = 0, cy = 0;
  const set = (x, y) => { if (x >= 0 && x < width && y >= 0 && y < height) px[y * width + x] = color; };
  const half = (A, B, v) => { const w = B * B - v * v; const q = Math.floor(A * w / B); return isqrt(Math.floor(q * A / B)); };
  for (const op of ops) {
    if (op.name === 'cls') { px.fill(4); color = 0; }
    if (op.name === 'palcolor') color = op.index & 15;
    if (op.name === 'pos') { cx = op.x; if (op.y !== undefined) cy = op.y; }
    if (op.name === 'line') {
      if (op.from) { cx = op.from[0]; cy = op.from[1]; }
      let [x, y] = [cx, cy];
      const dx = Math.abs(op.x - x), dy = -Math.abs(op.y - y);
      const sx = x < op.x ? 1 : -1, sy = y < op.y ? 1 : -1;
      let err = dx + dy;
      for (;;) {
        set(x, y);
        if (x === op.x && y === op.y) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x += sx; }
        if (e2 <= dx) { err += dx; y += sy; }
      }
      cx = op.x; cy = op.y;
    }
    if (op.name === 'circle') {
      const [x1, x2] = [Math.min(op.x1, op.x2), Math.max(op.x1, op.x2)];
      const [y1, y2] = [Math.min(op.y1, op.y2), Math.max(op.y1, op.y2)];
      const A = x2 - x1 + 1, B = y2 - y1 + 1;
      if (A > 2000 || B > 2000) continue;
      const cs = x1 + x2, ys = y1 + y2;
      const span = (y, a, b) => { for (let x = a; x <= b; x++) set(x, y); };
      for (let y = Math.max(y1, 0); y <= Math.min(y2, height - 1); y++) {
        const v = 2 * y - ys;
        const u = half(A, B, v);
        const left = (cs - u + 1) >> 1, right = (cs + u) >> 1;
        if (op.fill) { span(y, left, right); continue; }
        if (v === 0) { set(left, y); set(right, y); continue; }
        const vo = v < 0 ? v - 2 : v + 2;
        if (vo * vo > (B - 1) * (B - 1)) { span(y, left, right); continue; }
        const uo = half(A, B, vo);
        span(y, left, (cs - uo + 1) >> 1);
        span(y, (cs + uo) >> 1, right);
      }
    }
  }
  return px;
}

for (const [w, h] of sizes) {
  test(`random lines, circles and pos on ${w}x${h} match the reference rasterizer`, { skip }, () => {
    let seed = 777 + w + h;
    const rand = k => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % k; };
    const ops = [{ name: 'cls' }];
    for (let i = 0; i < 14; i++) {
      ops.push({ name: 'palcolor', index: rand(16) });
      const x = rand(w + 60) - 30, y = rand(h + 60) - 30;
      switch (rand(5)) {
        case 0: ops.push({ name: 'line', x, y, from: [rand(w + 40) - 20, rand(h + 40) - 20] }); break;
        case 1: ops.push({ name: 'line', x, y }); break;
        case 2: ops.push({ name: 'pos', x, y }); break;
        case 3: ops.push({ name: 'circle', x1: x, y1: y, x2: x + rand(90) - 10, y2: y + rand(70) - 10, fill: 1 }); break;
        default: ops.push({ name: 'circle', x1: x, y1: y, x2: x + rand(90) - 10, y2: y + rand(70) - 10, fill: 0 });
      }
    }
    const lines = ['#int16', `screen 0,${w},${h}`];
    for (const op of ops) {
      if (op.name === 'cls') lines.push('cls 2');
      else if (op.name === 'palcolor') lines.push(`palcolor ${op.index}`);
      else if (op.name === 'pos') lines.push(`pos ${n(op.x)},${n(op.y)}`);
      else if (op.name === 'line') lines.push(op.from ? `line ${n(op.x)},${n(op.y)},${n(op.from[0])},${n(op.from[1])}` : `line ${n(op.x)},${n(op.y)}`);
      else lines.push(`circle ${n(op.x1)},${n(op.y1)},${n(op.x2)},${n(op.y2)},${op.fill}`);
    }
    const g = draw(lines.join('\n') + '\n');
    const want = reference(w, h, ops);
    let wrong = 0;
    for (let i = 0; i < want.length; i++) if (g.screen.pixels[i] !== want[i]) wrong++;
    assert.equal(wrong, 0, `${wrong} pixels differ`);
  });
}

const count = (g, color = 11) => g.screen.pixels.reduce((total, p) => total + (p === color ? 1 : 0), 0);
const pixel = (g, x, y) => g.screen.pixels[y * g.screen.width + x];

test('lines: both end points, current position, and 32-bit ints', { skip }, () => {
  const g = draw('screen 0,320,200\ncls 4\npalcolor 11\nline 30,10,10,10\nline 30,40\nline 10,40\nline 10,10\n');
  for (let x = 10; x <= 30; x++) { assert.equal(pixel(g, x, 10), 11); assert.equal(pixel(g, x, 40), 11); }
  for (let y = 10; y <= 40; y++) { assert.equal(pixel(g, 10, y), 11); assert.equal(pixel(g, 30, y), 11); }
  assert.equal(count(g), 21 * 2 + 29 * 2);                       // a closed rectangle drawn with four lines
  const point = draw('screen 0,256,200\ncls 4\npalcolor 11\nline 5,5,5,5\n');
  assert.equal(count(point), 1);
  const x = draw('screen 0,256,200\ncls 4\npalcolor 11\na=3\nb=9\nline a*10,b,a,b\n');
  assert.equal(count(x), 28);
  // a diagonal and a shallow line touch one pixel per column or row
  const d = draw('screen 0,256,200\ncls 4\npalcolor 11\nline 40,40,0,0\nline 100,10,50,0\n');
  for (let i = 0; i <= 40; i++) assert.equal(pixel(d, i, i), 11);
  for (let col = 50; col <= 100; col++) assert.equal([...Array(11).keys()].filter(r => pixel(d, col, r) === 11).length, 1, `column ${col}`);
});

test('circles: symmetric, inside their rectangle, filled area close to pi*r*r', { skip }, () => {
  const g = draw('screen 0,320,200\ncls 4\npalcolor 11\ncircle 100,50,160,110,0\n');
  const g2 = draw('screen 0,320,200\ncls 4\npalcolor 11\ncircle 100,50,160,110\n');
  for (let y = 50; y <= 110; y++) for (let x = 100; x <= 160; x++) {
    assert.equal(pixel(g, x, y), pixel(g, 260 - x, y), `outline mirror x ${x},${y}`);
    assert.equal(pixel(g, x, y), pixel(g, x, 160 - y), `outline mirror y ${x},${y}`);
    assert.equal(pixel(g2, x, y), pixel(g2, 260 - x, y), `fill mirror x ${x},${y}`);
  }
  assert.equal(pixel(g, 130, 50), 11);                           // the top, bottom, left and right of the outline are on the rectangle's edges
  assert.equal(pixel(g, 130, 110), 11);
  assert.equal(pixel(g, 100, 80), 11);
  assert.equal(pixel(g, 160, 80), 11);
  assert.equal(pixel(g, 130, 80), 0);                            // the outline leaves the middle empty (cls 4 is black)
  assert.equal(pixel(g2, 130, 80), 11);
  const area = count(g2);
  assert.ok(Math.abs(area - Math.PI * 30.5 * 30.5) < 40, `area ${area}`);
  // nothing outside the rectangle
  for (let y = 0; y < 200; y++) for (let x = 0; x < 320; x++) if ((x < 100 || x > 160 || y < 50 || y > 110)) assert.equal(pixel(g2, x, y), 0);
  // an ellipse that is wider than tall, and corners given in the other order
  const a = draw('screen 0,320,200\ncls 4\npalcolor 11\ncircle 20,20,100,50\n');
  const b = draw('screen 0,320,200\ncls 4\npalcolor 11\ncircle 100,50,20,20\n');
  assert.deepEqual([...a.screen.pixels], [...b.screen.pixels]);
  assert.ok(Math.abs(count(a) - Math.PI * 40.5 * 15.5) < 40, `ellipse area ${count(a)}`);
});

test('circles: one-pixel shapes, clipping and very big ones', { skip }, () => {
  assert.equal(count(draw('screen 0,256,200\ncls 4\npalcolor 11\ncircle 10,10,10,10\n')), 1);
  assert.equal(count(draw('screen 0,256,200\ncls 4\npalcolor 11\ncircle 10,10,10,10,0\n')), 1);
  assert.equal(count(draw('screen 0,256,200\ncls 4\npalcolor 11\ncircle 10,10,20,10\n')), 11);          // a flat one is a line
  assert.equal(count(draw('screen 0,256,200\ncls 4\npalcolor 11\ncircle 10,10,10,30\n')), 21);
  // partly and wholly off-screen: only the visible part is drawn, nothing breaks
  const part = draw('screen 0,256,200\ncls 4\npalcolor 11\ncircle 0-30,0-30,30,30\n');
  assert.ok(count(part) > 600 && count(part) < 800, String(count(part)));
  assert.equal(count(draw('screen 0,256,200\ncls 4\npalcolor 11\ncircle 300,300,350,350\ncircle 0-90,0-90,0-10,0-10\n')), 0);
  // a rectangle more than 2000 pixels either way used to draw nothing; it covers the screen
  assert.equal(count(draw('screen 0,256,200\ncls 4\npalcolor 11\ncircle 0-1500,0-1500,1500,1500\n')), 256 * 200);
  const big = draw('screen 0,256,200\ncls 4\npalcolor 11\ncircle 0-900,0-900,900,900\n');
  assert.ok(count(big) > 0);
});

test('lines and circles on a scrolling and on a double-buffered screen look the same as on a plain one', { skip }, () => {
  const shapes = 'palcolor 11\nline 5,5,200,150\nline 20,190\ncircle 60,40,120,100,0\ncircle 130,60,190,120\npalcolor 13\nline 0,199,255,0\n';
  const plain = draw(`screen 0,256,200\ncls 4\n${shapes}`);
  const scrolling = draw(`screen 0,256,200,208\ncls 4\n${shapes}`);
  assert.deepEqual([...scrolling.screen.pixels], [...plain.screen.pixels]);
  const scrolled = draw(`screen 0,256,200,208\ncls 4\nscroll 50\n${shapes}`);
  assert.ok(count(scrolled) > 0 && count(scrolled, 13) > 0);
});

test('line, circle and pos: diagnostics', () => {
  const rejects = (source, pattern) => { const r = buildHsp(source, { exit: 'return' }); assert.equal(r.ok, false, source); assert.match(r.diagnostics[0].message, pattern, source); };
  for (const source of ['line 1,2\n', 'circle 1,2,3,4\n', 'pos 1,2\n']) assert.ok(buildHsp(source, { exit: 'return' }).ok, `${source.trim()} without a screen command gets the default screen`);
  rejects('screen 0,256,200\nline 1\n', /takes 2 to 4/);
  rejects('screen 0,256,200\nline 1,2,3\n', /takes 2 arguments/);
  rejects('screen 0,256,200\ncircle 1,2,3\n', /takes 4 to 5/);
  rejects('screen 0,256,200\npos\n', /takes 1 to 2/);
  rejects('screen 0,256,200\nline "a",2\n', /must be integers/);
});

// A coordinate far off the screen is clipped; it must not wrap (modulo 65536) back onto it. Both a constant and a run-time
// value are tried, since a constant is clamped when the program is built and a variable is saturated when it runs.
test('a coordinate outside 16 bits is clipped, not wrapped onto the screen', { skip }, () => {
  const lit = source => {
    const g = draw(`screen 0,256,200\ncls 4\npalcolor 11\n${source}\n`);
    let count = 0;
    g.screen.pixels.forEach(p => { if (p === 11) count++; });
    return count;
  };
  for (const form of [value => value, value => `v`]) {
    const set = value => (form(0) === 'v' ? `v = ${value}\n` : '');
    const at = value => (form(0) === 'v' ? 'v' : String(value));
    assert.equal(lit(`${set(65541)}pset ${at(65541)},5`), 0, 'pset x wraps');
    assert.equal(lit(`${set(65541)}pset 5,${at(65541)}`), 0, 'pset y wraps');
    assert.equal(lit(`${set(-65531)}pset ${at(-65531)},5`), 0, 'negative pset wraps');
    assert.equal(lit(`${set(65536)}boxf ${at(65536)},0,${at(65536)},3`), 0, 'boxf wraps');
    assert.equal(lit(`${set(65541)}boxf 0,0,${at(65541)},3`), 256 * 4, 'a box past the edge fills the rows');
    assert.equal(lit(`${set(65541)}pos ${at(65541)},10 : mes "A"`), 0, 'pos + mes wraps');
    assert.equal(lit(`${set(65536)}circle ${at(65536)},0,${at(65546)},10,1`), 0, 'circle wraps');
    assert.equal(lit(`${set(65541)}line ${at(65541)},0,0,0`), 256, 'a line to a far point runs to the edge');
  }
  assert.equal(lit('pset 5,5'), 1, 'an ordinary pixel is still drawn');
});
