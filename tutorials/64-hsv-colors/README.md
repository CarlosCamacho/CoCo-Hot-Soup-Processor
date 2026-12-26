# 64 hsvcolor and rgbcolor

`expected-screen.txt` is a thumbnail of the screen the program draws (one hex digit per 8x8 cell, the palette entry) and `screen.png` is the same screen at 2x. There is no OpenHSP check here: its console runtime has no graphics.

- `hsvcolor hue, saturation, value` sets the drawing color like `color` does. Hue runs 0 to 191 in six steps of 32 (red, yellow, green, cyan, blue, magenta) and wraps. Saturation and value are 0 to 255.
- `rgbcolor $rrggbb` sets it from a color code, the same one a web page uses.
- Both take constants, because the nearest of the 16 palette colors is worked out when the program is built. To pick a palette entry while the program runs, use `palcolor`.
- The arithmetic is HSP's own: hue is split into a step and a position within it, and the dimmer colors are blends toward black.

Try it: draw a 12-bar rainbow with hue steps of 16.
