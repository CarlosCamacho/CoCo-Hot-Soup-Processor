# Tutorials

Small lessons that build up to the shooter in `games/shooter/`. Each folder holds one idea:

- `NAME.hsp`, the program to read and change.
- `README.md`, a short explanation of what each line does and what to try next.
- `expected.txt`, the output the real OpenHSP runtime prints for the program.

**Every tutorial program is compiled for the CoCo 3 and run in the test suite (`npm test`), and its output must match `expected.txt`.** A lesson that stops working fails the build, so the tutorials cannot drift out of date. Graphics lessons are checked against `expected-screen.txt` (a text thumbnail of the screen from the CoCo 3 emulator model) and ship a `screen.png`; real HSP's command-line runtime has no graphics, so these are not oracle-checked.

Build and run one yourself:

```bash
node tools/hsp.js tutorials/01-hello/hello.hsp --bin HELLO.BIN --dsk HELLO.DSK
```

| # | Lesson | Ideas |
|---|--------|-------|
| 01 | `01-hello` | `mes`, numbers, joining text |
| 02 | `02-variables` | variables, strings, `if`/`else` |
| 03 | `03-loops` | `repeat`/`loop`, `cnt`, `break`, `continue` |
| 04 | `04-subroutines` | labels, `gosub`, `return` |
| 05 | `05-arrays` | `dim`, subscripts, grids, `dim16` |
| 06 | `06-fast-numbers` | `#int16`, 16-bit wrap-around |
| 07 | `07-first-pixels` | `screen`, `cls`, `palcolor`, `pset`, `boxf` (320x225 16-color) |
| 08 | `08-sprites` | `sprload`, `sprput`, transparency, even-only sprites |
| 09 | `09-scrolling` | `screen` buffer height, `scroll`, `objdef`/`objput`/`objerase` |
| 10 | `10-keyboard` | `stick`, `getkey`, `cocojoy`, trigger and continuous keys |
| 11 | `11-terrain` | `tileload`, `tilerow`, scrolling terrain under a ship (256x200) |
| 12 | `12-bullets` | `objsync`, bullet fields, what a bullet costs |
| 13 | `13-builtins` | `abs`, `limit`, `rnd`, `vsync`, `await` |
| 14 | `14-digits` | `objdef` frames, `objput` frame number, drawing a score |
| 15 | `15-visibility` | outline, thick half size, muted terrain, the 16-color palette |
| 16 | `16-double-buffer` | two pages, `terrain`, `redraw`: no flicker |
| 17 | `17-sound-palette` | `sfx`, `palrgb` |
| 18 | `18-tile-map` | several `terrain` tiles side by side |
| 19 | `19-boss` | a boss: state, sweep, fan of bullets, big sprites |
| 20 | `20-control-flow` | `for`, `while`, `do`/`until`, `switch`, `on gosub`, `return value`, `foreach` |
| 21 | `21-macros-functions` | `#define`, `#const`, `#enum`, `#ifdef`, `#deffunc`, `#defcfunc` |
| 22 | `22-strings` | `sdim`, `strlen`, `instr`, `strmid`, `str`, `int`, `strf`, `peek`/`poke` |
| 23 | `23-reals` | `1.5`, `ddim`, `double`, `int`, `sqrt`, `sin`, `cos`, `atan`, `%f` (16.16 fixed point) |
| 24 | `24-typing` | `input`: read a typed line into text or a number |
| 25 | `25-files` | `exist`, `bsave`, `bload` |
| 26 | `26-speed` | `speed fast`, `#int16`, `#nocheck` |
| 27 | `27-string-arrays` | string arrays |
| 28 | `28-powers-logs` | `powf`, `expf`, `logf` |
| 29 | `29-recursion` | recursive `#deffunc` |
| 30 | `30-lines-circles` | `line`, `circle`, `pos` |
| 31 | `31-second-stage` | a second stage and boss |
| 32 | `32-tile-map` | a scrolling tile map that never repeats: `terrmap`, `terrfill` |
| 33 | `33-tv-colors` | `palmode`: RGB monitor or TV colors |
| 34 | `34-power-ups` | power-ups |
| 35 | `35-stamped-hud` | `objstamp`: a cheap HUD |
| 36 | `36-ground-stations` | ground stations: `terrcell` |
| 37 | `37-banking-frames` | a ship that leans the way it flies (object frames) |
| 38 | `38-spread-the-work` | spread a big job over frames to keep 30 fps |
| 39 | `39-animated-cells` | animated map cells: `terrcell` rows, tiles in low memory |
| 40 | `40-see-through-tiles` | see-through tiles: `terrback` |
| 41 | `41-sine-curves` | curves from a sine table: formations and swoops |
| 42 | `42-pictures` | pictures: `buffer`, `picload`, `gmode`, `gcopy` |
| 43 | `43-music` | music from MIDI files: `mmload`, `mmplay`, `mmstop` |
| 44 | `44-music-devices` | music on sound cartridges: `mmplay id,device,slot` |
| 45 | `45-modules` | `#module` / `#global`: code with its own variables |
| 46 | `46-graphics-text` | `mes` on a graphics screen |
| 47 | `47-predefined-constants` | `M_PI`, `celid_auto`, `ease_*`: constants every program has |
| 48 | `48-dot-index` | `v.1`, `v.i`, `v.2.1`: the dot form of an array index |
| 49 | `49-several-values` | `a = 1,2,3`: one assignment fills several elements |
| 50 | `50-mes-options` | `mes text,1` (no line feed) and `font` |
| 51 | `51-module-objects` | `#module name members`, `newmod`, `delmod`, `thismod`, `#modinit`/`#modterm` and the fixed instance pool |
| 52 | `52-window-events` | `onexit`, `onkey`, `onclick`, `oncmd`: checked, never run on a CoCo; why `onerror` is refused |
| 53 | `53-operator-words` | `and`, `or`, `xor`, `not` as HSP defines them; the dispositions table |
| 54 | `54-string-tools` | `split`, `getstr`, `strtrim`, `strrep`, `length` and functions that give text back |
| 55 | `55-notes` | `notesel`, `noteadd`, `noteget`, `notedel`, `notefind` and the note counts |
| 56 | `56-sorting` | `sortval`, `sortstr` and `sortget` |
| 57 | `57-pget-ginfo` | `pget`, `ginfo` and `palette` |
| 58 | `58-math` | `#include "hspmath.as"`: `pow`, `round`, `sgn`, `log2`, `INT_MAX` |
| 59 | `59-note-files` | `noteload` and `notesave` |
| 60 | `60-exgoto` | `exgoto`, and `logmes`/`assert` that do nothing |
| 61 | `61-delete-copy` | `bcopy` and `delete` |
| 62 | `62-paths-and-types` | `getpath`, `vartype`, `varsize`, `hspver` |
| 63 | `63-easing` | `setease`, `getease`, `geteasef`, `double` parameters |
| 64 | `64-hsv-colors` | `hsvcolor`, `rgbcolor` |
| 65 | `65-computed-colors` | `color` with variables, the default screen |
| 66 | `66-shapes` | `grect`, `gsquare` |
| 67 | `67-cels` | `celload`, `celdiv`, `celput` |
| 68 | `68-start-up-screen` | the "MADE WITH COCO HSP" start-up screen (eight cycling colors), `--no-splash` |
| 69 | `69-label-values` | `*label` as a value, `ldim`, `goto`/`gosub` through a variable or table |
| 70 | `70-array-files` | `arraysave` / `arrayload`: a text array to a disk file and back (no OpenHSP oracle) |
| 71 | `71-onerror` | `onerror goto`: catch run-time errors, `err`, `wparam` |
| 72 | `72-system-variables` | system variables on a CoCo |
| 73 | `73-gradients` | `gradf` |
| 74 | `74-varptr` | `varptr`: where a variable lives |
| 75 | `75-gzoom` | `gzoom`: zooming a picture |
| 76 | `76-grotate` | `grotate`: turning a picture |
| 77 | `77-pictures-any-screen` | pictures on 256 and 320 wide screens |
| 78 | `78-memfile` | `memfile`: a variable as a file |
| 79 | `79-no-clock` | the time commands give zeros |
| 80 | `80-declare-and-distance` | `#varint` and friends, `distance2`, `varuse` |
| 81 | `81-sort-lines` | `sortnote` |
| 82 | `82-lines-and-arrays` | `note2array`, `array2note` (no OpenHSP oracle) |
| 83 | `83-text-size` | `ginfo_mesx`, `ginfo_mesy` (graphics; no OpenHSP oracle) |
| 84 | `84-outlined-text` | `textmode`, `emes`, `text` (graphics; no OpenHSP oracle) |
| 85 | `85-short-forms` | `x+`, `x-`, `word+=word`, `split` into an array, `sortval` with no direction |
| 86 | `86-the-white-window` | the window starts white, drawing black (no OpenHSP oracle) |
| 87 | `87-leaving-arguments-out` | HSP's defaults for `boxf`, `color`, `pos`, `line` and friends (no OpenHSP oracle) |
| 88 | `88-sizes-in-variables` | `dim ex,enemies` with a variable set once |

The whole game built from these lessons is `games/shooter/`.
