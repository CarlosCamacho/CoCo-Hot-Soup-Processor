// GIME bitmap graphics: compiled programs run in Core's JS machine with its MMU model, and the
// screen is decoded from physical RAM and the GIME registers by code that does not share the compiler's
// address arithmetic. UNQUALIFIED against hardware and XRoar (see docs/architecture/GRAPHICS.md).
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadMachine, runGraphics, screenPng, heldKeys, installCartridges } from './run-native.js';
import { keys } from '../studio/compiler/hsp-input.js';
import { nearestColor, palette } from '../studio/compiler/hsp-gime.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';

const draw = (source, options = {}) => {
  const r = buildHsp(source, { exit: 'return', ...options });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  // (a machine with no sound cartridges: their addresses read as an empty slot does)
  return runGraphics(emu, r.linked, { setup: m => { installCartridges(m); options.held?.(m); } });
};
const pixel = (g, x, y) => g.screen.pixels[y * g.screen.width + x];

const sizes = [[256, 200], [256, 225], [320, 200], [320, 225]];

for (const [w, h] of sizes) {
  test(`screen ${w}x${h}: mode registers, palette and basic drawing`, { skip }, () => {
    const g = draw(`#int16\nscreen 0,${w},${h}\ncls 4\npalcolor 11\nboxf 10,10,100,60\npalcolor 9\npset 5,5\npset 6,5\npset ${w - 1},${h - 1}\npset ${w},0\npset 0,${h}\npset 0-1,3\n`);
    assert.equal(g.screen.width, w);
    assert.equal(g.screen.height, h);
    assert.equal(g.screen.colors, 16);
    palette.forEach((value, i) => assert.equal(g.machine.read8(0xffb0 + i), value, `palette ${i}`));
    assert.equal(pixel(g, 5, 5), 9);
    assert.equal(pixel(g, 6, 5), 9);
    assert.equal(pixel(g, w - 1, h - 1), 9);
    assert.equal(pixel(g, 10, 10), 11);
    assert.equal(pixel(g, 100, 60), 11, 'boxf includes its second corner');
    assert.equal(pixel(g, 101, 60), 0);
    assert.equal(pixel(g, 100, 61), 0);
    assert.equal(pixel(g, 0, 0), 0);
    assert.equal(g.screen.pixels.filter(v => v === 9).length, 3, 'off-screen pset calls draw nothing');
  });
}

test('cls shades, and cls resets the drawing color to black', { skip }, () => {
  let g = draw('#int16\nscreen 0,320,225\ncls\n');
  assert.ok(g.screen.pixels.every(v => v === 6), 'cls 0 is the lightest entry');
  g = draw('#int16\nscreen 0,320,200\ncls 2\n');
  assert.ok(g.screen.pixels.every(v => v === 4));
  g = draw('#int16\nscreen 0,256,225\ncls 4\npset 3,3\n');
  assert.equal(pixel(g, 3, 3), 0);
  g = draw('#int16\nscreen 0,256,225\ncls 0\ncolor 255,0,0\npset 3,3\ncolor 0,0,0\npset 4,3\n');
  assert.equal(pixel(g, 3, 3), nearestColor(255, 0, 0));
  assert.equal(pixel(g, 4, 3), 0);
});

// A tiny reference rasterizer: what HSP's pset/boxf/cls mean, written independently.
function reference(width, height, ops) {
  const px = new Uint8Array(width * height);
  let color = 0;
  const set = (x, y) => { if (x >= 0 && x < width && y >= 0 && y < height) px[y * width + x] = color; };
  for (const op of ops) {
    if (op.name === 'cls') { px.fill([6, 5, 4, 2, 0][op.mode]); color = 0; }
    if (op.name === 'palcolor') color = op.index & 15;
    if (op.name === 'pset') set(op.x, op.y);
    if (op.name === 'boxf') {
      const [x1, x2] = [Math.min(op.x1, op.x2), Math.max(op.x1, op.x2)];
      const [y1, y2] = [Math.min(op.y1, op.y2), Math.max(op.y1, op.y2)];
      for (let y = Math.max(0, y1); y <= Math.min(height - 1, y2); y++) {
        for (let x = Math.max(0, x1); x <= Math.min(width - 1, x2); x++) px[y * width + x] = color;
      }
    }
  }
  return px;
}

