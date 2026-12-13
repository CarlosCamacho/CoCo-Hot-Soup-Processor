# 18 A background from several tiles

Each `terrain` command adds one tile to a row of tiles, left to right. The row repeats across the 256-pixel screen.

- The tiles are 64 wide and half as tall as the pattern period (here 10 rows for a period of 20), mirrored so the pattern repeats without a seam.
- Pick tiles from one family so the edges match.
- The pattern uses 2.5 KB of RAM however many tiles it holds, so variety comes from the tile choice and from `palrgb` themes (tutorial 17), not from a longer map.

Try it: swap the tile files for others in `assets/arcade-v11/05_terrain/tiles/`.
