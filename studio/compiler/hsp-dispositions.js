// Commands that belong to the PC and have no meaning on a CoCo. They are refused with this reason, not with the generic
// "not supported yet" (which means a command that could work here but is not built). The full table is docs/DISPOSITIONS.md.
const gui = 'window controls: a CoCo screen has no buttons, boxes or other GUI objects';
const folders = 'RS-DOS disks have no folders';
const os = 'there is no operating system to start other programs or send it commands';
const window = 'there is no window, title bar, dialog or display-mode change';
const mouse = 'the CoCo has no mouse position in this runtime; use stick and getkey';

export const notApplicable = new Map([
  ...['button', 'chkbox', 'combox', 'listbox', 'mesbox', 'clrobj', 'objprm', 'objsize', 'objsel', 'objmode', 'objcolor', 'objenable', 'objskip', 'objimage',
    'layerobj', 'winobj', 'axobj', 'statictext', 'statictext_set', 'scrollbar', 'progbar', 'progbar_set', 'progbar_step'].map(n => [n, gui]),
  ...['mkdir', 'chdir', 'dirlist', 'chdpm'].map(n => [n, folders]),
  ...['exec', 'run', 'mci', 'sendmsg'].map(n => [n, os]),
  ...['dialog', 'title', 'bgscr', 'chgdisp', 'sysfont', 'syscolor', 'bmpsave', 'bmppalette'].map(n => [n, window]),
  ...['mouse'].map(n => [n, mouse]),
]);

export const notApplicableMessage = name => {
  const reason = notApplicable.get(name);
  return reason ? `Command '${name}' is not applicable on a CoCo: ${reason}.` : null;
};
