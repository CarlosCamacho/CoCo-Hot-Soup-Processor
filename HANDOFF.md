# Current Baton Pass

- Branch `claude/hsp-studio-bootstrap`. First compiler slice works end to end: `studio/compiler/` (lexer, parser, lowering to Core IR, native build) produces a DECB BIN/DSK for a stock CoCo 3.
- Supported: `dim`/`dim16` arrays (constant sizes, up to 4 dims, bounds-checked, `ARRAY OVERFLOW`); 32-bit ints; string variables (fixed 64-byte buffers, truncated beyond 63 chars) with `=`, `+=`, `+` concat of strings and ints, `=`/`!` comparison; `mes`; `if`/`else`; `repeat`/`loop`/`break`/`continue`/`cnt`; `goto`; `gosub`/`return` (16 deep); `stop`/`end`. Everything else is a named diagnostic.
- Each variable has one static type fixed by first use; retyping is diagnosed. `cnt` inside a gosub subroutine is refused (HSP's `cnt` is dynamic; not modeled). `return` with a value is refused.
- `npm test` passes 69/69: eleven programs match real OpenHSP output byte for byte in Core's JS machine (`arith ifelse primes loops_basic operators precedence strings strings2 loops gosub arrays`), plus tests for no-oracle behavior (division by zero, bad return, gosub overflow, truncation) and diagnostics.
- Tests need a Core checkout at the pinned commit: `COCO_STUDIO_CORE=<path>` (default `../CoCo-Studio-Core`). Core does not export its emulator via `sdk.js`; worth reporting upstream.
- Core pinned to `eef211de9ef2`. Evidence is the JS emulator only; no XRoar or hardware run. Image budget is $3600-$7000 (CBS uses $4000); run with `CLEAR 200,&H35FF`. Unqualified on hardware.
- CLI: `node tools/hsp.js prog.hsp --bin out.BIN --dsk out.DSK`.

- Owner direction: top-down bullet-hell shooter (art in `assets/arcade-v11/`, 16-color GIFs); target 320x225x16 (200 fallback; 256 wide if bank crossing is too slow, benchmark decides). Ship the finished game in `games/shooter/` plus small tutorials in `tutorials/` (11 so far, tested by `npm test`). Kit has no graphics library yet (governance only).

- PERF (Core JS emulator cycle counts; 6809 @1.79 MHz = ~30K cycles per 60 Hz frame): `#int16` (or `--int16`) makes all ints, `cnt` and arrays 16-bit. 64-bullet move/clip update: 357 cycles/bullet (32-bit) -> 141 (`#int16`, bounds checks dropped for constant `repeat`/`cnt`) = ~9K cycles per 64 bullets. Repeat-loop overhead is still ~46 cycles/pass. Core's start code clears .bss, so variables need no init code; tests prefill RAM with $A5 to prove it.

- GRAPHICS (unqualified; Core JS model only): `screen 0,W,H` (256|320 x 200|225, 16 colors), `cls n`, `palcolor n`, `color r,g,b`, `pset`, `boxf`, `redraw` (no-op), `sprload id,"f.gif",x,y,w,h[,even]`, `sprput id,x,y` (compiled sprites, even/odd x, whole-sprite clip). One screen; no `mes` with it. `end` resets to BASIC (tests use `exit:'return'`). Screen in physical blocks $30.., drawn through a 24K window at $8000-$DFFF (keep the image below $8000). Fast: cls 66K cycles, 16x16 boxf 11.8K, 16x16 sprite ~1.2K, 48x56 ship ~3.6K. Own GIF reader (`studio/gfx/gif.js`) and sprite compiler (`studio/gfx/sprite-compiler.js`); Core's `spritec.js` has a fixed 256-byte stride and is not in the SDK projection. See `docs/architecture/GRAPHICS.md`.
- SCROLL + OBJECTS (owner chose hardware scroll + save-under; unqualified, Core JS model only): `screen 0,W,H,V` makes a V+H row circular buffer (rows V.. mirror 0..; 320x200 allows V 200-209, 256x200 up to 312, 256x225 up to 287, 320x225 none). `scroll n` = video start address only (~900 cycles). pset/boxf/cls are screen-relative and write the mirror copy; sprput is screen-relative, single copy. `objdef g,sprite,count` / `objput g,i,x,y` / `objerase g,i` save-under objects (BAD OBJECT on bad index). `objput`/`objerase` are one generated asm routine per group. Cost: 16x16 ~3.9K cycles (4.6K odd x), 4x4 bullet ~780 (fixed overhead ~400), 48x56 ship ~27.7K, mirrored 16x16 boxf ~24.5K. Still ~38 bullets per 60 fps frame: next is batch bullet updates (erase all, draw all) and unrolled save/restore.
- INPUT (unqualified; Core JS keyboard/joystick model only): `stick v[,nontrigger]` (HSP semantics: trigger vs continuous keys), `getkey v,code`, `cocojoy v[,port]` (extension). Keys: arrows, space, enter, ctrl, BREAK=esc, Z X C A W; mouse/Tab/S/D unmapped. ~700 cycles per `stick`. Joystick comparator settle time (~20 cycles) and key bounce unmeasured. Tutorial 10 uses `held.txt` to hold keys in the test. `studio/compiler/hsp-input.js`.
- TERRAIN: `tileload id,"f.gif",x,y,w,h` (opaque, even width, in the image) + `tilerow id,x,y,r` (one pixel row, mirrored, r wraps). ~1.24K cycles per 64-wide mirrored row; a 4-tile 256-wide strip ~5K (16% of a 60 fps frame per scrolled row). Image limit raised to $7F00. DECIDED (owner: up to me): target 256x200, V=248 (448 rows = 7 blocks, one block free); 320 stays supported. Tutorial 11 shows it.
- MEMORY: a 128K machine has 8 physical blocks for the screen buffer (7 at 256x200 V=248) and 8 for the CPU, so code+tiles must fit $3600-$7F00 plus $E000-$FDFF. 2K per 64x64 tile: plan a handful. Free block can hold data via a window (not built).

## Next task
1. Faster objects (bullets), tile-row blitter for terrain, vsync/flicker plan, banked sprite code, edge clipping, XRoar check; lessons follow each. Earlier list: `dim` arrays, `sdim`, string functions (`strlen`, `instr`, `strmid`), `input`/`wait`.
2. Then Kit/IDE integration and graphics (read Core #118 and the `RTGABORT` ABI first).

## Dead ends
- The bytecode-VM prototype (CoCo-Skills `hsp-coco/`) is retired; findings in `docs/research/PROTOTYPE-FINDINGS.md`.
- `hsp3cl` has no graphics, so pixel output can't be diffed against it.
- `www.onionsoft.net` was refused by the proxy; OpenHSP's bundled help is the reference.
- Division by zero prints `DIVISION BY ZERO` and returns; real HSP shows an error box, so no oracle.
