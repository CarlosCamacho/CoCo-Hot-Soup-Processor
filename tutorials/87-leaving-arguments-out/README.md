# 87 Leaving arguments out

HSP programs often write `boxf` or `color` with arguments missing, and each has a default:

| Command | Left out means |
|---|---|
| `boxf x1,y1,x2,y2` | 0, 0, the window's width and height |
| `circle x1,y1,x2,y2,mode` | the same, filled (mode 1) |
| `color r,g,b` | 0 |
| `pos x,y`, `pset x,y`, `pget x,y` | the current position |
| `line x2,y2,x1,y1` | end 0,0; start at the current position |

An empty place between commas counts as left out (`pos ,120`).

`expected-screen.txt` is a thumbnail of the screen (one hex digit per 8x8 cell, the palette entry) and `screen.png` is the same screen at 2x. The defaults are taken from OpenHSP's source; there is no output check against it, because its console runtime has no graphics.

Try it: draw a filled circle that fills the window with `circle`.
