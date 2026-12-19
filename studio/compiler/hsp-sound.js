import { pitchTable, SAMPLE_RATE } from './hsp-music.js';

// The timer count for the music's sample rate (fast clock: a FIRQ every count+1 ticks).
const musicCount = () => Math.round(3579545 / SAMPLE_RATE) - 1;

// Sound effects and music for HSP programs on a double-buffered screen. UNQUALIFIED: model-tested only (the DAC writes
// are checked in a model of the GIME timer, nothing is heard).
//
// The CoCo 3's only sound is the 6-bit DAC at $FF20 (bits 7-2). The GIME's timer interrupts the CPU (FIRQ) and a short
// handler writes the DAC, so the sound is continuous whatever the game is doing. (It used to be written only while
// 'redraw' waited for a field, which chopped it 30 times a second: the owner heard it as badly distorted.)
// - An effect sets the timer to its own pitch: each FIRQ flips a square wave or picks a new noise level, so it costs
//   only about 55-75 cycles a flip and nothing between them. Its pitch and loudness step once a frame (each redraw).
// - Music (hsp-music.js) runs the timer at a fixed SAMPLE_RATE, and each FIRQ mixes a pulse lead, an arpeggio of the
//   chords, a triangle bass and the drums (after the owner's Kabomb); the tune keeps time by the samples played.
//   That costs about half the CPU, so it suits a menu or a pause. An effect plays over the music (which keeps its
//   place) and the music comes back when it ends.
// - With nothing to play the timer is stopped, the DAC rests at its middle and the sound is switched off.
// The handlers live in the main image (hsp_firq.asm: page $3F is swapped out during sprite calls) and are reached
// through the CoCo 3's FIRQ vector, a JMP at $FEF4 in the constant page.
//
// Effect table (10 bytes each): flags (bit 0 noise, bit 1 the slow 15.7 kHz timer clock), priority (a new effect does not
// cut one that is playing unless its priority is at least as high), frames, the timer count x16 at the start and its
// change per frame (signed), volume (DAC steps, up to 124), volume change per frame, a spare byte.
// f0, f1: the tone's pitch in Hz at the start and the end (for noise, half the rate the level changes).
export const effects = [
  { kind: 0, prio: 1, frames: 2, f0: 820, f1: 520, vol: 44, dvol: 10 },      // 0 shot: a quick falling chirp (short and low: it sounds most of the time)
  { kind: 1, prio: 3, frames: 14, f0: 460, f1: 160, vol: 100, dvol: 7 },     // 1 explosion: noise that dies away
  { kind: 0, prio: 4, frames: 10, f0: 230, f1: 126, vol: 90, dvol: 8 },      // 2 hurt: a low rough buzz
  { kind: 0, prio: 2, frames: 2, f0: 1180, f1: 1180, vol: 60, dvol: 0 },     // 3 select: a short high blip
  { kind: 0, prio: 5, frames: 10, f0: 440, f1: 1370, vol: 70, dvol: 3 },     // 4 start: rising
  { kind: 0, prio: 6, frames: 24, f0: 525, f1: 102, vol: 90, dvol: 3 },      // 5 game over: slow fall
  { kind: 1, prio: 3, frames: 20, f0: 157, f1: 57, vol: 110, dvol: 5 },      // 6 ground blast: a deep rumble
  { kind: 1, prio: 7, frames: 44, f0: 426, f1: 74, vol: 124, dvol: 3 },      // 7 big explosion: loud, falls slowly
];
export const FAST_CLOCK = 3579545, SLOW_CLOCK = 15734;
// The timer counts for an effect: { slow, n0, n1 } (a flip every n+1 ticks of its clock).
export function effectTimer(e) {
  const count = (clock, f) => Math.round(clock / (2 * f)) - 1;
  const slow = count(FAST_CLOCK, Math.min(e.f0, e.f1)) > 4095;
  const clock = slow ? SLOW_CLOCK : FAST_CLOCK;
  return { slow, n0: count(clock, e.f0), n1: count(clock, e.f1) };
}

const word = v => [(v >> 8) & 255, v & 255];

