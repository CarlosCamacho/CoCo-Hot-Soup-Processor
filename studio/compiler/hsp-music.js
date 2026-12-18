// Music for HSP programs on a double-buffered screen: 'mmload "tune.mid",id[,mode]' converts a standard MIDI file at
// build time (mode 1 = loop), 'mmplay id' starts it and 'mmstop' stops it. UNQUALIFIED: model-tested only.
//
// The CoCo 3 has one 6-bit DAC and no sound chip, so a tune is cut down to what the sound engine (hsp-sound.js) can play
// from the GIME timer's FIRQ: a pulse lead (the highest note sounding), a chord voice (the other notes, up to three, as
// an arpeggio: a note a frame), a triangle bass (the lowest note under middle C) and a drum voice (a low tone for the
// kick, noise for the rest). The tune steps once per 1/30 s of samples played.
//
// The stream is a first delay byte, then (code, delay to the next) pairs:
//   code 00pppppp  voice A (lead): p = 0 off, else note p + 35 (MIDI)    01pppppp voice B (bass), the same
//   code 10000kkk  a drum: k = 1 kick, 2 snare, 3 hat, 4 crash          11000000 nothing (a long wait)   11111111 end
//   code 101000nn  the chord voice: nn notes follow (one byte each, p as above); 0 notes = the chord stops
//   code 11100000  a repeat: offset (2 bytes, from the first delay byte) and count of events to play from there; no delay

export const FRAME_RATE = 30;
export const CHORD_STEP = 12;
// Samples a second of the music voices, as hsp-sound.js plays them at 1.79 MHz (measured in Core's model; see the test).
export const SAMPLE_RATE = 5100;

function vlq(d, i) {
  let v = 0;
  for (;;) { const b = d[i++]; v = (v << 7) | (b & 127); if (b < 128) return [v, i]; }
}

// The notes of a standard MIDI file (format 0 or 1): { start, end } in seconds, channel and pitch.
export function parseMidi(bytes) {
  const d = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const text = (i, n) => String.fromCharCode(...d.slice(i, i + n));
  const u32 = i => ((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]) >>> 0;
  const u16 = i => (d[i] << 8) | d[i + 1];
  if (text(0, 4) !== 'MThd') throw new Error('not a MIDI file');
  const tracks = u16(10), division = u16(12);
  if (division & 0x8000) throw new Error('SMPTE time is not supported');
  const events = [];
  let i = 8 + u32(4);
  for (let t = 0; t < tracks; t++) {
    if (text(i, 4) !== 'MTrk') throw new Error('bad track');
    const end = i + 8 + u32(i + 4);
    let j = i + 8, tick = 0, status = 0;
    while (j < end) {
      let dt; [dt, j] = vlq(d, j); tick += dt;
      let st = d[j];
      if (st < 0x80) st = status; else j++;
      if (st === 0xff) {
        const type = d[j++]; let n; [n, j] = vlq(d, j);
        if (type === 0x51) events.push({ tick, tempo: (d[j] << 16) | (d[j + 1] << 8) | d[j + 2] });
        j += n;
      } else if (st === 0xf0 || st === 0xf7) {
        let n; [n, j] = vlq(d, j); j += n;
      } else {
        status = st;
        const hi = st & 0xf0, ch = st & 15;
        if (hi === 0xc0 || hi === 0xd0) { j++; continue; }
        const a = d[j], b = d[j + 1]; j += 2;
        if (hi === 0x90 && b > 0) events.push({ tick, on: true, ch, pitch: a });
        else if (hi === 0x80 || hi === 0x90) events.push({ tick, on: false, ch, pitch: a });
      }
    }
    i = end;
  }
  events.sort((a, b) => a.tick - b.tick || (a.tempo ? -1 : 0) - (b.tempo ? -1 : 0) || (a.on === b.on ? 0 : a.on ? 1 : -1));
  // Ticks to seconds through the tempo changes.
  let tempo = 500000, lastTick = 0, lastSec = 0;
  const sec = tick => lastSec + (tick - lastTick) * tempo / 1e6 / division;
  const open = new Map(), notes = [];
  let endSec = 0;
  for (const e of events) {
    const s = sec(e.tick);
    endSec = Math.max(endSec, s);
    if (e.tempo) { lastSec = s; lastTick = e.tick; tempo = e.tempo; continue; }
    const key = e.ch * 128 + e.pitch;
    if (e.on) { if (!open.has(key)) open.set(key, []); open.get(key).push(s); continue; }
    const starts = open.get(key);
    if (starts?.length) notes.push({ start: starts.shift(), end: s, ch: e.ch, pitch: e.pitch });
  }
  return { notes: notes.sort((a, b) => a.start - b.start), length: endSec };
}

