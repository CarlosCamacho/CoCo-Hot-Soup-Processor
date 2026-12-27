# Supported commands

Everything the CoCo HSP compiler accepts today. Anything else stops the build with a message naming it. **[DISPOSITIONS.md](DISPOSITIONS.md) lists every standard HSP command with its status (supported, mapped, not yet, not applicable); it is generated and tested against the compiler.** Lines marked **(extension)** are CoCo additions that real HSP does not have.

## Program flow
`goto`, `gosub`, `return` (with a value: read it back as `stat`), `on n goto|gosub`, `stop`, `end`, labels `*name`
`if` / `else` (one line or block), `repeat` / `loop` / `break` / `continue` (`cnt`), `foreach`
`while` / `wend`, `do` / `until`, `for` / `next`, `_break`, `_continue`
`switch` / `case` / `default` / `swbreak` / `swend`
`and`, `or`, `xor`, `not`: HSP's words for `&`, `|`, `^` and `!` (not-equal), as in `hspdef.as`; they cannot be redefined

## Variables and arrays
`length`, `length2`, `length3`, `length4` (the sizes the array was made with; constants)
`dim`, `ddim` (reals), `dim16` **(extension: 16-bit elements)**, `sdim name,size` (text buffer, up to 2048), `sdim name,size,n1[,n2,n3,n4]` (string array; each element is its own buffer, text is cut off at size-1; no `peek`/`poke`/`bsave`/`bload`/`input`/`foreach` on it)
`= += -= *= /= \= &= |= ^= ++ --`
Operators: `+ - * / \ & | ^ << >> = ! < <= > >=`
Numbers: whole numbers (32-bit; 16-bit with `#int16` **extension**), reals `1.5` (16.16 fixed point), text `"abc"`, `$hex`, `%binary`, `'c'`

