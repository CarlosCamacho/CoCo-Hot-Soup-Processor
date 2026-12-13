# 16 Double buffering

A single screen flickers when you erase and redraw things while the video beam is drawing the picture: the beam
catches an object after it was erased and before it was drawn again. The cure is to never change the page that is
being shown.

`screen 0,256,200,24,2` makes two pages of 224 rows each (the last 24 rows of a page are what the scroll uses). Every
drawing command, `scroll` and the `obj...` commands work on the page that is **not** being shown. `redraw` waits until
two video fields have passed since the last swap (30 frames a second) and then swaps the pages. The GIME changes the
start address of the picture at the next vertical blank, so the swap itself cannot tear.

Two rules make it fit in memory and stay fast:

- The terrain is a pattern that repeats every 24 rows. `terrain "file.gif",x,y,w,h[,1]` builds it from a w x 12 piece of
  a picture, mirrored top to bottom so there is no seam. `screen` fills both pages with it.
- Because the background is the pattern, `objclear` just copies pattern rows back over where each object was drawn on this
  page. Nothing is saved, so every object costs less than with save-under, and there is no `tilerow` each frame.

Each frame is: `scroll`, `objclear` everything (last drawn first), `objput` / `objdraw` everything, `redraw`.

Run it: `node tools/hsp.js tutorials/16-double-buffer/flip.hsp --bin flip.BIN`. The test checks that the ship
reaches its final place and that no copies of it are left behind.