// The music engine follows the owner's Kabomb title tune (a SID-style synthesizer on the DAC) and Gataga's mixer:
// - voice A, the lead (the highest note): a pulse wave whose width sweeps back and forth (PWM), with vibrato once the
//   note has sounded a few frames; it costs no multiply (the level is the volume or nothing);
// - voice C, the chords (the other notes sounding, up to three): a sawtooth stepping through them a note a frame (an
//   arpeggio), so the MIDI file's harmony is heard;
// - voice B, the bass (the lowest note under middle C): a triangle;
// - the drums: a low tone for the kick, noise for the rest, both through a simple low-pass filter (y += (x - y) / 2,
//   as Gataga's explosion) so they thump and rustle rather than hiss.
// Each note starts at a peak and settles to a sustain level. Voices B and C read 64-entry tables already scaled by their
// volume (rebuilt in the frame step when a volume changes), so the FIRQ does no multiply at all: three voices cost
// about what two did.
const drums = [null, { rate: 1800, amp: 30, frames: 3, tone: true }, { rate: 20000, amp: 18, frames: 2 }, { rate: 60000, amp: 8, frames: 1 }, { rate: 45000, amp: 14, frames: 4 }];
// The scaled tables of voices B and C live in the constant page ($FE00-$FEED is free once BASIC is gone; $FEEE up are
// the interrupt vectors): always mapped (MC3), whatever page a sprite call has at $E000, and no low RAM spent. Before
// the sound is on, $FE00 is the top of page $3F through PAR7: the same bytes.
const TB = '$FE00', TC = '$FE40';                  // the FIRQ reaches the chord table as the bass table + 64 (ORA #$40)
const PEAK_A = 64, SUS_A = 44, PEAK_B = 60, SUS_B = 44, PEAK_C = 40, SUS_C = 26;
// The wave tables (64 entries, 0..255): a sawtooth of three harmonics (band-limited: the high harmonics of a plain one
// fold back below 2,550 Hz as out-of-tune buzz); the triangle is worked out as its table is scaled.
const sawTable = () => {
  const v = Array.from({ length: 64 }, (_, p) => { let x = 0; for (let n = 1; n <= 3; n++) x -= Math.sin(2 * Math.PI * n * p / 64) / n; return x; });
  const lo = Math.min(...v), hi = Math.max(...v);
  return v.map(x => Math.round(255 * (x - lo) / (hi - lo)));
};

