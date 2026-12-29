# 72 System variables on a CoCo

`expected.txt` is the output of the real OpenHSP runtime for `sysvars.hsp`.

- `refstr` (a string) and `refdval` (a real) are where HSP leaves the result of some commands. Nothing here sets them, so they start empty and 0.0, as in HSP.
- Some PC facts have a fixed CoCo answer. `hspstat` (runtime flags: debug, console, Linux ...) is 0. The folder names `dir_cur`, `dir_exe`, `dir_cmdline` and the rest are empty strings, because an RS-DOS disk has no folders. Those differ from a PC run, so they are not in `expected.txt`.
- Things that need a mouse or a window are refused when the program is built: `mousex`, `mousey`, `mousew`, `hwnd`, `hdc`, `hinstance`. Before, they were new variables that always read 0, and the mistake stayed hidden. Use `stick` and `getkey` for input.
- A name HSP reserves cannot be defined again, so these cannot be used as your own variable names either.
