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
// - Music (hsp-music.js) runs the timer at a fixed SAMPLE_RATE, and each FIRQ mixes a sawtooth lead, a triangle bass and the drums; the tune keeps time by the samples played.
//   That costs about a third of the CPU, so it suits a menu or a pause. An effect plays over the music (which keeps its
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

// Drums for the music's noise voice: noise rate (phase step), loudness and frames, for kick, snare, hat and crash.
// The noise shares the effects' random generator, which mmplay seeds: unseeded (zero) it never changed, so on a fresh
// start the drums were dull clicks and after a game's explosions loud hiss (owner, VCCA: "very noisy" after a game).
// They are kept soft and short so the tune stays in front.
// The kick is a tone (a low square thump, about 70 Hz), not noise (owner: "drums with less noise"); the rest are short,
// quiet noise.
const drums = [null, { rate: 1800, amp: 30, frames: 3, tone: true }, { rate: 20000, amp: 14, frames: 2 }, { rate: 60000, amp: 6, frames: 1 }, { rate: 45000, amp: 10, frames: 4 }];
// A sawtooth lead (A, owner's choice) and a triangle bass (B): a voice's level runs 0..its volume; the mix is centered on
// the DAC's middle.
const VOL_A = 68, VOL_B = 60, FLOOR_A = 32, FLOOR_B = 40;

