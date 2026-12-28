# 68 · The start-up screen

Every graphics program that `node tools/hsp.js` builds opens with a short start-up screen: the display fades up from black to
**MADE WITH / COCO HSP** (`splash.png`), holds for about a second and a half, fades to black, and then your program starts.
You write nothing for it.

```
node tools/hsp.js startup.hsp --bin STARTUP.BIN --dsk STARTUP.DSK            # with the start-up screen
node tools/hsp.js startup.hsp --no-splash --bin STARTUP.BIN                  # without it
```

`startup.hsp` is a four-line picture; `screen.png` is what it draws once the start-up screen has finished.

## How it works

- The picture is the logo's own pixel art (`assets/splash/made-with-cocohsp.png`), reduced to four colors (black, purple, blue, cream) by `tools/make-splash-art.py`, run-length coded, and stored in the `.BIN` in
  BASIC's graphics pages (`$0E00` up), beside the loader. Your program's own memory is not used.
- It is shown in a 320x200, 4-color GIME mode from two spare 8K blocks, with a small piece of 6809 code that blacks the palette,
  copies the picture, steps the palette up through four brightness levels, waits, and steps it down again.
- The waits count cycles at the CoCo's slow speed (about 0.12 s a step), not the vertical sync, so the time is the same on every
  machine and needs no interrupts.
- Programs that load in pieces (the shooter) show it from BASIC's `$4000-$7FFF` before the loader copies the program over it;
  smaller programs show it from a free block among `$30-$35`.
- `--no-splash` (or `splash: false` in `buildHsp`) builds the program exactly as before.

## What is checked

`tests/splash.test.js` runs a program through Core's emulator and checks the mode, that each line has exactly the pixels its
glyphs have (and the teal bar its 360), that the palette rises through all four steps and falls back to black, and that the
program's own pixel is drawn afterwards. `splash.png` is regenerated from the same picture. Nothing has run on XRoar or real
hardware. On a composite monitor the RGB values show as the nearest hues.
