// celload / celdiv / celput on the 160x200 map screen: a picture cut into cells and drawn cell by cell. UNQUALIFIED: Core's
// JS model only. hsp3cl has no graphics, so the screen is checked pixel by pixel against an independent reference.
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
const sheet = readGif(readFileSync(`${art}powerups.gif`));   // 64x32

const head = 'screen 0,160,200,24,2\nterrain "terrain.gif",16,0,16,24,2\nterrfill\n';
const run = body => {
  const r = buildHsp(head + `${body}\n`, { exit: 'return', baseDir: art });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return runGraphics(emu, r.linked, { maxCycles: 2_000_000_000 }).screen;
};
const base = run('repeat 2\n  redraw\nloop');
// the reference: cell `no` of a sheet cut into cw x ch, drawn with its center at (x,y), clipped to the screen
function put(screen, no, x, y, cw, ch, cx = 0, cy = 0) {
  const cols = Math.floor(sheet.width / cw);
  for (let r = 0; r < ch; r++) for (let c = 0; c < cw; c++) {
    const sx = (no % cols) * cw + c, sy = Math.floor(no / cols) * ch + r, dx = x - cx + c, dy = y - cy + r;
    if (dx < 0 || dx >= 160 || dy < 0 || dy >= 200) continue;
    screen[dy * 160 + dx] = sheet.pixels[sy * sheet.width + sx];
  }
}
const differ = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };

test('celput draws the numbered cell at pos, moved by the center, and pos moves right by the cell width', { skip }, () => {
  const got = run(`celload "powerups.gif",1
celdiv 1,16,16,0,0
repeat 2
  pos 10,10 : celput 1,0
  celput 1,5
  pos 50,60 : celput 1,3
  celdiv 1,32,16,8,4
  pos 100,100 : celput 1,1
  celdiv 1,16,16,0,0
  redraw
loop`);
  const want = Uint8Array.from(base.pixels);
  put(want, 0, 10, 10, 16, 16);
  put(want, 5, 26, 10, 16, 16);          // pos moved right by 16 after the first cell
  put(want, 3, 50, 60, 16, 16);
  put(want, 1, 100, 100, 32, 16, 8, 4);  // a 32x16 cell, drawn with (8,4) at pos
  assert.equal(differ(got.pixels, want), 0);
  assert.ok(differ(base.pixels, want) > 100, 'the cells changed the screen');
});

test('a cell number outside the sheet draws nothing, and the cell is clipped at the screen edge', { skip }, () => {
  const got = run(`celload "powerups.gif",2
celdiv 2,16,16
repeat 2
  n = 8 : pos 20,20 : celput 2,n
  n = -1 : pos 20,60 : celput 2,n
  pos 150,190 : celput 2,2
  redraw
loop`);
  const want = Uint8Array.from(base.pixels);
  put(want, 2, 150, 190, 16, 16);
  assert.equal(differ(got.pixels, want), 0);
});

test('celload gives an unused window id in stat, reuses a file already loaded, and celid_auto always loads again', { skip }, () => {
  const out = run(`celload "powerups.gif"
a = stat
celload "powerups.gif"
b = stat
celload "powerups.gif", celid_auto
c = stat
celload "powerups.gif", celid_reuse
d = stat
celload "shot.gif", 7
e = stat
repeat 2
  boxf 0,0,a,0 : boxf 0,1,b,1 : boxf 0,2,c,2 : boxf 0,3,d,3 : boxf 0,4,e,4
  redraw
loop`);
  const wide = y => { let last = -1; for (let x = 0; x < 160; x++) if (out.pixels[y * 160 + x] !== base.pixels[y * 160 + x]) last = x; return last; };
  assert.deepEqual([0, 1, 2, 3, 4].map(wide), [1, 1, 2, 1, 7]);
});

test('celload, celdiv and celput: what this screen cannot do stops the build with a reason', { skip }, () => {
  const bad = (src, re) => { const r = buildHsp(head + src + '\n', { exit: 'return', baseDir: art }); assert.ok(!r.ok, src); assert.match(r.diagnostics[0].message, re, src); };
  bad('celdiv 1,16,16\n', /has no picture/);
  bad('celput 1,0\n', /has no picture/);
  bad('celload "powerups.gif",1\ncelput 1,0,2.0,2.0,0.0\n', /1:1 here/);
  bad('celload "powerups.gif",1\nceldiv 1,15,16\n', /even number of pixels/);
  bad('celload "powerups.gif",1\nceldiv 1,80,16\n', /does not fit/);
  bad('celload "powerups.gif",1,1\n', /mode 0/);
  bad('w = 3\ncelload "powerups.gif",w\n', /constant window id/);
  bad('celload "powerups.gif",1\ncelload "shot.gif",1\n', /already has a picture/);
  bad('celload "nothere.gif",1\n', /Cannot read/);
  const wide = buildHsp('screen 0,256,200,24,2\ncelload "powerups.gif",1\ncelput 1,0\n', { exit: 'return', baseDir: art });
  assert.ok(!wide.ok);
  assert.match(wide.diagnostics[0].message, /160x200 map screen/);
});
