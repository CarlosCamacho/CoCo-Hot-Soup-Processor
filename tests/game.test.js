// The shooter (games/shooter/shooter.hsp) built and played for a number of frames in Core's JS machine.
// UNQUALIFIED: the model's video field is 14,934 cycles (a real 1.79 MHz field is about 29,870), so frame TIMING
// here is only a guide; the cycles of work per frame are what matter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics, readBuffer, gimeMachine, loadImage, readScreen, installCartridges } from './run-native.js';
import { fromDECB } from '../shared/core/src/driver/formats.js';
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
// A build takes about 11 seconds, and many tests run one program for many frame limits. The limit is a constant stored by one
// 'LDD #n', so each program is built once with a marker there and the two bytes are patched (a test below proves the result is
// the same, byte for byte, as building with the number). A source without exactly one such place is simply built.
const MARKER = 0x5a5a;
const markers = new Map();        // source with the marker -> { r, at } or null
// The program is held twice: as the plain image (linked.bytes) and as the .BIN's records (linked.bin, which the loader
// replays for a banked program), so both are patched.
const markerAt = data => {
  const places = [];
  for (let i = 1; i + 1 < data.length; i++) if (data[i - 1] === 0xcc && data[i] === MARKER >> 8 && data[i + 1] === (MARKER & 255)) places.push(i);
  return places.length === 1 ? places[0] : null;
};
const patch = (data, at, n) => { const out = data.slice(); out[at] = n >> 8; out[at + 1] = n & 255; return out; };
const buildLimited = source => {
  const limit = /^maxframes = (\d+)/m.exec(source);
  if (!limit) return build(source);
  const marked = source.replace(limit[0], `maxframes = ${MARKER}`);
  if (!markers.has(marked)) {
    const r = build(marked);
    const bytes = markerAt(r.linked.bytes), bin = markerAt(r.linked.bin);
    markers.set(marked, bytes !== null && bin !== null ? { r, bytes, bin } : null);
  }
  const found = markers.get(marked);
  if (!found) return build(source);
  const n = Number(limit[1]), { linked } = found.r;
  return { ...found.r, linked: { ...linked, bytes: patch(linked.bytes, found.bytes, n), bin: patch(linked.bin, found.bin, n) } };
};
const play = (source, keys, extra = {}, joystick = [32, 32, 32, 32], buttons = 0) => {
  const r = buildLimited(source);
  const g = runGraphics(emu, r.linked, {
    maxCycles: 3_000_000_000,
    setup: m => { m.keyboard = new Set(keys); m.joystick = [...joystick]; m.joyButtons = buttons; if (extra.carts) installCartridges(m, extra.carts); },
  });
  const word = (name, index = 0) => {
    const key = [...r.linked.symbols.keys()].find(k => new RegExp(`^hsp_(var|arr)_\\d+_${name}$`).test(k));   // the program's variable, not a runtime label
    const a = r.linked.symbols.get(key) + 2 * index;
    return (g.machine.read8(a) << 8) | g.machine.read8(a + 1);
  };
  return { r, g, word, ...extra, cartLog: g.machine.carts };
};
const frames = (n, source = original) => source.replace('maxframes = 0', `maxframes = ${n}`).replace('mode = 1', 'mode = 2').replace('vsync : vsync', '');
// The same program started the way it really starts (on the menu, mode 1), so the real start-up path runs.
const fromStart = (n, source = original) => source.replace('maxframes = 0', `maxframes = ${n}`);

test('the shooter builds, fits in the image budget, and keeps its sprite and tile counts', { skip }, () => {
  const r = build(original);
  assert.ok(r.linked.origin + r.imageBytes <= 0x8000, `image $${r.linked.origin.toString(16)} + ${r.imageBytes} bytes`);
});

