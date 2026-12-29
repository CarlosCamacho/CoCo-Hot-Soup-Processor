// Commands that belong to the PC and have no meaning on a CoCo. They are refused with this reason, not with the generic
// "not supported yet" (which means a command that could work here but is not built). The full table is docs/DISPOSITIONS.md.
const gui = 'window controls: a CoCo screen has no buttons, boxes or other GUI objects';
const folders = 'RS-DOS disks have no folders';
const os = 'there is no operating system to start other programs or send it commands';
const window = 'there is no window, title bar, dialog or display-mode change';
const text = 'a CoCo string is one 7-bit byte per character, so there is no UTF-16, ANSI or UTF-8 form to convert to or from (these exist for DLLs and COM)';
const strmap = 'it swaps the script\'s strings using a file made by hspcmp, and a compiled CoCo program has no string table to swap';
const dll = 'it calls a DLL or COM object, and a CoCo program has no libraries to load';
const fixed = 'every buffer is sized when the program is built, so make the sdim or dim big enough to begin with';
const fade = 'it fades a full-color screen; a CoCo screen has 16 palette entries, so fade with palette or palrgb instead';
const roll = 'it picks which part of the drawing surface shows in a window; a CoCo screen has no window (a scrolling screen, screen 0,W,H,V, scrolls the picture)';
const mouse = 'the CoCo has no mouse position in this runtime; use stick and getkey';

export const notApplicable = new Map([
  ...['button', 'chkbox', 'combox', 'listbox', 'mesbox', 'clrobj', 'objprm', 'objsize', 'objsel', 'objmode', 'objcolor', 'objenable', 'objskip', 'objimage',
    'layerobj', 'winobj', 'axobj', 'statictext', 'statictext_set', 'scrollbar', 'progbar', 'progbar_set', 'progbar_step'].map(n => [n, gui]),
  ...['mkdir', 'chdir', 'dirlist', 'chdpm'].map(n => [n, folders]),
  ...['exec', 'run', 'mci', 'sendmsg'].map(n => [n, os]),
  ...['dialog', 'title', 'bgscr', 'width', 'chgdisp', 'sysfont', 'syscolor', 'bmpsave', 'bmppalette'].map(n => [n, window]),
  ...['mouse'].map(n => [n, mouse]),
  ...['cnvstow', 'cnvwtos', 'cnvatos', 'cnvstoa'].map(n => [n, text]),
  ['strexchange', strmap],
  ...['callfunc', 'libptr', 'mcall', 'comevdisp'].map(n => [n, dll]),
  ['memexpand', fixed],
  ['gfade', fade],
  ['objinfo', gui],
  ['sysinfo', 'it reports the PC and its operating system (memory, CPU, user name); a CoCo has one fixed machine'],
  ['groll', roll],
]);

export const notApplicableMessage = name => {
  const reason = notApplicable.get(name);
  return reason ? `Command '${name}' is not applicable on a CoCo: ${reason}.` : null;
};
