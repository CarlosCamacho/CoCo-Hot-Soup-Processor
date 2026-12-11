# CoCo Hot Soup Processor (CoCo HSP Studio)

[Hot Soup Processor](https://hsp.tv/) (HSP) is a procedural programming language from Japan, created by
ONION software in 1994. It began as a BASIC-like language and has since diverged considerably.

This repository is the **HSP language frontend for the TRS-80 Color Computer 3**. It compiles HSP source to
standalone native MC6809 programs by lowering to the typed IR of
[CoCo Studio Core](https://github.com/CarlosCamacho/CoCo-Studio-Core), in the same way as
[CoCo BASIC Studio](https://github.com/CarlosCamacho/CoCo-BASIC-Studio). Application libraries come from
[CoCo Studio Kit](https://github.com/CarlosCamacho/CoCo-Studio-Kit) and the editor and workbench from
[CoCo Studio IDE](https://github.com/CarlosCamacho/CoCo-Studio-IDE).

**Status: bootstrap only.** There is no HSP compiler here yet. What exists is the Core pin, the project rules,
the design ([HSP on Core](docs/architecture/HSP-ON-CORE.md)), research findings from an earlier throwaway VM
prototype, and a small conformance corpus whose expected output comes from the real OpenHSP runtime.

## Layout

| Path | Purpose |
|---|---|
| `AGENTS.md`, `HANDOFF.md` | Standing rules and the single next task |
| `core.lock.json`, `tools/sync-*.mjs` | Hash-locked projection of Core (`npm run sync-core`) |
| `docs/architecture/` | Design: ownership, language mapping, target profile |
| `docs/research/` | Evidence: `.ax` format facts, HSP semantics verified against OpenHSP, reference sources |
| `conformance/hsp/`, `conformance/golden/` | Test programs and their output from the real OpenHSP `hsp3cl` |

## Getting Core

Clone Core beside this repository (or set `COCO_STUDIO_CORE`), fetch the pinned commit, then run
`npm run sync-core`. `shared/core/` and the four runtime files under `src/` are generated and ignored by Git.

## License

OpenHSP, whose documentation and reference runtime inform this project, is BSD-3-Clause
(ONION software / onitama). No OpenHSP source is copied into this repository.
