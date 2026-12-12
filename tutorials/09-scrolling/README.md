# 09 Scrolling and moving sprites

A scrolling shooter wants the background to move without redrawing it. The CoCo 3's video chip
can start the picture at any row of memory, so scrolling is just changing that start address.

```
screen 0,320,200,208
```

The extra fourth number is the **buffer height** (V). The compiler keeps `V + 200` rows. Rows
`V..` are a copy of rows `0..199`, so any 200 rows starting at row `s` (0 ≤ s < V) form a whole
picture. `scroll n` sets `s` (it wraps at V, so `scroll 0-1` goes up one row from the top).
Everything you draw is relative to the screen, so `boxf 0,0,319,0` always paints the top row
of what you see.

Limits, because the buffer has to fit in 64K of video memory (`(V + height) × bytes per row ≤ 65536`):

| Screen | V can be |
|---|---|
| 320×200 | 200 to 209 |
| 256×200 | 200 to 312 |
| 256×225 | 225 to 287 |
| 320×225 | not possible, use 320×200 or 256 wide |

`pset` and `boxf` write both copies of a row (that is the cost of the trick: a boxed rectangle
costs about twice as much). **Rows in the 8-row gap** between the screen and V are never
mirrored, so draw the rows that scroll into view as the lesson does.

## Objects

```
objdef 0,1,1        ; group 0: one object that draws sprite 1
objput 0,0,x,y      ; put object 0 of group 0 at x,y
objerase 0,0
```

`objput` first puts back the background it saved last time, then saves the background under
the new place and draws the sprite. If objects overlap, erase them in the reverse of the order
you drew them. `sprput` still draws a sprite for good (no save, not mirrored).

## Cost (Core model, cycles)

| | cycles |
|---|---|
| `scroll` | about 900 |
| `objput` of a 16×16 sprite | about 3,900 (4,600 at an odd x) |
| `objput` of a 4×4 bullet | about 780 |
| `objput` of a 48×56 ship | about 27,700 |

A 60 fps frame is about 30,000 cycles, so object count is a budget. Big ships cost the most; keep
the number of large objects small. About 400 cycles of every `objput` is fixed overhead, so tiny sprites are
relatively expensive; the save, restore and draw loops dominate for big ones. This is correct first, not as fast as it will get.

Run `node ../../tools/hsp.js scrolling.hsp --bin SCROLL.BIN --dsk SCROLL.DSK` to build it.
`screen.png` is what it draws (unscrolled rows come from the mirror copy).
