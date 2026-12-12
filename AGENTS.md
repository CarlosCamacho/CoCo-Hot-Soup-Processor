# Project & Agent Instructions

## Product direction
- Compile **Hot Soup Processor** to standalone, optimized native MC6809 BIN/DSK for a stock 128 KB CoCo 3 under RS-DOS. No interpreter, VM or external runtime; link only the support a program references.
- Language baseline: **HSP 3.7** (stable, released 2025-09-05) with 3.6 semantics where they differ. HSP 3.8 beta (64-bit, UTF-8) is out of scope until the owner says otherwise. Keep a written dispositions table for every command: supported, mapped, deliberately unsupported (with a diagnostic), or not applicable (Windows-only, DLL, COM).
- Never claim compatibility that a conformance test has not shown. The reference is the real OpenHSP runtime, not memory or documentation.

## Ownership
- [Core](https://github.com/CarlosCamacho/CoCo-Studio-Core) owns typed IR, optimizer, 6809 backend, assembler/linker, runtime services, drivers, emulator/debugger. Do not build a private backend. Report shared defects in Core.
- [Kit](https://github.com/CarlosCamacho/CoCo-Studio-Kit) owns graphics, audio, input, fonts, sprites, files and math libraries. This repo owns HSP bindings and command semantics over them.
- [IDE](https://github.com/CarlosCamacho/CoCo-Studio-IDE) owns the shared editor and workbench. This repo owns HSP syntax, diagnostics and compiler settings.
- This repo owns the HSP lexer, preprocessor, parser, type inference and specialization, lowering to Core IR, command adapters, conformance tests and the HSP project format.

## Toolchain
- Node 22+ ES modules, browser and Node, dependency-minimal. Import Core only through `shared/core/sdk.js`, materialized by `node tools/sync-core.mjs` from `core.lock.json`. Never edit projected files. Advance the pin only after this repo's own qualification; record Core, Kit and IDE revisions reviewed in HANDOFF.md.
- Hardware work: read `$HOME/CoCo-Skills/coco-router/SKILL.md` (clone `CarlosCamacho/CoCo-Skills` only if missing). Preserve DP, CC, 8 KB MMU boundaries, stack and interrupts. CoCoSDC and DriveWire support is required, and a program must never hang with no disk controller.
- Reference runtime for conformance: OpenHSP `hspcmp` and `hsp3cl` built from github.com/onitama/OpenHSP (BSD-3). `hsp3cl` loses piped output when it crashes at exit; run it under `stdbuf -o0`. Name the venue of every claim: Core model, independent emulator (XRoar) or hardware.

## Standing rules
- Keep edits focused. No ROMs, unlicensed assets or copied OpenHSP source.
- Author and commit as `Carlos Camacho <idevgames@gmail.com>`. No paid Actions.
- After every owner prompt that results in work, update root `HANDOFF.md` (strictly under 35 lines): branch/commit status and what builds, next task, dead ends, completed work with evidence and skipped checks. Review this file and revise it when rules or architecture change. Include both in the commit.
- Owner response format: findings live in documents; report progress, readiness for NEXT and material blockers.
- Teaching is a deliverable: the finished game ships in `games/shooter/` and lessons live in `tutorials/` (one idea per folder: program, `README.md`, `expected.txt` from the real OpenHSP runtime). Every tutorial program must compile and match `expected.txt` in `npm test`. Add a lesson whenever a feature lands; never leave a lesson untested.
