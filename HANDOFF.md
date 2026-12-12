# Current Baton Pass

- Branch `claude/hsp-studio-bootstrap`. First compiler slice works end to end: `studio/compiler/` (lexer, parser, lowering to Core IR, native build) produces a DECB BIN/DSK for a stock CoCo 3.
- Supported: 32-bit ints; string variables (fixed 64-byte buffers, truncated beyond 63 chars) with `=`, `+=`, `+` concat of strings and ints, `=`/`!` comparison; `mes`; `if`/`else`; `repeat`/`loop`/`break`/`continue`/`cnt`; `goto`; `gosub`/`return` (16 deep); `stop`/`end`. Everything else is a named diagnostic.
- Each variable has one static type fixed by first use; retyping is diagnosed. `cnt` inside a gosub subroutine is refused (HSP's `cnt` is dynamic; not modeled). `return` with a value is refused.
- `npm test` passes 16/16: ten programs match real OpenHSP output byte for byte in Core's JS machine (`arith ifelse primes loops_basic operators precedence strings strings2 loops gosub`), plus tests for no-oracle behavior (division by zero, bad return, gosub overflow, truncation) and diagnostics.
- Tests need a Core checkout at the pinned commit: `COCO_STUDIO_CORE=<path>` (default `../CoCo-Studio-Core`). Core does not export its emulator via `sdk.js`; worth reporting upstream.
- Core pinned to `eef211de9ef2`. Evidence is the JS emulator only; no XRoar or hardware run. Image budget is $3600-$7000 (CBS uses $4000); run with `CLEAR 200,&H35FF`. Unqualified on hardware.
- CLI: `node tools/hsp.js prog.hsp --bin out.BIN --dsk out.DSK`.

- Owner direction: top-down bullet-hell shooter (art in `assets/arcade-v11/`, 16-color GIFs); target 320x225x16 (200 fallback; 256 wide if bank crossing is too slow, benchmark decides). Ship the finished game in `games/shooter/` plus small tutorials in `tutorials/` (4 so far, tested by `npm test`). Kit has no graphics library yet (governance only).

## Next task
1. `dim` arrays (16-bit elements for bullet pools), then GIME bring-up + page flip + vsync + hardware scroll + sprite benchmark; `dim`/graphics lessons follow each. Earlier list: `dim` arrays, `sdim`, string functions (`strlen`, `instr`, `strmid`), `input`/`wait`.
2. Then Kit/IDE integration and graphics (read Core #118 and the `RTGABORT` ABI first).

## Dead ends
- The bytecode-VM prototype (CoCo-Skills `hsp-coco/`) is retired; findings in `docs/research/PROTOTYPE-FINDINGS.md`.
- `hsp3cl` has no graphics, so pixel output can't be diffed against it.
- `www.onionsoft.net` was refused by the proxy; OpenHSP's bundled help is the reference.
- Division by zero prints `DIVISION BY ZERO` and returns; real HSP shows an error box, so no oracle.
