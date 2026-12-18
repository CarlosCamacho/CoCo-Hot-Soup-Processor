import { pitchTable } from './hsp-music.js';

// Sound effects for HSP programs on a double-buffered screen. UNQUALIFIED: model-tested only (the DAC writes are
// checked, nothing is heard).
//
// The CoCo 3's only sound is the 6-bit DAC at $FF20 (bits 7-2). A program with no interrupts has to write the samples
// itself, so this engine writes them during the time `redraw` would spend waiting for the next video field, which costs
// the game nothing. That time is not continuous (a burst of roughly a third of each frame), so a sound is a gated
// ~4 kHz square wave or noise, which suits arcade bleeps and explosions. `sfx n` starts effect n; its frames pass one
// per `redraw`.
//
// Effect table (8 bytes each): kind (bit 0: 1 = noise) and priority (the other bits, doubled; a new effect does not cut
// one that is playing unless its priority is at least as high), frames, start frequency (16 bit), change per frame (signed 16),
// volume (DAC steps, up to 124), volume change per frame. Frequency f is about freq * 0.033 Hz at the ~4.3 kHz sample rate.
export const effects = [
  // 0 shot: a quick falling chirp
  { kind: 0, prio: 1, frames: 5, freq: 42000, dfreq: -5200, vol: 44, dvol: 6 },
  // 1 explosion: noise that dies away
  { kind: 1, prio: 3, frames: 14, freq: 14000, dfreq: -700, vol: 100, dvol: 7 },
  // 2 hurt: a low rough buzz
  { kind: 0, prio: 4, frames: 10, freq: 7000, dfreq: -350, vol: 90, dvol: 8 },
  // 3 select: a short high blip
  { kind: 0, prio: 2, frames: 2, freq: 36000, dfreq: 0, vol: 60, dvol: 0 },
  // 4 start: rising
  { kind: 0, prio: 5, frames: 10, freq: 12000, dfreq: 3300, vol: 70, dvol: 3 },
  // 5 game over: slow fall
  { kind: 0, prio: 6, frames: 24, freq: 16000, dfreq: -560, vol: 90, dvol: 3 },
  // 6 ground blast: a deep rumble (slow noise), longer than the explosion in the air
  { kind: 1, prio: 3, frames: 20, freq: 4800, dfreq: -160, vol: 110, dvol: 5 },
  // 7 big explosion: loud noise that falls and dies away slowly
  { kind: 1, prio: 7, frames: 44, freq: 13000, dfreq: -250, vol: 124, dvol: 3 },
];

const word = v => [(v >> 8) & 255, v & 255];

// Drums for the music's noise voice: noise rate (phase step), loudness and frames, for kick, snare, hat and crash.
const drums = [null, { rate: 5000, amp: 44, frames: 3 }, { rate: 30000, amp: 40, frames: 4 }, { rate: 60000, amp: 22, frames: 1 }, { rate: 45000, amp: 36, frames: 10 }];
const VOL_A = 34, VOL_B = 30, FLOOR_A = 16, FLOOR_B = 20;