## Text and numbers
`#include "hspmath.as"`: `pow`, `log10`, `log2`, `asin`, `acos`, `sinh`/`cosh`/`tanh`, `asinh`/`acosh`/`atanh`, `round` (half to even, as OpenHSP), `sgn`, `intf`, `floor`, `ceil`, `fmod`, `isfinite`, `isnan`, `M_E` and the other M_* constants, `INT_MAX`/`INT_MIN`/`INT_DIGIT`/`INT_DIGIT10`; written again in `hsp-math.js` over 16.16 reals (OpenHSP's file is not copied). `DBL_*` and `distance2` are not provided. In the OpenHSP runtime used as oracle the stock `floor`, `ceil`, `fmod`(real), `isfinite`, `isnan` fail with Type mismatch, so those are tested here only. Conformance `hspmath`, lesson 58.
`exgoto var,flag,value,*label` (jump when var >= value for flag >= 0, var <= value for a negative flag; conformance `exgoto`, lesson 60), `logmes`, `logmesv`, `logmesva`, `assert` (debug-only on a PC; accepted and do nothing here, as in a release build). `pget x,y` (makes the pixel's palette entry the drawing color; off screen leaves it alone; bare `pget` reads at `pos`), `ginfo(n)` with a constant n (10-13, 20, 21, 26, 27 the screen size; 22, 23 the `pos` position; 16-18 the drawing color's r/g/b as 0/85/170/255, the standard palette only; 2-9, 19, 24, 25 give 0; 14, 15 and others are refused) and the `ginfo_*` names, `palette n,r,g,b[,update]` (= `palrgb`; entries 0-15; a negative entry is ignored; no oracle: `hsp3cl` has no graphics or `ginfo`; tested against the compiled screen in `tests/graphics-info.test.js`, lesson 57).
`sortval array,dir`, `sortstr array,dir`, `sortget var,n`: a stable insertion sort in place (dir 0 up, 1 down; text by character code) that remembers where each entry came from; the compiler writes one sorting routine for each array a program sorts, so the array must be one-dimensional with a constant size (`dim a,N` or `sdim a,size,N`). Conformance `sorting`, lesson 56. Slow for long arrays (O(n^2)).
`notesel var`, `noteunsel`, `noteload "f"[,limit]`, `notesave "f"` (files as `bload`/`bsave`: the note is replaced by the file, cut to the buffer and the limit; `stat` 0; a missing file is `FILE I/O ERROR`; an empty note cannot be saved; conformance `files/notefile`, lesson 59), `noteadd text[,line[,mode]]`, `notedel line`, `noteget var,line`, `notemax`, `notesize`, `noteinfo(0|1)`, `notefind(text,mode)`: HSP source (`hsp-strlib.js`) that copies the chosen variable into a hidden buffer and back around each command, so the variable must be `sdim`-ed big enough (up to 2048). Lines end at LF, CR or CRLF; `noteadd` ends its line with LF. Conformance `notes`. Limits: `noteunsel` does not return to an earlier `notesel` (it just lets go); `notemax`/`notesize` are calls, so keep them out of `while`/`for` conditions; `note2array` and `array2note` are not built; a note op with no `notesel` works on an empty text; `noteadd` on a last line that has no line break adds the break first (HSP loses the text there).
`strtrim(text[,mode[,char]])`, `strrep var,find,replace`, `getstr var,text,index[,delim]`, `split text,delim,v1,v2...`: written in HSP (`hsp-strlib.js`) and added only when a program uses one, unless it defines the name itself. Results follow OpenHSP (`strsize`, `stat`); checked in conformance `strtools`, `getstr`, `split`. Limits: texts are 63 characters; a reading past the end of the text is empty (HSP stops with an error); `strrep` with an empty search text does nothing. A `#defcfunc` may return text (its returns are all text or all numbers; the type is read from them) through the hidden variable `__rets`: conformance `textfunc`.
`setease lo,hi[,type]`, `getease(i[,max])`, `geteasef(x[,max])` (all 16 curves and `ease_loop`; HSP code like the string tools; 16.16 reals, so a knife-edge whole number can come out one lower; checked against OpenHSP; lesson 63); `#deffunc`/`#defcfunc` take `double` parameters and may return reals (an int argument is converted; conformance `doubleparams`). `getpath(name,type)` (types 0, 1, 2, 8, 16, 32 and sums; written in HSP like the string tools, following the Windows OpenHSP: `/` and `\` end a directory, `c:` is part of it; checked against OpenHSP except type 1 and a dotted directory with no extension, where the Linux runtime differs; lesson 62), `vartype(v)` / `vartype("int")` (2 str, 3 double, 4 int; 1 label and 5 struct only by name), `varsize(v)` (4 int, 8 real as HSP counts it, the whole array for numbers, one element's buffer for text arrays, as OpenHSP does) and `hspver` (14092, 3.7c); all constants at build time.
Headers: `#include "hspdef.as"`, `"hsp3cl.as"`, `"hsp3dish.as"` and `"strict.as"` are accepted and add nothing (a file of the same name next to the program wins); `hgimg4.as`, `obaq.as`, `dotfw.as`, the network, Windows and plugin headers stop the build with a reason.
Shapes: `grect x,y,angle,w,h` (a rectangle turned by an angle in radians) and `gsquare -n,xs,ys` (a four-sided shape from two 4-element arrays, filled with palette entry n-1) fill each row from its leftmost to its rightmost edge crossing, clipped to the screen. Written in HSP and added only to programs that use them. A copy source window id, gradient fills (`gsquare_grad`) and the `gmode` blend modes are refused or ignored; checked against an independent JS rasterizer, not OpenHSP (hsp3cl has no graphics). Lesson 66.
`mes` / `print` (in text mode the CoCo's text screen; after `screen`, drawn at `pos` in the drawing color with Kit text's 5x7 font, 6 pixels a character, 8 rows a line, `"\n"` starts a line, clipped; only the glyphs a program can show are linked; about 2,400 cycles a character; about 6,000 on a scrolling screen or at an edge)
`strlen`, `instr`, `strmid`, `str`, `int`, `strf` (`%d %i %u %x %X %o %c %s %f %%`)
`peek`, `wpeek`, `lpeek`, `poke`, `wpoke`, `lpoke`
`abs`, `limit`, `rnd` (own generator, not HSP's), `randomize`
Reals: `double`, `sqrt`, `sin`, `cos`, `tan`, `atan` (1 or 2 arguments), `deg2rad`, `rad2deg`, `absf`, `limitf`, `powf(x,y)`, `expf(x)`, `logf(x)` (whole-number powers are exact; the rest are within about 0.03 percent; out-of-range results saturate at +-32768)

## Preprocessor
`#define` (plain, command-style and `ctype`), `#undef`, `#const`, `#enum`, `#include`, `#addition`
`#ifdef`, `#ifndef`, `#if`, `#else`, `#endif`, `#deffunc`, `#defcfunc`
`mes text,option`: the option is a constant; `mesopt_nocr` (no line feed) works in text mode (any non-zero option, as in `hsp3cl`) and on graphics screens (bit 1 only); the decoration flags are accepted and have no effect. `font name[,size[,style]]` is accepted with its arguments checked and has no effect (one 5x7 font)
Several values in one assignment: `a = 1,2,3` (consecutive elements from the target; a never-dimensioned name becomes a number array; only `=`; an array that is too small is an error here where HSP would grow it)
Array index `name.index` (`v.1`, `v.i`, `v.cnt`, `v.2.1`) is the same as `name(index)`, as a value and as an assignment target; `#module` names must be unique; `s += 5` appends "5" and `n += "2"` adds 2 (the variable on the left decides)
Predefined constants (as real HSP's `hspdef.as`): `M_PI`, `celid_auto`/`celid_reuse`, `screen_*`, `gmode_*`, `mesopt_*`, `font_*`, `objmode_*`, `gsquare_grad`, `ease_*`, `notefind_*`, `objlayer_*`, `varprop_*`; not case sensitive; defining one again is an error, as in HSP

`#module [name]` / `#global`: a module's variables, labels, `#const` and `#define` (without `global`) are its own; its functions are global; `name@module` and `name@` (the global one); running into a module skips it.
Module objects: `#module name m1,m2` gives the module members (plain names; each takes the type of its first value), `#modinit`, `#modfunc`, `#modcfunc`, `#modterm`, `newmod var,module[,args]`, `delmod var` / `delmod var(i)` / `delmod thismod`, `thismod`. Checked against OpenHSP (`modobjects`, `modorder`, `modthis`). **On the CoCo each module has a fixed pool of instances** (16, or `#pragma modpool N`, 1 to 250); every member is an array of pool+1 elements, so an instance costs the size of its members. `newmod` on a full pool stops the program with `MODULE POOL FULL`. At the end of the program each live instance gets `#modterm`, module variables in order of first appearance. Not supported: members that are arrays, `newmod` on a variable the compiler cannot see a module for (`delmod x` needs a `newmod x, Module` somewhere), `#modfunc` parameters other than int and str.
`#int16` **(extension)**

## Timing and input
`vsync`, `await`, `wait`
`stick`, `getkey`, `cocojoy` **(extension)**
`speed fast` / `speed normal` **(extension)**: the CPU speed, 1.79 or 0.89 MHz
`input name` (text mode only: one typed line into a text or int variable)

## Files (Disk BASIC disk, text mode only)
`exist "f"` (sets `strsize`: the size, or -1), `bsave "f",var[,size]`, `bload "f",var[,size[,fileoffset]]`; `stat` is 0 afterwards. `bcopy "a","b"` (through one 2,304-byte buffer, so a bigger file is `FILE I/O ERROR`; matches OpenHSP, except copying a file onto itself, which damages it there) and `delete "f"` (frees the granules and marks the entry unused, as KILL; a missing file is `FILE I/O ERROR` as the manual says; the OpenHSP runtime used as oracle does the opposite, so `delete` is tested here only); lesson 61
Names are `NAME.EXT[:drive]`; ints are saved as HSP's little-endian image. A missing file, full disk or disk error stops with `FILE I/O ERROR`. `bsave` with a file offset is not supported.

## Compiler directives (CoCo extensions)
`#int16`: all ints, `cnt` and arrays 16-bit. `#nocheck`: no ARRAY OVERFLOW check on variable subscripts (smaller, faster; an index out of range then reads or writes other memory).

## Graphics (CoCo 3 GIME, 16 colors)
`screen`, `cls`, `color`, `color r,g,b` also takes values known only at run time (each channel cut into the GIME's four levels, then a 64-entry table gives the palette entry: the same entry the build-time `color` picks; lesson 65). A program that draws without a `screen` command gets `screen 0,256,200` (HSP always has a window; the PC's 640x480 does not fit). `hsvcolor h,s,v` and `rgbcolor $rrggbb` (constants only: worked out at build time with HSP's own hue arithmetic, then the nearest of the 16 palette colors; no OpenHSP check, its console has no graphics; lesson 64), `palcolor`, `palrgb` **(extension)**, `palmode` **(extension)**: 0 RGB colors, 1 colors matched for a TV, `pset`, `boxf`, `line`, `circle`, `pos`, `redraw`, `scroll`. A coordinate beyond -32768..32767 is off the screen and is clipped (it saturates; it never wraps back onto the screen)
`sprload` (flags 0-31; 16 = half width, applied before the outline (4) so the outline is one wide pixel all round), `sprput`, `tileload`, `tilerow`, `terrain`, `terrmap`, `terrcell` (row,col or row,col,first row,end row), `terrback` (see-through tiles, terrain flag 8) and `terrfill` **(extensions)**
Screens: 320 or 256 wide by 200 or 225; double buffered `screen 0,256,200,P,2`; tile map `screen 0,160,200,H,2` (16-wide tiles H rows high, `terrmap row,col,tile`). Object groups take up to 32 frames.
`objdef`, `objput`, `objerase`, `objsync`, `objclear`, `objdraw`, `objstamp` **(extension)**: draw a frame with no erase record (double-buffered screens)
Pictures (mapped; tile-map screens only): `buffer id` (1-31), `picload "f.gif"` (mode 0, even width up to 254, height up to 255; stored in the image), `gsel 0`, `gmode 0|2|5|6` (copy, see-through, add, subtract: 5/6 pick the nearest of the 16 palette colors), `gcopy id,x,y,w,h` (at `pos`; clipped; x and width even). Other `gmode` values, `gsel` of a buffer and drawing into a buffer stop the build.

`onexit`, `onkey`, `onclick`, `oncmd` **(not applicable)**: window events never happen on a CoCo, so these are accepted, their label is checked and they never fire (`onexit 0` only switches the handler off). Same as `hsp3cl`, which prints the same output as the program without them.

## Sound
`sfx` **(extension)**: effects 0-7
`mmload "f.mid",id[,mode]`, `mmplay id[,device,slot]`, `mmstop` (mapped. **Extension:** `mmplay`'s device is 0 the DAC (the default), 1 CoCo PSG, 2 Speech/Sound Cartridge, 3 Orchestra-90, 4 Game Master Cartridge, and the slot the Multi-Pak slot 1-4 (0: none); `stat` is 0 playing, 1 the cartridge does not answer (nothing plays; PSG and SSC are detected, the Orchestra-90 and Game Master cannot be and count as there), 2 an unknown tune or device. Only the players a program can name are linked; the players are the Kit's `audio` package, checked against register models only. As before: a standard MIDI file is turned at build time into a pulse lead (PWM, vibrato), its chords as an arpeggio, a triangle bass and filtered drums, with repeats stored once; mode 1 loops; double-buffered screens only; WAV and other formats stop the build)

## Not supported yet (each stops the build with a clear message)
`#uselib` (DLL imports), `onerror` (a run-time error stops the program and cannot be handled)
