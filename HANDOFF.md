# Current Baton Pass

- Branch `claude/hsp-studio-bootstrap`. First compiler slice works end to end: `studio/compiler/` (lexer, parser, lowering to Core IR, native build) produces a DECB BIN/DSK for a stock CoCo 3.
- Supported: `dim`/`dim16` arrays (constant sizes, up to 4 dims, bounds-checked, `ARRAY OVERFLOW`); 32-bit ints; string variables (fixed 64-byte buffers, truncated beyond 63 chars) with `=`, `+=`, `+` concat of strings and ints, `=`/`!` comparison; `mes`; `if`/`else`; `repeat`/`loop`/`break`/`continue`/`cnt`; `goto`; `gosub`/`return` (16 deep); `stop`/`end`. Everything else is a named diagnostic.
- Each variable has one static type fixed by first use; retyping is diagnosed. `cnt` inside a gosub subroutine is refused (HSP's `cnt` is dynamic; not modeled). `return` with a value is refused.
- `npm test` passes 57/57: eleven programs match real OpenHSP output byte for byte in Core's JS machine (`arith ifelse primes loops_basic operators precedence strings strings2 loops gosub arrays`), plus tests for no-oracle behavior (division by zero, bad return, gosub overflow, truncation) and diagnostics.
- Tests need a Core checkout at the pinned commit: `COCO_STUDIO_CORE=<path>` (default `../CoCo-Studio-Core`). Core does not export its emulator via `sdk.js`; worth reporting upstream.
- Core pinned to `eef211de9ef2`. Evidence is the JS emulator only; no XRoar or hardware run. Image budget is $3600-$7000 (CBS uses $4000); run with `CLEAR 200,&H35FF`. Unqualified on hardware.
- CLI: `node tools/hsp.js prog.hsp --bin out.BIN --dsk out.DSK`.

- Owner direction: top-down bullet-hell shooter (art in `assets/arcade-v11/`, 16-color GIFs); target 320x225x16 (200 fallback; 256 wide if bank crossing is too slow, benchmark decides). Ship the finished game in `games/shooter/` plus small tutorials in `tutorials/` (7 so far, tested by `npm test`). Kit has no graphics library yet (governance only).

- PERF (Core JS emulator cycle counts; 6809 @1.79 MHz = ~30K cycles per 60 Hz frame): `#int16` (or `--int16`) makes all ints, `cnt` and arrays 16-bit. 64-bullet move/clip update: 357 cycles/bullet (32-bit) -> 141 (`#int16`, bounds checks dropped for constant `repeat`/`cnt`) = ~9K cycles per 64 bullets. Repeat-loop overhead is still ~46 cycles/pass. Core's start code clears .bss, so variables need no init code; tests prefill RAM with $A5 to prove it.

- GRAPHICS (unqualified; Core JS model only): `screen 0,W,H` (256|320 x 200|225, 16 colors) with `cls n`, `palcolor n`, `color r,g,b` (constants), `pset`, `boxf`, `redraw` (no-op); one screen, no `mes` with it. `end` resets to BASIC (tests use `exit:'return'`). Screen in physical blocks $30.., drawn via window $A000. Measured: cls 1.67M cycles, pset 278, 16x16 boxf 46.5K, all too slow: next are fast paths (byte fills, compiled sprites via Core `spritec.js`), then page flip (needs CPU window remap/relocation; one screen only today), hardware scroll, vsync. See `docs/architecture/GRAPHICS.md`.

## Next task
1. Fast paths + sprites + page flip (see GRAPHICS), XRoar check + page flip + vsync + hardware scroll + sprite benchmark; `dim`/graphics lessons follow each. Earlier list: `dim` arrays, `sdim`, string functions (`strlen`, `instr`, `strmid`), `input`/`wait`.
2. Then Kit/IDE integration and graphics (read Core #118 and the `RTGABORT` ABI first).

## Dead ends
- The bytecode-VM prototype (CoCo-Skills `hsp-coco/`) is retired; findings in `docs/research/PROTOTYPE-FINDINGS.md`.
- `hsp3cl` has no graphics, so pixel output can't be diffed against it.
- `www.onionsoft.net` was refused by the proxy; OpenHSP's bundled help is the reference.
- Division by zero prints `DIVISION BY ZERO` and returns; real HSP shows an error box, so no oracle.
