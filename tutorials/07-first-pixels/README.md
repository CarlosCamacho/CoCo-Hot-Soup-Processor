# 07 First pixels

`screen 0,320,225` takes over the CoCo 3's graphics chip (the GIME) and shows a 320x225 bitmap with 16 colors. Supported sizes are 256 or 320 wide by 200 or 225 high. The first line of a graphics program must be `screen`, and a program that uses a screen cannot use `mes` yet.

- `cls n` clears the screen. `cls 4` is black, `cls 0` is the lightest color. After `cls` the drawing color is black, as in HSP, so choose a color before drawing.
- `palcolor n` picks drawing color 0-15 (a CoCo extension). `color r,g,b` also works with constant numbers and picks the closest of the 16 colors.
- `pset x,y` sets a pixel; points off the screen are ignored.
- `boxf x1,y1,x2,y2` fills a box including both corners; the parts off the screen are clipped.
- `end` hands the machine back to BASIC by resetting it.

The 16 colors are the art collection's palette, shown by `screen.png` next to the program.

**Speed:** this is the simple, always-correct drawing path. Clearing the screen takes about a second and a 16x16 box about 1.5 frames, so it is for setup and learning. Games draw with compiled sprites (a later lesson).

`screen.png` and `expected-screen.txt` come from the CoCo 3 emulator model in CoCo Studio Core, not from real HSP (the command-line HSP has no graphics) and not yet from hardware. A test compares the program's screen to `expected-screen.txt`.

Try: draw a border with four thin `boxf` calls, then a diagonal with `pset` in a loop.
