# 32 A scrolling tile map

`screen 0,160,200,24,2` opens the 160x200 16-color screen, double buffered, with a tile map 24 rows high per tile. Each
of the two pages holds the picture twice (400 rows, 32 KB), so the map can scroll forever without repeating, on a 128K CoCo 3.

- `terrain "file",x,y,16,24,2` loads one tile (flag 2: used whole). Tiles are numbered in load order. They must be 16 wide.
- `terrmap row,col,tile` puts a tile in the map: `col` is 0-9, `row` counts tile-high bands of the world, going up. Only the
  last few rows are kept, so make each row just before it scrolls in: one row every 24 scroll steps.
- `terrfill` draws both pages from the map (do it once, after the first screen of rows).
- `scroll` moves the view. Objects drawn with `objput`/`objdraw` are erased by copying the map's tiles back, so there are no
  saved pixels.

The ground here is one main tile with a detail tile dropped in every row or two, which is how the shooter builds its stages.
The pixels of this screen are about 1.6 times as wide as they are high, so sprites load with flag 16 (half width) to keep
their shape.

Try it: drop in two detail tiles per row, or switch the main tile halfway.
