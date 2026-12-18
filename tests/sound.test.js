// Sound effects (sfx n) and palette entries (palrgb). UNQUALIFIED: the DAC writes are captured in a model of the GIME
// timer and its FIRQ (tests/run-native.js, installGimeTimer); nothing is heard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics } from './run-native.js';
import { effects, effectTimer, FAST_CLOCK, SLOW_CLOCK } from '../studio/compiler/hsp-sound.js';
import { gimeValue } from '../studio/compiler/hsp-gime.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const head = '#int16\nspeed fast\nscreen 0,256,200,24,2\n';
const CPU = 1789773;

// Runs a program; marks gives the cycle of each redraw's end (a frame boundary), so samples can be cut into frames.
const run = body => {
  const r = buildHsp(head + body, { exit: 'return' });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const marks = [];
  const end = r.linked.symbols.get('hsp_snd_end');
  const g = runGraphics(emu, r.linked, { setup: m => {
    const step = m.cpu.step.bind(m.cpu);
    m.cpu.step = () => { if (m.cpu.pc === end) marks.push(m.cpu.cycles); return step(); };
  } });
  return { g, writes: g.machine.dac, marks };
};
const between = (writes, a, b) => writes.filter(w => w.cycle >= a && w.cycle < b);
const halfWaves = ws => ws.slice(1).map((w, i) => w.cycle - ws[i].cycle);
const median = a => [...a].sort((x, y) => x - y)[a.length >> 1];

test('with no sfx the sound stays off: no DAC writes, no timer, no FIRQ', { skip }, () => {
  const { g, writes } = run('sfx 99\nrepeat 4\nredraw\nloop\n');
  assert.equal(writes.length, 0);
  assert.equal(g.machine.gimeTimer.fired, 0);
});

test('the shot is an unbroken square wave from the timer: its pitch falls frame by frame, then the sound stops', { skip }, () => {
  const { g, writes, marks } = run('sfx 0\nrepeat 6\nredraw\nloop\n');
  const e = effects[0], t = effectTimer(e);
  assert.ok(!t.slow);
  const levels = new Set(writes.map(w => w.value));
  for (const v of levels) assert.ok(v === 0x80 || Math.abs(v - 0x80) <= e.vol, `level ${v.toString(16)}`);
  // The first frame: a flip every n0+1 fast ticks (two a CPU cycle), with no gaps (the old engine was silent most of a frame).
  const first = halfWaves(between(writes, 0, marks[0]));
  const want = (t.n0 + 1) / 2;
  assert.ok(Math.abs(median(first) - want) <= 2, `${median(first)} cycles a half-wave, want ${want}`);
  assert.ok(Math.max(...first) < want + 60, `no gaps (longest half-wave ${Math.max(...first)} cycles)`);
  assert.ok(Math.abs(CPU / (2 * median(first)) - e.f0) / e.f0 < 0.02, 'the start pitch');
  const last = halfWaves(between(writes, marks[e.frames - 2], marks[e.frames - 1]));
  assert.ok(median(last) > median(first), 'the pitch falls');
  // Then: timer stopped, DAC at its middle, sound switched off.
  assert.equal(writes.at(-1).value, 0x80);
  assert.equal(g.machine.gimeTimer.count, 0, 'the timer is stopped');
  assert.equal(g.machine.read8(0xff23) & 8, 0, 'the sound is switched off');
  assert.equal(g.machine.read8(0xff01) & 8, 0, 'the multiplexer points at the DAC');
  assert.equal(g.machine.read8(0xff03) & 8, 0);
});

test('the explosion is noise on the slow clock that gets quieter', { skip }, () => {
  const { writes, marks } = run('sfx 1\nrepeat 18\nredraw\nloop\n');
  assert.ok(effectTimer(effects[1]).slow);
  const swing = ws => Math.max(...ws.map(w => Math.abs(w.value - 0x80)));
  const a = between(writes, 0, marks[0]), b = between(writes, marks[effects[1].frames - 3], marks[effects[1].frames - 2]);
  assert.ok(swing(a) > swing(b), `${swing(a)} then ${swing(b)}`);
  const levels = a.map(w => w.value);
  const changes = levels.slice(1).filter((v, i) => v !== levels[i]).length;
  assert.ok(changes > 3 && changes < levels.length - 3, `noise: the level changes ${changes} times in ${levels.length} samples, not every time`);
  const rate = CPU / median(halfWaves(a));
  assert.ok(Math.abs(rate / (SLOW_CLOCK / (effectTimer(effects[1]).n0 + 1)) - 1) < 0.03, `${Math.round(rate)} new levels a second`);
});

test('a new effect cuts one that is playing only if its priority is at least as high', { skip }, () => {
  const len = ({ writes, marks }) => marks.findIndex(c => c > writes.at(-1).cycle);
  const weak = run('sfx 1\nredraw\nsfx 0\nrepeat 18\nredraw\nloop\n');
  assert.equal(len(weak), effects[1].frames, 'the shot did not cut the explosion');
  const strong = run('sfx 0\nredraw\nsfx 1\nrepeat 18\nredraw\nloop\n');
  assert.equal(len(strong), 1 + effects[1].frames, 'the explosion cut the shot after one frame');
  const after = run('sfx 3\nrepeat 4\nredraw\nloop\nsfx 0\nrepeat 6\nredraw\nloop\n');
  assert.ok(between(after.writes, after.marks[3], after.marks[5]).length > 10, 'a finished effect never blocks the next one');
});

test('cocojoy reads the stick while a sound plays: briefly, with the sound off, then the DAC is the sound\'s again', { skip }, () => {
  const { g, writes } = run('sfx 5\nredraw\ncocojoy j\nredraw\n');
  assert.equal(g.machine.read8(0xff01) & 8, 0, 'the multiplexer is back on the DAC');
  assert.equal(g.machine.read8(0xff03) & 8, 0);
  // While the sound is on, the DAC only ever holds the effect's two levels: the comparator's $40/$C0 are never heard.
  const e = effects[5];   // (the low two bits are kept clear, so a level may sit up to 3 further out)
  assert.ok(writes.every(w => w.value === 0x80 || Math.abs(w.value - 0x80) <= e.vol + 3), 'no comparator levels reach the speaker');
  assert.ok(g.machine.read8(0xff23) & 8, 'the sound is on again after the read');
});

test('palrgb sets a palette entry to the nearest color the GIME can show', { skip }, () => {
  const { g } = run('palrgb 3,170,85,0\npalrgb 0,255,255,255\n');
  assert.equal(g.machine.read8(0xffb3), gimeValue([170, 85, 0]));
  assert.equal(g.machine.read8(0xffb0), gimeValue([255, 255, 255]));
});

test('sound diagnostics', () => {
  const rejects = (source, pattern) => {
    const r = buildHsp(source, { exit: 'return' });
    assert.equal(r.ok, false, source);
    assert.match(r.diagnostics[0].message, pattern);
  };
  rejects('screen 0,320,200\nsfx 0\n', /double-buffered/);
  rejects(`${head}palrgb 16,0,0,0\n`, /entry 0-15/);
  rejects(`${head}palrgb 1,300,0,0\n`, /0-255/);
  rejects(`${head}x=1\npalrgb x,0,0,0\n`, /constant numbers/);
});