for (const [w, h] of sizes) {
  test(`random drawing on ${w}x${h} matches the reference rasterizer`, { skip }, () => {
    let seed = 12345 + w + h;
    const rand = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    const ops = [{ name: 'cls', mode: rand(5) }];
    for (let i = 0; i < 24; i++) {
      ops.push({ name: 'palcolor', index: rand(16) });
      if (rand(3) === 0) ops.push({ name: 'pset', x: rand(w + 40) - 20, y: rand(h + 40) - 20 });
      else {
        // include boxes that straddle the 8K bank boundaries (rows 51, 102, ... at 160 B/row) and the screen edges
        const x = rand(w + 40) - 20, y = rand(h + 40) - 20;
        ops.push({ name: 'boxf', x1: x, y1: y, x2: x + rand(60) - 15, y2: y + rand(40) - 10 });
      }
    }
    const lines = ['#int16', `screen 0,${w},${h}`];
    for (const op of ops) {
      if (op.name === 'cls') lines.push(`cls ${op.mode}`);
      else if (op.name === 'palcolor') lines.push(`palcolor ${op.index}`);
      else if (op.name === 'pset') lines.push(`pset ${op.x < 0 ? `0-${-op.x}` : op.x},${op.y < 0 ? `0-${-op.y}` : op.y}`);
      else {
        const n = v => (v < 0 ? `0-${-v}` : String(v));
        lines.push(`boxf ${n(op.x1)},${n(op.y1)},${n(op.x2)},${n(op.y2)}`);
      }
    }
    const g = draw(lines.join('\n') + '\n');
    const want = reference(w, h, ops);
    let wrong = 0;
    for (let i = 0; i < want.length; i++) if (g.screen.pixels[i] !== want[i]) wrong++;
    assert.equal(wrong, 0, `${wrong} pixels differ`);
  });
}

test('a vertical line crossing every 8K bank boundary is drawn whole', { skip }, () => {
  const g = draw('#int16\nscreen 0,320,225\ncls 4\npalcolor 13\nboxf 159,0,160,224\nboxf 0,51,319,51\nboxf 0,52,319,52\n');
  for (let y = 0; y < 225; y++) { assert.equal(pixel(g, 159, y), 13); assert.equal(pixel(g, 160, y), 13); }
  for (let x = 0; x < 320; x++) { assert.equal(pixel(g, x, 51), 13); assert.equal(pixel(g, x, 52), 13); }
});

test('the 32-bit int build draws the same pixels', { skip }, () => {
  const src = 'screen 0,320,225\ncls 4\npalcolor 12\nx=100\nboxf x,x-50,x+30,x\npset x,x\n';
  const a = draw(src);
  const b = draw('#int16\n' + src);
  assert.deepEqual([...a.screen.pixels], [...b.screen.pixels]);
});

const rejects = (source, pattern) => {
  const r = buildHsp(source, { exit: 'return' });
  assert.equal(r.ok, false);
  assert.match(r.diagnostics[0].message, pattern);
};
test('graphics diagnostics', () => {
  assert.ok(buildHsp('pset 1,1\n', { exit: 'return' }).ok, 'drawing without a screen command gets the default screen (tests/graphics-info.test.js)');
  rejects('screen 0,300,200\n', /not supported; use 256 or 320/);
  rejects('screen 0,320,225\nscreen 0,256,200\n', /one screen size only/);
  rejects('screen 1,320,200\n', /Only screen 0/);
  rejects('w=320\nw=256\nscreen 0,w,200\n', /constant/);
  assert.ok(buildHsp('screen 0,320,200\nmes "x"\n', { exit: 'return' }).ok, "mes after screen draws on it (tests/text.test.js)");
  rejects('screen 0,320,200\nr=1.5\ncolor r,0,0\n', /integers|whole-number/);
  rejects('screen 0,320,200\npset 1,2,3\n', /takes 2 argument/);
  rejects('screen 0,320,200\ncls 9\n', /modes are 0 to 4/);
  rejects('screen 0,320,200\npset "a",1\n', /must be integers/);
});

// Graphics tutorials: the screen is compared with expected-screen.txt, a thumbnail made by sampling the
// pixel at the center of every 8x8 cell (one hex digit each). screen.png is the same screen at 2x for readers.
const thumbnail = screen => {
  const rows = [];
  for (let by = 0; by * 8 < screen.height; by++) {
    let row = '';
    for (let bx = 0; bx * 8 < screen.width; bx++) {
      row += screen.pixels[Math.min(screen.height - 1, by * 8 + 4) * screen.width + bx * 8 + 4].toString(16);
    }
    rows.push(row);
  }
  return rows.join('\n') + '\n';
};
const tutorialRoot = new URL('../tutorials/', import.meta.url);
for (const folder of readdirSync(tutorialRoot).filter(n => /^\d\d-/.test(n)).sort()) {
  const dir = new URL(`${folder}/`, tutorialRoot);
  if (!existsSync(new URL('expected-screen.txt', dir))) continue;
  const file = readdirSync(dir).find(n => n.endsWith('.hsp'));
  test(`graphics tutorial ${folder}/${file}`, { skip }, async () => {
    const held = existsSync(new URL('held.txt', dir)) ? heldKeys(readFileSync(new URL('held.txt', dir), 'utf8'), keys) : undefined;
    const g = draw(readFileSync(new URL(file, dir), 'utf8'), { baseDir: fileURLToPath(dir), held });
    if (process.env.UPDATE_SCREENS) {
      writeFileSync(new URL('expected-screen.txt', dir), thumbnail(g.screen));
      writeFileSync(new URL('screen.png', dir), await screenPng(g.screen, 2));
    }
    assert.equal(thumbnail(g.screen), readFileSync(new URL('expected-screen.txt', dir), 'utf8'));
    assert.ok(existsSync(new URL('screen.png', dir)), 'screen.png is committed next to the lesson');
  });
}