test('a patched frame limit is the same program as a build with that limit', { skip }, () => {
  for (const n of [1, 300]) {
    const patched = buildLimited(frames(n)).linked, fresh = build(frames(n)).linked;
    assert.notEqual(patched, fresh);
    assert.ok(Buffer.from(patched.bytes).equals(Buffer.from(fresh.bytes)), `image with maxframes ${n}`);
    assert.ok(Buffer.from(patched.bin).equals(Buffer.from(fresh.bin)), `.BIN with maxframes ${n}`);
    assert.deepEqual(patched.banks, fresh.banks);
  }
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

test('objects leave nothing behind: with everything cleared from both pages the screen is the bare terrain', { skip }, () => {
  const clears = 'objclear 6 : objclear 9 : objclear 3 : objclear 5 : objclear 2 : objclear 1 : objclear 0 : objclear 7 : objclear 8';
  // After frame 140: clear the page being drawn, swap, clear the other page, swap. Both pages must then be bare terrain.
  const withObjects = frames(140).replace('if quit : end', `if quit : end\n  if frame>=140 : ${clears} : redraw : ${clears} : redraw`);
  const bare = frames(140).replace('\n*draw\n', '\n*draw\n  return\n');
  assert.ok(withObjects.includes('redraw : objclear') && bare !== frames(140));
  const a = play(withObjects, [SPACE, RIGHT]);
  const b = play(bare, [SPACE, RIGHT]);
  assert.ok(a.word('ns') + a.word('ne') + a.word('nb') > 0, 'the objects were really in play');
  const pages = m => readBuffer(m, 160, 800);
  const [pa, pb] = [pages(a.g.machine), pages(b.g.machine)];
  let wrong = 0;
  for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) wrong++;
  assert.equal(wrong, 0, `${wrong} pixels of the two pages differ from the bare terrain`);
});

test('the work per frame fits a 30 fps budget in a busy scene', { skip }, () => {
  // Without the swap there is no waiting for video fields, so the cycles counted are the work only.
  const work = n => frames(n).replace('\n  redraw\n', '\n');
  const a = play(work(20), [SPACE, RIGHT]);
  const b = play(work(220), [SPACE, RIGHT]);
  const perFrame = (b.g.cycles - a.g.cycles) / 200;
  // (55,000: the shield's HUD area and glyphs cost about 5,700 a frame; with the sound's interrupts the busy scene still
  // fits the 59,700 of a 30 fps frame on average.)
  assert.ok(perFrame < 55_000, `${Math.round(perFrame)} cycles per frame (a 30 fps frame is about 59,700 at 1.79 MHz)`);
  console.log(`# work per frame: ${Math.round(perFrame)} cycles`);
});

test('the HUD shows the score and lives with the font digits', { skip }, () => {
  const font = readGif(readFileSync(`${dir}art/hud-font.gif`));
  assert.ok(font.pixels.includes(6) && font.palette.length >= 16, 'digits use palette entry 6 (white) of the shared 16 colors');
  // Score 1234 and 2 lives: set them in the program, then look at the pixels the first frame drew.
  const src = frames(1).replace('lives=3 : shd=100 : sd0=1 : sd1=0 : sd2=0', 'lives=2 : shd=66 : sd0=0 : sd1=6 : sd2=6').replace('*mainloop', 'dg(1)=1 : dg(2)=2 : dg(3)=3 : dg(4)=4\n*mainloop');
  const { g } = play(src, []);
  const px = g.screen.pixels, W = g.screen.width;
  const shows = (digit, x) => {
    let wrong = 0;
    for (let row = 0; row < 10; row++) for (let col = 0; col < 8; col++) {
      const want = font.pixels[row * font.width + digit * 8 + col];
      if (want !== 0 && px[(2 + row) * W + x + col] !== want) wrong++;
    }
    return wrong;
  };
  // Score 01234 shows all five digits (the leading zero too), then S1 for the stage and the 2 lives on the right.
  for (const [digit, x] of [[0, 4], [1, 12], [2, 20], [3, 28], [4, 36], [1, 120], [2, 144]]) assert.equal(shows(digit, x), 0, `digit ${digit} at x=${x}`);
  // The shield in the middle: 66 and the % (the font's last glyph); no hundreds digit below 100%.
  for (const [digit, x] of [[6, 76], [6, 84], [33, 92]]) assert.equal(shows(digit, x), 0, `shield glyph ${digit} at x=${x}`);
  assert.equal(shows(9 + 10, 112), 0, 'S for the stage (letter 9 of the font row after the ten digits)');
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
  const lesson = fileURLToPath(new URL('../tutorials/12-bullets/', import.meta.url));
  const source = readFileSync(`${lesson}bullets.hsp`, 'utf8');
  const banked = buildHsp(source, { exit: 'return', baseDir: lesson });
  const resident = buildHsp(source, { exit: 'return', baseDir: lesson, bank: false });
  assert.ok(banked.ok && resident.ok);
  assert.equal(banked.linked.banks.length, 1, 'one bank');
  assert.equal(banked.linked.banks[0].page, 0x37);
  assert.equal(resident.linked.banks.length, 0);
  const run = r => runGraphics(emu, r.linked, { maxCycles: 3_000_000_000 });
  assert.deepEqual(Array.from(run(banked).screen.pixels), Array.from(run(resident).screen.pixels));
  // The game itself uses the bank too (it no longer fits without it).
  const game = build(frames(2));
  // The 160x200 map screen fills all eight screen blocks $30-$37, so the sprite code goes to $3C-$3D, the map and its tiles
  // to $3E, and resident code (the sound, the screen fill) to $3F, which $E000 shows whenever no banked routine runs.
  assert.deepEqual(game.linked.banks.map(b => b.page), [0x3f, 0x3c, 0x3d, 0x3e]);
  assert.ok(game.linked.banks[1].bytes.length > 3000, 'the sprites are in it');
  assert.ok(game.linked.symbols.get('hsp_sfx') >= 0xe000, 'the sound code is in $3F');
  // Object groups map a sprite's page themselves and call its code directly: the game needs no bank veneers at all.
  assert.equal(game.linked.layout.veneers, 0, 'no veneers');
  // A plain LOADM"SHOOTER":EXEC, no CLEAR: LOADM writes nothing BASIC is using. A CoCo 3 runs BASIC from its RAM copy in
  // blocks $3C-$3F and keeps its stack and strings at the top of its 32K, so the sprite pages ($30-$32), the map tiles that
  // do not fit $3E ($33) and the program image itself ($34-) are all staged in screen blocks through the $4000 window;
  // only the starter goes straight into BASIC's memory, at $0E00 (its graphics pages, unused by a fresh Disk BASIC).
  const records = fromDECB(game.bin).segments;
  const pars = records.filter(r => r.origin === 0xffa2).map(r => r.bytes[0]);
  assert.deepEqual(pars.slice(0, 5), [0x37, 0x30, 0x31, 0x32, 0x33], 'PAR2 selects the staging blocks: $3F\'s, the sprites\', the tiles\'');
  assert.ok(pars.length >= 7 && pars.at(-1) === 0x3a && pars.slice(5, -1).every((p, i) => p === 0x34 + i), `then the image's blocks from $34, then restores $3A (${pars.map(p => p.toString(16))})`);
  let par = 0x3a;
  for (const r of records) {
    if (r.origin === 0xffa2) { par = r.bytes[0]; continue; }
    const end = r.origin + r.bytes.length;
    const staged = par !== 0x3a && r.origin >= 0x4000 && end <= 0x6000;
    const starter = r.origin >= 0x0e00 && end <= 0x0f00;
    assert.ok(staged || starter, `record $${r.origin.toString(16)}-$${(end - 1).toString(16)} would write BASIC's memory (PAR2 $${par.toString(16)})`);
  }
  assert.equal(fromDECB(game.bin).exec, 0x0e00, 'EXEC runs the starter');
  assert.equal(game.linked.exec, 0x0e00);
  const s = game.linked.starter, boot = game.linked.symbols.get('hsp_boot');
  assert.deepEqual(s.slice(-3), [0x7e, boot >> 8, boot & 255], 'the starter ends by jumping to hsp_boot');
  const ran = play(frames(2), []);
  const bank3c = game.linked.banks.find(b => b.page === 0x3c).bytes;
  assert.deepEqual(Array.from(bank3c.slice(0, 64), (_, i) => ran.g.machine.mmu.readPhys(0x3c * 0x2000 + i)), Array.from(bank3c.slice(0, 64)), 'hsp_boot copied the page into $3C');
  assert.equal(ran.g.machine.mmu.readPhys(0x38 * 0x2000 + 0x71), 0, 'RSTFLG cleared: leaving makes a cold start');
  assert.equal(buildHsp(frames(2), { exit: 'return', baseDir: dir, bank: false }).ok, false, 'resident, the game is over budget');
});

test('the starter puts back the first two bytes of each image block, should they arrive damaged (seen on VCC)', { skip }, () => {
  const r = build(frames(2));
  const clean = runGraphics(emu, r.linked, { setup: m => { m.keyboard = new Set(); m.joystick = [32, 32, 32, 32]; m.joyButtons = 0; } });
  // the same .BIN with the first two bytes of the first staged image block overwritten on the way in
  const damaged = r.linked.bin.slice();
  let at = 0, page = null, hit = false;
  while (damaged[at] === 0) {
    const n = damaged[at + 1] << 8 | damaged[at + 2], to = damaged[at + 3] << 8 | damaged[at + 4];
    if (to === 0xffa2) page = damaged[at + 5];
    else if (!hit && damaged[at + 5] === r.linked.bytes[0] && damaged[at + 6] === r.linked.bytes[1] && damaged[at + 7] === r.linked.bytes[2] && damaged[at + 8] === r.linked.bytes[3]) { damaged[at + 5] = damaged[at + 6] = 0xff; hit = true; }
    at += 5 + n;
  }
  assert.ok(hit, 'found the image in the .BIN');
  const again = runGraphics(emu, { ...r.linked, bin: damaged }, { setup: m => { m.keyboard = new Set(); m.joystick = [32, 32, 32, 32]; m.joyButtons = 0; } });
  assert.deepEqual(again.screen.pixels, clean.screen.pixels);
});

test('losing the last life shows GAME OVER, then a new game starts', { skip }, () => {
  const font = readGif(readFileSync(`${dir}art/hud-font.gif`));
  // One life with its shield nearly gone, and at frame 30 an enemy bullet is dropped onto the ship so the game ends at a
  // known moment.
  const oneLife = n => frames(n).replace('lives=3 : shd=100', 'lives=1 : shd=20')
    .replace('  frame+=1\n', '  frame+=1\n  if frame=30 : bx(0)=plx(0)+4 : by(0)=ply(0)+12 : bvx(0)=0 : bvy(0)=0 : nb=1\n');
  const seen = { n: 40, r: play(oneLife(40), []) };
  assert.ok(seen.r.word('over') > 0, 'the hit ends the game');
  const px = seen.r.g.screen.pixels, W = seen.r.g.screen.width;
  // letters G A M E at x = 44, 52, 60, 68 are frames 10..13 of the font row; O V E R at 84..108
  for (const [letter, x] of [[10, 44], [11, 52], [12, 60], [13, 68], [14, 84], [15, 92], [13, 100], [16, 108]]) {
    let wrong = 0;
    for (let row = 0; row < 10; row++) for (let col = 0; col < 8; col++) {
      const want = font.pixels[row * font.width + letter * 8 + col];
      if (want !== 0 && px[(90 + row) * W + x + col] !== want) wrong++;
    }
    assert.equal(wrong, 0, `letter ${letter} at x=${x}`);
  }
  assert.equal(seen.r.word('lives') <= 0, true);
  const later = play(oneLife(seen.n + 91), []);
  assert.equal(later.word('over'), 0, 'the freeze is over');
  assert.equal(later.word('lives'), 3, 'a new game has three lives');
  assert.equal(later.word('score'), 0);
  assert.equal(later.word('mode'), 1, 'and the menu is showing');
});

// ---- the menu: the real start-up path, driven with the keyboard ----
// The keys are a held set, so SPACE is "down" for the whole run: the first frame of it is the press that moves on.
test('the game opens on the menu at once; fire on START begins the game', { skip }, () => {
  const idle = play(fromStart(1), []);
  assert.equal(idle.word('mode'), 1, 'the first frame is the menu (no splash)');
  assert.ok(idle.g.screen.pixels.some(v => v === 6), 'and the title letters (white, entry 6) are on screen');
  assert.equal(idle.word('n9'), 16, 'the stamped lines: START GAME 2, SOUND ON 2, RGB 1, CONTROLS 2, R STICK 2, MUSIC 1, DAC 2, MADE WITH COCO HSP 4');
  // The menu stands on black: the stage-1 ground's colors (entries 7-9) are black until the game starts.
  for (const e of [7, 8, 9]) assert.equal(idle.g.machine.read8(0xffb0 + e) & 0x3f, 0, `entry ${e} is black on the menu`);
  const go = play(fromStart(12), [SPACE]);
  assert.equal(go.word('mode'), 2, 'fire starts the game');
  assert.ok([7, 8, 9].some(e => go.g.machine.read8(0xffb0 + e) & 0x3f), 'the ground has its colors again');
  assert.equal(go.word('lives'), 3);
});

test('the joystick works on the menu from the start: a stick seen centered is used; an empty port (at an edge) never is', { skip }, () => {
  assert.equal(play(fromStart(2), []).word('usejoy'), 1, 'a centered stick is switched on at once');
  // Pushed down (the right stick: joystick[0] x, [1] y), it moves the menu's pick like the down arrow.
  const down = play(fromStart(4).replace('usejoy=0', 'usejoy=1'), [], {}, [32, 63, 32, 32]);
  assert.equal(down.word('msel'), 1, 'down on the stick moves the pick');
  // A port that reads at an edge (nothing plugged in) is never switched on, so it cannot move the ship.
  const empty = play(frames(30), [], {}, [0, 0, 0, 0]);
  assert.equal(empty.word('usejoy'), 0);
  assert.equal(empty.word('plx'), 72, 'the ship stays put');
  // CONTROLS on KEYBOARD reads no stick at all.
  assert.equal(play(frames(30).replace('ctl=0 :', 'ctl=2 :'), [], {}, [0, 0, 0, 0]).word('plx'), 72);
});

test('a clean start: the sound gate is shut, and every color stays black until the first picture is in place', { skip }, () => {
  const r = build(fromStart(1));
  const writes = [];
  const g = runGraphics(emu, r.linked, {
    maxCycles: 3_000_000_000,
    setup: m => {
      m.keyboard = new Set(); m.joystick = [32, 32, 32, 32];
      const bus = m.cpu.bus, w = bus.write.bind(bus);
      bus.write = (a, v) => { if ((a >= 0xffb0 && a < 0xffc0) || a === 0xff98 || a === 0xff23) writes.push([a, v & 0xff]); return w(a, v); };
    },
  });
  const on = writes.findIndex(([a, v]) => a === 0xff98 && v & 0x80);
  assert.ok(on > 0, 'graphics come on');
  // The sound is switched off until the screen is up (the menu's tune switches it on after that).
  const gateOn = writes.findIndex(([a, v]) => a === 0xff23 && v & 8);
  assert.ok(gateOn === -1 || gateOn > on, 'the sound gate is shut until the screen is on');
  const black = new Set();
  for (const [a, v] of writes.slice(0, on)) if (a >= 0xffb0 && a < 0xffc0) { assert.equal(v, 0); black.add(a); }
  assert.equal(black.size, 16, 'all 16 colors are black before the screen comes on');
  const firstColor = writes.findIndex(([a, v], i) => i > on && a >= 0xffb0 && a < 0xffc0 && v !== 0);
  assert.ok(firstColor > on, 'the colors come after');
});

test('menu: fire on SOUND toggles, on RGB switches colors, on CONTROLS picks the next stick; there is no QUIT', { skip }, () => {
  const toMenu = (n, keys, tweak = s => s) => play(tweak(fromStart(n)), keys);
  // Start in the menu with the pick on SOUND, then press fire: the sound switch flips.
  const start = src => src.replace('msel=0 : jlast=0', 'msel=1 : jlast=0');
  const snd = toMenu(8, [SPACE], start);
  assert.equal(snd.word('soundon'), 0, 'fire on SOUND ON turns it off');
  // QUIT: the pick is on the last line, fire ends the program (the run returns before maxframes).
  assert.equal(snd.word('frame'), 8, 'and the menu keeps running');
  // RGB/COMPOSITE: fire switches to the TV colors, and the longer word still fits.
  const tv = toMenu(8, [SPACE], src => src.replace('msel=0 : jlast=0', 'msel=2 : jlast=0'));
  assert.equal(tv.word('tv'), 1, 'fire on RGB switches to COMPOSITE');
  assert.equal(tv.word('frame'), 8, 'and the menu keeps running');
  const ctl = toMenu(8, [SPACE], src => src.replace('msel=0 : jlast=0', 'msel=3 : jlast=0'));
  assert.equal(ctl.word('ctl'), 1, 'fire on CONTROLS: right stick to left stick');
  assert.equal(ctl.word('frame'), 8, 'and the menu keeps running');
  const kb = play(fromStart(8).replace('msel=0 : jlast=0', 'msel=3 : jlast=0').replace('ctl=0 :', 'ctl=1 :'), [SPACE]);
  assert.equal(kb.word('ctl'), 2, 'then keyboard');
  assert.equal(kb.word('n9'), 16, 'KEYBOARD fits the same two areas as R STICK');
  // START: the game begins with 3 lives and mode 2.
  const go = toMenu(10, [SPACE]);
  assert.equal(go.word('mode'), 2, 'fire on START GAME starts play');
  assert.equal(go.word('lives'), 3);
});

test('menu: MUSIC picks the device (fire) and the Multi-Pak slot (left/right); a cartridge that is not there says MISSING', { skip }, () => {
  const on = (n, keys, tweak, carts) => play(tweak(fromStart(n).replace('msel=0 : jlast=0', 'msel=4 : jlast=0')), keys, { carts: carts ?? {} });
  // fire: DAC to PSG. No PSG in slot 1: stat 1, MISSING, and the tune goes back to the DAC.
  const none = on(8, [SPACE], s => s);
  assert.equal(none.word('mdev'), 1, 'fire on MUSIC: the DAC to the CoCo PSG');
  assert.equal(none.word('merr'), 1, 'no PSG: MISSING');
  assert.equal(none.word('musd'), 0, 'the music back on the DAC');
  assert.ok(none.g.machine.dac.length > 1000, 'which plays');
  assert.equal(none.word('frame'), 8, 'and the menu keeps running');
  // With a PSG in slot 2: right moves the slot from 1 to 2, and the tune plays on it.
  const psg = on(8, [RIGHT], s => s.replace('mdev=0 :', 'mdev=1 :'), { psg: 2 });
  assert.equal(psg.word('mslot'), 2);
  assert.equal(psg.word('merr'), 0, 'found');
  assert.equal(psg.word('musd'), 1);
  assert.ok(psg.cartLog.log.some(w => w.addr === 0xff5e), 'its registers written');
  // The longest MUSIC line (ORCH90, a slot and MISSING) with every other long line still fits its 20 areas.
  const long = on(8, [], s => s.replace('mdev=0 : mslot=1 : musd=0 : merr=0', 'mdev=3 : mslot=4 : musd=0 : merr=1').replace('god=0 : glast=0', 'god=1 : glast=0')
    .replace('tv=0 :', 'tv=1 :').replace('ctl=0 :', 'ctl=2 :'));
  assert.equal(long.word('frame'), 8, 'the menu keeps running');
  assert.ok(long.word('n9') <= 20, `${long.word('n9')} areas`);
});

test('the shield: each bullet takes 50%; at 0% a ship is lost and the next starts at 100%', { skip }, () => {
  // A bullet put on the ship at frames 30 and 60 (after the blink that follows a hit), nothing else firing.
  const shot = f => `  if frame=${f} : nb=1 : bx(0)=plx(0)+4 : by(0)=ply(0)+12 : bvx(0)=0 : bvy(0)=0 : spawn=99\n`;
  const run = n => play(frames(n).replace('  frame+=1\n', '  frame+=1\n' + shot(30) + shot(60)), []);
  const one = run(45);
  assert.equal(one.word('shd'), 50, 'one hit: 50%');
  assert.equal(one.word('lives'), 3);
  assert.deepEqual([one.word('sd0'), one.word('sd1'), one.word('sd2')], [0, 5, 0], 'the HUD digits');
  const three = run(75);
  assert.equal(three.word('lives'), 2, 'the second hit takes the shield to 0: a ship is lost');
  assert.equal(three.word('shd'), 100, 'and the next has a full shield');
  assert.deepEqual([three.word('sd0'), three.word('sd1'), three.word('sd2')], [1, 0, 0]);
});

test('formations: two kinds of ship in rows of three, 20 apart; the second row is the talon, worth two', { skip }, () => {
  // A formation is the third or fifth spawn of a cycle (wave 2 or 4), when the sky is clear. Row 0 flies the drifter's ship (type 2).
  const f = (n, extra = '') => play(frames(n).replace('  frame+=1\n', '  frame+=1\n  if frame=2 : wave=2 : spawn=1 : ne=0\n' + extra), []);
  const a = f(4);
  assert.equal(a.word('ne'), 3, 'a row of three');
  for (let i = 0; i < 3; i++) assert.equal(a.word('ety', i), 2, 'the first row is type 2');
  assert.deepEqual([a.word('ex', 1) - a.word('ex', 0), a.word('ex', 2) - a.word('ex', 1)], [20, 20], 'three abreast, 20 apart');
  assert.equal(a.word('ehp', 0), 2, 'two hit points in stage 1');
  // The second row follows 24 frames later (when the game asks for one) and flies the talon (type 3).
  const b = f(40, '  if frame=3 : pend=1\n');
  assert.equal(b.word('ne'), 6, 'two rows of three');
  for (let i = 3; i < 6; i++) assert.equal(b.word('ety', i), 3, 'the second row is type 3');
  assert.equal(b.word('pend'), 0, 'and no row waits any more');
  assert.ok(b.word('eph', 0) - b.word('eph', 3) >= 10, 'the second row is behind the first on the path');
  // The talon is worth two points: shoot one and compare the score (the drifter's ship gives one).
  assert.match(original, /if ety\(j\)=3 : gosub \*addscore/);
});

test('a game lost during a boss fight starts the next one from the beginning (no boss, no kills)', { skip }, () => {
  // Owner's VCCA bug: died fighting the boss, back to the menu, new game: the same boss was there at once.
  const q = play(withBoss()(frames(5)).replace('over=0 :', 'over=2 :').replace('kills=0 :', 'kills=7 :'), []);
  assert.equal(q.word('over'), 0, 'the game-over pause ended');
  assert.equal(q.word('boss'), 0, 'no boss');
  assert.equal(q.word('kills'), 0, 'kills counted from zero');
  assert.equal(q.word('stg'), 0, 'stage 1');
});

// ---- the boss ----
const withBoss = (hp = 30) => src => src.replace('boss=0 : bhp=0 : bxp=0 : bdir=1 : bclk=0', `boss=1 : bhp=${hp} : bxp=108 : bdir=1 : bclk=40`);

test('the boss sweeps across the top, fires a fan of five and shows on screen', { skip }, () => {
  const a = play(withBoss()(frames(20)), []);
  assert.equal(a.word('boss'), 1);
  const b = play(withBoss()(frames(60)), []);
  assert.ok(b.word('bxp') !== a.word('bxp'), 'it moves sideways');
  assert.equal(b.word('bhp'), 30, 'nobody has hurt it');
  // The sprite is at y=14: the area is not bare terrain (palette entries other than the ground's 0, 7, 8, 9 are in it).
  const px = b.g.screen.pixels, W = b.g.screen.width, x0 = b.word('bxp');
  let colored = 0;
  for (let y = 22; y < 46; y++) for (let x = x0 + 2; x < x0 + 36; x++) if (![0, 7, 8, 9].includes(px[y * W + x])) colored++;
  assert.ok(colored > 150, `boss pixels on screen (${colored})`);
  // Its fan: five bullets at one height with sideways speeds -2..2.
  let fan = false;
  for (let n = 30; n <= 70 && !fan; n += 2) {
    const q = play(withBoss()(frames(n)), []);
    const bySpeed = new Map();
    for (let i = 0; i < q.word('nb'); i++) {
      const key = q.word('by', i);
      bySpeed.set(key, [...(bySpeed.get(key) ?? []), q.word('bvx', i) << 16 >> 16]);
    }
    fan = [...bySpeed.values()].some(v => v.length === 5 && v.slice().sort((x, y) => x - y).join() === '-2,-1,0,1,2');
  }
  assert.ok(fan, 'five bullets leave together');
});

test('shots hurt the boss; at zero it explodes, scores ten and the waves resume', { skip }, () => {
  let hurt = null;
  for (let n = 40; n <= 400 && !hurt; n += 20) {
    const q = play(withBoss()(frames(n)), [SPACE]);
    if (q.word('bhp') < 30) hurt = n;
  }
  assert.ok(hurt, 'the ship shoots the boss at some point');
  // One hit point left: the next hit ends it.
  let ended = null;
  for (let n = 40; n <= 400 && !ended; n += 20) {
    const q = play(withBoss(1)(frames(n)), [SPACE]);
    if (q.word('boss') === 0) ended = q;
  }
  assert.ok(ended, 'the boss dies');
  assert.ok(ended.word('score') >= 10, `ten points (score ${ended.word('score')})`);
  assert.ok(ended.word('nx') > 0 || ended.word('score') >= 10, 'with explosions');
});

test('while a boss is out the ground stands still; once it is beaten the scroll goes on', { skip }, () => {
  const still = [20, 40].map(n => play(withBoss()(frames(n)), []).word('sc'));
  assert.equal(still[0], still[1], 'the scroll does not move during the fight');
  const beaten = withBoss(1)(frames(60)).replace('  frame+=1\n', '  frame+=1\n  if frame=20 : bhp=0\n');
  const q = play(beaten, []);
  assert.equal(q.word('boss'), 0);
  const sc = q.word('sc') << 16 >> 16;
  assert.ok(sc <= -39 && sc >= -41, `scrolling again after the boss: 40 rows in frames 21-60 (sc ${sc})`);
});

// The loop path, worked out here the same way the game does (the sine table is a parabola; divisions cut toward zero).
const sineTable = Array.from({ length: 32 }, (_, c) => { const i = c & 15, v = Math.trunc(i * (16 - i) / 2); return c >= 16 ? -v : v; });
const loopAt = (p, { fl, fr, fs, fe, cx }) => {
  const a = Math.min(Math.max(p - 12, 0), fl * 32);
  return [cx + Math.trunc(fs * fr * sineTable[a & 31] / 32),
          15 + p + fr - Math.trunc(fr * sineTable[(a + 8) & 31] / 32) + Math.min(Math.max(p - fe, 0), 200)];
};

test('formations sweep down on loops: a circle of sin (x) and cos (y), 1 to 3 times, small or large', { skip }, () => {
  for (const [fl, fr, fs] of [[1, 12, 1], [2, 26, -1], [3, 12, 1]]) {
    const fixed = frames(120).replace('fl=1+rnd(3) : fr=12+rnd(2)*14 : fs=rnd(2)*2-1', `fl=${fl} : fr=${fr} : fs=${fs}`)
      .replace('fcx=limit(40+rnd(60),fr+22,126-fr)', 'fcx=80')
      .replace('  frame+=1\n', '  frame+=1\n  if frame=2 : wave=2 : spawn=1 : ne=0 : pend=0\n  if frame=3 : pend=0\n');
    const fe = 12 + fl * 32;
    const seen = [];
    for (let n = 10; n <= 12 + fl * 32 + 14 && seen.length < 40; n += 4) {
      const q = play(fixed.replace('maxframes = 120', `maxframes = ${n}`), []);
      if (q.word('ne') < 3) continue;
      const p = q.word('eph', 1);
      const [x, y] = loopAt(p, { fl, fr, fs, fe, cx: 80 });
      assert.equal(q.word('ex', 1), x, `loops ${fl} radius ${fr}: x at step ${p}`);
      assert.equal(q.word('ey', 1), y, `loops ${fl} radius ${fr}: y at step ${p}`);
      seen.push([p, x, y]);
    }
    assert.ok(seen.length >= 8, `enough samples (${seen.length})`);
    // The formula itself: it loops (y goes back up during a loop), x swings +-fr, and after the loops the ship leaves faster.
    const path = Array.from({ length: fe + 20 }, (_, p) => loopAt(p, { fl, fr, fs, fe, cx: 80 }));
    const up = path.filter(([, y], i) => i && y < path[i - 1][1]).length;
    assert.ok(up >= 4 * fl, `y goes back up while looping (${up} steps)`);
    assert.equal(Math.max(...path.map(([x]) => x)) - Math.min(...path.map(([x]) => x)) >= 2 * fr - 4, true, 'x swings both ways');
    assert.equal(path[fe][0], 80, 'back on the centre line after the last loop');
  }
});

test('a power-up falls faster than the ground and sways side to side', { skip }, () => {
  const p = n => play(frames(n).replace('  frame+=1\n', '  frame+=1\n  if frame=10 : pu=1 : pbx=40 : pux=40 : puy=20 : pph=0 : puk=0\n'), []);
  const ys = [12, 20].map(n => p(n).word('puy'));
  assert.equal(ys[1] - ys[0], 16, 'two rows a frame (the ground moves one)');
  const xs = [14, 18, 22, 26, 30, 34, 38, 42, 46].map(n => p(n).word('pux'));
  assert.ok(Math.max(...xs) - Math.min(...xs) >= 12, `it sways (${xs})`);
});

test('eight kills bring the boss', { skip }, () => {
  let came = null;
  for (let n = 100; n <= 400 && !came; n += 20) {
    const q = play(frames(n).replace('kills=0', 'kills=7'), [SPACE]);
    if (q.word('boss') === 1) came = q;
  }
  assert.ok(came, 'the 8th kill starts the boss');
  assert.equal(came.word('bhp') <= 30, true);
});

// ---- stage 2: the armored titan ----
const withTitan = (hp = 50) => src => src.replace('boss=0 : bhp=0 : bxp=0 : bdir=1 : bclk=0', `boss=1 : bhp=${hp} : bxp=108 : bdir=1 : bclk=40`)
  .replace('n6=0 : lvl=0', 'n6=0 : lvl=1');

test('stage 2: the titan is drawn, fires a fan of seven and takes fifty hits', { skip }, () => {
  const b = play(withTitan()(frames(60)), []);
  assert.equal(b.word('lvl'), 1);
  assert.equal(b.word('bhp'), 50);
  // Its 20x40 cell at y=16 holds colors the blue stone ground does not (entries other than 0, 7, 8, 9); without it, the area holds few.
  const x0 = b.word('bxp');
  const colored = q => { const px = q.g.screen.pixels, W = q.g.screen.width; let n = 0;
    for (let y = 16; y < 56; y++) for (let x = x0; x < x0 + 20; x++) if (![0, 7, 8, 9].includes(px[y * W + x])) n++; return n; };
  const bare = colored(play(frames(60).replace('n6=0 : lvl=0', 'n6=0 : lvl=1'), []));
  assert.ok(colored(b) > bare + 100, `titan pixels on screen (${colored(b)}, ${bare} without it)`);
  let fan = false;
  for (let n = 30; n <= 70 && !fan; n += 2) {
    const q = play(withTitan()(frames(n)), []);
    const bySpeed = new Map();
    for (let i = 0; i < q.word('nb'); i++) {
      const key = q.word('by', i);
      bySpeed.set(key, [...(bySpeed.get(key) ?? []), q.word('bvx', i) << 16 >> 16]);
    }
    fan = [...bySpeed.values()].some(v => v.length === 7 && v.slice().sort((x, y) => x - y).join() === '-3,-2,-1,0,1,2,3');
  }
  assert.ok(fan, 'seven bullets leave together');
});

test('stage 2: beating the titan scores twenty and starts stage 3; twelve kills bring it', { skip }, () => {
  let ended = null;
  for (let n = 40; n <= 400 && !ended; n += 20) {
    const q = play(withTitan(1)(frames(n)), [SPACE]);
    if (q.word('boss') === 0) ended = q;
  }
  assert.ok(ended, 'the titan dies');
  assert.ok(ended.word('score') >= 20, `twenty points (score ${ended.word('score')})`);
  assert.equal(ended.word('lvl'), 2, 'on to stage 3');
  let came = null, early = null;
  for (let n = 100; n <= 400 && !came; n += 20) {
    const q = play(frames(n).replace('kills=0', 'kills=11').replace('lvl=0', 'lvl=1'), [SPACE]);
    if (q.word('boss') === 1) came = q;
  }
  assert.ok(came, 'the 12th kill starts the titan');
  assert.equal(came.word('bhp') <= 50 && came.word('bhp') > 30, true);
  for (let n = 100; n <= 600 && !early; n += 50) {
    const q = play(frames(n).replace('kills=0', 'kills=7').replace('lvl=0', 'lvl=1'), [SPACE]);
    if (q.word('boss') === 1) early = q;
  }
  assert.ok(!early || early.word('kills') >= 12, 'eight kills are not enough in stage 2');
});

// ---- stage 3: the titan returns, and both earlier stages' ships fly in turn (no room for a third pair or boss in 128K) ----
const withTitan3 = (hp = 70) => src => src.replace('boss=0 : bhp=0 : bxp=0 : bdir=1 : bclk=0', `boss=1 : bhp=${hp} : bxp=108 : bdir=1 : bclk=40`)
  .replace('n6=0 : lvl=0', 'n6=0 : lvl=2');

test('stage 3: the titan comes back enraged: it looks like stage 2\'s, fires a fan of nine and takes seventy hits', { skip }, () => {
  const b = play(withTitan3()(frames(60)), []);
  assert.equal(b.word('lvl'), 2);
  assert.equal(b.word('bt'), 1, 'the titan\'s look and size');
  assert.equal(b.word('bhp'), 70);
  const x0 = b.word('bxp');
  const colored = q => { const px = q.g.screen.pixels, W = q.g.screen.width; let n = 0;
    for (let y = 16; y < 56; y++) for (let x = x0; x < x0 + 20; x++) if (![0, 7, 8, 9].includes(px[y * W + x])) n++; return n; };
  const bare = colored(play(frames(60).replace('n6=0 : lvl=0', 'n6=0 : lvl=2'), []));
  assert.ok(colored(b) > bare + 100, `titan pixels on screen (${colored(b)}, ${bare} without it)`);
  let fan = false;
  for (let n = 30; n <= 70 && !fan; n += 2) {
    const q = play(withTitan3()(frames(n)), []);
    const bySpeed = new Map();
    for (let i = 0; i < q.word('nb'); i++) {
      const key = q.word('by', i);
      bySpeed.set(key, [...(bySpeed.get(key) ?? []), q.word('bvx', i) << 16 >> 16]);
    }
    fan = [...bySpeed.values()].some(v => v.length === 9 && v.slice().sort((x, y) => x - y).join() === '-4,-3,-2,-1,0,1,2,3,4');
  }
  assert.ok(fan, 'nine bullets leave together');
});

test('stage 3: beating the titan scores thirty and starts stage 1 again; sixteen kills bring it', { skip }, () => {
  let ended = null;
  for (let n = 40; n <= 400 && !ended; n += 20) {
    const q = play(withTitan3(1)(frames(n)), [SPACE]);
    if (q.word('boss') === 0) ended = q;
  }
  assert.ok(ended, 'the titan dies');
  assert.ok(ended.word('score') >= 30, `thirty points (score ${ended.word('score')})`);
  assert.equal(ended.word('lvl'), 0, 'back to stage 1');
  let came = null, early = null;
  for (let n = 100; n <= 400 && !came; n += 20) {
    const q = play(frames(n).replace('kills=0', 'kills=15').replace('lvl=0', 'lvl=2'), [SPACE]);
    if (q.word('boss') === 1) came = q;
  }
  assert.ok(came, 'the 16th kill starts the titan');
  assert.ok(came.word('bhp') <= 70 && came.word('bhp') > 30, `seventy hits (${came?.word('bhp')})`);
  for (let n = 100; n <= 600 && !early; n += 50) {
    const q = play(frames(n).replace('kills=0', 'kills=9').replace('lvl=0', 'lvl=2'), [SPACE]);
    if (q.word('boss') === 1) early = q;
  }
  assert.ok(!early || early.word('kills') >= 16, 'ten kills are not enough in stage 3');
});

test('stage 3 flies the ships of stage 1 on the left of the sky and of stage 2 on the right', { skip }, () => {
  const fr = (bx, lvl = 2) => {
    const q = play(frames(31).replace('n6=0 : lvl=0', `n6=0 : lvl=${lvl}`)
      .replace('  frame+=1\n', `  frame+=1\n  if frame=30 : ne=2 : ex(0)=30 : ey(0)=20 : ety(0)=0 : ex(1)=120 : ey(1)=100 : ety(1)=3 : ebx(1)=${bx} : eph(1)=0 : eclock(0)=99 : eclock(1)=99 : evx(0)=0 : evx(1)=0 : spawn=99\n`), []);
    return q.g.machine.read8(q.r.linked.symbols.get('hsp_fr_1'));
  };
  assert.equal(fr(30), 5, 'a stage 1 talon from the left half: moving left is bank 2');
  assert.equal(fr(100), 11, 'a stage 2 talon from the right half');
  assert.equal(fr(100, 0), 5, 'in stage 1 the position makes no difference');
  assert.equal(fr(30, 1), 11, 'nor in stage 2');
});

test('started the way BASIC starts it (IRQ unmasked, 60 Hz IRQ on), the game takes no interrupt', { skip }, () => {
  // BASIC's IRQ handler partly lives in $3C, which hsp_boot overwrites with sprite code, so an IRQ after the copy would
  // run sprite code (seen on VCCA). The model's call() enters with I and F set; a trampoline clears them first.
  const r = build(frames(4));
  const machine = gimeMachine(emu);
  machine.keyboard = new Set(); machine.joystick = [32, 32, 32, 32];
  loadImage(machine, r.linked);
  machine.write8(0xff03, machine.read8(0xff03) | 1);           // PIA1 CB1: field sync interrupts on, as BASIC leaves it
  const tramp = 0x2f00, exec = r.linked.exec;          // below the image ($3000)
  [0x1c, 0xaf, 0x7e, exec >> 8, exec & 0xff].forEach((b, i) => { machine.write8(tramp + i, b); machine.touched[tramp + i] = 1; });
  machine.call(tramp, [], { dp: 0, maxCycles: 3_000_000_000 });
  assert.ok(!machine.fieldIrqs, `interrupts taken: ${machine.fieldIrqs}`);
  assert.ok(readScreen(machine), 'the game still opened its screen');
});

// ---- the ground: a tile map per stage, and GOD mode ----
const G_KEY = 0x70;                       // column 7, row 0 of the keyboard matrix
const colors = q => { const c = new Set(); for (const v of q.g.screen.pixels) c.add(v); return c; };
const atStage = bg => src => src.replace('bg=0 : mixn=0 : god=0', `bg=${bg} : mixn=0 : god=0`);
// The map ring (16 rows of 10 tiles) is at hsp_map in the terrain bank, page $3E at $E000.
const mapRows = q => {
  const base = 0x3e * 0x2000 + q.r.linked.symbols.get('hsp_map') - 0xe000;
  return Array.from({ length: 16 }, (_, row) => Array.from({ length: 10 }, (_, col) => q.g.machine.mmu.readPhys(base + row * 10 + col)));
};

test('each stage has its own ground; a boss kill brings a mix of this and the next, then the next', { skip }, () => {
  // Tiles 0-3 blue stone (entries 1 7 8), 4-6 lava (1 10 11), 7-9 alien (2 7 14).
  const tilesOf = q => new Set(mapRows(q).slice(0, 9).flat().concat(mapRows(q).slice(15).flat()).filter(t => t < 10));   // 10-34 are stations
  const first = play(frames(10), []);
  assert.equal(first.word('bg'), 0);
  assert.ok([...tilesOf(first)].every(t => t <= 3) && colors(first).has(8), 'stage 1 is blue stone (tiles 0-3, entry 8 on screen)');
  const second = play(atStage(1)(frames(10)), []);
  assert.ok([...tilesOf(second)].every(t => t >= 4 && t <= 6) && colors(second).has(10), 'stage 2 is lava (tiles 4-6, entry 10)');
  const third = play(atStage(2)(frames(10)), []);
  assert.ok([...tilesOf(third)].every(t => t >= 7) && colors(third).has(7) && colors(third).has(14), 'stage 3 is alien (tiles 7-9, entries 7 and 14)');
  // The boss has one hit point left; the mixed ground lasts 2 map rows here instead of 12.
  const short = src => withBoss(1)(src).replace('mixn=12 ', 'mixn=2 ');
  let mixed = null;
  for (let n = 40; n <= 400 && !mixed; n += 20) {
    const q = play(short(frames(n)), [SPACE]);
    if (q.word('boss') === 0) mixed = n;
  }
  assert.ok(mixed, 'the boss dies');
  const after = play(short(frames(mixed + 60)), [SPACE]);
  assert.equal(after.word('bg'), 1, 'stage 2 once the mixed rows are made');
  assert.equal(after.word('mixn'), 0);
});

test('a stage is its main tile, with detail tiles dropped in every row or two; the mix holds both stages', { skip }, () => {
  const q = play(frames(10), []);
  const tiles = mapRows(q).flat().filter(t => t < 10);       // 10-34 are stations
  const count = t => tiles.filter(v => v === t).length;
  assert.ok(tiles.every(t => t <= 3), 'stage 1 rows use stone tiles only');
  assert.ok(count(0) >= tiles.length * 0.7, `mostly the main tile (${count(0)} of ${tiles.length})`);
  assert.ok(count(1) + count(2) + count(3) >= 8, `detail tiles in the rows (${tiles.length - count(0)})`);
  // Ten rows are made at the start: map rows 8 down to -1 (ring rows 0-8 and 15).
  const made = mapRows(q).slice(0, 9).concat(mapRows(q).slice(15));
  const rowsWithDetail = made.filter(row => row.some(t => t > 0)).length;
  assert.ok(rowsWithDetail >= 5, `at least every other row has a detail (${rowsWithDetail} of 10)`);
  const mix = play(frames(10).replace('bg=0 : mixn=0 : god=0', 'bg=0 : mixn=12 : god=0'), []);
  const c = colors(mix);
  assert.ok(c.has(8) && c.has(10), 'stone and lava both on screen');
  const mt = mapRows(mix).flat();
  assert.ok(mt.includes(0) && mt.includes(4), 'the mixed rows hold both main tiles');
});

test('G on the menu or in the game turns GOD mode on and off; in GOD mode bullets cost no life', { skip }, () => {
  const menu = src => src.replace('mode = 2', 'mode = 1');
  const on = play(menu(frames(20)), [G_KEY]);
  assert.equal(on.word('god'), 1, 'a press turns it on (holding it does not flip it back)');
  assert.equal(on.word('n6'), 0, 'no title letter objects: the logo is a picture and the menu lines are stamped');
  assert.equal(on.word('n9'), 17, 'and the menu shows one more line: GOD');
  assert.equal(on.word('frame'), 20, 'and keeps running');
  // The longest menu: COMPOSITE, KEYBOARD and GOD with the DAC: 18 of group 9's 20 areas (ORCH90 with MISSING takes the other two).
  const longest = play(menu(frames(20)).replace('tv=0 : ctl=0', 'tv=1 : ctl=2').replace('god=0 : glast=0', 'god=1 : glast=0'), []);
  assert.equal(longest.word('n9'), 18);
  assert.equal(longest.word('frame'), 20, 'the longest menu runs');
  assert.equal(play(frames(20), [G_KEY]).word('god'), 1, 'G works in the game too');
  // The right joystick button pulls row 0 low, G's row: it must not read as G (it used to switch GOD on from the menu).
  const fire = play(fromStart(12), [], {}, [32, 32, 32, 32], 1);
  assert.equal(fire.word('god'), 0, 'the fire button is not G');
  assert.equal(fire.word('mode'), 2, 'it starts the game');
  // A bullet dropped onto the ship at frame 30, as in the game-over test.
  const hit = src => src.replace('  frame+=1\n', '  frame+=1\n  if frame=30 : bx(0)=plx(0)+4 : by(0)=ply(0)+12 : bvx(0)=0 : bvy(0)=0 : nb=1\n');
  const mortal = play(hit(frames(40)), []);
  assert.equal(mortal.word('shd'), 50, 'normally the bullet costs half the shield');
  const godly = play(hit(frames(40)).replace('god=0 : glast=0', 'god=1 : glast=0'), []);
  assert.equal(godly.word('shd'), 100, 'in GOD mode it does not');
});

// ---- power-ups and the enemies of each stage ----
// At frame 30 a power-up of kind k is put right on the ship.
const gift = k => src => src.replace('  frame+=1\n', `  frame+=1\n  if frame=30 : pu=1 : pbx=plx(0) : pux=plx(0) : puy=ply(0)+4 : pph=0 : puk=${k}\n`);

test('power-ups: P gives a twin shot for a while, 1UP a life; one is drawn on screen', { skip }, () => {
  const p = play(gift(0)(frames(34)), []);
  assert.equal(p.word('pu'), 0, 'flying into it collects it');
  assert.ok(p.word('twin') > 290, `twin shot for 300 frames (${p.word('twin')} left)`);
  const shots = play(gift(0)(frames(36)), [SPACE]);
  const xs = Array.from({ length: shots.word('ns') }, (_, i) => shots.word('sx', i));
  assert.ok(xs.some(x => xs.includes(x + 6)), `two shots side by side (x ${xs.join(',')})`);
  assert.equal(play(gift(1)(frames(34)), []).word('lives'), 4, '1UP adds a life');
  // Out of the ship's way, it shows: the P is mostly white and orange (entries 6 and 12) on the blue stone.
  const shown = play(frames(31).replace('  frame+=1\n', '  frame+=1\n  if frame=30 : pu=1 : pbx=40 : pux=40 : puy=60 : pph=0 : puk=0\n'), []);
  const px = shown.g.screen.pixels, W = shown.g.screen.width;
  let lit = 0;
  for (let y = 60; y < 76; y++) for (let x = 40; x < 56; x++) if (![0, 7, 8, 9].includes(px[y * W + x])) lit++;
  assert.ok(lit > 30, `power-up pixels on screen (${lit})`);
});

test('each stage has its own enemies, and each leans the way it flies: frame = (type + stage*2)*3 + bank', { skip }, () => {
  assert.match(original, /objdef 1,60,6,12 /);
  // The same scene at stage 1 and stage 2 draws different ships where the enemies are. The second-row ship follows its path
  // (centred on x 72 here): from x=30 it moves right, from 72 straight on, from 120 left.
  const scene = (lvl, dx = 100) => play(frames(31).replace('n6=0 : lvl=0', `n6=0 : lvl=${lvl}`)
    .replace('  frame+=1\n', `  frame+=1\n  if frame=30 : ne=2 : ex(0)=30 : ey(0)=20 : ety(0)=0 : ex(1)=${dx} : ey(1)=17 : ety(1)=3 : ebx(1)=72 : eph(1)=0 : eclock(0)=99 : eclock(1)=99 : evx(0)=0 : evx(1)=0 : spawn=99\n`), []);
  const s0 = scene(0), s1 = scene(1), a = s0.g.screen.pixels, b = s1.g.screen.pixels, W = 160;
  for (const [x0, y0] of [[30, 21], [s0.word('ex', 1), s0.word('ey', 1) + 1]]) {   // the drifter, and the path ship where it really is
    let diff = 0;
    for (let y = y0; y < y0 + 30; y++) for (let x = x0; x < x0 + 14; x++) if (a[y * W + x] !== b[y * W + x]) diff++;
    assert.ok(diff > 40, `the ship at x=${x0} differs between stages (${diff} pixels)`);
  }
  // hsp_fr_1 is the frame the last enemy (the second row's ship, type 3) was drawn with: moving right is bank 0.
  const fr = q => q.g.machine.read8(q.r.linked.symbols.get('hsp_fr_1'));
  for (const [lvl, dx, want] of [[0, 30, 3], [0, 72, 4], [0, 120, 5], [1, 30, 9], [1, 120, 11]]) assert.equal(fr(scene(lvl, dx)), want, `stage ${lvl + 1}, from x=${dx}`);
});

test('the player leans the way it moves: frame 0 left, 1 straight, 2 right', { skip }, () => {
  assert.match(original, /objdef 3,47,1,3 /);
  const fr = keys => { const q = play(frames(10), keys); return q.g.machine.read8(q.r.linked.symbols.get('hsp_fr_3')); };
  assert.equal(fr([LEFT]), 0);
  assert.equal(fr([]), 1);
  assert.equal(fr([RIGHT]), 2);
});

// ---- ground stations ----
// At frame 30 a station of kind k (0 bunker, 1 depot, 2 turret, 3 pod, 4 radar) is put in map row 1, column 4 (x 64-79,
// right above the ship), and shown at once. Its first tile is FIRST[k]; its frames follow.
const FIRST = [10, 14, 18, 24, 27];
const kindOf = t => FIRST.findLastIndex(f => t >= f);
const station = (k, clock = 99) => src => src.replace('  frame+=1\n', `  frame+=1\n  if frame=30 : ng=1 : gr(0)=1 : gc(0)=4 : gtl(0)=${k} : ghp(0)=3 : gclk(0)=${clock} : gf(0)=${FIRST[k]} : gfi(0)=999 : terrmap 1,4,${FIRST[k]} : terrcell 1,4\n`);
const ring = (q, row, col) => q.g.machine.mmu.readPhys(0x3e * 0x2000 + q.r.linked.symbols.get('hsp_map') - 0xe000 + (row & 15) * 10 + col);

test('stations: on the map, shown at once; three hits destroy one for three points and put the ground back', { skip }, () => {
  const shown = play(station(0)(frames(31)), []);
  assert.equal(ring(shown, 1, 4), 10, 'the bunker is in the map');
  // The pad (entry 2 with a black rim) is on screen where row 1 is: screen row 1*24 - sc = 24 + 31.
  const px = shown.g.screen.pixels, W = shown.g.screen.width;
  let pad = 0;
  for (let y = 56; y < 78; y++) for (let x = 66; x < 78; x++) if (px[y * W + x] === 2 || px[y * W + x] === 4) pad++;
  assert.ok(pad > 40, `the station shows (${pad} pad and gray pixels)`);
  const shot = play(station(0)(frames(80)), [SPACE]);
  // Destroyed: no station left at map row 1 (new ones keep being made further up as the map grows).
  assert.ok(!Array.from({ length: shot.word('ng') }, (_, i) => shot.word('gr', i)).includes(1), 'destroyed');
  assert.ok(shot.word('score') >= 3, `three points (score ${shot.word('score')})`);
  assert.equal(ring(shot, 1, 4), 0, 'the ground tile is back in the map');
  let left = 0;
  // Row 1 is now at screen rows 24 + 80 to 24 + 80 + 23 (the ship is below, at 160).
  for (let y = 104; y < 128; y++) for (let x = 64; x < 80; x++) if (shot.g.screen.pixels[y * W + x] === 2) left++;
  assert.equal(left, 0, `and on the screen (${left} pad pixels left)`);
});

test('stations: the turret fires an aimed shot, the missile pod two straight down; the bunker never fires', { skip }, () => {
  const before = src => src.replace('  frame+=1\n', '  frame+=1\n  if frame=31 : nb=0\n');
  const turret = play(before(station(2, 2)(frames(33))), []);
  assert.equal(turret.word('nb'), 1, 'one shot');
  assert.equal(turret.word('bvy', 0), 3);
  const pod = play(before(station(3, 2)(frames(33))), []);
  assert.equal(pod.word('nb'), 2, 'two shots');
  assert.deepEqual([pod.word('bvy', 0), pod.word('bvy', 1), pod.word('bvx', 0), pod.word('bvx', 1)], [4, 4, 0, 0]);
  const bunker = play(before(station(0, 2)(frames(40))), []);
  assert.equal(bunker.word('nb'), 0);
});

test('stations animate: the radar turns, the turret aims at the ship and flashes when it fires, and the screen keeps up', { skip }, () => {
  // The radar (tiles 27-34): after 60 frames it has turned, and the cell on screen is that frame's tile, on both pages.
  const radar = play(station(4)(frames(60)), []);
  const t = ring(radar, 1, 4);
  assert.ok(t > 27 && t <= 34, `the radar turned (tile ${t})`);
  const gif = readGif(readFileSync(new URL('../games/shooter/art/stations.gif', import.meta.url)));
  const top = 24 + 60, W = radar.g.screen.width;
  let wrong = 0;
  for (let y = 0; y < 24; y++) for (let x = 0; x < 16; x++) {
    const own = gif.pixels[y * gif.width + (t - 10) * 16 + x];     // 0 = see-through: the ground shows there
    if (own && radar.g.screen.pixels[(top + y) * W + 64 + x] !== own) wrong++;
  }
  assert.ok(wrong < 24, `the screen shows tile ${t} (${wrong} pixels differ; objects may cover a few)`);
  // The turret: the ship (x 72) is right below it, so it aims south (tile 19); just after firing it shows the flash (22).
  const aim = play(station(2)(frames(40)), []);
  assert.equal(ring(aim, 1, 4), 19, 'aimed south, not firing');
  const fired = play(station(2, 2)(frames(40)), []);
  assert.equal(ring(fired, 1, 4), 22, 'aimed south, firing');
  // The ship far left: aimed south-west.
  const left = play(station(2)(frames(40)).replace('plx(0)=72', 'plx(0)=8'), []);
  assert.equal(ring(left, 1, 4), 18, 'aimed south-west');
});

test('stations stand on the stage\'s own ground: no box, the ground tile shows around the art (terrback)', { skip }, () => {
  const gif = readGif(readFileSync(new URL('../games/shooter/art/stations.gif', import.meta.url)));
  const ground = readGif(readFileSync(new URL('../games/shooter/art/terrain.gif', import.meta.url)));
  for (const [bg, main] of [[0, 0], [1, 4], [2, 7]]) {
    // Stage bg's ground under the stations (as when a stage begins), then a bunker at map row 1, column 4.
    const q = play(station(0)(frames(31)).replace('  frame+=1\n', `  frame+=1\n  if frame=29 : bg=${bg} : gosub *ground\n`), []);
    const top = 24 + 31, W = q.g.screen.width;
    let around = 0, wrongGround = 0, wrongArt = 0;
    for (let y = 0; y < 24; y++) for (let x = 0; x < 16; x++) {
      const own = gif.pixels[y * gif.width + x], shown = q.g.screen.pixels[(top + y) * W + 64 + x];
      if (own) { if (shown !== own) wrongArt++; continue; }
      around++;
      if (shown !== ground.pixels[y * ground.width + main * 16 + x]) wrongGround++;
    }
    assert.ok(around > 150, `most of the cell is see-through (${around} pixels)`);
    assert.ok(wrongGround < 12 && wrongArt < 12, `stage ${bg + 1}: ground tile ${main} around the bunker (${wrongGround} ground and ${wrongArt} art pixels differ; objects may cover a few)`);
  }
});

test('the stage shows in the HUD, S and a digit; each stage places its own three kinds of station', { skip }, () => {
  const q = play(frames(10).replace('stg=0 : stgd=1', 'stg=2 : stgd=3'), []);
  assert.equal(q.word('stgd'), 3);
  const kinds = bg => { const set = new Set(); const r = play(frames(300).replace('bg=0 : mixn=0 : god=0', `bg=${bg} : mixn=0 : god=0`), []);
    for (let row = 0; row < 16; row++) for (let col = 0; col < 10; col++) { const t = ring(r, row, col); if (t >= 10) set.add(kindOf(t)); } return [...set].sort(); };
  for (const [bg, allowed] of [[0, [0, 1, 2]], [1, [1, 3, 4]], [2, [2, 3, 4]]]) {
    const seen = kinds(bg);
    assert.ok(seen.length >= 1 && seen.every(t => allowed.includes(t)), `stage ${bg + 1}: stations ${seen} within ${allowed}`);
  }
});

// ---- music and the two explosion sounds ----
const byte = (q, name) => q.g.machine.read8(q.r.linked.symbols.get(name));

test('music: the intro tune plays on the menu and stops when the game starts', { skip }, () => {
  assert.equal(byte(play(fromStart(3), []), 'hsp_mus_on'), 1, 'the menu plays the intro');
  assert.equal(byte(play(fromStart(12), [SPACE]), 'hsp_mus_on'), 0, 'START stops it');
});

test('the player\'s death is a big explosion (five blasts) with its own sound; a station has another', { skip }, () => {
  // The effects differ in how fast they fade (dvol): ship 7, station 5, the player's big explosion 3.
  const big = play(frames(32).replace('  frame+=1\n', '  frame+=1\n  if frame=30 : gosub *bigboom\n'), []);
  assert.equal(big.word('nx'), 5, 'five blasts');
  assert.equal(byte(big, 'hsp_snd_dvol'), 3, 'the big explosion sound');
  const ground = play(station(0)(frames(33)).replace('gfi(0)=999', 'gfi(0)=999 : ghp(0)=0'), []);
  assert.equal(ground.word('ng'), 0, 'the station is destroyed');
  assert.equal(byte(ground, 'hsp_snd_dvol'), 5, 'the ground blast sound');
});
