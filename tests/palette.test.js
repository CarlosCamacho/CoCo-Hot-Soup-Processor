// palmode (CoCo extension): 0 = palette values for an RGB monitor, 1 = the nearest colors a TV shows from the composite
// output. The TV colors are MAME's measured CoCo 3 composite palette (normal phase); no TV was looked at. Core JS model only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics } from './run-native.js';
import { palette, compositePalette, compositeValue } from '../studio/compiler/hsp-gime.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const registers = source => {
  const r = buildHsp(source, { exit: 'return' });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const g = runGraphics(emu, r.linked);
  return Array.from({ length: 16 }, (_, i) => g.machine.read8(0xffb0 + i) & 0x3f);
};

test('the TV palette keeps the 15 different colors different, and matches black, gray and white exactly', () => {
  assert.equal(new Set(compositePalette.slice(1)).size, 15, 'entries 1-15 (entry 0 and 1 are both black)');
  assert.equal(compositePalette[0], 0);
  assert.equal(compositePalette[6], 0x3f, 'white');
  assert.ok(compositePalette[3] < compositePalette[4], 'the darker terrain gray stays darker');
  assert.notEqual(compositeValue([255, 0, 0]) & 15, 0, 'red is a hue, not a gray');
});

test('palmode 1 loads the TV colors, palmode 0 the monitor colors, and palrgb follows the mode', { skip }, () => {
  assert.deepEqual(registers('screen 0,256,200\n'), palette);
  assert.deepEqual(registers('screen 0,256,200\npalmode 1\n'), compositePalette);
  assert.deepEqual(registers('screen 0,256,200\npalmode 1\npalmode 0\n'), palette);
  assert.equal(registers('screen 0,256,200\npalmode 1\npalrgb 5,255,0,0\n')[5], compositeValue([255, 0, 0]));
  assert.equal(registers('screen 0,256,200\npalrgb 5,255,0,0\n')[5], 0b100100, 'RGB: red high and low bits');
});
