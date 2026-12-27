# 66 Turned rectangles and four-sided shapes

`expected-screen.txt` is a thumbnail of the screen the program draws (one hex digit per 8x8 cell, the palette entry) and `screen.png` is the same screen at 2x. There is no OpenHSP check here: its console runtime has no graphics. The tests compare the screen with an independent rasterizer instead.

- `grect x,y,angle,width,height` fills a rectangle centered on x,y, turned by `angle` radians, in the drawing color.
- `gsquare -n,xs,ys` fills the four-sided shape whose corners are `xs(0..3)`, `ys(0..3)` (upper left, upper right, lower right, lower left) with palette entry n-1. HSP uses -1 to -256 for palette codes 0 to 255; a CoCo has 16, so the entry is (n-1) and 15.
- Each row is filled from its leftmost to its rightmost edge, so a shape that bends in is filled across the bend. Anything off the screen is cut off, never wrapped.
- Not supported: copying a picture into the shape (`gsquare` with a window id), gradient fills, and the `gmode` blend modes. These stop the build with a message.
