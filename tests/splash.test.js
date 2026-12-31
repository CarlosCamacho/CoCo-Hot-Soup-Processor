// The start-up screen ("MADE WITH COCO HSP", standard font, cycling through the CoCo's eight colors): every graphics program the
// CLI builds shows it first, then starts. Evidence: Core's JS emulator only. The text is checked pixel for pixel against the
// font's own rows (scaled here, independently of the build), the colors against the palette writes, and the program's start
// against a mark it makes after the splash.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, gimeMachine, loadImage, runGraphics, screenPng } from './run-native.js';
import { splashText, cocoColors, splashLayout, splashPixels, splashProgram } from '../studio/compiler/hsp-splash.js';
import { glyphRows } from '../shared/kit/text/index.js';

const emu = await loadMachine().catch(() => null);
const skip = emu ? false : 'needs a Core checkout (COCO_STUDIO_CORE)';
const art = new URL('../games/shooter/art/', import.meta.url).pathname;

// Run a built program from its .BIN records, recording the writes to palette entry 1 and a snapshot of the screen at the first color.
function run(source, options = {}) {
  const r = buildHsp(source, { exit: 'return', baseDir: art, splash: true, ...options });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const machine = gimeMachine(emu);
  const colors = [], snaps = [];
  const write = machine.mmu.write.bind(machine.mmu);
  machine.mmu.write = (addr, v) => {
    addr &= 0xffff;
    if (addr === 0xffb1) { colors.push([v & 0x3f, machine.read8(0xff99)]); if (colors.length === 2) snaps.push(snap(machine)); }
    return write(addr, v);
  };
  loadImage(machine, r.linked);
  const result = machine.call(r.linked.exec, [], { dp: 0, maxCycles: 60_000_000 });
  return { r, machine, colors, shot: snaps[0], result };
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

test('a graphics program starts with the splash: the text, cycling the eight CoCo colors, then the program runs', { skip }, () => {
  const { colors, shot, machine, result } = run(plain);
  assert.ok(shot, 'the text was on the screen');
  assert.equal(colors[0][0], 0, 'the colors start black');
  assert.equal(colors[1][1], 0x35, '320 wide, 4 colors, 200 lines');
  // The text, from the font's own rows, 2x2 screen pixels to a font pixel (and two more to the right: bold), 16 pixels to a letter, in palette color 1.
  const want = new Uint8Array(320 * 200);
  [...splashText].forEach((ch, cell) => {
    if (ch === ' ') return;
    glyphRows(ch.charCodeAt(0)).forEach((bits, row) => {
      for (let col = 0; col < 5; col++) if (bits & (0x80 >> col)) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 4; dx++) {          // bold: 2 pixels wide, smeared 2 more to the right
        want[(splashLayout.top + row * 2 + dy) * 320 + splashLayout.left * 4 + cell * 16 + col * 2 + dx] = 1;
      }
    });
  });
  assert.deepEqual(shot, want);
  assert.deepEqual(shot, splashPixels());
  // The eight colors, in the CoCo's order, twice over, after the clear to black; then the program's own palette writes.
  assert.deepEqual(colors.slice(1, 17).map(c => c[0]), [...cocoColors, ...cocoColors].map(c => c.value));
  assert.deepEqual(cocoColors.map(c => c.name), ['green', 'yellow', 'blue', 'red', 'buff', 'cyan', 'magenta', 'orange']);
  // The program ran afterwards: its box is on its own screen, in its own mode.
  const base = ((machine.read8(0xff9d) << 8) | machine.read8(0xff9e)) * 8;
  assert.equal(machine.read8(0xff99) & 0x1c, 0b110 << 2, 'the program\'s own 256-wide mode');
  const without = runGraphics(emu, buildHsp(plain, { exit: 'return', baseDir: art }).linked, {});
  assert.notEqual(without.screen.pixels[0], 0);
  assert.equal(machine.mmu.readPhys(base) >> 4, without.screen.pixels[0], 'the program drew the same pixel after the splash as it does without one');
  assert.ok(result.cycles > 3_000_000, 'it takes about four seconds at the slow speed');
});

