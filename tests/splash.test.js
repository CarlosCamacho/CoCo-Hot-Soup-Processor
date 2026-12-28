// The start-up screen ("MADE WITH / COCO HSP"): every graphics program the CLI builds shows it first, then starts.
// Evidence: Core's JS emulator only. The picture is checked against the font's own pixel counts, the fade against the
// palette writes, and the program's start against a mark it makes after the splash.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, gimeMachine, loadImage, runGraphics, screenPng } from './run-native.js';
import { existsSync, writeFileSync } from 'node:fs';
import { splashLines, splashPicture, fadeSteps } from '../studio/compiler/hsp-splash.js';
import { glyphRows } from '../shared/kit/text/index.js';

const emu = await loadMachine().catch(() => null);
const skip = emu ? false : 'needs a Core checkout (COCO_STUDIO_CORE)';
const art = new URL('../games/shooter/art/', import.meta.url).pathname;

// Run a built program from its .BIN records, recording the palette writes and a snapshot of the screen at full brightness.
function run(source, options = {}) {
  const r = buildHsp(source, { exit: 'return', baseDir: art, splash: true, ...options });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const machine = gimeMachine(emu);
  const palette = [], snaps = [];
  const write = machine.mmu.write.bind(machine.mmu);
  machine.mmu.write = (addr, v) => {
    addr &= 0xffff;
    if (addr >= 0xffb0 && addr <= 0xffb3) palette.push([addr - 0xffb0, v & 0x3f, machine.read8(0xff99)]);
    if (addr === 0xffb2 && (v & 0x3f) === fadeSteps[3][2] && snaps.length === 0) snaps.push(snap(machine));
    return write(addr, v);
  };
  loadImage(machine, r.linked);
  const result = machine.call(r.linked.exec, [], { dp: 0, maxCycles: 60_000_000 });
  return { r, machine, palette, shot: snaps[0], result };
}
// The 320x200 4-color screen as palette indexes, from physical RAM and the registers.
function snap(machine) {
  const base = ((machine.read8(0xff9d) << 8) | machine.read8(0xff9e)) * 8;
  const px = new Uint8Array(320 * 200);
  for (let y = 0; y < 200; y++) for (let x = 0; x < 320; x += 4) {
    const b = machine.mmu.readPhys(base + y * 80 + (x >> 2));
    px[y * 320 + x] = b >> 6; px[y * 320 + x + 1] = (b >> 4) & 3; px[y * 320 + x + 2] = (b >> 2) & 3; px[y * 320 + x + 3] = b & 3;
  }
  return px;
}

const plain = 'screen 0,256,200\ncolor 255,255,255\nboxf 0,0,3,3\nend\n';

test('a graphics program starts with the splash: fades up, shows both lines, fades to black, then runs', { skip }, () => {
  const { palette, shot, machine, result } = run(plain);
  assert.ok(shot, 'the picture was on the screen at full brightness');
  // Mode: 320 wide, 4 colors, 200 lines.
  assert.equal(palette.find(p => p[1] > 0)[2], 0x35);
  // Each text line has the pixels its glyphs have (3 x 3 screen pixels for each font pixel), in its own color.
  for (const [i, { text, color }] of splashLines.entries()) {
    let lit = 0;
    for (const ch of text) for (const row of glyphRows(ch.charCodeAt(0))) for (let b = 0; b < 5; b++) if (row & (0x80 >> b)) lit++;
    assert.equal(shot.reduce((n, v) => n + (v === color ? 1 : 0), 0), lit * 9, `line ${i + 1} ('${text}') has ${lit * 9} pixels of color ${color}`);
  }
  assert.equal(shot.filter(v => v === 3).length, 120 * 3, 'the teal bar');
  // The lines are centered: the picture's left and right margins differ by at most the 3-pixel scale.
  const xs = [...shot.keys()].filter(i => shot[i] === 1 || shot[i] === 2).map(i => i % 320);
  assert.ok(Math.abs(Math.min(...xs) - (319 - Math.max(...xs))) <= 3);
  // The fade: colors 1-3 rise through every step, hold, fall back to black.
  const level = [...palette].filter(p => p[0] === 1).map(p => p[1]);
  assert.deepEqual(level.slice(1, 5), fadeSteps.map(f => f[1]), 'fade up (after the clear to black)');
  assert.deepEqual(level.slice(5, 9), fadeSteps.map(f => f[1]).reverse(), 'fade down (the program\'s own palette writes follow)');
  assert.equal(level[8], 0, 'ends black');
  // The program ran afterwards: its box is on its own screen.
  const base = ((machine.read8(0xff9d) << 8) | machine.read8(0xff9e)) * 8;
  assert.equal(machine.read8(0xff99) & 0x1c, 0b110 << 2, 'the program\'s own 256-wide mode');
  const without = runGraphics(emu, buildHsp(plain, { exit: 'return', baseDir: art }).linked, {});
  assert.notEqual(without.screen.pixels[0], 0);
  assert.equal(machine.mmu.readPhys(base) >> 4, without.screen.pixels[0], 'the program drew the same pixel after the splash as it does without one');
  assert.ok(result.cycles > 1_500_000, 'it takes a couple of seconds at the slow speed');
});

test('--no-splash (splash: false) builds the program as before', { skip }, () => {
  const a = buildHsp(plain, { exit: 'return', baseDir: art });
  const b = buildHsp(plain, { exit: 'return', baseDir: art, splash: true });
  assert.ok(a.ok && b.ok);
  assert.ok(!a.linked.splash && b.linked.splash);
  assert.ok(b.bin.length > a.bin.length + 5000, 'the splash adds its picture to the file');
});

test('the shooter (which stages its image) starts with the splash too, and its picture is the one built here', { skip }, () => {
  const source = readFileSync(new URL('../games/shooter/shooter.hsp', import.meta.url), 'utf8');
  const r = buildHsp(source, { exit: 'return', baseDir: new URL('../games/shooter/', import.meta.url).pathname, splash: true });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  assert.ok(r.linked.splash);
  const picture = splashPicture();
  const bin = Array.from(r.bin);
  const has = needle => { outer: for (let i = 0; i + needle.length <= bin.length; i++) { for (let k = 0; k < needle.length; k++) if (bin[i + k] !== needle[k]) continue outer; return true; } return false; };
  assert.ok(has(picture.bytes.slice(0, 400)), 'the picture is in the .BIN');
});

test('tutorial 68: the picture on the start-up screen is the lesson\'s splash.png', { skip }, async () => {
  const dir = new URL('../tutorials/68-start-up-screen/', import.meta.url);
  const { pixels } = splashPicture();
  const picture = new Uint8Array(320 * 200);
  const first = Math.floor((200 - pixels.length) / 2);
  pixels.forEach((row, y) => picture.set(row, (first + y) * 320));
  const level = [0, 85, 170, 255];
  const palette = [[0, 0, 0], [2, 2, 2], [3, 3, 3], [0, 2, 2]].map(c => c.map(v => level[v]));
  const png = await screenPng({ width: 320, height: 200, pixels: picture, palette }, 2);
  if (process.env.UPDATE_SCREENS) writeFileSync(new URL('splash.png', dir), png);
  assert.ok(existsSync(new URL('splash.png', dir)));
  assert.deepEqual(readFileSync(new URL('splash.png', dir)), png);
});