function musicAssembly({ tunes }) {
  const L = [];
  const o = (...lines) => L.push(...lines.map(line => (/^hsp_/.test(line) ? line : '        ' + line)));
  const ids = [...tunes.keys()];
  const top = Math.max(...ids) + 1;
  // hsp_mmplay(id): start tune id from its beginning.
  o('hsp_mmplay', 'LDD     2,S', `CMPD    #${top}`, 'BHS     hsp_mus_px', 'LSLB', 'LDX     #hsp_mus_tab', 'ABX', 'LDX     ,X', 'BEQ     hsp_mus_px',
    'LDA     ,X+', 'STA     >hsp_mus_loop', 'STX     >hsp_mus_start', 'LDA     ,X+', 'STA     >hsp_mus_wait', 'STX     >hsp_mus_ptr',
    'CLR     >hsp_mus_aa', 'CLR     >hsp_mus_ab', 'CLR     >hsp_mus_an', 'LDA     #$80', 'STA     >hsp_mus_bias', 'LDD     #$ACE1', 'STD     >hsp_snd_lfsr', 'LDA     #1', 'STA     >hsp_mus_on', 'LBRA    hsp_snd_kick', 'hsp_mus_px', 'RTS');
  o('hsp_mmstop', 'CLR     >hsp_mus_on', 'CLR     >hsp_mus_aa', 'CLR     >hsp_mus_ab', 'CLR     >hsp_mus_an', 'LBRA    hsp_snd_kick');
  // hsp_mus_frame: once a redraw. The notes fade a little each frame; then the events that are due.
  o('hsp_mus_frame', 'TST     >hsp_mus_on', 'BEQ     hsp_mus_fr', 'PSHS    U',
    'LDA     >hsp_mus_aa', `CMPA    #${FLOOR_A}`, 'BLS     hsp_mus_f1', 'SUBA    #4', 'STA     >hsp_mus_aa', 'hsp_mus_f1',
    'LDA     >hsp_mus_ab', `CMPA    #${FLOOR_B}`, 'BLS     hsp_mus_f2', 'SUBA    #2', 'STA     >hsp_mus_ab', 'hsp_mus_f2',
    'TST     >hsp_mus_nlen', 'BEQ     hsp_mus_f3', 'DEC     >hsp_mus_nlen', 'BNE     hsp_mus_f3', 'CLR     >hsp_mus_an', 'hsp_mus_f3',
    'DEC     >hsp_mus_wait', 'BNE     hsp_mus_fx',
    'hsp_mus_ev', 'LDX     >hsp_mus_ptr', 'LDA     ,X+', 'CMPA    #$FF', 'BEQ     hsp_mus_end', 'CMPA    #$C0', 'BHS     hsp_mus_nx', 'CMPA    #$80', 'BHS     hsp_mus_dr',
    'CMPA    #$40', 'BHS     hsp_mus_vb',
    // voice A
    'TSTA', 'BEQ     hsp_mus_aoff', 'LSLA', 'LDU     #hsp_mus_pt', 'LDD     A,U', 'STD     >hsp_mus_ia', `LDA     #${VOL_A}`, 'STA     >hsp_mus_aa', 'BRA     hsp_mus_nx',
    'hsp_mus_aoff', 'CLR     >hsp_mus_aa', 'BRA     hsp_mus_nx',
    'hsp_mus_vb', 'ANDA    #$3F', 'BEQ     hsp_mus_boff', 'LSLA', 'LDU     #hsp_mus_pt', 'LDD     A,U', 'STD     >hsp_mus_ib', `LDA     #${VOL_B}`, 'STA     >hsp_mus_ab', 'BRA     hsp_mus_nx',
    'hsp_mus_boff', 'CLR     >hsp_mus_ab', 'BRA     hsp_mus_nx',
    'hsp_mus_dr', 'ANDA    #7', 'LDB     #4', 'MUL', 'LDU     #hsp_mus_dt', 'LEAU    D,U', 'LDD     ,U', 'STD     >hsp_mus_in', 'LDD     2,U', 'STA     >hsp_mus_an', 'TFR     B,A', 'ANDA    #$80', 'STA     >hsp_mus_nt', 'ANDB    #$7F', 'STB     >hsp_mus_nlen',
    'hsp_mus_nx', 'LDA     ,X+', 'STX     >hsp_mus_ptr', 'STA     >hsp_mus_wait', 'TSTA', 'BEQ     hsp_mus_ev', 'hsp_mus_fx', 'PULS    U', 'hsp_mus_fr', 'LDA     >hsp_mus_aa', 'ADDA    >hsp_mus_ab', 'LSRA', 'NEGA', 'ADDA    #$80', 'STA     >hsp_mus_bias', 'RTS',
    'hsp_mus_end', 'TST     >hsp_mus_loop', 'BNE     hsp_mus_lp', 'BSR     hsp_mmstop', 'BRA     hsp_mus_fx',
    'hsp_mus_lp', 'LDX     >hsp_mus_start', 'LDA     ,X+', 'STX     >hsp_mus_ptr', 'STA     >hsp_mus_wait', 'BRA     hsp_mus_fx');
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
  if (music) for (const n of ['pa', 'ia', 'aa', 'pb', 'ib', 'ab', 'pn', 'in', 'an', 'nt', 'bias']) L.push(`        EXPORT  hsp_mus_${n}`);
  L.push('        EXPORT  hsp_snd_kick', '        IMPORT  hsp_fe', '        IMPORT  hsp_fn');
  if (music) L.push('        IMPORT  hsp_fm', '        IMPORT  hsp_fm_cnt');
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
  if (music) o('hsp_mus_clock', 'LDA     >hsp_snd_mode', 'CMPA    #2', 'BEQ     hsp_mus_c1', 'LDD     >hsp_fm_cnt', 'STD     >hsp_mus_seen', 'LBRA    hsp_mus_frame',
    'hsp_mus_c1', 'LDA     #8', 'STA     >hsp_mus_k', 'hsp_mus_c2', 'LDD     >hsp_fm_cnt', 'SUBD    >hsp_mus_seen', `CMPD    #${spf}`, 'BLO     hsp_mus_c3',
    'LDD     >hsp_mus_seen', `ADDD    #${spf}`, 'STD     >hsp_mus_seen', 'LBSR    hsp_mus_frame', 'DEC     >hsp_mus_k', 'BNE     hsp_mus_c2',
    'LDD     >hsp_fm_cnt', 'STD     >hsp_mus_seen', 'hsp_mus_c3', 'RTS');
  o('hsp_snd_end', ...(music ? ['LBSR    hsp_mus_clock'] : []), 'TST     >hsp_snd_on', 'BEQ     hsp_snd_kick',
    'DEC     >hsp_snd_on', 'BEQ     hsp_snd_kick',
    'LDD     >hsp_snd_p', 'ADDD    >hsp_snd_dp', 'STD     >hsp_snd_p', 'LDA     >hsp_snd_vol', 'SUBA    >hsp_snd_dvol', 'BHI     hsp_snd_e2', 'CLR     >hsp_snd_on', 'BRA     hsp_snd_kick',
    'hsp_snd_e2', 'STA     >hsp_snd_vol');
  // hsp_snd_kick(): point the timer and the FIRQ at what should sound now: the effect, the music, or nothing.
  o('hsp_snd_kick', 'PSHS    CC', 'ORCC    #$50', 'TST     >hsp_snd_on', 'BEQ     hsp_snd_k2',
    // the effect: its two DAC levels, its handler and clock, and its count
    'LDA     #$80', 'ADDA    >hsp_snd_vol', 'ANDA    #$FC', 'STA     >hsp_snd_hi', 'LDB     #$80', 'SUBB    >hsp_snd_vol', 'ANDB    #$FC', 'STB     >hsp_snd_lo',
    'EORB    >hsp_snd_hi', 'STB     >hsp_snd_tog', 'LDB     >hsp_snd_lvl', 'CMPB    #$80', 'BHI     hsp_snd_k0', 'LDA     >hsp_snd_lo', 'hsp_snd_k0', 'STA     >hsp_snd_lvl',
    'LDX     #hsp_fe', 'LDA     >hsp_snd_kind', 'BITA    #1', 'BEQ     hsp_snd_k1', 'LDX     #hsp_fn', 'hsp_snd_k1', 'STX     >$FEF5',
    'LDB     #$20', 'BITA    #2', 'BEQ     *+3', 'CLRB', 'STB     >$FF91',
    'LDD     >hsp_snd_p', 'LSRA', 'RORB', 'LSRA', 'RORB', 'LSRA', 'RORB', 'LSRA', 'RORB', 'STB     >$FF95', 'STA     >$FF94',
    'LDA     #1', 'BRA     hsp_snd_k4',
    'hsp_snd_k2', ...(music ? ['TST     >hsp_mus_on', 'BEQ     hsp_snd_k3', 'LDA     >hsp_snd_mode', 'CMPA    #2', 'BEQ     hsp_snd_kx',
      'LDX     #hsp_fm', 'STX     >$FEF5', 'LDB     #$20', 'STB     >$FF91', `LDD     #${musicCount()}`, 'STB     >$FF95', 'STA     >$FF94', 'LDA     #2', 'BRA     hsp_snd_k4'] : []),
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
  if (music) for (const [name, size] of [['on', 1], ['loop', 1], ['ptr', 2], ['start', 2], ['wait', 1], ['pa', 2], ['ia', 2], ['aa', 1], ['pb', 2], ['ib', 2], ['ab', 1],
    ['pn', 2], ['in', 2], ['an', 1], ['nlen', 1], ['nt', 1], ['bias', 1], ['seen', 2], ['k', 1]]) L.push(`hsp_mus_${name}`, `        RMB     ${size}`);
  for (const [name, size] of [['on', 1], ['mode', 1], ['kind', 1], ['prio', 1], ['p', 2], ['dp', 2], ['vol', 1], ['dvol', 1], ['hi', 1], ['lo', 1], ['tog', 1], ['lfsr', 2], ['lvl', 1]]) L.push(`hsp_snd_${name}`, `        RMB     ${size}`);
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
  // hsp_fn: noise: a new random level, high or low (about 75 cycles).
  o('hsp_fn', 'PSHS    D', 'LDA     >$FF93', 'LDD     >hsp_snd_lfsr', 'LSRA', 'RORB', 'BCC     hsp_fn1', 'EORA    #$B4', 'hsp_fn1', 'STD     >hsp_snd_lfsr',
    'LDA     >hsp_snd_hi', 'BCS     hsp_fn2', 'LDA     >hsp_snd_lo', 'hsp_fn2', 'STA     >$FF20', 'PULS    D', 'RTI');
  if (music) {
    L.push('        EXPORT  hsp_fm');
    for (const n of ['pa', 'ia', 'aa', 'pb', 'ib', 'ab', 'pn', 'in', 'an', 'nt', 'bias']) L.push(`        IMPORT  hsp_mus_${n}`);
    // hsp_fm: one sample of the music: a sawtooth lead (from hsp_fm_saw, times its volume: bright, the owner's choice) and a triangle bass (the phase folded to 0..254 first: soft, since a square wave sampled this slowly folds
    // its harmonics back down as harsh, out-of-tune tones), then the drum if one is sounding: a tone flips its level
    // each time its phase wraps, noise takes a random one.
    o('hsp_fm', 'PSHS    D,X', 'LDA     >$FF93', 'INC     >hsp_fm_cnt+1', 'BNE     hsp_fm0', 'INC     >hsp_fm_cnt', 'hsp_fm0',
      'LDD     >hsp_mus_pa', 'ADDD    >hsp_mus_ia', 'STD     >hsp_mus_pa', 'LDX     #hsp_fm_saw+128', 'LDB     A,X', 'LDA     >hsp_mus_aa', 'MUL', 'STA     >hsp_fm_t',
      'LDD     >hsp_mus_pb', 'ADDD    >hsp_mus_ib', 'STD     >hsp_mus_pb', 'TSTA', 'BPL     hsp_fm3', 'COMA', 'hsp_fm3', 'LSLA', 'LDB     >hsp_mus_ab', 'MUL',
      'ADDA    >hsp_fm_t', 'ADDA    >hsp_mus_bias', 'TFR     A,B',
      'TST     >hsp_mus_an', 'BEQ     hsp_fm9', 'PSHS    B', 'LDD     >hsp_mus_pn', 'ADDD    >hsp_mus_in', 'STD     >hsp_mus_pn', 'PULS    B', 'BCC     hsp_fm7', 'TST     >hsp_mus_nt', 'BEQ     hsp_fm4', 'INC     >hsp_fm_nl', 'BRA     hsp_fm7', 'hsp_fm4',
      // the noise level changes when its phase wraps (its pitch): a new random bit
      'PSHS    B', 'LDD     >hsp_snd_lfsr', 'LSRA', 'RORB', 'BCC     hsp_fm5', 'EORA    #$B4', 'hsp_fm5', 'STD     >hsp_snd_lfsr', 'PULS    B', 'ROL     >hsp_fm_nl',
      'hsp_fm7', 'LDA     >hsp_fm_nl', 'BITA    #1', 'BEQ     hsp_fm8', 'ADDB    >hsp_mus_an', 'BRA     hsp_fm9', 'hsp_fm8', 'SUBB    >hsp_mus_an',
      'hsp_fm9', 'ANDB    #$FC', 'STB     >$FF20', 'PULS    D,X', 'RTI');
    // The lead's wave: a sawtooth made of its first three harmonics only (1, 1/2, 1/3), so a high note's upper harmonics
    // do not fold back below the 2,550 Hz limit of 5,100 samples a second as out-of-tune buzz. Indexed by the phase's
    // high byte as a signed offset from the table's middle.
    const saw = [];
    for (let p = 0; p < 256; p++) { let v = 0; for (let n = 1; n <= 3; n++) v -= Math.sin(2 * Math.PI * n * p / 256) / n; saw.push(v); }   // (minus: it climbs, then drops)
    const lo = Math.min(...saw), hi = Math.max(...saw);
    const tab = Array.from({ length: 256 }, (_, t) => Math.round(255 * (saw[(t + 128) & 255] - lo) / (hi - lo)));
    L.push('hsp_fm_saw');
    for (let i = 0; i < 256; i += 16) L.push('        FCB     ' + tab.slice(i, i + 16).join(','));
    L.push('        EXPORT  hsp_fm_cnt', '        SECTION .bss', 'hsp_fm_nl', '        RMB     1', 'hsp_fm_t', '        RMB     1', 'hsp_fm_cnt', '        RMB     2');
  }
  L.push('');
  return L.join('\n');
}