test('--no-splash (splash: false) builds the program as before, and the splash is small', { skip }, () => {
  const a = buildHsp(plain, { exit: 'return', baseDir: art });
  const b = buildHsp(plain, { exit: 'return', baseDir: art, splash: true });
  assert.ok(a.ok && b.ok);
  assert.ok(!a.linked.splash && b.linked.splash);
  const extra = b.bin.length - a.bin.length;
  assert.ok(extra > 400 && extra < 600, `the splash adds ${extra} bytes to the file (code, twelve letters, the text)`);
  assert.ok(splashProgram(0x0e80, 0x3a).bytes.length < 520);
});

test('the shooter (which stages its image) starts with the splash too, at no cost to its own memory', { skip }, () => {
  const dir = new URL('../games/shooter/', import.meta.url).pathname;
  const source = readFileSync(dir + 'shooter.hsp', 'utf8');
  const a = buildHsp(source, { exit: 'return', baseDir: dir });
  const b = buildHsp(source, { exit: 'return', baseDir: dir, splash: true });
  assert.ok(a.ok && b.ok, JSON.stringify(b.diagnostics));
  assert.ok(b.linked.splash);
  assert.equal(b.imageBytes, a.imageBytes, 'the program image is the same size');
  assert.equal(b.linked.layout.textEnd, a.linked.layout.textEnd);
  assert.ok(b.bin.length - a.bin.length < 600);
});

test('tutorial 68: the lesson\'s splash.png is the text on the screen', { skip }, async () => {
  const dir = new URL('../tutorials/68-start-up-screen/', import.meta.url);
  const level = [0, 85, 170, 255];
  const buff = cocoColors.find(c => c.name === 'buff').rgb.map(v => level[v]);
  const png = await screenPng({ width: 320, height: 200, pixels: splashPixels(), palette: [[0, 0, 0], buff, [0, 0, 0], [0, 0, 0]] }, 2);
  if (process.env.UPDATE_SCREENS) writeFileSync(new URL('splash.png', dir), png);
  assert.ok(existsSync(new URL('splash.png', dir)));
  assert.deepEqual(readFileSync(new URL('splash.png', dir)), png);
});

test('the screen is black before the starter copies the program over the memory it is showing (no garbage after the colors)', { skip }, () => {
  const dir = new URL('../games/shooter/', import.meta.url).pathname;
  const source = readFileSync(dir + 'shooter.hsp', 'utf8');
  const r = buildHsp(source, { exit: 'return', baseDir: dir, splash: true });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const machine = gimeMachine(emu);
  loadImage(machine, r.linked);
  const seen = [];
  const write = machine.mmu.write.bind(machine.mmu);
  const first = r.linked.origin;
  machine.mmu.write = (addr, v) => {
    addr &= 0xffff;
    // The first byte the starter writes into the program's own place: what the screen shows now must be black.
    if (addr >= first && addr < first + 0x20 && seen.length === 0) seen.push([0xffb0, 0xffb1, 0xffb2, 0xffb3].map(a => machine.read8(a) & 0x3f), machine.read8(0xff98) & 0x80);
    return write(addr, v);
  };
  try { machine.call(r.linked.exec, [], { dp: 0, maxCycles: 12_000_000 }); } catch { /* it runs on into the game; only the start matters */ }
  assert.ok(seen.length, 'the starter reached the program\'s place');
  assert.deepEqual(seen[0], [0, 0, 0, 0], 'palette entries 0-3 are black while the image is copied');
  assert.equal(seen[1], 0x80, 'the splash screen is still the one on show (so black matters)');
});

test('screen starts as a white window with a black drawing color, as HSP does', { skip }, () => {
  const r = buildHsp('screen 0,256,200\nboxf 8,8,15,15\n', { splash: false, exit: 'return' });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const { screen } = runGraphics(emu, r.linked, { setup: m => { for (let a = 0x60000; a < 0x68000; a++) m.mmu.writePhys(a, 0x5a); } });
  const at = (x, y) => screen.pixels[y * screen.width + x];
  assert.deepEqual([at(0, 0), at(255, 199), at(128, 100), at(8, 8), at(15, 15), at(16, 16)], [6, 6, 6, 0, 0, 6]);
});
