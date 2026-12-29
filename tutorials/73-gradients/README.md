# 73 Gradients

`expected-screen.txt` is a thumbnail of the screen the program draws (one hex digit per 8x8 cell, the palette entry) and `screen.png` is the same screen at 2x. There is no OpenHSP check here: its console runtime has no graphics. The tests compare the screen with an independent model of the rule instead.

- `gradf x,y,w,h,mode,color1,color2` fills the rectangle from `color1` (left or top) to `color2` (right or bottom). Mode 0 runs left to right, mode 1 top to bottom. The colors are RGB codes like `$ff8000`.
- A CoCo screen shows 16 colors, so each column (or row) gets the nearest palette color of its step. A gradient is bands, not a smooth blend: black to white shows four grays, red to yellow shows a few steps between.
- All seven values are needed. HSP lets you leave the colors out to use the drawing color; a CoCo program can't read that color back, so that stops the build with a message.
- A `#int16` program can't hold a 24-bit color code, so it can't use `gradf`.
- It is drawn with one `boxf` per column or row, so a big gradient takes a moment. Draw it once, not every frame.
