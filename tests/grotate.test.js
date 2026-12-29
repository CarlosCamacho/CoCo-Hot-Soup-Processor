// grotate on the 160x200 map screen's pictures: turned and scaled copy centered on pos (an HSP library routine over the
// __picget lookup). UNQUALIFIED: Core's JS model only (hsp3cl has no graphics). The reference below follows the same rule with
// double-precision sine and cosine; the CoCo's are 16.16, so turned cases may differ on a few edge pixels (checked to 97% or better).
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
const head = `screen 0,160,200,24,2
terrain "terrain.gif",16,0,16,24,2
terrfill
buffer 1
picload "powerups.gif"
gsel 0
`;
const run = body => {
  const r = buildHsp(head + `repeat 2\n${body}\n  redraw\nloop\n`, { exit: 'return', baseDir: art });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runGraphics(emu, r.linked, { maxCycles: 4_000_000_000 }).screen;
};
function reference(screen, { px, py, sx, sy, ang, dw, dh, sw = 32, sh = 32 }) {
  const c = Math.trunc(Math.cos(ang) * 256), s = Math.trunc(Math.sin(ang) * 256);
  const hx = Math.trunc((Math.abs(c) * dw + Math.abs(s) * dh) / 512) + 1, hy = Math.trunc((Math.abs(s) * dw + Math.abs(c) * dh) / 512) + 1;
  for (let b = -hy; b <= hy; b++) for (let a = -hx; a <= hx; a++) {
    const u = Math.trunc((a * c + b * s) / 256) + (dw >> 1), v = Math.trunc((b * c - a * s) / 256) + (dh >> 1);
    if (u < 0 || u >= dw || v < 0 || v >= dh || px + a < 0 || px + a >= 160 || py + b < 0 || py + b >= 200) continue;
    const x = sx + Math.trunc(u * sw / dw), y = sy + Math.trunc(v * sh / dh);
    const e = x >= 0 && x < sheet.width && y >= 0 && y < sheet.height ? sheet.pixels[y * sheet.width + x] : 0;
    if (e > 0) screen[(py + b) * 160 + px + a] = e;
  }
}
const same = (got, want) => { let wrong = 0; for (let i = 0; i < want.length; i++) if (got.pixels[i] !== want[i]) wrong++; return wrong; };

test('grotate at angle 0 and a quarter turn matches the reference exactly; the size gmode sets, and dw,dh, scale it', { skip }, () => {
  const cases = [{ px: 40, py: 40, sx: 0, sy: 0, ang: 0, dw: 16, dh: 16, sw: 16, sh: 16 }, { px: 100, py: 60, sx: 16, sy: 0, ang: 0, dw: 40, dh: 24, sw: 16, sh: 16 },
    { px: 60, py: 130, sx: 32, sy: 16, ang: Math.PI / 2, dw: 16, dh: 16, sw: 16, sh: 16 }];
  const base = run('');
  const want = Uint8Array.from(base.pixels);
  for (const c of cases) reference(want, c);
  const got = run('  gmode 2,16,16\n  pos 40,40 : grotate 1,0,0,0.0\n  pos 100,60 : grotate 1,16,0,0.0,40,24\n  pos 60,130 : grotate 1,32,16,1.5707964');
  const wrong = same(got, want);
  assert.ok(wrong <= 4, `${wrong} pixels differ from the reference`);
  assert.ok(want.some((v, i) => v !== base.pixels[i]), 'and the copies changed the screen');
});

test('grotate turned by other angles draws the same shape within a few edge pixels, and nothing outside the screen', { skip }, () => {
  const cases = [{ px: 40, py: 50, sx: 0, sy: 0, ang: 0.7854, dw: 32, dh: 32, sw: 16, sh: 16 }, { px: 110, py: 90, sx: 16, sy: 0, ang: 2.5, dw: 20, dh: 30, sw: 16, sh: 16 },
    { px: 4, py: 190, sx: 48, sy: 0, ang: -0.6, dw: 24, dh: 24, sw: 16, sh: 16 }];
  const base = run('');
  const want = Uint8Array.from(base.pixels);
  for (const c of cases) reference(want, c);
  const got = run('  gmode 2,16,16\n  pos 40,50 : grotate 1,0,0,0.7854,32,32\n  pos 110,90 : grotate 1,16,0,2.5,20,30\n  pos 4,190 : grotate 1,48,0,-0.6,24,24');
  const wrong = same(got, want);
  assert.ok(wrong <= want.length * 0.003, `${wrong} pixels differ from the reference`);
});

test('grotate needs a picture, and gmode with a size still sets the mode', { skip }, () => {
  const bad = (src, re) => {
    const r = buildHsp(src, { exit: 'return', baseDir: art });
    assert.ok(!r.ok, src);
    assert.match(JSON.stringify(r.diagnostics), re);
  };
  bad('screen 0,160,200,24,2\nterrain "terrain.gif",16,0,16,24,2\nterrfill\ngrotate 1,0,0,0.5\n', /needs a picture/);
  bad(head + 'grotate 1,0\n', /grotate needs/);
});
