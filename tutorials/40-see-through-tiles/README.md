# 40 See-through tiles

A map tile fills its whole 16x24 cell, so a building drawn as a tile needs something around it. If every stage has its
own ground, a box around the art looks pasted on. Instead, load the building with terrain flag 8 (add 2 for a whole
tile: 10): its color 0 becomes see-through, and the tile is drawn over a ground tile.

- At the start that ground is tile 0.
- `terrback tile` (CoCo extension) redraws every see-through tile over another ground tile. It changes the tiles, not
  the screen, so call it while none is in view (the shooter does it when a stage begins, after 12 rows with no
  stations), or follow it with `terrfill`. It takes about 0.1 s for 25 tiles.
- See-through tiles must come after all the other terrain tiles.

It costs no memory: each tile is kept twice already (for a faster erase), and a see-through tile keeps its own pixels in
the second copy. The shooter's 25 station frames stand on stone, lava or alien ground this way.

This program shows a bunker on stone, then turns the ground to lava with the bunker on lava.

Try it: put the bunker on the alien ground (tile 7 of terrain.gif is at x 112).
