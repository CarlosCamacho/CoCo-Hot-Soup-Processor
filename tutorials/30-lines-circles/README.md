# 30 Lines, circles and the current position

`line`, `circle` and `pos` work on a `screen`, in the drawing color. Colors are chosen with `palcolor n` (a CoCo extension) or `color r,g,b`.

- `line x2,y2,x1,y1` draws a straight line from (x1,y1) to (x2,y2), both end points included. `line x2,y2` starts from the current position. After either form (x2,y2) is the current position, so a series of `line` commands draws a connected shape (the house).
- `pos x,y` sets the current position; `pos x` changes only x. The position starts at 0,0.
- `circle x1,y1,x2,y2` draws the ellipse that fits in the rectangle with those corners (both included), filled. A last argument of 0 draws only the outline: `circle x1,y1,x2,y2,0`. The corners may be given in either order. A rectangle one pixel wide or tall draws a line, and a one-pixel rectangle draws one dot.
- Everything is clipped to the screen. Coordinates are 16-bit: keep them between -16000 and 16000. A circle's rectangle is limited to 2000 pixels either way (a bigger one is not drawn).

Each row of a circle is worked out at the row's center, so the shape is a true ellipse and exactly symmetric. It is not guaranteed to match Windows' own `circle` pixel for pixel (it can differ by one pixel along the edge).

**Speed (Core model cycles):** about 550 to 650 per line pixel (a 100-pixel line is about 60K, two frames at 30 fps), and for circles about 80K for a filled 11x11, 340K for a filled 41x41, and almost twice that for an outline. These are for setting up a picture, not for every frame of a game: games draw with compiled sprites (tutorial 8) and `boxf`.

`screen.png` and `expected-screen.txt` come from the CoCo 3 emulator model in CoCo Studio Core, not from real HSP (the command-line HSP has no graphics) and not yet from hardware.

Try: draw a clock face with 12 short lines around a circle, or a 'polygon' command of your own with a `repeat` loop and `line`.
