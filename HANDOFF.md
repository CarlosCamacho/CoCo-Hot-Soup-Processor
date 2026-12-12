# Current Baton Pass

- Branch `claude/hsp-studio-bootstrap`. First compiler slice works end to end: `studio/compiler/` (lexer, parser, lowering to Core IR, native build) produces a DECB BIN/DSK for a stock CoCo 3.
- Supported: 32-bit ints, `= += -= *= /= \= &= |= ^= ++ --`, `mes` with string/int `+` chains, `if`/`else` (block and inline), `repeat`/`loop`/`break`/`continue`/`cnt`, `goto`/labels, `stop`/`end`. Everything else is a named diagnostic.
- `npm test` passes 8/8: six programs (`arith ifelse primes loops_basic operators precedence`) match real OpenHSP output byte for byte when run in Core's JS machine; `strings` and `loops` (need string vars, `gosub`) are asserted to be rejected.
- Tests need a Core checkout at the pinned commit: `COCO_STUDIO_CORE=<path>` (default `../CoCo-Studio-Core`). Core does not export its emulator via `sdk.js`; worth reporting upstream.
- Core pinned to `eef211de9ef2` (the revision CoCo BASIC Studio qualified). This slice is the first compile-and-run evidence for this repo, but only in the JS emulator; no XRoar or hardware run.
- CLI: `node tools/hsp.js prog.hsp --bin out.BIN --dsk out.DSK`.

## Next task
1. Decide string typing (HSP-ON-CORE.md open questions), then string variables, `gosub`/`return`, `dim` arrays.
2. Then Kit/IDE integration and graphics (read Core #118 and the `RTGABORT` ABI first).

## Dead ends
- The bytecode-VM prototype (CoCo-Skills `hsp-coco/`) is retired; findings in `docs/research/PROTOTYPE-FINDINGS.md`.
- `hsp3cl` has no graphics, so pixel output can't be diffed against it.
- `www.onionsoft.net` was refused by the proxy; OpenHSP's bundled help is the reference.
- Division by zero prints `DIVISION BY ZERO` and returns; real HSP shows an error box, so no oracle.