function musicAssembly({ tunes }) {
  const L = [];
  const o = (...lines) => L.push(...lines.map(line => (/^hsp_/.test(line) ? line : '        ' + line)));
  const ids = [...tunes.keys()];
  const top = Math.max(...ids) + 1;
  // hsp_mmplay(id): start tune id from its beginning.
  o('hsp_mmplay', 'LDD     2,S', `CMPD    #${top}`, 'BHS     hsp_mus_px', 'LSLB', 'LDX     #hsp_mus_tab', 'ABX', 'LDX     ,X', 'BEQ     hsp_mus_px',
    'LDA     ,X+', 'STA     >hsp_mus_loop', 'STX     >hsp_mus_start', 'LDA     ,X+', 'STA     >hsp_mus_wait', 'STX     >hsp_mus_ptr',
    'CLR     >hsp_mus_aa', 'CLR     >hsp_mus_ab', 'CLR     >hsp_mus_an', 'LDA     #1', 'STA     >hsp_mus_on', 'hsp_mus_px', 'RTS');
  o('hsp_mmstop', 'CLR     >hsp_mus_on', 'CLR     >hsp_mus_aa', 'CLR     >hsp_mus_ab', 'CLR     >hsp_mus_an', 'RTS');
  // hsp_mus_step: one sample of the three voices (called by hsp_snd_step when no effect is playing).
  o('hsp_mus_step', 'LDD     >hsp_mus_pa', 'ADDD    >hsp_mus_ia', 'STD     >hsp_mus_pa', 'LDB     #$80', 'TSTA', 'BMI     hsp_mus_a1', 'SUBB    >hsp_mus_aa', 'BRA     hsp_mus_a2',
    'hsp_mus_a1', 'ADDB    >hsp_mus_aa', 'hsp_mus_a2', 'STB     >hsp_mus_o',
    'LDD     >hsp_mus_pb', 'ADDD    >hsp_mus_ib', 'STD     >hsp_mus_pb', 'LDB     >hsp_mus_o', 'TSTA', 'BMI     hsp_mus_b1', 'SUBB    >hsp_mus_ab', 'BRA     hsp_mus_b2',
    'hsp_mus_b1', 'ADDB    >hsp_mus_ab', 'hsp_mus_b2', 'STB     >hsp_mus_o',
    // the noise voice takes the same time whether it is sounding or not, and whether its level changes, so the pitch of
    // the other two never wobbles when a drum plays
    'TST     >hsp_mus_an', 'BEQ     hsp_mus_q', 'LDD     >hsp_mus_pn', 'ADDD    >hsp_mus_in', 'STD     >hsp_mus_pn', 'PSHS    CC',
    'LDD     >hsp_snd_lfsr', 'LSRA', 'RORB', 'BCC     hsp_mus_n1', 'EORA    #$B4', 'hsp_mus_n1', 'STD     >hsp_snd_lfsr', 'PULS    CC', 'BCC     hsp_mus_n4', 'ANDB    #1', 'STB     >hsp_mus_nl', 'BRA     hsp_mus_n5',
    'hsp_mus_n4', 'BRN     hsp_mus_n4', 'NOP', 'NOP', 'NOP',
    'hsp_mus_n5', 'LDB     >hsp_mus_o', 'TST     >hsp_mus_nl', 'BEQ     hsp_mus_n6', 'ADDB    >hsp_mus_an', 'BRA     hsp_mus_n7', 'hsp_mus_n6', 'SUBB    >hsp_mus_an', 'BRN     hsp_mus_n6', 'hsp_mus_n7', 'STB     >hsp_mus_o',
    'BRA     hsp_mus_n9', 'hsp_mus_q', 'LDB     #18', 'hsp_mus_qd', 'DECB', 'BNE     hsp_mus_qd', 'NOP', 'NOP',
    'hsp_mus_n9', 'LDA     >hsp_mus_o', 'STA     >$FF20', 'LDB     #22', 'hsp_mus_d', 'DECB', 'BNE     hsp_mus_d', 'RTS');
  // hsp_mus_frame: once a redraw. The notes fade a little each frame; then the events that are due.
  o('hsp_mus_frame', 'TST     >hsp_mus_on', 'BEQ     hsp_mus_fr', 'PSHS    U',
    'LDA     >hsp_mus_aa', `CMPA    #${FLOOR_A}`, 'BLS     hsp_mus_f1', 'SUBA    #2', 'STA     >hsp_mus_aa', 'hsp_mus_f1',
    'LDA     >hsp_mus_ab', `CMPA    #${FLOOR_B}`, 'BLS     hsp_mus_f2', 'DECA', 'STA     >hsp_mus_ab', 'hsp_mus_f2',
    'TST     >hsp_mus_nlen', 'BEQ     hsp_mus_f3', 'DEC     >hsp_mus_nlen', 'BNE     hsp_mus_f3', 'CLR     >hsp_mus_an', 'hsp_mus_f3',
    'DEC     >hsp_mus_wait', 'BNE     hsp_mus_fx',
    'hsp_mus_ev', 'LDX     >hsp_mus_ptr', 'LDA     ,X+', 'CMPA    #$FF', 'BEQ     hsp_mus_end', 'CMPA    #$C0', 'BHS     hsp_mus_nx', 'CMPA    #$80', 'BHS     hsp_mus_dr',
    'CMPA    #$40', 'BHS     hsp_mus_vb',
    // voice A
    'TSTA', 'BEQ     hsp_mus_aoff', 'LSLA', 'LDU     #hsp_mus_pt', 'LDD     A,U', 'STD     >hsp_mus_ia', `LDA     #${VOL_A}`, 'STA     >hsp_mus_aa', 'BRA     hsp_mus_nx',
    'hsp_mus_aoff', 'CLR     >hsp_mus_aa', 'BRA     hsp_mus_nx',
    'hsp_mus_vb', 'ANDA    #$3F', 'BEQ     hsp_mus_boff', 'LSLA', 'LDU     #hsp_mus_pt', 'LDD     A,U', 'STD     >hsp_mus_ib', `LDA     #${VOL_B}`, 'STA     >hsp_mus_ab', 'BRA     hsp_mus_nx',
    'hsp_mus_boff', 'CLR     >hsp_mus_ab', 'BRA     hsp_mus_nx',
    'hsp_mus_dr', 'ANDA    #7', 'LDB     #4', 'MUL', 'LDU     #hsp_mus_dt', 'LEAU    D,U', 'LDD     ,U', 'STD     >hsp_mus_in', 'LDD     2,U', 'STA     >hsp_mus_an', 'STB     >hsp_mus_nlen',
    'hsp_mus_nx', 'LDA     ,X+', 'STX     >hsp_mus_ptr', 'STA     >hsp_mus_wait', 'TSTA', 'BEQ     hsp_mus_ev', 'hsp_mus_fx', 'PULS    U', 'hsp_mus_fr', 'RTS',
    'hsp_mus_end', 'TST     >hsp_mus_loop', 'BNE     hsp_mus_lp', 'BSR     hsp_mmstop', 'BRA     hsp_mus_fx',
    'hsp_mus_lp', 'LDX     >hsp_mus_start', 'LDA     ,X+', 'STX     >hsp_mus_ptr', 'STA     >hsp_mus_wait', 'BRA     hsp_mus_fx');
  // The note's phase step: notes 1-63 (two bytes each). Note 0 is never looked up (it is 'off').
  L.push('hsp_mus_pt');
  const pt = pitchTable();
  for (let i = 0; i < 64; i += 8) L.push('        FDB     ' + pt.slice(i, i + 8).join(','));
  L.push('hsp_mus_dt');
  for (const d of drums) L.push('        FDB     ' + (d ? `${d.rate}` : '0'), '        FCB     ' + (d ? `${d.amp},${d.frames}` : '0,0'));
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
  L.push('        SECTION .text', '        EXPORT  hsp_sfx', '        EXPORT  hsp_snd_begin', '        EXPORT  hsp_snd_step', '        EXPORT  hsp_snd_end');
  if (music) L.push('        EXPORT  hsp_mmplay', '        EXPORT  hsp_mmstop');
  L.push('hsp_snd_tab');
  for (const e of effects) L.push(fcb([e.kind | (e.prio << 1), e.frames, ...word(e.freq), ...word(e.dfreq & 0xffff), e.vol, e.dvol]));
  // hsp_sfx(n): start effect n (ignored if n is not an effect).
  L.push('hsp_sfx', '        LDB     3,S', `        CMPB    #${effects.length}`, '        BHS     hsp_sfx_x', '        LDA     #8', '        MUL', '        ADDD    #hsp_snd_tab', '        TFR     D,X',
    '        LDA     ,X', '        LSRA', '        TST     >hsp_snd_on', '        BEQ     hsp_sfx_go', '        CMPA    >hsp_snd_prio', '        BLO     hsp_sfx_x', 'hsp_sfx_go', '        STA     >hsp_snd_prio',
    '        LDA     ,X', '        ANDA    #1', '        STA     >hsp_snd_kind', '        LDA     1,X', '        STA     >hsp_snd_on', '        LDD     2,X', '        STD     >hsp_snd_freq', '        LDD     4,X', '        STD     >hsp_snd_dfreq',
    '        LDA     6,X', '        STA     >hsp_snd_vol', '        LDA     7,X', '        STA     >hsp_snd_dvol', '        LDD     #0', '        STD     >hsp_snd_ph', '        STA     >hsp_snd_lvl',
    '        LDD     >hsp_snd_lfsr', '        BNE     hsp_sfx_x', '        LDD     #$ACE1', '        STD     >hsp_snd_lfsr', 'hsp_sfx_x', '        RTS');
  // hsp_snd_begin(): at the start of a redraw. If an effect is playing, point the sound multiplexer at the DAC and open the
  // sound gate (the joystick code uses the same DAC, so the gate stays shut the rest of the time).
  L.push('hsp_snd_begin', '        LDA     >hsp_snd_on', ...(music ? ['        ORA     >hsp_mus_on'] : []), '        BEQ     hsp_snd_bx', '        LDA     #1', '        STA     >hsp_snd_open',
    '        LDA     >$FF01', '        ANDA    #$F7', '        STA     >$FF01', '        LDA     >$FF03', '        ANDA    #$F7', '        STA     >$FF03',
    '        LDA     >$FF23', '        ORA     #$08', '        STA     >$FF23', '        LDA     #$80', '        STA     >$FF20', 'hsp_snd_bx', '        RTS');
  // hsp_snd_step(): one sample, called from the wait loops. Returns at once when nothing is playing.
  L.push('hsp_snd_step', '        TST     >hsp_snd_open', '        BEQ     hsp_snd_sx', ...(music ? ['        TST     >hsp_snd_on', '        LBEQ    hsp_mus_step'] : []),
    '        LDD     >hsp_snd_ph', '        ADDD    >hsp_snd_freq', '        STD     >hsp_snd_ph', '        BCC     hsp_snd_out',
    '        TST     >hsp_snd_kind', '        BNE     hsp_snd_noise', '        COM     >hsp_snd_lvl', '        BRA     hsp_snd_out',
    'hsp_snd_noise', '        LDD     >hsp_snd_lfsr', '        LSRA', '        RORB', '        BCC     hsp_snd_nb', '        EORA    #$B4', '        STD     >hsp_snd_lfsr', '        LDA     #$FF', '        BRA     hsp_snd_sl',
    'hsp_snd_nb', '        STD     >hsp_snd_lfsr', '        LDA     #0', 'hsp_snd_sl', '        STA     >hsp_snd_lvl',
    'hsp_snd_out', '        LDA     >hsp_snd_lvl', '        BEQ     hsp_snd_lo', '        LDA     #$80', '        ADDA    >hsp_snd_vol', '        BRA     hsp_snd_w',
    'hsp_snd_lo', '        LDA     #$80', '        SUBA    >hsp_snd_vol', 'hsp_snd_w', '        STA     >$FF20', '        LDB     #60', 'hsp_snd_d', '        DECB', '        BNE     hsp_snd_d', 'hsp_snd_sx', '        RTS');
  // hsp_snd_end(): the field wait is over. Close the gate, put the DAC back to the middle, and age the effect by a frame.
  L.push('hsp_snd_end', ...(music ? ['        LBSR    hsp_mus_frame'] : []), '        TST     >hsp_snd_open', '        BEQ     hsp_snd_ex', '        CLR     >hsp_snd_open',
    '        LDA     >$FF23', '        ANDA    #$F7', '        STA     >$FF23', '        LDA     #$80', '        STA     >$FF20',
    '        TST     >hsp_snd_on', '        BEQ     hsp_snd_ex', '        DEC     >hsp_snd_on', '        BEQ     hsp_snd_ex',
    '        LDD     >hsp_snd_freq', '        ADDD    >hsp_snd_dfreq', '        STD     >hsp_snd_freq', '        CMPD    #512', '        BLO     hsp_snd_stop',
    '        LDA     >hsp_snd_vol', '        SUBA    >hsp_snd_dvol', '        BLS     hsp_snd_stop', '        STA     >hsp_snd_vol', '        RTS',
    'hsp_snd_stop', '        CLR     >hsp_snd_on', 'hsp_snd_ex', '        RTS');
  if (music) L.push(...musicAssembly(music));
  L.push('        SECTION .bss');
  if (music) for (const [name, size] of [['on', 1], ['loop', 1], ['ptr', 2], ['start', 2], ['wait', 1], ['pa', 2], ['ia', 2], ['aa', 1], ['pb', 2], ['ib', 2], ['ab', 1],
    ['pn', 2], ['in', 2], ['an', 1], ['nl', 1], ['nlen', 1], ['o', 1]]) L.push(`hsp_mus_${name}`, `        RMB     ${size}`);
  for (const [name, size] of [['on', 1], ['open', 1], ['kind', 1], ['prio', 1], ['freq', 2], ['dfreq', 2], ['vol', 1], ['dvol', 1], ['ph', 2], ['lfsr', 2], ['lvl', 1]]) L.push(`hsp_snd_${name}`, `        RMB     ${size}`);
  L.push('');
  return L.join('\n');
}
