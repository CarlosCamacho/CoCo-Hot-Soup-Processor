// emes, textmode, text, mmvol, mmpan and mmstat. hsp3cl has no graphics or media, so there is no OpenHSP oracle: the screen
// drawn by the compiled program in Core's JS machine is compared with the same text drawn by mes (lesson 84 shows the styles).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runImage, runGraphics } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const screenOf = body => {
  const r = buildHsp(`screen 0,256,200\ncls 4\n${body}\n`, { exit: 'return' });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return Buffer.from(runGraphics(emu, r.linked, {}).screen.pixels);
};
const at = 'pos 20,20\ncolor 255,255,255\n';

test('plain emes draws what mes draws, line breaks and the position after it included', { skip }, () => {
  assert.deepEqual(screenOf(`${at}emes "AB\\nCD"\nemes "E"`), screenOf(`${at}mes "AB\\nCD"\nmes "E"`));
});

test('textmode 1 is the text one dot down and right in the shadow color, under the letters', { skip }, () => {
  const emes = screenOf('color 255,0,0\ntextmode 1\ncolor 255,255,255\npos 20,20\nemes "HI"');
  const byHand = screenOf('color 255,0,0\npos 21,21\nmes "HI"\ncolor 255,255,255\npos 20,20\nmes "HI"');
  assert.deepEqual(emes, byHand);
});

test('textmode 2 surrounds each letter; an adjustment moves it further; textmode 0 turns it off', { skip }, () => {
  const outline = 'color 0,0,0\ntextmode 2,1\ncolor 255,255,255\npos 20,20\nemes "I"';
  let byHand = 'color 0,0,0\n';
  for (const dy of [-2, 0, 2]) for (const dx of [-2, 0, 2]) if (dx || dy) byHand += `pos ${20 + dx},${20 + dy}\nmes "I"\n`;
  byHand += 'color 255,255,255\npos 20,20\nmes "I"';
  assert.deepEqual(screenOf(outline), screenOf(byHand));
  assert.deepEqual(screenOf(`textmode 2\ntextmode 0\n${at}emes "HI"`), screenOf(`${at}mes "HI"`));
});

test('text ms paces the letters: the same picture, later', { skip }, () => {
  const source = wait => `color 255,0,0\ntextmode 1\n${wait}color 255,255,255\npos 20,20\nemes "ABCD"`;
  assert.deepEqual(screenOf(source('text 50\n')), screenOf(source('')));
  const cycles = wait => runImage(emu, buildHsp(`screen 0,256,200\n${source(wait)}\n`, { exit: 'return' }).linked).cycles;
  assert.ok(cycles('text 100\n') > cycles('') + 200000);
});

test("a variable called text stays a variable", { skip }, () => {
  const r = buildHsp('text = "abc"\ntext += "d"\nmes text\n');
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  assert.equal(runImage(emu, r.linked).text.trim(), 'abcd');
});

test('mmvol and mmpan do nothing; mmstat reports the defaults and the mmload mode', { skip }, () => {
  const r = buildHsp('mmvol 0,-500\nmmpan 0,1000\nmmstat a,0,1\nmmstat b,0,2\nmmstat c\nmes ""+a+b+c\n');
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  assert.equal(runImage(emu, r.linked).text.trim(), '000');
});

test('refusals', () => {
  for (const [source, message] of [['emes "x"\n', /graphics screen/], ['screen 0,256,200\nemes\n', /needs a text/], ['mmstat a,0,16\n', /does not report/], ['mmstat a,0,7\n', /mode of 0, 1, 2 or 3/]])
    assert.match(JSON.stringify(buildHsp(source).diagnostics), message, source);
});
