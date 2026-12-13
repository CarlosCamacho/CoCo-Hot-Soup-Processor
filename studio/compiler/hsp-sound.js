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
];

const word = v => [(v >> 8) & 255, v & 255];
const fcb = bytes => `        FCB     ${bytes.map(v => '$' + v.toString(16).padStart(2, '0')).join(',')}`;

export function soundAssembly() {
  const L = [];
  L.push('        SECTION .text', '        EXPORT  hsp_sfx', '        EXPORT  hsp_snd_begin', '        EXPORT  hsp_snd_step', '        EXPORT  hsp_snd_end');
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
  L.push('hsp_snd_begin', '        TST     >hsp_snd_on', '        BEQ     hsp_snd_bx', '        LDA     #1', '        STA     >hsp_snd_open',
    '        LDA     >$FF01', '        ANDA    #$F7', '        STA     >$FF01', '        LDA     >$FF03', '        ANDA    #$F7', '        STA     >$FF03',
    '        LDA     >$FF23', '        ORA     #$08', '        STA     >$FF23', '        LDA     #$80', '        STA     >$FF20', 'hsp_snd_bx', '        RTS');
  // hsp_snd_step(): one sample, called from the wait loops. Returns at once when nothing is playing.
  L.push('hsp_snd_step', '        TST     >hsp_snd_open', '        BEQ     hsp_snd_sx',
    '        LDD     >hsp_snd_ph', '        ADDD    >hsp_snd_freq', '        STD     >hsp_snd_ph', '        BCC     hsp_snd_out',
    '        TST     >hsp_snd_kind', '        BNE     hsp_snd_noise', '        COM     >hsp_snd_lvl', '        BRA     hsp_snd_out',
    'hsp_snd_noise', '        LDD     >hsp_snd_lfsr', '        LSRA', '        RORB', '        BCC     hsp_snd_nb', '        EORA    #$B4', '        STD     >hsp_snd_lfsr', '        LDA     #$FF', '        BRA     hsp_snd_sl',
    'hsp_snd_nb', '        STD     >hsp_snd_lfsr', '        LDA     #0', 'hsp_snd_sl', '        STA     >hsp_snd_lvl',
    'hsp_snd_out', '        LDA     >hsp_snd_lvl', '        BEQ     hsp_snd_lo', '        LDA     #$80', '        ADDA    >hsp_snd_vol', '        BRA     hsp_snd_w',
    'hsp_snd_lo', '        LDA     #$80', '        SUBA    >hsp_snd_vol', 'hsp_snd_w', '        STA     >$FF20', '        LDB     #60', 'hsp_snd_d', '        DECB', '        BNE     hsp_snd_d', 'hsp_snd_sx', '        RTS');
  // hsp_snd_end(): the field wait is over. Close the gate, put the DAC back to the middle, and age the effect by a frame.
  L.push('hsp_snd_end', '        TST     >hsp_snd_open', '        BEQ     hsp_snd_ex', '        CLR     >hsp_snd_open',
    '        LDA     >$FF23', '        ANDA    #$F7', '        STA     >$FF23', '        LDA     #$80', '        STA     >$FF20',
    '        DEC     >hsp_snd_on', '        BEQ     hsp_snd_ex',
    '        LDD     >hsp_snd_freq', '        ADDD    >hsp_snd_dfreq', '        STD     >hsp_snd_freq', '        CMPD    #512', '        BLO     hsp_snd_stop',
    '        LDA     >hsp_snd_vol', '        SUBA    >hsp_snd_dvol', '        BLS     hsp_snd_stop', '        STA     >hsp_snd_vol', '        RTS',
    'hsp_snd_stop', '        CLR     >hsp_snd_on', 'hsp_snd_ex', '        RTS');
  L.push('        SECTION .bss');
  for (const [name, size] of [['on', 1], ['open', 1], ['kind', 1], ['prio', 1], ['freq', 2], ['dfreq', 2], ['vol', 1], ['dvol', 1], ['ph', 2], ['lfsr', 2], ['lvl', 1]]) L.push(`hsp_snd_${name}`, `        RMB     ${size}`);
  L.push('');
  return L.join('\n');
}