function musicAssembly({ tunes }) {
  const L = [];
  const o = (...lines) => L.push(...lines.map(line => (/^hsp_/.test(line) ? line : '        ' + line)));
  const ids = [...tunes.keys()];
  const top = Math.max(...ids) + 1;
  // hsp_mmplay(id): start tune id from its beginning.
  o('hsp_mmplay', 'LDD     2,S', `CMPD    #${top}`, 'BHS     hsp_mus_px', 'LSLB', 'LDX     #hsp_mus_tab', 'ABX', 'LDX     ,X', 'BEQ     hsp_mus_px',
    'LDA     ,X+', 'STA     >hsp_mus_loop', 'STX     >hsp_mus_start', 'LDA     ,X+', 'STA     >hsp_mus_wait', 'STX     >hsp_mus_ptr',
    'BSR     hsp_mus_quiet', 'LDA     #$80', 'STA     >hsp_fm_pw+1', 'LDA     #4', 'STA     >hsp_mus_pwd',
    'LDD     #$ACE1', 'STD     >hsp_snd_lfsr', 'LDA     #1', 'STA     >hsp_mus_on', 'LBRA    hsp_snd_kick', 'hsp_mus_px', 'RTS');
  o('hsp_mmstop', 'CLR     >hsp_mus_on', 'BSR     hsp_mus_quiet', 'LBRA    hsp_snd_kick');
  // hsp_mus_quiet: every voice silent (its tables too) and the mix centered.
  o('hsp_mus_quiet', 'CLR     >hsp_mus_rc', 'CLR     >hsp_fm_aa+1', 'CLR     >hsp_mus_ab', 'CLR     >hsp_mus_ac', 'CLR     >hsp_mus_an', 'CLR     >hsp_mus_chn',
    'LDA     #$FF', 'STA     >hsp_mus_sb', 'STA     >hsp_mus_sc', 'LBSR    hsp_mus_scale', 'LBRA    hsp_mus_fr');
  // hsp_mus_scale: rebuild the scaled tables whose volume changed.
  // (once a frame at most, from hsp_mus_clock, and only when a volume has moved by 4 or more: a table is about 2,000
  // cycles)
  o('hsp_mus_scale', 'LDB     >hsp_mus_ab', 'ANDB    #$FC', 'CMPB    >hsp_mus_sb', 'BEQ     hsp_mus_s2', 'STB     >hsp_mus_sb',
    // the triangle: entries i and 63 - i are i x 8 + 4 (i < 32), times the volume
    'STB     >hsp_mus_v', 'PSHS    Y', 'LDU     #hsp_fm_tb', 'LDY     #hsp_fm_tb+64', 'LDA     #4', 'hsp_mus_s1', 'STA     >hsp_mus_n', 'LDB     >hsp_mus_v', 'MUL',
    'STA     ,U+', 'STA     ,-Y', 'LDA     >hsp_mus_n', 'ADDA    #8', 'BCC     hsp_mus_s1', 'PULS    Y',
    'hsp_mus_s2', 'LDB     >hsp_mus_ac', 'ANDB    #$FC', 'CMPB    >hsp_mus_sc', 'BEQ     hsp_mus_s3', 'STB     >hsp_mus_sc',
    'LDX     #hsp_mus_saw', 'LDU     #hsp_fm_tc', 'BSR     hsp_mus_s9', 'hsp_mus_s3', 'RTS',
    // 64 entries of X times B / 256 into U
    'hsp_mus_s9', 'STB     >hsp_mus_v', 'LDA     #64', 'STA     >hsp_mus_n', 'hsp_mus_s8', 'LDA     ,X+', 'LDB     >hsp_mus_v', 'MUL', 'STA     ,U+',
    'DEC     >hsp_mus_n', 'BNE     hsp_mus_s8', 'RTS');
  // hsp_mus_frame: one step of the tune (1/30 s of samples): envelopes, the pulse width, vibrato, the arpeggio, then the
  // events that are due, the tables and the mix's center.
  const env = (v, peak, sus, d, l) => { const at = v === 'aa' ? 'hsp_fm_aa+1' : `hsp_mus_${v}`; return [`LDA     >${at}`, `CMPA    #${sus}`, `BLS     ${l}`, `SUBA    #${d}`, `CMPA    #${sus}`, `BHS     ${l}x`, `LDA     #${sus}`, `${l}x`, `STA     >${at}`, l]; };
  o('hsp_mus_frame', 'TST     >hsp_mus_on', 'LBEQ    hsp_mus_fr', 'PSHS    U',
    ...env('aa', PEAK_A, SUS_A, 3, 'hsp_mus_f1'), ...env('ab', PEAK_B, SUS_B, 2, 'hsp_mus_f2'), ...env('ac', PEAK_C, SUS_C, 2, 'hsp_mus_f2c'),
    'TST     >hsp_mus_nlen', 'BEQ     hsp_mus_f3', 'DEC     >hsp_mus_nlen', 'BNE     hsp_mus_f3', 'CLR     >hsp_mus_an', 'hsp_mus_f3',
    // the pulse width sweeps between $20 and $E0
    'LDA     >hsp_fm_pw+1', 'ADDA    >hsp_mus_pwd', 'STA     >hsp_fm_pw+1', 'CMPA    #$20', 'BLS     hsp_mus_f4', 'CMPA    #$E0', 'BLO     hsp_mus_f5',
    'hsp_mus_f4', 'NEG     >hsp_mus_pwd', 'hsp_mus_f5',
    // vibrato: after 8 frames of a note, its pitch swings +-2 steps of 1/256 (about +-14 cents), 8 frames a cycle
    'LDA     >hsp_mus_age', 'CMPA    #8', 'BHS     hsp_mus_f6', 'INC     >hsp_mus_age', 'BRA     hsp_mus_f8',
    'hsp_mus_f6', 'LDB     >hsp_mus_vph', 'INCB', 'ANDB    #7', 'STB     >hsp_mus_vph', 'LDX     #hsp_mus_vib', 'LDA     B,X', 'BEQ     hsp_mus_f7a', 'BMI     hsp_mus_f7n',
    'LDB     >hsp_mus_ba', 'MUL', 'ADDD    >hsp_mus_ba', 'BRA     hsp_mus_f7', 'hsp_mus_f7n', 'NEGA', 'LDB     >hsp_mus_ba', 'MUL', 'PSHS    D', 'LDD     >hsp_mus_ba', 'SUBD    ,S++', 'BRA     hsp_mus_f7',
    'hsp_mus_f7a', 'LDD     >hsp_mus_ba', 'hsp_mus_f7', 'STD     >hsp_fm_ia+1', 'hsp_mus_f8',
    // the arpeggio: the next note of the chord
    'LDB     >hsp_mus_chn', 'BEQ     hsp_mus_f9', 'LDA     >hsp_mus_chi', 'INCA', 'CMPA    >hsp_mus_chn', 'BLO     hsp_mus_f8a', 'CLRA', 'hsp_mus_f8a', 'STA     >hsp_mus_chi',
    'LDX     #hsp_mus_ch', 'LDA     A,X', 'LSLA', 'LDU     #hsp_mus_pt', 'LDD     A,U', 'STD     >hsp_fm_ic+1', 'hsp_mus_f9',
    'DEC     >hsp_mus_wait', 'LBNE    hsp_mus_fx',
    'hsp_mus_ev', 'LDX     >hsp_mus_ptr', 'hsp_mus_ev2', 'LDA     ,X+', 'CMPA    #$FF', 'LBEQ    hsp_mus_end', 'CMPA    #$E0', 'BEQ     hsp_mus_rf', 'CMPA    #$C0', 'LBHS    hsp_mus_nx', 'CMPA    #$A0', 'BHS     hsp_mus_cd',
    'CMPA    #$80', 'BHS     hsp_mus_dr', 'CMPA    #$40', 'BHS     hsp_mus_vb',
    // voice A: a new note starts at its peak, with no vibrato yet
    'TSTA', 'BEQ     hsp_mus_aoff', 'LSLA', 'LDU     #hsp_mus_pt', 'LDD     A,U', 'STD     >hsp_mus_ba', 'STD     >hsp_fm_ia+1', `LDA     #${PEAK_A}`, 'STA     >hsp_fm_aa+1',
    'CLR     >hsp_mus_age', 'CLR     >hsp_mus_vph', 'BRA     hsp_mus_nx',
    'hsp_mus_aoff', 'CLR     >hsp_fm_aa+1', 'BRA     hsp_mus_nx',
    'hsp_mus_vb', 'ANDA    #$3F', 'BEQ     hsp_mus_boff', 'LSLA', 'LDU     #hsp_mus_pt', 'LDD     A,U', 'STD     >hsp_fm_ib+1', `LDA     #${PEAK_B}`, 'STA     >hsp_mus_ab', 'BRA     hsp_mus_nx',
    'hsp_mus_boff', 'CLR     >hsp_mus_ab', 'BRA     hsp_mus_nx',
    // a chord: n notes follow (0 = the chord stops)
    'hsp_mus_cd', 'ANDA    #3', 'STA     >hsp_mus_chn', 'BEQ     hsp_mus_coff', 'LDU     #hsp_mus_ch', 'hsp_mus_c4', 'LDB     ,X+', 'STB     ,U+', 'DECA', 'BNE     hsp_mus_c4',
    'LDA     >hsp_mus_ch', 'LSLA', 'LDU     #hsp_mus_pt', 'LDD     A,U', 'STD     >hsp_fm_ic+1', 'CLR     >hsp_mus_chi', `LDA     #${PEAK_C}`, 'STA     >hsp_mus_ac', 'BRA     hsp_mus_nx',
    'hsp_mus_coff', 'CLR     >hsp_mus_ac', 'BRA     hsp_mus_nx',
    // a repeat: play count events from start + offset, then go on after it
    'hsp_mus_rf', 'LDA     2,X', 'STA     >hsp_mus_rc', 'LEAU    3,X', 'STU     >hsp_mus_ret', 'LDD     ,X', 'ADDD    >hsp_mus_start', 'TFR     D,X', 'LBRA    hsp_mus_ev2',
    'hsp_mus_dr', 'ANDA    #7', 'LDB     #4', 'MUL', 'LDU     #hsp_mus_dt', 'LEAU    D,U', 'LDD     ,U', 'STD     >hsp_fm_in+1', 'LDD     2,U', 'STA     >hsp_mus_an', 'STA     >hsp_mus_nz',
    'TFR     B,A', 'ANDA    #$80', 'STA     >hsp_mus_nt', 'ANDB    #$7F', 'STB     >hsp_mus_nlen',
    'hsp_mus_nx', 'LDA     ,X+', 'TST     >hsp_mus_rc', 'BEQ     hsp_mus_n1', 'DEC     >hsp_mus_rc', 'BNE     hsp_mus_n1', 'LDX     >hsp_mus_ret',
    'hsp_mus_n1', 'STX     >hsp_mus_ptr', 'STA     >hsp_mus_wait', 'TSTA', 'LBEQ    hsp_mus_ev', 'hsp_mus_fx', 'PULS    U',
    'hsp_mus_fr', 'LDA     >hsp_fm_aa+1', 'ADDA    >hsp_mus_ab', 'ADDA    >hsp_mus_ac', 'RORA', 'NEGA', 'ADDA    #$80', 'STA     >hsp_fm_bias+1',
    // the FIRQ's drum branch: BRN ($21) falls into the drum while one sounds, BRA ($20) skips it (and its level is cleared)
    'LDB     #$21', 'TST     >hsp_mus_an', 'BNE     hsp_mus_fr1', 'DECB', 'CLR     >hsp_fm_ny+1', 'hsp_mus_fr1', 'STB     >hsp_fm_nb', 'RTS',
    'hsp_mus_end', 'TST     >hsp_mus_loop', 'BNE     hsp_mus_lp', 'LBSR    hsp_mmstop', 'BRA     hsp_mus_fx',
    'hsp_mus_lp', 'CLR     >hsp_mus_rc', 'LDX     >hsp_mus_start', 'LDA     ,X+', 'STX     >hsp_mus_ptr', 'STA     >hsp_mus_wait', 'BRA     hsp_mus_fx');
  L.push('hsp_mus_vib', fcb([0, 1, 2, 1, 0, 0xff, 0xfe, 0xff]));
  L.push('hsp_mus_saw');
  const saw = sawTable();
  for (let i = 0; i < 64; i += 16) L.push(fcb(saw.slice(i, i + 16)));
  // The note's phase step: notes 1-63 (two bytes each). Note 0 is never looked up (it is 'off').
  L.push('hsp_mus_pt');
  const pt = pitchTable();
  for (let i = 0; i < 64; i += 8) L.push('        FDB     ' + pt.slice(i, i + 8).join(','));
  L.push('hsp_mus_dt');
  for (const d of drums) L.push('        FDB     ' + (d ? `${d.rate}` : '0'), '        FCB     ' + (d ? `${d.amp},${d.frames | (d.tone ? 128 : 0)}` : '0,0'));
  L.push('hsp_mus_tab');
  for (let id = 0; id < top; id++) L.push(`        FDB     ${tunes.has(id) ? `hsp_mus_t${id}` : 0}`);
  for (const [id, t] of tunes) {
    L.push(`hsp_mus_t${id}`, fcb([t.loop ? 1 : 0]));
    for (let i = 0; i < t.bytes.length; i += 16) L.push(fcb(t.bytes.slice(i, i + 16)));
  }
  return L;
}
const fcb = bytes => `        FCB     ${bytes.map(v => '$' + v.toString(16).padStart(2, '0')).join(',')}`;

