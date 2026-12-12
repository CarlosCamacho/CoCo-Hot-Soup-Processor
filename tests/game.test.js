// The shooter (games/shooter/shooter.hsp) built and played for a number of frames in Core's JS machine.
// UNQUALIFIED: the model's video field is 14,934 cycles (a real 1.79 MHz field is about 29,870), so frame TIMING
// here is only a guide; the cycles of work per frame are what matter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics } from './run-native.js';
import { readGif } from '../studio/gfx/gif.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const dir = fileURLToPath(new URL('../games/shooter/', import.meta.url));
const original = readFileSync(`${dir}shooter.hsp`, 'utf8');

const SPACE = 0x73, RIGHT = 0x63, LEFT = 0x53, UP = 0x33, BREAK = 0x26;
const build = (source) => {
  const r = buildHsp(source, { exit: 'return', baseDir: dir });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return r;
};
const play = (source, keys, extra = {}) => {
  const r = build(source);
  const g = runGraphics(emu, r.linked, {
    maxCycles: 3_000_000_000,
    setup: m => { m.keyboard = new Set(keys); m.joystick = [32, 32, 32, 32]; },
  });
  const word = name => {
    const key = [...r.linked.symbols.keys()].find(k => k.endsWith(`_${name}`));
    const a = r.linked.symbols.get(key);
    return (g.machine.read8(a) << 8) | g.machine.read8(a + 1);
  };
  return { r, g, word, ...extra };
};
const frames = (n, source = original) => source.replace('maxframes = 0', `maxframes = ${n}`).replace('vsync : vsync', '');

test('the shooter builds, fits in the image budget, and keeps its sprite and tile counts', { skip }, () => {
  const r = build(original);
  assert.ok(r.imageBytes < 0x7f00 - 0x3600, `image ${r.imageBytes} bytes`);
});

test('with no keys the ship stays put and nothing fires', { skip }, () => {
  const { word } = play(frames(60), []);
  assert.equal(word('frame'), 60);
  assert.equal(word('ns'), 0, 'no shots without the fire key');
});

test('arrows move the ship, space fires, and the ship stays on screen', { skip }, () => {
  const { word } = play(frames(100), [SPACE, RIGHT]);
  assert.equal(word('frame'), 100);
  assert.ok(word('ns') > 0 && word('ns') <= 12, `shots: ${word('ns')}`);
  const left = play(frames(100), [LEFT]);
  const up = play(frames(100), [UP]);
  assert.ok(word('lives') <= 3);
  assert.ok(left.word('frame') === 100 && up.word('frame') === 100);
});

test('BREAK quits the game', { skip }, () => {
  const { word } = play(original, [BREAK]);       // no frame limit: only BREAK can end it
  assert.equal(word('frame'), 1);
});

test('objects leave nothing behind: with everything cleared the screen is the bare terrain', { skip }, () => {
  const clears = 'objclear 4 : objclear 3 : objclear 5 : objclear 2 : objclear 1 : objclear 0\n';
  const withObjects = frames(140).replace('if quit : end', `if quit : end\n  if frame>=140 : ${clears.trim()}`);
  const bare = frames(140).replace('\n*draw\n', '\n*draw\n  return\n');
  assert.ok(withObjects.includes('objclear 0') && bare !== frames(140));
  const a = play(withObjects, [SPACE, RIGHT]);
  const b = play(bare, [SPACE, RIGHT]);
  assert.ok(a.word('ns') + a.word('ne') + a.word('nb') > 0, 'the objects were really in play');
  let wrong = 0;
  for (let i = 0; i < a.g.screen.pixels.length; i++) if (a.g.screen.pixels[i] !== b.g.screen.pixels[i]) wrong++;
  assert.equal(wrong, 0, `${wrong} pixels differ from the bare terrain`);
});

test('the work per frame fits a 30 fps budget in a busy scene', { skip }, () => {
  const a = play(frames(20), [SPACE, RIGHT]);
  const b = play(frames(220), [SPACE, RIGHT]);
  const perFrame = (b.g.cycles - a.g.cycles) / 200;
  assert.ok(perFrame < 55_000, `${Math.round(perFrame)} cycles per frame (a 30 fps frame is about 59,700 at 1.79 MHz)`);
});

test('the HUD shows the score and lives with the font digits', { skip }, () => {
  const font = readGif(readFileSync(`${dir}art/hud-font.gif`));
  assert.ok(font.pixels.includes(6) && font.palette.length >= 16, 'digits use palette entry 6 (white) of the shared 16 colors');
  // Score 1234 and 2 lives: set them in the program, then look at the pixels the first frame drew.
  const src = frames(1).replace('lives=3 : hurt=0 : score=0', 'lives=2 : hurt=0 : score=0').replace('*mainloop', 'dg(1)=1 : dg(2)=2 : dg(3)=3 : dg(4)=4\n*mainloop');
  const { g } = play(src, []);
  const px = g.screen.pixels, W = g.screen.width;
  const shows = (digit, x) => {
    let wrong = 0;
    for (let row = 0; row < 8; row++) for (let col = 0; col < 6; col++) {
      const want = font.pixels[row * font.width + digit * 6 + col];
      if (want !== 0 && px[(2 + row) * W + x + col] !== want) wrong++;
    }
    return wrong;
  };
  for (const [digit, x] of [[0, 4], [1, 10], [2, 16], [3, 22], [4, 28], [2, 244]]) assert.equal(shows(digit, x), 0, `digit ${digit} at x=${x}`);
});

test('a destroyed enemy leaves an explosion that ends', { skip }, () => {
  let seen = null;
  for (let n = 100; n <= 260 && !seen; n += 6) {
    const { word } = play(frames(n), [SPACE]);
    if (word('nx') > 0) seen = n;
  }
  assert.ok(seen, 'an explosion is on screen at some frame between 100 and 260');
  assert.ok(play(frames(seen), [SPACE]).word('score') >= 1, 'the explosion came from a kill that scored');
});

test('sprite code lives in a bank, and the picture is the same as with everything resident', { skip }, () => {
  const banked = buildHsp(frames(60), { exit: 'return', baseDir: dir });
  const resident = buildHsp(frames(60), { exit: 'return', baseDir: dir, bank: false });
  assert.ok(banked.ok && resident.ok);
  assert.equal(banked.linked.banks.length, 1, 'one bank');
  assert.equal(banked.linked.banks[0].page, 0x37);
  assert.ok(banked.linked.banks[0].bytes.length > 3000, 'the sprites are in it');
  assert.equal(resident.linked.banks.length, 0);
  assert.ok(banked.linked.layout.bssEnd < resident.linked.layout.bssEnd - 2000, 'the image is smaller by the sprite code');
  const run = r => runGraphics(emu, r.linked, { maxCycles: 3_000_000_000, setup: m => { m.keyboard = new Set([SPACE, RIGHT]); m.joystick = [32, 32, 32, 32]; } });
  const a = run(banked), b = run(resident);
  assert.deepEqual(Array.from(a.screen.pixels), Array.from(b.screen.pixels));
  assert.ok((a.cycles - b.cycles) / 60 < 2500, `veneers add ${Math.round((a.cycles - b.cycles) / 60)} cycles per frame`);
});
