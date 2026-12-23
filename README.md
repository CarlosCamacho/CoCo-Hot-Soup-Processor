# CoCo Hot Soup Processor (CoCo HSP Studio)

[Hot Soup Processor](https://hsp.tv/) (HSP) is a procedural programming language from Japan, created by
ONION software in 1994. It began as a BASIC-like language and has since diverged considerably.

This repository is the **HSP language frontend for the TRS-80 Color Computer 3**. It compiles HSP source to
standalone native MC6809 programs by lowering to the typed IR of
[CoCo Studio Core](https://github.com/CarlosCamacho/CoCo-Studio-Core), in the same way as
[CoCo BASIC Studio](https://github.com/CarlosCamacho/CoCo-BASIC-Studio). Application libraries come from
[CoCo Studio Kit](https://github.com/CarlosCamacho/CoCo-Studio-Kit) and the editor and workbench from
[CoCo Studio IDE](https://github.com/CarlosCamacho/CoCo-Studio-IDE).

## Status

A working compiler. A program becomes a DECB `.BIN` and a `.DSK` for a stock 128K CoCo 3 under RS-DOS: no
interpreter, no virtual machine, and only the runtime a program uses is linked in.

- **Language:** control flow, the preprocessor, `#deffunc`/`#defcfunc` (with recursion), `#module`, strings and
  string arrays, 16.16 fixed-point reals, files, `input`, and the dot index (`v.1`). Everything unsupported stops the
  build with a named error. The full list is [docs/COMMANDS.md](docs/COMMANDS.md).
- **Graphics and sound:** GIME screens, scrolling and double-buffered screens, sprites, tile maps, text with `mes`,
  keyboard and joystick, sound effects, and music from MIDI files on the DAC or on sound cartridges.
- **A game:** `games/shooter/` is "Hyper Valkyrie", a scrolling shooter built from the lessons.
- **Lessons:** [tutorials/](tutorials/README.md) has one short, tested program per idea; the ones that print text
  carry the output of the real OpenHSP runtime.

**What the evidence is.** The compiler's text output is checked against the real OpenHSP runtime (`hsp3cl`), and
graphics against independent reference rasterizers. Everything has run in Core's JavaScript emulator, and the shooter
has also run on VCC (set up as a 512K CoCo 3). **Nothing has run on XRoar or real hardware yet**, and no claim of
compatibility goes beyond what a test has shown.

## Quick start

```
git clone https://github.com/CarlosCamacho/CoCo-Studio-Core ../CoCo-Studio-Core   # then check out the commit in core.lock.json
export COCO_STUDIO_CORE=$PWD/../CoCo-Studio-Core
npm run sync-core                          # projects Core into shared/core/ (generated, not committed)
COCO_STUDIO_KIT=<Kit checkout> npm run sync-kit   # projects the Kit packages the compiler uses (kit.lock.json)
node tools/hsp.js games/shooter/shooter.hsp --bin SHOOTER.BIN --dsk SHOOTER.DSK
```

Load it on a 128K CoCo 3 (mount `SHOOTER.DSK`, or use the `.BIN` directly):

```
LOADM"SHOOTER":EXEC
```

A built copy of the shooter is in `dist/`. Run the tests with `npm test`. They need the Core checkout above: without
`COCO_STUDIO_CORE`, `npm test` fails rather than skipping the emulator tests (`HSP_ALLOW_SKIP=1` runs the rest). The
full run takes about 30 minutes.

## Layout

| Path | Purpose |
|---|---|
| `AGENTS.md`, `HANDOFF.md` | Standing rules, and the current state and next task |
| `studio/compiler/` | The compiler: lexer, preprocessor, parser, lowering to Core IR, native build, and the graphics, sound and text backends |
| `tools/hsp.js` | Command line: `node tools/hsp.js prog.hsp --bin out.BIN --dsk out.DSK [--int16]` |
| `tests/` | The test suite (Core's JS emulator plus the real-OpenHSP comparisons) |
| `conformance/hsp/`, `conformance/golden/` | Test programs and their output from the real OpenHSP `hsp3cl` |
| `tutorials/` | Tested lessons, one idea per folder |
| `games/shooter/`, `assets/`, `dist/` | The shooter, its art and music, and a built copy |
| `docs/COMMANDS.md` | Every command: supported, mapped, or refused with a message |
| `docs/architecture/` | Design: [HSP on Core](docs/architecture/HSP-ON-CORE.md), [graphics](docs/architecture/GRAPHICS.md) |
| `docs/research/` | Evidence: `.ax` format facts, HSP semantics verified against OpenHSP |
| `core.lock.json`, `kit.lock.json`, `tools/sync-*.mjs` | Hash-locked projections of Core and Kit (`npm run sync-core`, `sync-kit`, `check-core`, `check-kit`) |

`shared/core/` and `shared/kit/` are generated and ignored by Git; never edit them.

## Reference runtime

The oracle for conformance is the real OpenHSP: build `hspcmp` and `hsp3cl` from
[onitama/OpenHSP](https://github.com/onitama/OpenHSP), compile with `hspcmp --compath=<OpenHSP>/common/ -o x.ax x.hsp`
(the trailing slash matters) and run with `stdbuf -o0 hsp3cl x.ax`. `hsp3cl` has no graphics.

## License

OpenHSP, whose documentation and reference runtime inform this project, is BSD-3-Clause
(ONION software / onitama). No OpenHSP source is copied into this repository.