// music: null, or { tunes: Map id -> { bytes, loop } } from hsp-music.js (mmload); adds hsp_mmplay(id) and hsp_mmstop().
export function soundAssembly(music = null) {
  const L = [];
  L.push('        SECTION .text', '        EXPORT  hsp_sfx', '        EXPORT  hsp_snd_end');
  if (music) L.push('        EXPORT  hsp_mmplay', '        EXPORT  hsp_mmstop');
  L.push('        EXPORT  hsp_snd_lvl', '        EXPORT  hsp_snd_tog', '        EXPORT  hsp_snd_hi', '        EXPORT  hsp_snd_lo', '        EXPORT  hsp_snd_lfsr');
  if (music) for (const n of ['an', 'nt', 'nz']) L.push(`        EXPORT  hsp_mus_${n}`);
  L.push('        EXPORT  hsp_snd_kick', '        IMPORT  hsp_fe', '        IMPORT  hsp_fn');
  if (music) L.push('        IMPORT  hsp_fm', '        IMPORT  hsp_fm_cnt', ...['ia', 'ic', 'ib', 'in', 'pw', 'aa', 'bias', 'ny', 'nb'].map(n => `        IMPORT  hsp_fm_${n}`), `hsp_fm_tb EQU ${TB}`, `hsp_fm_tc EQU ${TC}`);
  L.push('hsp_snd_tab');
  for (const e of effects) {
    const { slow, n0, n1 } = effectTimer(e);
    const step = e.frames > 1 ? Math.round((n1 - n0) * 16 / (e.frames - 1)) : 0;
    L.push(fcb([e.kind | (slow ? 2 : 0), e.prio, e.frames, ...word(n0 * 16), ...word(step & 0xffff), e.vol, e.dvol, 0]));
  }
  const o = (...lines) => L.push(...lines.map(line => (/^hsp_/.test(line) ? line : '        ' + line)));
  // hsp_sfx(n): start effect n (ignored if n is not an effect, or if a stronger one is playing).
  o('hsp_sfx', 'LDB     3,S', `CMPB    #${effects.length}`, 'BHS     hsp_sfx_x', 'LDA     #10', 'MUL', 'ADDD    #hsp_snd_tab', 'TFR     D,X',
    'TST     >hsp_snd_on', 'BEQ     hsp_sfx_go', 'LDA     1,X', 'CMPA    >hsp_snd_prio', 'BLO     hsp_sfx_x',
    'hsp_sfx_go', 'PSHS    CC', 'ORCC    #$40', 'LDA     1,X', 'STA     >hsp_snd_prio', 'LDA     ,X', 'STA     >hsp_snd_kind',
    'LDD     3,X', 'STD     >hsp_snd_p', 'LDD     5,X', 'STD     >hsp_snd_dp', 'LDD     7,X', 'STD     >hsp_snd_vol',
    'LDA     #$80', 'STA     >hsp_snd_lvl', 'LDD     >hsp_snd_lfsr', 'BNE     hsp_sfx_l', 'LDD     #$ACE1', 'STD     >hsp_snd_lfsr', 'hsp_sfx_l',
    'LDA     2,X', 'STA     >hsp_snd_on', 'PULS    CC', 'BRA     hsp_snd_kick', 'hsp_sfx_x', 'RTS');
  // hsp_snd_end(): once a frame, after redraw's wait: the music's events, then the effect's next step, then the timer.
  // The music keeps time by the samples it has played (a slow frame does not slow the tune): one step of its events per
  // SAMPLE_RATE/30 samples, at most eight at once. While an effect plays over it (no samples), it steps once a frame.
  const spf = Math.round(SAMPLE_RATE / 30);
  if (music) o('hsp_mus_clock', 'LDA     >hsp_snd_mode', 'CMPA    #2', 'BEQ     hsp_mus_c1', 'LDD     >hsp_fm_cnt', 'STD     >hsp_mus_seen', 'LBSR    hsp_mus_frame', 'BRA     hsp_mus_c3',
    'hsp_mus_c1', 'LDA     #8', 'STA     >hsp_mus_k', 'hsp_mus_c2', 'LDD     >hsp_fm_cnt', 'SUBD    >hsp_mus_seen', `CMPD    #${spf}`, 'BLO     hsp_mus_c3',
    'LDD     >hsp_mus_seen', `ADDD    #${spf}`, 'STD     >hsp_mus_seen', 'LBSR    hsp_mus_frame', 'DEC     >hsp_mus_k', 'BNE     hsp_mus_c2',
    'LDD     >hsp_fm_cnt', 'STD     >hsp_mus_seen', 'hsp_mus_c3', 'TST     >hsp_mus_on', 'BEQ     hsp_mus_c5', 'LBRA    hsp_mus_scale', 'hsp_mus_c5', 'RTS');
  o('hsp_snd_end', ...(music ? ['LBSR    hsp_mus_clock'] : []), 'TST     >hsp_snd_on', 'BEQ     hsp_snd_kick',
    'DEC     >hsp_snd_on', 'BEQ     hsp_snd_kick',
    'LDD     >hsp_snd_p', 'ADDD    >hsp_snd_dp', 'STD     >hsp_snd_p', 'LDA     >hsp_snd_vol', 'SUBA    >hsp_snd_dvol', 'BHI     hsp_snd_e2', 'CLR     >hsp_snd_on', 'BRA     hsp_snd_kick',
    'hsp_snd_e2', 'STA     >hsp_snd_vol', 'BRA     hsp_snd_kick');
  // hsp_snd_kick(): point the timer and the FIRQ at what should sound now: the effect, the music, or nothing.
  // hsp_snd_calib: (once, interrupts masked) how this GIME's timer counts. A reload of n gives a period of n, n+1 or
  // n+2 ticks depending on the chip (Gataga's MTCAL, after Color Baseball 2's TCALIB); the counts here assume n+1, so
  // hsp_snd_adj becomes +1, 0 or -1. It times 8 periods of reloads 3 and 7 on the line clock with a polling loop: the
  // difference is 4 lines a period whatever the CPU's speed, and reload 3's share of it gives the extra. If the timer
  // never signals, it gives up (adj 0) rather than hang.
  o('hsp_snd_calib', 'INC     >hsp_snd_cal', 'LDA     #$20', 'STA     >$FF93', 'CLR     >$FF91',
    'LDB     #3', 'BSR     hsp_cal_t', 'BCS     hsp_cal_x', 'PSHS    X', 'LDB     #7', 'BSR     hsp_cal_t', 'BCS     hsp_cal_f',
    'TFR     X,D', 'SUBD    ,S', 'PSHS    D', 'LDD     2,S', 'LSLB', 'ROLA', 'LSLB', 'ROLA', 'LSLB', 'ROLA', 'STD     2,S',
    'LDD     ,S', 'LSLB', 'ROLA', 'LSLB', 'ROLA', 'LSLB', 'ROLA', 'SUBD    ,S', 'LDX     #1', 'CMPD    2,S', 'BHI     hsp_cal_d',
    'ADDD    ,S', 'ADDD    ,S', 'LDX     #0', 'CMPD    2,S', 'BHI     hsp_cal_d', 'LDX     #-1',
    'hsp_cal_d', 'STX     >hsp_snd_adj', 'LEAS    2,S', 'hsp_cal_f', 'LEAS    2,S', 'hsp_cal_x', 'CLR     >$FF95', 'CLR     >$FF94', 'CLR     >$FF93', 'RTS',
    // X = polling passes (18 cycles each) over 8 periods of reload B; carry set if the timer never signals
    'hsp_cal_t', 'CLRA', 'STB     >$FF95', 'STA     >$FF94', 'LDA     >$FF93', 'LDX     #0',
    'hsp_cal_0', 'LDA     >$FF93', 'BITA    #$20', 'BNE     hsp_cal_1s', 'LEAX    -1,X', 'BNE     hsp_cal_0', 'BRA     hsp_cal_9',
    'hsp_cal_1s', 'LDX     #0', 'LDB     #8',
    'hsp_cal_1', 'LDA     >$FF93', 'BITA    #$20', 'BNE     hsp_cal_2', 'LEAX    1,X', 'BNE     hsp_cal_1', 'hsp_cal_9', 'ORCC    #1', 'RTS',
    'hsp_cal_2', 'DECB', 'BNE     hsp_cal_1', 'ANDCC   #$FE', 'RTS');
  o('hsp_snd_kick', 'PSHS    CC', 'ORCC    #$50', 'TST     >hsp_snd_cal', 'BNE     hsp_snd_kc', 'LBSR    hsp_snd_calib', 'hsp_snd_kc', 'TST     >hsp_snd_on', 'BEQ     hsp_snd_k2',
    // the effect: its two DAC levels, its handler and clock, and its count
    'LDA     #$80', 'ADDA    >hsp_snd_vol', 'ANDA    #$FC', 'STA     >hsp_snd_hi', 'LDB     #$80', 'SUBB    >hsp_snd_vol', 'ANDB    #$FC', 'STB     >hsp_snd_lo',
    'EORB    >hsp_snd_hi', 'STB     >hsp_snd_tog', 'LDB     >hsp_snd_lvl', 'CMPB    #$80', 'BHI     hsp_snd_k0', 'LDA     >hsp_snd_lo', 'hsp_snd_k0', 'STA     >hsp_snd_lvl',
    'LDX     #hsp_fe', 'LDA     >hsp_snd_kind', 'BITA    #1', 'BEQ     hsp_snd_k1', 'LDX     #hsp_fn', 'hsp_snd_k1', 'STX     >$FEF5',
    'LDB     #$20', 'BITA    #2', 'BEQ     *+3', 'CLRB', 'STB     >$FF91',
    'LDD     >hsp_snd_p', 'LSRA', 'RORB', 'LSRA', 'RORB', 'LSRA', 'RORB', 'LSRA', 'RORB', 'ADDD    >hsp_snd_adj', 'STB     >$FF95', 'STA     >$FF94',
    'LDA     #1', 'BRA     hsp_snd_k4',
    'hsp_snd_k2', ...(music ? ['TST     >hsp_mus_on', 'BEQ     hsp_snd_k3', 'LDA     >hsp_snd_mode', 'CMPA    #2', 'BEQ     hsp_snd_kx',
      'LDX     #hsp_fm', 'STX     >$FEF5', 'LDB     #$20', 'STB     >$FF91', `LDD     #${musicCount()}`, 'ADDD    >hsp_snd_adj', 'STB     >$FF95', 'STA     >$FF94', 'LDA     #2', 'BRA     hsp_snd_k4'] : []),
    // nothing to play: stop the timer, rest the DAC at its middle and switch the sound off
    'hsp_snd_k3', 'TST     >hsp_snd_mode', 'BEQ     hsp_snd_kx', 'CLR     >hsp_snd_mode', 'CLR     >$FF93', 'CLR     >$FF94', 'CLR     >$FF95',
    'LDA     #$80', 'STA     >$FF20', 'LDA     >$FF23', 'ANDA    #$F7', 'STA     >$FF23', 'hsp_snd_kx', 'PULS    CC,PC',
    // something plays: if the sound was off, switch it on (the multiplexer to the DAC, no PIA interrupt that could
    // also pull FIRQ, the GIME's FIRQ on for its timer only); then let FIRQ through when the caller returns
    'hsp_snd_k4', 'TST     >hsp_snd_mode', 'BNE     hsp_snd_k5', 'STA     >hsp_snd_mode',
    'LDA     #$7E', 'STA     >$FEF4', 'LDA     >$FF01', 'ANDA    #$F6', 'STA     >$FF01', 'LDA     >$FF03', 'ANDA    #$F6', 'STA     >$FF03',
    'LDA     >$FF21', 'ANDA    #$FE', 'STA     >$FF21', 'LDA     >$FF23', 'ANDA    #$FE', 'ORA     #$08', 'STA     >$FF23', 'LDA     >$FF22', 'LDA     >$FF20',
    'LDA     #$58', 'STA     >$FF90', 'LDA     #$20', 'STA     >$FF93', 'BRA     hsp_snd_k6',
    'hsp_snd_k5', 'STA     >hsp_snd_mode', 'hsp_snd_k6', 'PULS    A', 'ANDA    #$BF', 'PSHS    A', 'PULS    CC,PC');
  if (music) L.push(...musicAssembly(music));
  L.push('        SECTION .bss');
  if (music) for (const [name, size] of [['on', 1], ['loop', 1], ['ptr', 2], ['start', 2], ['wait', 1], ['ab', 1],
    ['an', 1], ['nlen', 1], ['nt', 1], ['seen', 2], ['k', 1],
    ['ac', 1], ['chn', 1], ['chi', 1], ['ch', 3], ['pwd', 1], ['ba', 2], ['age', 1], ['vph', 1], ['nz', 1],
    ['sb', 1], ['sc', 1], ['v', 1], ['n', 1], ['rc', 1], ['ret', 2]]) L.push(`hsp_mus_${name}`, `        RMB     ${size}`);
  for (const [name, size] of [['on', 1], ['mode', 1], ['kind', 1], ['prio', 1], ['p', 2], ['dp', 2], ['vol', 1], ['dvol', 1], ['hi', 1], ['lo', 1], ['tog', 1], ['lfsr', 2], ['lvl', 1], ['adj', 2], ['cal', 1]]) L.push(`hsp_snd_${name}`, `        RMB     ${size}`);
  L.push('');
  return L.join('\n');
}

