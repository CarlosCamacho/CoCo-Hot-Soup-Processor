# 42 Pictures

Sprites are compiled into code, which is fast but takes about three bytes of code for every byte of picture. A title
that is drawn once does not need that speed. HSP's own picture commands keep it as plain pixels instead:

```
buffer 1                      ; buffer 1 gets the picture...
picload "logo.gif"            ; ...read when the program is built (an even width, up to 254x255)
gsel 0                        ; back to drawing on the screen
pos 8,60 : gcopy 1,0,0,144,28 ; copy the 144x28 area at 0,0 of buffer 1 to 8,60
```

`gmode` picks how `gcopy` draws (a constant):

- `gmode 0` copies every pixel.
- `gmode 2` leaves out color 0, so the ground shows between the letters.
- `gmode 5` adds the picture's colors to the screen's (the nearest of the 16 colors): copied over itself it shines.
- `gmode 6` subtracts them, which darkens.

The screen keeps two pixels in a byte, so x, the source x and the width are rounded down to even. `gcopy` works on the
160x200 map screen for now. A 144x28 picture is 2,016 bytes.

The shooter draws its title this way, once on each page, and moves a shine across it.

Try it: make the shine dark with `gmode 6`.
