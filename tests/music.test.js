// mmload / mmplay / mmstop: MIDI files turned into a sawtooth lead, a triangle bass and drums at build time, played from the
// GIME timer's FIRQ. UNQUALIFIED: the DAC writes are captured in a model of the timer; nothing is heard. OpenHSP's hsp3cl has no
// multimedia, so the conversion is checked against a MIDI file built here, note by note.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics } from './run-native.js';
import { parseMidi, midiToStream, expandStream, pitchTable, SAMPLE_RATE } from '../studio/compiler/hsp-music.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const shooter = fileURLToPath(new URL('../games/shooter/', import.meta.url));

// A one-track MIDI file: 120 beats a minute (500,000 us a beat), 480 ticks a beat.
const vlq = n => { const out = [n & 127]; while ((n >>= 7)) out.unshift((n & 127) | 128); return out; };
function midi(events) {   // [tick, bytes]
  const body = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20];
  let last = 0;
  for (const [tick, bytes] of events.sort((a, b) => a[0] - b[0])) { body.push(...vlq(tick - last), ...bytes); last = tick; }
  body.push(0, 0xff, 0x2f, 0);
  const n = body.length;
  return Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0, 0x4d, 0x54, 0x72, 0x6b, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255, ...body]);
}

test('a MIDI file becomes frames of lead, bass and drum events', () => {
  // Beat 0: C3 (bass) and E5 (lead) for one beat; beat 1: G5 (lead) and a snare; beat 2: nothing (the end).
  const file = midi([[0, [0x90, 48, 100]], [0, [0x90, 76, 100]], [480, [0x80, 48, 0]], [480, [0x80, 76, 0]],
    [480, [0x90, 79, 100]], [480, [0x99, 38, 100]], [960, [0x80, 79, 0]], [500, [0x89, 38, 0]]]);
  const parsed = parseMidi(file);
  assert.equal(parsed.notes.length, 4);
  assert.equal(parsed.notes[0].start, 0);
  assert.equal(parsed.notes.find(n => n.pitch === 79).start, 0.5, 'a beat is half a second at 120 a minute');
  const { bytes, frames } = midiToStream(parsed);
  assert.equal(frames, 30, 'one second is 30 frames');
  // first delay 1 (the player always waits a frame), then: lead E5, bass C3 at frame 0; lead G5, bass off and a snare at
  // frame 15 (0.5 s); the end at frame 30, which silences every voice.
  assert.deepEqual(bytes, [1, 76 - 35, 0, 0x40 | (48 - 35), 15, 79 - 35, 0, 0x40, 0, 0x82, 15, 0xff]);
  const t = pitchTable();
  assert.ok(Math.abs(t[69 - 35] * SAMPLE_RATE / 65536 - 440) < 0.5, 'A4 is 440 Hz at the engine\'s sample rate');
});

const head = '#int16\nspeed fast\nscreen 0,160,200,24,2\nmmload "music/death.mid",1\n';
const run = (body, frames = 40) => {
  const r = buildHsp(head + body + `\nrepeat ${frames}\n  redraw\nloop\n`, { exit: 'return', baseDir: shooter });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const g = runGraphics(emu, r.linked, { maxCycles: 2_000_000_000 });
  return { r, g, writes: g.machine.dac };
};