const drumKind = pitch => (pitch === 49 || pitch === 57 || pitch === 52 || pitch === 55 ? 4 : pitch === 38 || pitch === 40 || pitch === 39 ? 2
  : pitch === 42 || pitch === 44 || pitch === 46 || pitch === 51 || pitch === 53 ? 3 : 1);

// A tune as the byte stream above, and the frames it lasts.
export function midiToStream({ notes, length }, { compress = true } = {}) {
  const frameOf = s => Math.round(s * FRAME_RATE);
  const total = Math.max(1, frameOf(length));
  const tonal = notes.filter(n => n.ch !== 9).map(n => ({ ...n, f0: frameOf(n.start), f1: Math.max(frameOf(n.start) + 1, frameOf(n.end)) }));
  const drums = notes.filter(n => n.ch === 9);
  const fit = pitch => { let m = pitch; while (m > 84) m -= 12; while (m < 36) m += 12; return m - 35; };
  const events = [];   // [frame, code]
  let curA = null, curB = null, curC = '';
  for (let f = 0; f < total; f++) {
    const on = tonal.filter(n => n.f0 <= f && f < n.f1);
    const low = on.filter(n => n.pitch < 60).sort((a, b) => a.pitch - b.pitch)[0] ?? null;
    const high = on.filter(n => n !== low).sort((a, b) => b.pitch - a.pitch)[0] ?? null;
    if (high !== curA) { events.push([f, high ? fit(high.pitch) : 0]); curA = high; }
    if (low !== curB) { events.push([f, 0x40 | (low ? fit(low.pitch) : 0)]); curB = low; }
    // the chord: every CHORD_STEP frames, the other pitches sounding in those frames (not the lead's or the bass's),
    // the three highest, low to high. (Its notes are short, so a chord a frame would cost the tune's size twice over.)
    if (f % CHORD_STEP === 0) {
      const span = tonal.filter(n => n.f0 < f + CHORD_STEP && f < n.f1);
      // (not a pitch the lead or the bass plays anywhere in those frames)
      const taken = new Set();
      for (let g = f; g < Math.min(total, f + CHORD_STEP); g++) {
        const at = tonal.filter(n => n.f0 <= g && g < n.f1);
        const lo = at.filter(n => n.pitch < 60).sort((a, b) => a.pitch - b.pitch)[0];
        const hi = at.filter(n => n !== lo).sort((a, b) => b.pitch - a.pitch)[0];
        if (lo) taken.add(lo.pitch);
        if (hi) taken.add(hi.pitch);
      }
      const rest = [...new Set(span.map(n => n.pitch))].filter(p => !taken.has(p)).sort((a, b) => b - a).slice(0, 3).sort((a, b) => a - b);
      const key = rest.map(fit).join(',');
      if (key !== curC) { events.push([f, [0xa0 | rest.length, ...rest.map(fit)]]); curC = key; }
    }
  }
  const hits = new Map();
  for (const n of drums) {
    const f = frameOf(n.start), k = drumKind(n.pitch);
    const order = [0, 2, 3, 1, 4];   // a crash beats a snare beats a kick beats a hat
    if (!hits.has(f) || order[k] > order[hits.get(f)]) hits.set(f, k);
  }
  for (const [f, k] of hits) events.push([f, 0x80 | k]);
  events.sort((a, b) => a[0] - b[0]);
  // Encode: the first delay, then each code with the delay after it; a delay over 254 frames is split with 'nothing'.
  const out = [];
  let last = 0;
  const delay = frames => { while (frames > 254) { out.push(254, 0xc0); frames -= 254; } return frames; };
  const first = events.length ? events[0][0] : total;
  out.push(delay(first));
  last = first;
  for (let k = 0; k < events.length; k++) {
    const next = k + 1 < events.length ? events[k + 1][0] : total;
    out.push(...[events[k][1]].flat());
    let d = next - last;
    while (d > 254) { out.push(254, 0xc0); d -= 254; }
    out.push(d);
    last = next;
  }
  out.push(0xff);
  // a zero first delay would never be counted down: the player waits at least one frame
  if (out[0] === 0) out[0] = 1;
  return { bytes: compress ? compressStream(out) : out, frames: total };
}

