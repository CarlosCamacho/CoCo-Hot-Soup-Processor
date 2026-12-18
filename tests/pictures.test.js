// buffer / picload / gsel / gmode / gcopy on the 160x200 map screen. UNQUALIFIED: Core's JS model only. OpenHSP's hsp3cl
// has no graphics, so each copy is checked pixel by pixel against an independent reference (below) instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics } from './run-native.js';
import { readGif } from '../studio/gfx/gif.js';
import { blendTable } from '../studio/compiler/hsp-pictures.js';
import { paletteRGB } from '../studio/compiler/hsp-gime.js';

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

// The reference: copy (sx,sy,w,h) of the picture to (x,y) on a screen of palette entries, as hsp-pictures.js describes.
const tables = { 5: blendTable(paletteRGB, 5), 6: blendTable(paletteRGB, 6) };
function reference(screen, mode, x, y, sx, sy, w, h) {
  x &= ~1; sx &= ~1; w &= ~1;
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const px = sx + c, py = sy + r, dx = x + c, dy = y + r;
      if (px >= logo.width || py >= logo.height || dx >= 160 || dy >= 200) continue;
      const p = logo.pixels[py * logo.width + px], i = dy * 160 + dx, d = screen[i];
      screen[i] = mode === 0 ? p : mode === 2 ? (p ? p : d) : tables[mode][(p << 4) | d];
    }
  }
}

test('gcopy draws a picture: plain (gmode 0), see-through (2), add (5) and subtract (6), clipped to the picture and the screen', { skip }, () => {
  const ops = [[0, 8, 10, 0, 0, 40, 20], [2, 60, 40, 16, 4, 50, 24], [5, 20, 100, 8, 0, 60, 28], [6, 90, 120, 0, 0, 40, 28],
    [2, 150, 190, 0, 0, 40, 40], [2, 31, 150, 101, 30, 90, 30], [5, 8, 70, 130, 0, 40, 28]];
  const base = run('');
  const got = run(ops.map(([m, x, y, sx, sy, w, h]) => `  gmode ${m} : pos ${x},${y} : gcopy 1,${sx},${sy},${w},${h}`).join('\n'));
  const want = Uint8Array.from(base.pixels);
  for (const op of ops) reference(want, ...op);
  let wrong = 0;
  for (let i = 0; i < want.length; i++) if (got.pixels[i] !== want[i]) wrong++;
  assert.equal(wrong, 0, `${wrong} pixels differ from the reference`);
  assert.ok(want.some((v, i) => v !== base.pixels[i]), 'and the copies changed the screen');
  // the add mode brightens the steel: in the copied area the picture's grays turn lighter
  const lit = tables[5][(4 << 4) | 4];
  assert.ok([5, 6].includes(lit), `gray + gray is light gray or white (entry ${lit})`);
});

test('gcopy needs the picture first, and buffer, picload, gsel and gmode take what this screen can do', () => {
  const bad = (src, re) => {
    const r = buildHsp(src, { exit: 'return', baseDir: art });
    assert.ok(!r.ok, src);
    assert.match(r.diagnostics[0].message, re);
  };
  bad(head + 'gcopy 2,0,0,8,8\n', /Buffer 2 has no picture/);
  bad(head + 'gmode 3\n', /gmode' supports 0 .* 2 .* 5 .* 6/);
  bad(head + 'gsel 1\n', /gsel 0/);
  bad('screen 0,160,200,24,2\nbuffer 1\npicload "logo.gif"\n', /gsel 0/);
  bad('screen 0,256,200,24,2\nbuffer 1\npicload "logo.gif"\ngsel 0\ngcopy 1,0,0,8,8\n', /160x200 map screen/);
});