// Far off-screen shapes. The references are computed here, not by the compiler: a textbook Bresenham walk and the ellipse
// equation, clipped to the screen.
const blackOnWhite = body => {
  const g = draw('screen 0,256,200\n' + body + '\n');
  return { g, at: (x, y) => g.screen.pixels[y * 256 + x] !== 6 };
};
test('a line with far off-screen ends draws the same pixels as the whole walk, and quickly', { skip }, () => {
  const lines = [[-600, -40, 700, 230], [700, 230, -600, -40], [40, -900, 200, 900], [200, 900, 40, -900], [-500, 300, 300, -100], [-32000, -32000, 32000, 32000], [300, 5, 900, 100], [-9, -900, -1, 900]];
  for (const [x0, y0, x1, y1] of lines) {
    const want = new Set();
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    for (let x = x0, y = y0, err = dx + dy; ;) {
      if (x >= 0 && x < 256 && y >= 0 && y < 200) want.add(y * 256 + x);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
    const { g } = blackOnWhite(`line ${x1},${y1},${x0},${y0}`);     // HSP: line x2,y2,x1,y1 runs from (x1,y1)
    const got = [...g.screen.pixels.keys()].filter(i => g.screen.pixels[i] !== 6);
    assert.deepEqual(got, [...want].sort((a, b) => a - b), `${x0},${y0} to ${x1},${y1}`);
    assert.ok(g.cycles < 600_000, `${x0},${y0} to ${x1},${y1} took ${g.cycles} cycles`);
  }
});
test('a filled ellipse far bigger than the screen still fills what is inside it', { skip }, () => {
  for (const r of [300, 2000, 30000, 32767]) {
    const { g } = blackOnWhite(`circle ${-r},${-r},${r},${r}`);     // center (0,0): every screen dot is within r for r >= 325
    const inside = (x, y) => x * x + y * y <= r * r;
    for (const [x, y] of [[0, 0], [255, 0], [0, 199], [255, 199], [200, 150]]) assert.equal(g.screen.pixels[y * 256 + x] !== 6, inside(x, y) , `r ${r} at ${x},${y}`);
  }
});
test('huge grect, gsquare and gradf reach the screen and finish', { skip }, () => {
  const full = g => g.screen.pixels.every(p => p !== 6);
  assert.ok(full(blackOnWhite('grect 128,100,0,30000,30000').g));
  const quad = 'dim qx,4\ndim qy,4\nqx(0)=-30000\nqy(0)=-30000\nqx(1)=30000\nqy(1)=-30000\nqx(2)=30000\nqy(2)=30000\nqx(3)=-30000\nqy(3)=30000\ngsquare -1,qx,qy';
  assert.ok(blackOnWhite(quad).g.screen.pixels.every(p => p === 0));
  const wide = blackOnWhite('gradf -30000,0,32000,10,0,$000000,$000000').g;
  assert.ok(wide.screen.pixels.subarray(0, 256 * 10).every(p => p === 0) && wide.cycles < 30_000_000, String(wide.cycles));
});

// HSP's defaults for arguments left out (OpenHSP's hsp3gr_wingui.cpp: boxf and circle take the window as their far corner,
// pos/pset/line start keep the current position, color is black).
test('drawing commands take HSP\'s defaults for arguments left out', { skip }, () => {
  const same = (short, full) => assert.deepEqual(draw('screen 0,256,200\n' + short + '\n').screen.pixels, draw('screen 0,256,200\n' + full + '\n').screen.pixels, short);
  same('boxf', 'boxf 0,0,255,199');
  same('boxf 100,50', 'boxf 100,50,255,199');
  same('boxf ,,40,30', 'boxf 0,0,40,30');
  same('boxf 10,,40', 'boxf 10,0,40,199');
  same('color 255,255,255\nboxf\ncolor\nboxf 1,1,9,9', 'color 255,255,255\nboxf 0,0,255,199\ncolor 0,0,0\nboxf 1,1,9,9');
  same('color 255\nboxf 1,1,9,9', 'color 255,0,0\nboxf 1,1,9,9');
  same('pos 30,40\npos ,60\nmes "A"\npos 90\nmes "B"', 'pos 30,60\nmes "A"\npos 90,68\nmes "B"');
  same('pos 20,30\npset\npset 40\npset ,50', 'pset 20,30\npset 40,30\npset 20,50');
  same('pos 100,100\nline 10,10', 'line 10,10,100,100');
  same('line ,,50,60', 'line 0,0,50,60');
  same('pos 5,6\nline 90,90,,', 'line 90,90,5,6');
  same('circle', 'circle 0,0,256,200,1');
  same('circle 10,10,60,60,', 'circle 10,10,60,60,1');
});
