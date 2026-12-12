# Current Baton Pass

- Branch `claude/hsp-studio-bootstrap`. First compiler slice works end to end: `studio/compiler/` (lexer, parser, lowering to Core IR, native build) produces a DECB BIN/DSK for a stock CoCo 3.
- Supported: `dim`/`dim16` arrays (constant sizes, up to 4 dims, bounds-checked, `ARRAY OVERFLOW`); 32-bit ints; string variables (fixed 64-byte buffers, truncated beyond 63 chars) with `=`, `+=`, `+` concat of strings and ints, `=`/`!` comparison; `mes`; `if`/`else`; `repeat`/`loop`/`break`/`continue`/`cnt`; `goto`; `gosub`/`return` (16 deep); `stop`/`end`. Everything else is a named diagnostic.
- Each variable has one static type fixed by first use; retyping is diagnosed. `cnt` inside a gosub subroutine is refused (HSP's `cnt` is dynamic; not modeled). `return` with a value is refused.
- `npm test` passes 31/31: eleven programs match real OpenHSP output byte for byte in Core's JS machine (`arith ifelse primes loops_basic operators precedence strings strings2 loops gosub arrays`), plus tests for no-oracle behavior (division by zero, bad return, gosub overflow, truncation) and diagnostics.
- Tests need a Core checkout at the pinned commit: `COCO_STUDIO_CORE=<path>` (default `../CoCo-Studio-Core`). Core does not export its emulator via `sdk.js`; worth reporting upstream.
- Core pinned to `eef211de9ef2`. Evidence is the JS emulator only; no XRoar or hardware run. Image budget is $3600-$7000 (CBS uses $4000); run with `CLEAR 200,&H35FF`. Unqualified on hardware.
- CLI: `node tools/hsp.js prog.hsp --bin out.BIN --dsk out.DSK`.

- Owner direction: top-down bullet-hell shooter (art in `assets/arcade-v11/`, 16-color GIFs); target 320x225x16 (200 fallback; 256 wide if bank crossing is too slow, benchmark decides). Ship the finished game in `games/shooter/` plus small tutorials in `tutorials/` (5 so far, tested by `npm test`). Kit has no graphics library yet (governance only).

- PERF (Core JS emulator cycle counts, 6809 @1.79 MHz = ~30K cycles per 60 Hz frame): repeat-loop overhead ~52 cycles; scalar `x+=1` ~62; `a(cnt)+=1` ~129 (`dim16` ~175, slower: math stays 32-bit); a 64-bullet move/clip update ~357 cycles per bullet = ~22K cycles total. Too slow for a dense 60 fps game. Fixes to build: native 16-bit int math (typed `dim16`/short ints), drop bounds checks where provable, cheaper loops.

## Next task
1. 16-bit fast path in the compiler (see PERF), then GIME bring-up + page flip + vsync + hardware scroll + sprite benchmark; `dim`/graphics lessons follow each. Earlier list: `dim` arrays, `sdim`, string functions (`strlen`, `instr`, `strmid`), `input`/`wait`.
2. Then Kit/IDE integration and graphics (read Core #118 and the `RTGABORT` ABI first).

## Dead ends
- The bytecode-VM prototype (CoCo-Skills `hsp-coco/`) is retired; findings in `docs/research/PROTOTYPE-FINDINGS.md`.
- `hsp3cl` has no graphics, so pixel output can't be diffed against it.
- `www.onionsoft.net` was refused by the proxy; OpenHSP's bundled help is the reference.
- Division by zero prints `DIVISION BY ZERO` and returns; real HSP shows an error box, so no oracle.
