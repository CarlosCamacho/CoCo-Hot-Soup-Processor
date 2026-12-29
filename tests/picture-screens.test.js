// buffer / picload / gcopy / gzoom / grotate on the other screens (256 or 320 wide, plain, scrolling and double buffered). Here they are HSP
// library routines over a picture lookup (hsp_picget) and pset, so they follow the page, the scroll and the mirror rows. UNQUALIFIED:
// Core's JS model only. Each case is compared with an independent JS reference of the copy.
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
const sheet = readGif(readFileSync(`${art}powerups.gif`));
const pic = (x, y) => (x >= 0 && y >= 0 && x < sheet.width && y < sheet.height ? sheet.pixels[y * sheet.width + x] : -1);

const cycles = (screen, body) => {
  const r = buildHsp(`${screen}\nbuffer 1\npicload "powerups.gif"\ngsel 0\ncls 3\n${body}\n`, { exit: 'return', baseDir: art });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runGraphics(emu, r.linked, { maxCycles: 4_000_000_000 }).cycles;
};
const run = (screen, body, tail = '') => {
  const r = buildHsp(`${screen}\nbuffer 1\npicload "powerups.gif"\ngsel 0\ncls 3\n${body}\n${tail}`, { exit: 'return', baseDir: art });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runGraphics(emu, r.linked, { maxCycles: 4_000_000_000 }).screen;
};
const copyRef = (screen, width, mode, px, py, sx, sy, w, h) => {
  for (let b = 0; b < h; b++) for (let a = 0; a < w; a++) {
    const e = pic(sx + a, sy + b), x = px + a, y = py + b;
    if (e < 0 || x < 0 || y < 0 || x >= width || y >= screen.length / width) continue;
    if (e > 0 || mode !== 2) screen[y * width + x] = e;
  }
};
const zoomRef = (screen, width, mode, px, py, dw, dh, sx, sy, sw, sh) => {
  for (let b = 0; b < dh; b++) for (let a = 0; a < dw; a++) {
    const e = pic(sx + Math.floor(a * sw / dw), sy + Math.floor(b * sh / dh)), x = px + a, y = py + b;
    if (e < 0 || x < 0 || y < 0 || x >= width || y >= screen.length / width) continue;
    if (e > 0 || mode !== 2) screen[y * width + x] = e;
  }
};
const diff = (got, want) => { let n = 0; for (let i = 0; i < want.length; i++) if (got.pixels[i] !== want[i]) n++; return n; };

for (const [name, source, width, height] of [['256x200', 'screen 0,256,200', 256, 200], ['320x225', 'screen 0,320,225', 320, 225]]) {
  test(`gcopy and gzoom on a ${name} screen: plain, see-through, odd positions, cut off by the edges`, { skip }, () => {
    const base = run(source, '');
    const want = Uint8Array.from(base.pixels);
    copyRef(want, width, 0, 10, 12, 0, 0, 16, 16);
    copyRef(want, width, 2, 31, 40, 16, 0, 16, 16);
    copyRef(want, width, 2, 100, 100, 16, 0, 16, 16);                       // even position: the fast row copy, see-through
    zoomRef(want, width, 2, 60, 70, 40, 24, 32, 16, 16, 16);
    copyRef(want, width, 0, width - 8, height - 8, 0, 16, 16, 16);          // cut off by the corner
    zoomRef(want, width, 0, 5, height - 20, 12, 12, 48, 0, 16, 16);
    const got = run(source, 'gmode 0 : pos 10,12 : gcopy 1,0,0,16,16\ngmode 2 : pos 31,40 : gcopy 1,16,0,16,16\npos 100,100 : gcopy 1,16,0,16,16\npos 60,70 : gzoom 40,24,1,32,16,16,16\n'
      + `gmode 0 : pos ${width - 8},${height - 8} : gcopy 1,0,16,16,16\npos 5,${height - 20} : gzoom 12,12,1,48,0,16,16`);
    assert.equal(diff(got, want), 0);
    assert.ok(want.some((v, i) => v !== base.pixels[i]));
  });
}

test('on a scrolling screen the copy follows the scroll and the mirror rows; a double-buffered 256 screen draws into the page being drawn', { skip }, () => {
  const scrolling = run('screen 0,256,200,300', 'scroll 40\ngmode 0 : pos 20,30 : gcopy 1,0,0,16,16');
  const plain = run('screen 0,256,200', 'gmode 0 : pos 20,30 : gcopy 1,0,0,16,16');
  const rows = s => Array.from({ length: 16 }, (_, r) => Array.from({ length: 16 }, (_, c) => s.pixels[(30 + r) * 256 + 20 + c]).join(','));
  assert.deepEqual(rows(scrolling), rows(plain));
  const paged = run('screen 0,256,200,24,2', 'repeat 2\ngmode 0 : pos 20,30 : gcopy 1,0,0,16,16\nredraw\nloop');
  assert.deepEqual(rows(paged), rows(plain));
});