test('mmplay plays the tune from the GIME timer, without gaps, at the sample rate the pitches are tuned for; mmstop stops it', { skip }, () => {
  const on = run('mmplay 1');
  const levels = new Set(on.writes.map(w => w.value));
  assert.ok(on.writes.length > 2000, `${on.writes.length} samples (the death tune is short: it ends and stops the timer)`);
  assert.ok(levels.size > 6, 'two voices and noise give many levels');
  // A sample every FIRQ: the median gap sets the pitch, and it must match SAMPLE_RATE (1.79 MHz) within 2%. No gap may
  // be long (the old engine was silent while the program drew).
  const gaps = on.writes.slice(1).map((w, i) => w.cycle - on.writes[i].cycle).sort((a, b) => a - b);
  const rate = 1789773 / gaps[gaps.length >> 1];
  assert.ok(Math.abs(rate / SAMPLE_RATE - 1) < 0.02, `measured ${Math.round(rate)} samples a second`);
  assert.ok(gaps.at(-1) < 3 * gaps[gaps.length >> 1], `longest gap ${gaps.at(-1)} cycles`);
  const off = run('mmplay 1\nrepeat 3 : redraw : loop\nmmstop', 20);
  const stop = off.writes.at(-1);
  assert.equal(stop.value, 0x80, 'after mmstop the DAC rests at its middle');
  assert.equal(off.g.machine.gimeTimer.count, 0, 'and the timer is stopped');
  assert.ok(off.writes.length < on.writes.length / 4);
  // It played the tune's first lead note.
  const bytes = midiToStream(parseMidi(new Uint8Array(readFileSync(`${shooter}music/death.mid`)))).bytes;
  assert.ok(bytes.filter((b, k) => k % 2 === 1 && b > 0 && b < 0x40)[0] > 0);
});

test('mmload takes MIDI files and needs the double-buffered screen', () => {
  const bad = (src, re) => { const r = buildHsp(src, { exit: 'return', baseDir: shooter }); assert.ok(!r.ok); assert.match(r.diagnostics[0].message, re); };
  bad('screen 0,160,200,24,2\nmmload "music/intro.wav",0\n', /MIDI files/);
  bad('screen 0,160,200,24,2\nmmload "music/intro.mid",16\n', /id from 0 to 15/);
  bad('screen 0,320,200\nmmload "music/intro.mid",0\nmmplay 0\n', /double-buffered/);
});

test('the tune keeps time by its samples: slow frames do not slow it down', { skip }, () => {
  const { frames } = midiToStream(parseMidi(new Uint8Array(readFileSync(`${shooter}music/death.mid`))));
  const want = frames * Math.round(SAMPLE_RATE / 30);
  // The same tune with quick frames and with frames that each take about twice the budget: it lasts as many samples.
  for (const busy of [0, 1500]) {
    const body = 'mmplay 1' + (busy ? `\nrepeat ${frames * 2}\n  repeat ${busy} : loop\n  redraw\nloop` : '');
    const { writes } = run(body, busy ? 30 : frames * 2 + 60);   // an empty frame here is a 60 Hz field
    const played = writes.length - 1;   // the last write rests the DAC
    assert.ok(Math.abs(played / want - 1) < 0.06, `busy ${busy}: ${played} samples, the tune is ${want}`);
  }
});

test('the drums are noise from the first play, not only after an effect has seeded the generator', { skip }, () => {
  const { r, g } = run('mmload "music/intro.mid",0\nmmplay 0', 60);
  const lfsr = r.linked.symbols.get('hsp_snd_lfsr');
  assert.notEqual(g.machine.read8(lfsr) << 8 | g.machine.read8(lfsr + 1), 0, 'the noise generator runs');
});

test('the lead is a pulse wave whose width sweeps (PWM): two levels at a time, the share of high ones changing', { skip }, async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const file = mkdtempSync(`${tmpdir()}/hsp-pulse-`) + '/lead.mid';
  writeFileSync(file, midi([[0, [0x90, 76, 100]], [1920, [0x80, 76, 0]]]));   // E5 alone for two seconds
  const { writes } = run(`mmload "${file}",0\nmmplay 0`, 120);
  const spf = Math.round(SAMPLE_RATE / 30);
  const shares = [];
  for (let k = 10; k < 40; k++) {
    const v = writes.slice(k * spf + 10, (k + 1) * spf - 10).map(w => w.value);
    const levels = [...new Set(v)].sort((a, b) => a - b);
    assert.ok(levels.length <= 3, `a frame of the lead holds ${levels.length} levels`);   // (a frame boundary may fall inside)
    shares.push(v.filter(x => x === levels.at(-1)).length / v.length);
  }
  assert.ok(Math.max(...shares) - Math.min(...shares) > 0.2, `the high share runs ${Math.min(...shares).toFixed(2)}..${Math.max(...shares).toFixed(2)}`);
});

