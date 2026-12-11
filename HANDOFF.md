# Current Baton Pass

- Branch `claude/hsp-studio-bootstrap` from `main` 4ca9f52. Bootstrap only: no compiler yet, nothing here builds or tests code.
- Core is pinned to `eef211de9ef2` (the revision CoCo BASIC Studio qualified). `node tools/sync-core.mjs` verified all 57 projected files against their lock hashes. This repo has NOT qualified that pin; qualification means its own compile-and-run test.
- Conformance corpus: 5 programs in `conformance/hsp/` with expected output in `conformance/golden/`, produced by the real OpenHSP 3.7 beta10a `hsp3cl`. No HSP program has been compiled for the CoCo from this repo yet.
- Reviewed upstream: Core main 090d2a4, BASIC Studio main 2cce8a2, Kit main 635f93d, IDE main 30768a1. Kit and IDE not yet integrated.

## Next task
1. Vertical slice: HSP lexer and parser in Node for ints, `mes`, assignment, `if`/`else`, `repeat`/`loop`; lower to Core IR with I32 ints; build a BIN through `compileIRToObject` and run it in Core's JS machine (`src/emu`, ROM shim) against `conformance/golden/`.
2. Then decide string typing (see HSP-ON-CORE.md open questions) before touching variables of mixed type.

## Dead ends
- The earlier bytecode-VM prototype (CoCo-Skills `hsp-coco/`) is retired. It conflicts with the no-interpreter direction. Its findings are kept in `docs/research/PROTOTYPE-FINDINGS.md`; its 16-bit ints were a limitation, not a design.
- `hsp.tv` and `onionsoft.net` were not readable until the owner allowed the hosts; `www.onionsoft.net` was still refused at last check.
- The OpenHSP `hsp3cl` target has no graphics: pixel output cannot be diffed against it. Graphics conformance needs an independent model or a `hsp3dish` build.

## Open
- Core #118 graphics safety gate and the draft `RTGABORT` ABI affect any graphics binding; read before graphics work.
