# 12 Bullets

```
objdef 0,1,48            ; 48 objects that draw sprite 1
objsync 0,bx,by,48       ; erase them all, then draw objects 0..47 at (bx(i), by(i))
```

`objsync group,xs,ys,n` takes the names of two one-dimensional arrays (`dim16`, or `dim` in either int mode)
and a count `n` (0 up to the group size). It erases every object of the group last-first, then draws the first
`n` where the arrays say. Objects past `n` stay erased, which is how a bullet is removed: lower `n`, or keep a
live count and compact the arrays.

A bullet that is not wholly on screen is skipped. A bad `n` stops the program with `BAD OBJECT` (or
`ARRAY OVERFLOW` if the arrays are the smaller limit).

## What a bullet costs

Measured in Core's model, a 64-bullet `objsync` (steady state, bullets spread over the screen):

| sprite | cycles per bullet |
|---|---|
| 2x2, even x only | about 560 |
| 2x4, even x only | about 660 |
| 4x4, even x only | about 680 |
| 4x4, any x | about 790 |
| 8x8, any x | about 1,370 |

At 60 fps a frame has about 30,000 cycles, so 48 four-pixel bullets already take most of one. Plan for
roughly 40 bullets per frame at 60 fps or 80 at 30 fps, minus the cost of everything else (reading input,
moving things, scrolling terrain). `objsync` is only a few percent faster than a `repeat` loop of `objput`;
the cost is in the saving, restoring and drawing, not the call. Even-only sprites (the trailing `1` on
`sprload`) are cheaper and move in 2-pixel steps.

Moving the bullets (the `repeat` above) costs about 110 cycles each in a `#int16` program.
The stripes in `screen.png` are intact where bullets have passed, so nothing is left behind.
