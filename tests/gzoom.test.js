// gzoom on the 160x200 map screen's pictures (buffer / picload): the picture's rectangle scaled to a size at pos, nearest pixel.
// UNQUALIFIED: Core's JS model only (hsp3cl has no graphics), so every case is compared with an independent JS reference of the rule
// written in hsp-pictures.js: destination pixel (i,j) takes source pixel (sx + floor(i*sw/dw), sy + floor(j*sh/dh)).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics } from './run-native.js';
import { readGif } from '../studio/gfx/gif.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const art = fileURLToPath(new URL('../games/shooter/art/', import.meta.url));
const logo = readGif(readFileSync(`${art}logo.gif`));

const head = `screen 0,160,200,24,2
terrain "terrain.gif",16,0,16,24,2
terrfill
buffer 1
picload "logo.gif"
gsel 0
`;
const run = body => {
  const r = buildHsp(head + `repeat 2\n${body}\n  redraw\nloop\n`, { exit: 'return', baseDir: art });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runGraphics(emu, r.linked, { maxCycles: 2_000_000_000 }).screen;
};
function reference(screen, { see, x, y, dw, dh, sx, sy, sw, sh }) {
  if (dw < 1 || dh < 1 || sx < 0 || sy < 0 || sx >= logo.width || sy >= logo.height || sw < 1 || sh < 1 || x < 0 || y < 0 || x >= 160 || y >= 200) return;
  sw = Math.min(sw, 255, logo.width - sx);
  sh = Math.min(sh, 255, logo.height - sy);
  const cols = Math.min(dw, 160 - x), rows = Math.min(dh, 200 - y);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const p = logo.pixels[(sy + Math.floor(j * sh / dh)) * logo.width + sx + Math.floor(i * sw / dw)];
    if (p || !see) screen[(y + j) * 160 + x + i] = p;
  }
}
const cases = [
  { see: 0, x: 8, y: 10, dw: 144, dh: 44, sx: 0, sy: 0, sw: 144, sh: 44 },          // 1:1 (the same as gcopy)
  { see: 0, x: 4, y: 60, dw: 100, dh: 40, sx: 0, sy: 0, sw: 144, sh: 44 },          // a shrink
  { see: 0, x: 11, y: 110, dw: 47, dh: 23, sx: 20, sy: 5, sw: 60, sh: 30 },         // an odd x, odd sizes
  { see: 1, x: 30, y: 140, dw: 120, dh: 50, sx: 10, sy: 2, sw: 40, sh: 20 },        // an enlarge, see-through
  { see: 0, x: 120, y: 180, dw: 90, dh: 60, sx: 0, sy: 0, sw: 50, sh: 20 },         // cut off by the screen's edges
  { see: 1, x: 3, y: 100, dw: 30, dh: 12, sx: 100, sy: 30, sw: 200, sh: 80 },       // the source cut to the picture
];

test('gzoom copies the nearest pixel: shrink, enlarge, odd sizes and positions, see-through, cut off by the screen and by the picture', { skip }, () => {
  const base = run('');
  const want = Uint8Array.from(base.pixels);
  const got = run(cases.map(c => `  gmode ${c.see ? 2 : 0} : pos ${c.x},${c.y} : gzoom ${c.dw},${c.dh},1,${c.sx},${c.sy},${c.sw},${c.sh}`).join('\n'));
  for (const c of cases) reference(want, c);
  let wrong = 0;
  for (let i = 0; i < want.length; i++) if (got.pixels[i] !== want[i]) wrong++;
  assert.equal(wrong, 0, `${wrong} pixels differ from the reference`);
  assert.ok(want.some((v, i) => v !== base.pixels[i]), 'and the zooms changed the screen');
});

test('gzoom draws nothing for a size of 0, a source off the picture, or a position off the screen; the optional mode is 0 or 1', { skip }, () => {
  const base = run('');
  for (const call of ['pos 10,10 : gzoom 0,20,1,0,0,40,20', 'pos 10,10 : gzoom 20,0,1,0,0,40,20', 'pos 10,10 : gzoom 20,20,1,144,0,40,20', 'pos 10,10 : gzoom 20,20,1,0,44,40,20',
    'pos 10,10 : gzoom 20,20,1,0,0,0,20', 'pos -5,10 : gzoom 20,20,1,0,0,40,20', 'pos 160,10 : gzoom 20,20,1,0,0,40,20', 'pos 10,200 : gzoom 20,20,1,0,0,40,20'])
    assert.deepEqual(Array.from(run(`  ${call}`).pixels), Array.from(base.pixels), call);
  assert.deepEqual(Array.from(run('  pos 10,10 : gzoom 30,20,1,0,0,60,40,1').pixels), Array.from(run('  pos 10,10 : gzoom 30,20,1,0,0,60,40,0').pixels));
});

test('gzoom with variables, and gcopy in the same program still works', { skip }, () => {
  const got = run('  w = 60 : h = 20 : x = 12\n  pos x,30 : gzoom w,h,1,0,0,144,44\n  gmode 0 : pos 90,150 : gcopy 1,0,0,40,20');
  const want = Uint8Array.from(run('').pixels);
  reference(want, { see: 0, x: 12, y: 30, dw: 60, dh: 20, sx: 0, sy: 0, sw: 144, sh: 44 });
  for (let r = 0; r < 20; r++) for (let c = 0; c < 40; c++) want[(150 + r) * 160 + 90 + c] = logo.pixels[r * logo.width + c];
  assert.deepEqual(Array.from(got.pixels), Array.from(want));
});

test('gzoom needs the picture, seven values and a map screen', () => {
  const bad = (src, re) => {
    const r = buildHsp(src, { exit: 'return', baseDir: art });
    assert.ok(!r.ok, src);
    assert.match(r.diagnostics[0].message, re);
  };
  bad(head + 'gzoom 10,10,2,0,0,8,8\n', /Buffer 2 has no picture/);
  bad(head + 'gzoom 10,10,1,0,0\n', /'gzoom' takes the size/);
  bad(head + 'gzoom 10,10,1,0,0,8,8,2\n', /mode is 0 or 1/);
  bad('screen 0,256,200,24,2\nbuffer 1\npicload "logo.gif"\ngsel 0\ngzoom 10,10,1,0,0,8,8\n', /160x200 map screen/);
});
