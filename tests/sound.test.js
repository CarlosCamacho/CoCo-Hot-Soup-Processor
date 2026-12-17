// Sound effects (sfx n) and palette entries (palrgb). UNQUALIFIED: the DAC writes are captured in Core's model; nothing is heard.
// Effects are bursts of samples written while 'redraw' waits for a video field, so the tests count what reaches $FF20.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics } from './run-native.js';
import { effects } from '../studio/compiler/hsp-sound.js';
import { gimeValue } from '../studio/compiler/hsp-gime.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const head = '#int16\nscreen 0,256,200,24,2\n';

const run = body => {
  const r = buildHsp(head + body, { exit: 'return' });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const writes = [];
  const g = runGraphics(emu, r.linked, { setup: m => {
    const bus = m.cpu.bus;
    const write = bus.write.bind(bus);
    bus.write = (a, v) => { if (a === 0xff20) writes.push({ cycle: m.cpu.cycles, value: v }); return write(a, v); };
  } });
  return { g, writes };
};
// Group samples into bursts, one per redraw: each burst starts and ends with a write of $80 (the DAC's middle), and a
// sample is never $80 because every effect has some volume.
const bursts = writes => {
  const groups = [];
  let current = null;
  for (const w of writes) {
    if (w.value === 0x80) { if (current && current.length) groups.push(current); current = []; } else if (current) current.push(w);
  }
  return groups;
};
const runs = samples => {                      // lengths of the stretches where the level stays the same
  const out = [];
  let count = 0;
  for (let i = 1; i < samples.length; i++) {
    count++;
    if (samples[i] !== samples[i - 1]) { out.push(count); count = 0; }
  }
  return out;
};
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;

test('with no sfx nothing is written to the DAC but the start-up centering', { skip }, () => {
  const { writes } = run('sfx 99\nrepeat 4\nredraw\nloop\n');
  assert.deepEqual(writes.map(w => w.value), [0x80], 'screen sets the DAC to its middle once, so the gate opening later does not click');
});

test('the shot effect is a falling square wave that lasts its frames and then stops, gate shut and DAC centered', { skip }, () => {
  const { g, writes } = run('sfx 0\nrepeat 9\nredraw\nloop\n');
  const b = bursts(writes);
  assert.equal(b.length, effects[0].frames, 'one burst per frame of the effect');
  const allowed = new Set([0x80]);
  for (let k = 0; k < effects[0].frames; k++) { const v = effects[0].vol - k * effects[0].dvol; allowed.add(0x80 + v); allowed.add(0x80 - v); }
  const stray = writes.filter(w => !allowed.has(w.value));
  assert.equal(stray.length, 0, `levels outside 0x80 +- volume: ${stray.slice(0, 3).map(w => w.value.toString(16))}`);
  const first = runs(b[0].map(w => w.value)), last = runs(b[b.length - 1].map(w => w.value));
  assert.ok(mean(last) > mean(first), `the pitch falls: ${mean(first).toFixed(1)} samples per half-wave at first, ${mean(last).toFixed(1)} at the end`);
  assert.equal(g.machine.read8Raw ? g.machine.read8Raw(0xff20) : g.machine.read8(0xff20), 0x80, 'the DAC is back at the middle');
  assert.equal(g.machine.read8(0xff23) & 8, 0, 'the sound gate is shut');
  assert.equal(g.machine.read8(0xff01) & 8, 0, 'the multiplexer points at the DAC');
  assert.equal(g.machine.read8(0xff03) & 8, 0);
});

test('the explosion is noise that gets quieter', { skip }, () => {
  const { writes } = run('sfx 1\nrepeat 18\nredraw\nloop\n');
  const b = bursts(writes);
  assert.equal(b.length, effects[1].frames);
  const swing = burst => Math.max(...burst.map(w => Math.abs(w.value - 0x80)));
  assert.ok(swing(b[0]) > swing(b[b.length - 1]), `${swing(b[0])} then ${swing(b[b.length - 1])}`);
  const r = runs(b[0].map(w => w.value));
  assert.ok(new Set(r).size > 2, 'the half-wave lengths vary, as noise does');
});

test('a new effect cuts one that is playing only if its priority is at least as high', { skip }, () => {
  const weak = bursts(run('sfx 1\nredraw\nsfx 0\nrepeat 18\nredraw\nloop\n').writes);
  assert.equal(weak.length, effects[1].frames, 'the shot did not cut the explosion');
  const strong = bursts(run('sfx 0\nredraw\nsfx 1\nrepeat 18\nredraw\nloop\n').writes);
  assert.equal(strong.length, 1 + effects[1].frames, 'the explosion cut the shot after one frame');
  const after = bursts(run('sfx 3\nrepeat 4\nredraw\nloop\nsfx 0\nrepeat 6\nredraw\nloop\n').writes);
  assert.equal(after.length, effects[3].frames + effects[0].frames, 'a finished effect never blocks the next one');
});

test('the joystick code and the sound do not share the gate: it is shut between redraws', { skip }, () => {
  const { g } = run('sfx 2\nredraw\n');
  assert.equal(g.machine.read8(0xff23) & 8, 0);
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