// The events of a stream (after its first delay byte): each [code bytes..., delay]; the end byte is left out.
function streamUnits(bytes) {
  const units = [];
  let i = 1;
  while (bytes[i] !== 0xff) {
    const c = bytes[i], n = c >= 0xa0 && c <= 0xa3 ? 1 + (c & 3) : 1;
    units.push(bytes.slice(i, i + n + 1));
    i += n + 1;
  }
  return units;
}

// Repeats (as in the owner's Kabomb score): a run of events already in the stream is replaced by a back-reference,
// code 11100000 with the run's offset from the stream's start (two bytes) and its length in events (one byte); the
// player plays the run, then goes on after the reference. Runs are found greedily, longest first, among events written
// out plainly (a run never holds a reference).
export function compressStream(bytes) {
  const units = streamUnits(bytes);
  const key = u => u.join(',');
  const keys = units.map(key);
  const out = [bytes[0]], literalAt = new Map();   // unit index -> its offset, when written plainly
  for (let i = 0; i < units.length;) {
    let best = 0, from = -1;
    for (const [j] of literalAt) {
      if (keys[j] !== keys[i]) continue;
      let n = 0, size = 0;
      while (n < 255 && i + n < units.length && j + n < i && literalAt.has(j + n) && keys[j + n] === keys[i + n]) { size += units[i + n].length; n++; }
      if (size - 4 > best) { best = size - 4; from = j; best = size - 4; units[i].run = n; }
    }
    if (from >= 0) {
      const off = literalAt.get(from), n = units[i].run;
      out.push(0xe0, off >> 8, off & 255, n);
      i += n;
      continue;
    }
    literalAt.set(i, out.length);
    out.push(...units[i]);
    i++;
  }
  out.push(0xff);
  return out;
}

// The plain stream a compressed one stands for (the tests check the two give the same events).
export function expandStream(bytes) {
  const out = [bytes[0]];
  const unit = i => { const c = bytes[i], n = c >= 0xa0 && c <= 0xa3 ? 1 + (c & 3) : 1; return bytes.slice(i, i + n + 1); };
  for (let i = 1; bytes[i] !== 0xff;) {
    if (bytes[i] === 0xe0) {
      let at = (bytes[i + 1] << 8) | bytes[i + 2];
      for (let n = bytes[i + 3]; n > 0; n--) { const u = unit(at); out.push(...u); at += u.length; }
      i += 4;
      continue;
    }
    const u = unit(i);
    out.push(...u);
    i += u.length;
  }
  out.push(0xff);
  return out;
}

// Phase steps for notes 1-63 (MIDI 36-98) at the engine's sample rate.
export function pitchTable(rate = SAMPLE_RATE) {
  const t = [0];
  for (let p = 1; p < 64; p++) t.push(Math.min(65535, Math.round(440 * 2 ** ((p + 35 - 69) / 12) * 65536 / rate)));
  return t;
}
