# 76 Turning a picture

`expected-screen.txt` is a thumbnail of the screen the program draws and `screen.png` is the same screen at 2x. There is no OpenHSP check: its console runtime has no graphics. The tests compare the screen with an independent JS model.

- `grotate id,sx,sy,angle[,dw,dh]` draws the part of picture `id` that starts at (`sx`,`sy`), turned by `angle` radians, with its center at `pos`. One full turn is 2π (6.2832). A positive angle turns clockwise on the screen.
- The size of the part comes from `gmode mode,width,height` (32 x 32 if `gmode` gave no size). `dw,dh` is the size it is drawn at; leave them out to draw it at its own size.
- Every screen pixel inside the turned shape looks up its own picture pixel (nearest), so there are no gaps. Palette entry 0 of the picture is not drawn (see-through) whatever the mode.
- It works on the 160x200 map screen's pictures only, like `gcopy` and `gzoom`.
- It is slow: one lookup for each pixel in the turned box, in compiled HSP. A 32x32 piece costs about a thousand lookups, so a handful of turned pictures a frame, not a screenful.
- The drawing color is left at the last color drawn: set `color` or `palcolor` again afterwards.
