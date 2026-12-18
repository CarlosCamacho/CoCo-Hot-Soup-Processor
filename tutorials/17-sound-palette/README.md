# 17 Sound effects and palette themes

`sfx n` plays a built-in effect: 0 shot, 1 explosion, 2 hurt, 3 select, 4 start, 5 game over.

- The sound is made on the CoCo's 6-bit DAC by the GIME's timer: it interrupts the program (FIRQ) at the effect's pitch and a few instructions flip the DAC, so the sound never stops while the game draws. Its pitch and volume step at each `redraw`, so it needs a double-buffered screen (tutorial 16).
- It is a short square-wave or noise burst whose pitch and volume fall each frame. A stronger effect is never cut off by a weaker one.
- Each flip costs about 55 CPU cycles, so a high, long sound costs more than a low, short one: the shooter's shot is short and low because it plays most of the time. It is checked in a model of the timer, not on hardware.

`palrgb i,r,g,b` changes palette entry `i` (0-15) to a color. The CoCo 3 has four levels per channel (0, 85, 170, 255). The shooter changes entries 2 and 3, the terrain's two grays, to give each stage its own look.

Try it: change the effect numbers, or the color in `palrgb`.
