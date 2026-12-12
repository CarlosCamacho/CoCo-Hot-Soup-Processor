# 13 Built-in functions

`abs(x)` drops the sign. `limit(x, lo, hi)` forces `x` into a range, which is how a game keeps a ship on screen. Both match real HSP, so this lesson prints the same thing on a PC.

Three more built-ins exist for games and have no PC equivalent you can rely on:

- `rnd(n)` gives 0 to n-1. It is a small 16-bit generator, not HSP's, so the numbers differ from a PC. `randomize seed` restarts it.
- `vsync` waits for the next video field (60 per second). Call it twice per frame for 30 fps.
- `await ms` and `wait n` (n in 10 ms units) wait whole fields, at least one.

Run it: `node tools/hsp.js tutorials/13-builtins/builtins.hsp --bin B.BIN --dsk B.DSK`
