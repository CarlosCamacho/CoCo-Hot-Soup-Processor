# 04 Subroutines

A line beginning with `*` is a label. `gosub *hit` jumps there and `return` jumps back to the line after the `gosub`. Put subroutines after `stop` so the program does not fall into them. Subroutines can call other subroutines, up to 16 deep.

Games use these for "move the player", "draw the score" and "spawn a bullet".

Try: add a `*heal` subroutine that adds 2 to `hp`.