// The FIRQ handlers (hsp_firq.asm, linked in the main image). FIRQ stacks only PC and CC, so each saves what it uses.
// Reading $FF93 tells the GIME the interrupt was seen.
export function firqAssembly(music = null) {
  const L = [];
  const o = (...lines) => L.push(...lines.map(line => (/^hsp_/.test(line) ? line : '        ' + line)));
  L.push('        SECTION .text', '        EXPORT  hsp_fe', '        EXPORT  hsp_fn',
    '        IMPORT  hsp_snd_lvl', '        IMPORT  hsp_snd_tog', '        IMPORT  hsp_snd_hi', '        IMPORT  hsp_snd_lo', '        IMPORT  hsp_snd_lfsr');
  // hsp_fe: a square wave: flip between the two levels (about 55 cycles with the FIRQ itself).
  o('hsp_fe', 'PSHS    A', 'LDA     >$FF93', 'LDA     >hsp_snd_lvl', 'EORA    >hsp_snd_tog', 'STA     >hsp_snd_lvl', 'STA     >$FF20', 'PULS    A', 'RTI');
  // hsp_fn: noise: a new random level, high or low, and the DAC moves halfway to it (a low-pass filter, as Gataga's
  // explosion: a rumble, not a hiss; about 90 cycles).
  o('hsp_fn', 'PSHS    D', 'LDA     >$FF93', 'LDD     >hsp_snd_lfsr', 'LSRA', 'RORB', 'BCC     hsp_fn1', 'EORA    #$B4', 'hsp_fn1', 'STD     >hsp_snd_lfsr',
    'LDA     >hsp_snd_hi', 'BCS     hsp_fn2', 'LDA     >hsp_snd_lo', 'hsp_fn2', 'ADDA    >hsp_snd_lvl', 'RORA', 'ANDA    #$FC', 'STA     >hsp_snd_lvl', 'STA     >$FF20', 'PULS    D', 'RTI');
  if (music) {
    L.push('        EXPORT  hsp_fm');
    for (const n of ['an', 'nt', 'nz']) L.push(`        IMPORT  hsp_mus_${n}`);
    // hsp_fm: one sample of the music. As in the owner's Kabomb, the values the frame step changes (the three voices'
    // phase steps, the drum's, the pulse width, the lead's volume and the mix's center) are kept in the instructions
    // themselves (hsp_fm_<name>+1), and so are the four phases and the running sum, so nothing is multiplied and little
    // is loaded: about 150 cycles with the FIRQ's entry, 16 more while a drum sounds (the drum is a branch the frame
    // step patches: BRA skips it, BRN falls into it). In order: the drum (its level x, +-volume: a tone flips it
    // each time its phase wraps, noise takes a random sign; at each change the output moves halfway to it, y += (x - y)
    // / 2), then the center, the pulse lead (its volume while the phase is past the width), the chord voice and the bass
    // from their scaled tables (phase / 4: 64 entries).
    o('hsp_fm', 'PSHS    D,X', 'LDA     >$FF93', 'INC     >hsp_fm_cnt+1', 'BNE     hsp_fm0', 'INC     >hsp_fm_cnt', 'hsp_fm0',
      'hsp_fm_nb', 'BRA     hsp_fmv',
      'hsp_fm_pn', 'LDD     #0', 'hsp_fm_in', 'ADDD    #0', 'STD     >hsp_fm_pn+1', 'BCC     hsp_fmv',
      'TST     >hsp_mus_nt', 'BEQ     hsp_fm4', 'NEG     >hsp_mus_nz', 'BRA     hsp_fm6',
      'hsp_fm4', 'LDD     >hsp_snd_lfsr', 'LSRA', 'RORB', 'BCC     hsp_fm5', 'EORA    #$B4', 'hsp_fm5', 'STD     >hsp_snd_lfsr', 'LDA     >hsp_mus_an', 'BCS     hsp_fm5a', 'NEGA', 'hsp_fm5a', 'STA     >hsp_mus_nz',
      'hsp_fm6', 'LDA     >hsp_mus_nz', 'SUBA    >hsp_fm_ny+1', 'ASRA', 'ADDA    >hsp_fm_ny+1', 'STA     >hsp_fm_ny+1',
      'hsp_fmv', 'hsp_fm_pa', 'LDD     #0', 'hsp_fm_ia', 'ADDD    #0', 'STD     >hsp_fm_pa+1', 'hsp_fm_bias', 'LDB     #0', 'hsp_fm_ny', 'ADDB    #0',
      'hsp_fm_pw', 'CMPA    #0', 'BLO     hsp_fm1', 'hsp_fm_aa', 'ADDB    #0', 'hsp_fm1', 'STB     >hsp_fm_s2+1', 'LDX     #hsp_fm_tb',
      'hsp_fm_pc', 'LDD     #0', 'hsp_fm_ic', 'ADDD    #0', 'STD     >hsp_fm_pc+1', 'LSRA', 'LSRA', 'ORA     #$40', 'LDB     A,X', 'hsp_fm_s2', 'ADDB    #0', 'STB     >hsp_fm_s3+1',
      'hsp_fm_pb', 'LDD     #0', 'hsp_fm_ib', 'ADDD    #0', 'STD     >hsp_fm_pb+1', 'LSRA', 'LSRA', 'LDB     A,X', 'hsp_fm_s3', 'ADDB    #0',
      'ANDB    #$FC', 'STB     >$FF20', 'PULS    D,X', 'RTI');
    for (const n of ['ia', 'ic', 'ib', 'in', 'pw', 'aa', 'bias', 'ny', 'nb']) L.push(`        EXPORT  hsp_fm_${n}`);
    L.push('        EXPORT  hsp_fm_cnt', `hsp_fm_tb EQU ${TB}`, `hsp_fm_tc EQU ${TC}`, '        SECTION .bss', 'hsp_fm_t', '        RMB     1', 'hsp_fm_cnt', '        RMB     2');
  }
  L.push('');
  return L.join('\n');
}
