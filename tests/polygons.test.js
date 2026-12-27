// grect and gsquare: filled rotated rectangles and four-sided shapes on a graphics screen. hsp3cl has no graphics, so the
// compiled program (Core's JS machine) is compared with an independent JS rasterizer that follows the documented rule: each
// row is filled from its leftmost to its rightmost edge crossing. UNQUALIFIED against hardware and XRoar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const build = source => buildHsp(source, { exit: 'return' });
const draw = body => {
  const r = build(`screen 0,256,200\ncls 4\n${body}\n`);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runGraphics(emu, r.linked, {}).screen;
};
const lit = (screen, color) => { const out = new Set(); screen.pixels.forEach((p, i) => { if (p === color) out.add(i); }); return out; };
// The reference: rows lo..hi, x from the leftmost to the rightmost edge crossing (rounded half up; the edge's end points count).
function reference(px, py) {
  const out = new Set();
  const lo = Math.min(...py), hi = Math.max(...py);
  for (let y = lo; y <= hi; y++) {
    const xs = [];
    for (let k = 0; k < 4; k++) {
      const j = (k + 1) % 4, x1 = px[k], y1 = py[k], x2 = px[j], y2 = py[j];
      if (y1 === y2) { if (y1 === y) xs.push(x1, x2); }
      else if ((y - y1) * (y - y2) <= 0) xs.push(x1 + Math.trunc(((y - y1) * (x2 - x1) * 2 + (y2 - y1)) / (2 * (y2 - y1))));
    }
    if (!xs.length) continue;
    for (let x = Math.max(0, Math.min(...xs)); x <= Math.min(255, Math.max(...xs)); x++) if (y >= 0 && y < 200) out.add(y * 256 + x);
  }
  return out;
}
const same = (a, b) => a.size === b.size && [...a].every(i => b.has(i));

test('gsquare -n,xs,ys fills the four-sided shape with palette entry n-1', { skip }, () => {
  for (const [xs, ys] of [[[10, 60, 50, 5], [10, 20, 60, 50]], [[100, 200, 180, 90], [30, 40, 120, 100]], [[20, 20, 90, 90], [140, 190, 190, 140]]]) {
    const screen = draw(`dim xs,4\ndim ys,4\n${xs.map((v, k) => `xs(${k})=${v}`).join(' : ')}\n${ys.map((v, k) => `ys(${k})=${v}`).join(' : ')}\ngsquare -12,xs,ys`);
    assert.ok(same(lit(screen, 11), reference(xs, ys)), `${xs} / ${ys}`);
  }
  // a triangle (two corners the same) and a shape partly off the screen are clipped, never wrapped
  const tri = draw('dim xs,4\ndim ys,4\nxs(0)=50 : xs(1)=100 : xs(2)=75 : xs(3)=75\nys(0)=10 : ys(1)=10 : ys(2)=60 : ys(3)=60\ngsquare -12,xs,ys');
  assert.ok(same(lit(tri, 11), reference([50, 100, 75, 75], [10, 10, 60, 60])));
  const off = draw('dim xs,4\ndim ys,4\nxs(0)=-30 : xs(1)=60 : xs(2)=60 : xs(3)=-30\nys(0)=-20 : ys(1)=-20 : ys(2)=50 : ys(3)=50\ngsquare -12,xs,ys');
  assert.ok(same(lit(off, 11), reference([-30, 60, 60, -30], [-20, -20, 50, 50])));
  assert.ok(lit(off, 11).size > 0);
});

test('grect fills a rectangle turned by an angle in radians', { skip }, () => {
  // angle 0 and a quarter turn are exact; the 16.16 sine and cosine are near enough to the real ones for the rest
  const flat = draw('palcolor 11\ngrect 100,100,0.0,40,20');
  assert.ok(same(lit(flat, 11), reference([80, 120, 120, 80], [90, 90, 110, 110])));
  const quarter = draw('palcolor 11\ngrect 100,100,1.5707963,40,20');
  assert.ok(same(lit(quarter, 11), reference([110, 110, 90, 90], [80, 120, 120, 80])));
  const turned = draw('palcolor 11\ngrect 128,100,0.5,80,40');
  const a = 0.5, c = Math.cos(a), s = Math.sin(a);
  const px = [], py = [];
  for (const [x, y] of [[-40, -20], [40, -20], [40, 20], [-40, 20]]) { px.push(128 + Math.round(x * c - y * s)); py.push(100 + Math.round(x * s + y * c)); }
  const want = reference(px, py), got = lit(turned, 11);
  const missing = [...want].filter(i => !got.has(i)).length, extra = [...got].filter(i => !want.has(i)).length;
  assert.ok(missing + extra < want.size * 0.06, `${missing} missing, ${extra} extra of ${want.size}`);
  assert.ok(Math.abs(got.size - 3200) < 160, `area ${got.size}`);
});

test('grect and gsquare: refusals, and a program that defines its own keeps it', { skip }, () => {
  const message = source => { const r = build(`screen 0,256,200\n${source}`); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  assert.match(message('gsquare 0,xs,ys\n'), /only fills/);
  assert.match(message('dim xs,4\ndim ys,4\ndim us,4\ngsquare -3,xs,ys,us\n'), /only the two destination arrays/);
  assert.match(message('gsquare -3,1,2\n'), /names of two arrays/);
  assert.match(message('grect 1,2,3\n'), /a center, an angle and a size/);
  const own = build('screen 0,256,200\n#deffunc grect int a\nboxf 0,0,a,5\nreturn\ngrect 9\n');
  assert.ok(own.ok, JSON.stringify(own.diagnostics));
});
