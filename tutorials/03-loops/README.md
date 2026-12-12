# 03 Loops

`repeat 5 ... loop` runs the body five times; `cnt` is the pass number starting at 0. `\` is remainder, so `cnt\2=0` is true on even passes. `continue` jumps to the next pass and `break` leaves the loop.

A game's main loop is a `repeat` with no count that runs until you `break` out of it.

Try: make the first loop print waves 3 to 7 with `repeat 5,2`.