test('chords: the other notes are kept and played as an arpeggio, a note a frame', { skip }, async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  // C4 E4 G4 B4 held: B4 is the lead, C4 E4 G4 the chord (C4 is not under middle C, so there is no bass)
  const notes = [60, 64, 67, 71];
  const ev = [...notes.map(p => [0, [0x90, p, 100]]), ...notes.map(p => [1920, [0x80, p, 0]])];
  const bytes = midiToStream(parseMidi(midi(ev))).bytes;
  assert.ok(bytes.includes(0xa3), 'a chord of three notes');
  const file = mkdtempSync(`${tmpdir()}/hsp-chord-`) + '/chord.mid';
  writeFileSync(file, midi(ev));
  const step = frames => { const { r, g } = run(`mmload "${file}",0\nmmplay 0`, frames); const a = r.linked.symbols.get('hsp_fm_ic') + 1; return g.machine.read8(a) << 8 | g.machine.read8(a + 1); };
  const t = pitchTable();
  const seen = new Set([20, 22, 24, 26, 28, 30].map(step));   // (an empty frame here is a 60 Hz field: two a step)
  assert.deepEqual([...seen].sort((a, b) => a - b), [60, 64, 67].map(p => t[p - 35]).sort((a, b) => a - b), 'the chord voice steps through C4, E4 and G4');
});

test('repeats are stored once and played back: the compressed stream stands for the same events', () => {
  // a two-bar figure played four times
  const ev = [];
  for (let r = 0; r < 4; r++) for (let k = 0; k < 8; k++) { const t = (r * 8 + k) * 240; ev.push([t, [0x90, 72 + (k % 4) * 2, 100]], [t + 200, [0x80, 72 + (k % 4) * 2, 0]]); }
  const parsed = parseMidi(midi(ev));
  const plain = midiToStream(parsed, { compress: false }).bytes, packed = midiToStream(parsed).bytes;
  assert.ok(packed.includes(0xe0), 'a back-reference');
  assert.ok(packed.length < plain.length * 0.6, `${packed.length} bytes, ${plain.length} plain`);
  assert.deepEqual(expandStream(packed), plain);
});

test('the music FIRQ is cheap: under 150 cycles a sample on average, drums included, so the menu keeps 30 frames a second', { skip }, () => {
  // The cycles from hsp_fm to its RTI (not the CPU's own 10-cycle entry or the vector's JMP), per sample. The old handler
  // took about 160, which with the shooter's menu (the logo's shine) left too little of a 59.7K-cycle frame.
  const r = buildHsp(head.replace('death.mid', 'intro.mid') + 'mmplay 1\nrepeat 60\n  redraw\nloop\n', { exit: 'return', baseDir: shooter });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const sym = name => r.linked.symbols.get(name);
  const lo = sym('hsp_fm'), hi = sym('hsp_fm_s3') + 10, drum = sym('hsp_fm_pn');   // after s3: ADDB #, ANDB #, STB >, PULS, RTI
  let cycles = 0, drums = 0;
  const { machine } = runGraphics(emu, r.linked, { maxCycles: 2_000_000_000, setup: m => {
    const step = m.cpu.step.bind(m.cpu);
    m.cpu.step = () => {
      const pc = m.cpu.pc, c = m.cpu.cycles;
      step();
      if (pc >= lo && pc < hi) cycles += m.cpu.cycles - c;
      if (pc === drum) drums++;
    };
  } });
  const samples = machine.gimeTimer.fired;
  assert.ok(samples > 5000, `${samples} samples`);
  assert.ok(drums > samples / 20, `the intro's drums sound in the sample (${drums} of ${samples} samples)`);
  assert.ok(cycles / samples < 150, `${(cycles / samples).toFixed(1)} cycles a sample`);
});
