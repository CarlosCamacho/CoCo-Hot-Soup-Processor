# 41 Curves from a sine table

Ships that only move in straight lines look like targets. A curve looks like flying. The shooter uses one table for
all of its curves.

**The table.** 32 steps make one turn; each entry is between -32 and 32. Real `sin` is slow on a 6809 (thousands of
cycles), so the table is built once at the start. Each half of the wave is the parabola `i*(16-i)/2`, which stays
within 2 of `32*sin` all the way round. There is no real math at run time, just a lookup.

- `sn(a)` is the sine.
- `sn((a+8)&31)` is the cosine: the same wave a quarter turn (8 steps) later.
- `&31` wraps the step around the table, so it can count up forever.

**A formation.** Three ships, 18 apart, are all moved with the same step of the same curve: each one's x is its own
base plus `sn(step)`. They swing from side to side together and keep their places in the V.

**A swoop.** A diver's x follows the sine, and its speed down follows the cosine: `1+(cos+32)/32` rows a frame. It
moves fast at the ends of a swing and slow in the turn, like a ship banking round.

In the shooter (in Core's emulator):

- Every seventh wave is a formation of three, in a V with the leader in front.
- Divers swoop on an S curve, then turn at your ship.
- Power-ups sway down the screen on the same table, faster than the ground scrolls, so they read as something to catch.

The program prints the table, a formation's three x positions every 4 steps, and a swoop's path. Its `expected.txt`
comes from the real OpenHSP runtime.

Try it: make the formation's ships 24 apart, or step the swoop 3 at a time, and see how the numbers change.