test('grotate works on a 256x200 screen too; gmode 5 and 6 and picture-less copies are refused with a reason', { skip }, () => {
  const got = run('screen 0,256,200', 'gmode 2,16,16 : pos 100,100 : grotate 1,0,0,0.0');
  const want = Uint8Array.from(run('screen 0,256,200', '').pixels);
  copyRef(want, 256, 2, 92, 92, 0, 0, 16, 16);
  assert.ok(diff(got, want) <= 4);
  const bad = (src, re) => { const r = buildHsp(src, { exit: 'return', baseDir: art }); assert.ok(!r.ok, src); assert.match(JSON.stringify(r.diagnostics), re); };
  bad('screen 0,256,200\nbuffer 1\npicload "powerups.gif"\ngsel 0\ngmode 5\n', /map screen/);
  bad('screen 0,256,200\ngcopy 1,0,0,8,8\n', /needs a picture/);
});

test('a whole-byte copy (even x, source x and width) is much faster than the pixel-by-pixel copy it falls back to', { skip }, () => {
  const none = cycles('screen 0,256,200', 'gmode 0');
  const fast = cycles('screen 0,256,200', 'gmode 0 : pos 40,40 : gcopy 1,0,0,16,16') - none;
  const slow = cycles('screen 0,256,200', 'gmode 0 : pos 41,40 : gcopy 1,0,0,16,16') - none;
  assert.ok(fast * 6 < slow, `the fast copy took ${fast} cycles, the pixel copy ${slow}`);
  assert.ok(fast < 20000, `a 16x16 copy took ${fast} cycles`);       // about 13,000: one assembly copy of the rectangle
});

test('the fast gzoom matches the reference for many sizes, plain and see-through, and hands odd or clipped cases to the pixel path', { skip }, () => {
  // [mode, x, y, dw, dh, sx, sy, sw, sh]; the pictures' rows are stretched, shrunk and copied 1:1
  const cases = [[0, 10, 10, 32, 32, 0, 0, 16, 16], [2, 60, 10, 30, 7, 16, 0, 15, 16], [2, 100, 10, 8, 40, 1, 3, 13, 9], [0, 120, 10, 16, 16, 0, 0, 16, 16],
    [2, 0, 60, 254, 2, 0, 0, 31, 2], [2, 2, 70, 2, 2, 5, 5, 16, 16], [0, 41, 100, 24, 24, 0, 0, 16, 16], [0, 80, 100, 25, 20, 0, 0, 16, 16], [2, 240, 100, 40, 40, 0, 0, 16, 16]];
  for (const screen of ['screen 0,256,200', 'screen 0,320,225']) {
    const width = screen.includes('320') ? 320 : 256;
    const want = Uint8Array.from(run(screen, '').pixels);
    for (const [mode, x, y, dw, dh, sx, sy, sw, sh] of cases) zoomRef(want, width, mode, x, y, dw, dh, sx, sy, sw, sh);
    const got = run(screen, cases.map(([mode, x, y, dw, dh, sx, sy, sw, sh]) => `gmode ${mode} : pos ${x},${y} : gzoom ${dw},${dh},1,${sx},${sy},${sw},${sh}`).join('\n'));
    assert.equal(diff(got, want), 0, screen);
  }
  const none = cycles('screen 0,256,200', 'gmode 0');
  const fast = cycles('screen 0,256,200', 'gmode 0 : pos 40,40 : gzoom 32,32,1,0,0,16,16') - none;
  assert.ok(fast < 500000, `a 32x32 zoom took ${fast} cycles`);
});

test('gcopy, gzoom and grotate leave the drawing color alone on both paths', { skip }, () => {
  const after = body => run('screen 0,256,200', `palcolor 7\n${body}\nboxf 200,150,210,160`).pixels[155 * 256 + 205];
  for (const body of ['pos 40,40 : gcopy 1,0,0,16,16', 'pos 41,40 : gcopy 1,0,0,16,16', 'pos 40,40 : gzoom 32,32,1,0,0,16,16', 'pos 41,40 : gzoom 31,31,1,0,0,16,16', 'gmode 2,16,16\npos 40,40 : grotate 1,0,0,0.5,16,16'])
    assert.equal(after(body), 7, body);
});

test('grotate draws beyond column 160 and row 200 on the wide screens', { skip }, () => {
  for (const [screen, width, x, y] of [['screen 0,256,200', 256, 220, 100], ['screen 0,320,225', 320, 280, 210]]) {
    const base = run(screen, '').pixels;
    const got = run(screen, `gmode 2,16,16\npos ${x},${y} : grotate 1,0,0,0.0,16,16`).pixels;
    let changed = 0;
    for (let i = 0; i < got.length; i++) if (got[i] !== base[i]) changed++;
    assert.ok(changed > 50, `${screen}: ${changed} pixels changed`);
  }
});
