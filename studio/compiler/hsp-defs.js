// Constants that every HSP program has without including anything. Real HSP gets them from common/hspdef.as, which it includes
// on its own; their values are the HSP language's documented constants (checked against the real runtime in
// conformance/hsp/hspdef.hsp). Each is a macro, so a program pays nothing for the ones it does not use.
// A constant for a feature that has no CoCo meaning (a window style, a font flag) is still defined: the command that would
// take it reports the unsupported feature, and a program that only passes it along keeps its value.
// hspdef.as also defines the ginfo_* names as macros for ginfo(n).
export const ginfoNames = {
  mx: 0, my: 1, act: 2, sel: 3, wx1: 4, wy1: 5, wx2: 6, wy2: 7, vx: 8, vy: 9, sizex: 10, sizey: 11, winx: 12, winy: 13, mesx: 14, mesy: 15,
  r: 16, g: 17, b: 18, paluse: 19, dispx: 20, dispy: 21, cx: 22, cy: 23, intid: 24, newid: 25, sx: 26, sy: 27,
};
// System variables whose value on a CoCo is fixed. 'hspstat' is the runtime-information flags (debug, console, Linux ...): none apply, so
// 0. The strings are empty because an RS-DOS disk has no folders and a CoCo no command line. 'refdval' is the real HSP leaves in
// a callback; nothing here sets it. They are mapped, not supported: a program that reads them gets the CoCo's answer.
export const stringConstants = ['refstr', 'dir_cur', 'dir_exe', 'dir_win', 'dir_sys', 'dir_cmdline', 'dir_desktop', 'dir_mydoc', 'dir_tv'];
export const realConstants = ['refdval'];
// System variables that read a PC and cannot mean anything on a CoCo: reading one stops the build with the reason (the
// alternative, a new variable that always reads 0, hides the mistake).
export const refusedSystemVariables = new Map([
  ...['mousex', 'mousey', 'mousew'].map(n => [n, 'the CoCo has no mouse position in this runtime; use stick and getkey']),
  ...['hwnd', 'hdc', 'hinstance'].map(n => [n, 'there is no window, device context or program instance handle']),
  ...['ginfo_accelx', 'ginfo_accely', 'ginfo_accelz', 'ginfo_gyrox', 'ginfo_gyroy', 'ginfo_gyroz'].map(n => [n, 'a CoCo has no accelerometer or gyroscope']),
  ...['objinfo_mode', 'objinfo_bmscr', 'objinfo_hwnd'].map(n => [n, 'there are no window objects (buttons, input boxes) to ask about']),
]);
export const predefinedConstants = [
  ['hspstat', 0],
  ['screen_normal', 0], ['screen_palette', 1], ['screen_hide', 2], ['screen_fixedsize', 4], ['screen_tool', 8], ['screen_frame', 16],
  ['celid_auto', -1], ['celid_reuse', -2],
  ['gmode_gdi', 0], ['gmode_mem', 1], ['gmode_rgb0', 2], ['gmode_alpha', 3], ['gmode_rgb0alpha', 4], ['gmode_add', 5], ['gmode_sub', 6], ['gmode_pixela', 7],
  ['mesopt_nocr', 1], ['mesopt_shadow', 2], ['mesopt_outline', 4], ['mesopt_light', 8], ['mesopt_gmode', 16],
  ['font_normal', 0], ['font_bold', 1], ['font_italic', 2], ['font_underline', 4], ['font_strikeout', 8], ['font_antialias', 16],
  ['objmode_normal', 0], ['objmode_guifont', 1], ['objmode_usefont', 2], ['objmode_usecolor', 4],
  ['gsquare_grad', -257],
  ['m_pi', Math.PI],
  ['hspver', 14092],           // 3.7c: the value the OpenHSP runtime used for checking reports
  ['ease_linear', 0], ['ease_quad_in', 1], ['ease_quad_out', 2], ['ease_quad_inout', 3],
  ['ease_cubic_in', 4], ['ease_cubic_out', 5], ['ease_cubic_inout', 6],
  ['ease_quartic_in', 7], ['ease_quartic_out', 8], ['ease_quartic_inout', 9],
  ['ease_bounce_in', 10], ['ease_bounce_out', 11], ['ease_bounce_inout', 12],
  ['ease_shake_in', 13], ['ease_shake_out', 14], ['ease_shake_inout', 15], ['ease_loop', 4096],
  ['notefind_match', 0], ['notefind_first', 1], ['notefind_instr', 2],
  ['objlayer_min', 0], ['objlayer_bg', 1], ['objlayer_normal', 2], ['objlayer_posteff', 3], ['objlayer_max', 4], ['objlayer_multi', 0x100],
  ['objlayer_cmdinit', 1], ['objlayer_cmdterm', 2], ['objlayer_cmdprmi', 3], ['objlayer_cmdprms', 4],
  ['objlayer_cmdprmd', 5], ['objlayer_cmddraw', 6], ['objlayer_cmdtime', 7],
  ['objlayer_info_axis', 5], ['objlayer_info_size', 6],
  ['varprop_xtype', 1], ['varprop_xvalue', 2], ['varprop_log', 4], ['varprop_logarray', 8],
];
