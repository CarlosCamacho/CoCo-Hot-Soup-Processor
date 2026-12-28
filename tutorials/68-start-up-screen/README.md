# 68 · The start-up screen

Every graphics program that `node tools/hsp.js` builds opens with a short start-up screen: **MADE WITH COCO HSP** in the standard
5x7 font, bold (`splash.png`), its color stepping through the CoCo's eight colors (green, yellow, blue, red, buff, cyan, magenta,
orange) twice over, about four seconds in all, and then your program starts. You write nothing for it.

```
node tools/hsp.js startup.hsp --bin STARTUP.BIN --dsk STARTUP.DSK            # with the start-up screen
node tools/hsp.js startup.hsp --no-splash --bin STARTUP.BIN                  # without it
```

`startup.hsp` is a four-line picture; `screen.png` is what it draws once the start-up screen has finished.

## How it works (and what it costs)

- About **470 bytes** in the `.BIN`: a little 6809 code, the shapes of the twelve different letters (each row already doubled in
  width when the compiler builds it, from Kit's font) and the text. It sits in BASIC's graphics pages (`$0E00` up), beside the
  loader, and is overwritten as soon as the program starts: **the program's own memory is not used**.
- It draws the text once, at twice the font's size and bold (each lit pixel is smeared two screen pixels to the right, so vertical strokes are 4 pixels wide when the shapes are built), each letter in a 16-pixel cell, into a 320x200 4-color GIME screen kept in two spare 8K blocks, and then
  rewrites one palette entry to step the color. Nothing is redrawn.
- The waits count cycles at the CoCo's slow speed (about a quarter of a second a color; two passes), not the vertical sync, so the time is
  the same on every machine and needs no interrupts.
- Programs that load in pieces (the shooter) show it from BASIC's `$4000-$7FFF` before the loader copies the program over it;
  smaller programs show it from a free block among `$30-$35`.
- `--no-splash` (or `splash: false` in `buildHsp`) builds the program exactly as before.

## What is checked

`tests/splash.test.js` runs a program through Core's emulator and checks the display mode, that the screen holds exactly the
font's pixels (built a second way in the test), that the palette steps through the eight colors in order, that the program's
own pixel is drawn afterwards, and that the splash adds under 600 bytes to the file and nothing to the program image.
Nothing has run on XRoar or real hardware. On a composite monitor the RGB values show as the nearest hues.
