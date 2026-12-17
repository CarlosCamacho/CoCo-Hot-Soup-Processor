# 38 Spread the work over frames

A 30 fps frame has about 59,700 cycles on a CoCo 3 at 1.79 MHz. Most frames of a game need less, but a job that runs
only now and then can push its frame over. Then the picture is shown a field late (20 fps for that moment) and the
game skips a beat.

The shooter made a whole map row every 24 frames: ten tiles, several random numbers (each one a division) and the
station. That frame was the slowest of all. Now:

- The row is made **one cell a frame**, over the first 10 of every 24 frames.
- The row's plan (where the detail and the station go) is made on its first cell.
- So it is ready in time, the first screen is made **one row ahead** of where it is needed (11 rows, not 10).

The work is the same; no frame pays for all of it.

The shooter also cut its average frame from about 53K to about 47K cycles in play (measured in Core's emulator): object
groups now call sprite code directly instead of through a bank veneer, the keyboard scan uses shifts instead of
multiplies, the menu's bobbing letters use a table instead of a division, and the letters group is only erased while
letters are on screen. Later `rnd(n)` for n under 256 became one 8x8 multiply (the random number's high byte times n)
instead of a software division of about 600 cycles.

Try it: make all ten cells on `rowc=0` and count how much longer that one frame takes.
