# 65 Colors worked out at run time

`expected-screen.txt` is a thumbnail of the screen the program draws (one hex digit per 8x8 cell, the palette entry) and `screen.png` is the same screen at 2x. There is no OpenHSP check here: its console runtime has no graphics.

- `color r,g,b` accepts variables and calculations, not only numbers. The CoCo 3 shows 16 colors with four levels of each of red, green and blue, so each channel is cut into four levels (0-42, 43-127, 128-212, 213-255, and anything outside 0-255 counts as the nearest end) and the closest palette color is used. With plain numbers this is done when the program is built and costs nothing; with variables a small routine does it while the program runs.
- The program has no `screen` command. HSP always has a window, so a program that draws without one gets a 256x200 screen. Write `screen 0,320,200` yourself for another size.

Try it: fade a bar from black to white with a variable level.
