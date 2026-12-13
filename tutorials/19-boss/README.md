# 19 A boss

A boss is one more object plus a few numbers: `boss` (on or off), `bhp` (hit points), `bxp` (x), `bdir` (+1 or -1) and `bclk` (frames until the next volley).

- Every frame the boss moves two pixels sideways and turns around at the edges.
- When `bclk` reaches zero it fires a fan of five bullets that leave together. Their sideways speeds are -2, -1, 0, 1 and 2.
- In the game, a player shot that overlaps the boss costs it one hit point (`bhp`). At zero the boss explodes, you get ten points, the terrain changes color, and normal waves start again. The next boss comes after eight more kills.
- The art is the `disc_destroyer` from `assets/arcade-v11/02_bosses/`, cut with flag 11 (half size, thick, even x, no outline). The bigger the sprite, the more memory its drawing code takes: this 38x28 boss takes about 1.5 KB of the 7.5 KB sprite bank.

Try it: change `bhp`, the speed of `bdir*2`, or the fan's speeds.
