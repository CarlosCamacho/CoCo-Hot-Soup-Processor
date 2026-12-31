# 86 The window starts white

`screen` gives you a white window with a black drawing color, as HSP does, so text and shapes show without any `color` or `cls`. For a black background write `cls 4` after `screen`, then pick a light color.

`expected-screen.txt` is a thumbnail of the screen (one hex digit per 8x8 cell, the palette entry) and `screen.png` is the same screen at 2x. There is no OpenHSP check here: its console runtime has no graphics. A screen that scrolls or shows a tile map is filled by its own pattern or map instead.

Try it: add `cls 4` and `color 255,255,0` before `pos`.
