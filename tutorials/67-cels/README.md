# 67 Sprite sheets: celload, celdiv, celput

`expected-screen.txt` is a thumbnail of the screen the program draws (one hex digit per 8x8 cell, the palette entry) and `screen.png` is the same screen at 2x. There is no OpenHSP check here: its console runtime has no graphics. `tests/cels.test.js` compares every cell with an independent reference.

- `celload "sheet.gif",id` loads a picture (the same as `buffer id` + `picload`). Leave the id out, or give `celid_reuse`, and an unused id is taken, or the id of the same file if it is already loaded. `celid_auto` always loads again. `stat` is the id afterwards.
- `celdiv id,w,h,cx,cy` cuts the picture into w x h cells (an even width) and sets the center (cx,cy): the point of the cell drawn at `pos`.
- `celput id,n` draws cell n at `pos`, then moves `pos` right by the cell width, so a row of cells is a loop. A cell number outside the sheet draws nothing.
- The screen must be the 160x200 map screen (the pictures live in its image). The cells are drawn at 1:1: `zoomx`, `zoomy` and `angle` stop the build, because a CoCo has no room to scale or turn a picture. The `gmode` copy modes apply as for `gcopy`.
