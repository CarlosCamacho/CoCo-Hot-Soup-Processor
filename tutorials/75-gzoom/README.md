# 75 Zooming a picture

`expected-screen.txt` is a thumbnail of the screen the program draws (one hex digit per 8x8 cell, the palette entry) and `screen.png` is the same screen at 2x. There is no OpenHSP check here: its console runtime has no graphics. The tests compare the screen with an independent JS model of the rule instead.

- `gzoom dw,dh,id,sx,sy,sw,sh` copies the part of picture `id` that starts at (`sx`,`sy`) and is `sw` x `sh` pixels, scaled to `dw` x `dh`, to the place `pos` set. The picture comes from `buffer` and `picload`, as for `gcopy`.
- It takes the nearest source pixel: destination pixel `i` shows source pixel `sx + i*sw/dw` (whole numbers, rounded down), the same going down. No pixels are blended, so an enlarged picture is blocky and a shrunk one skips pixels.
- `gmode 2` leaves palette entry 0 undrawn (see-through). Any other `gmode` copies every pixel. `gmode 5` and `6` (add, subtract) only work with `gcopy`.
- Unlike `gcopy`, the destination may start on an odd x, and the sizes may be odd.
- Anything outside the screen is left out, and a source area outside the picture is cut to the picture. A size of 0 or a corner outside the screen draws nothing.
- The optional eighth value (0 or 1, the halftone choice on a PC) is accepted and ignored: there is only the nearest-pixel copy.
- Like `gcopy` today, it works on the 160x200 map screen only.
