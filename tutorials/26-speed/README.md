# 26 Speed

```
speed fast      ; the CPU runs at 1.79 MHz
speed normal    ; back to 0.89 MHz
```

A CoCo 3 powers up at 0.89 MHz and can run twice as fast. `speed fast` and `speed normal` write the two SAM registers
that switch it ($FFD9 and $FFD8). HSP on a PC has no `speed`, so this is a CoCo extension; the expected output below is
what real HSP prints with the two `speed` lines taken out.

- **It only changes how fast the program runs**, never what it prints. Put `speed fast` at the top of a program that
  does heavy work, such as the bullet loops of a game.
- **The disk is slower than the CPU can go.** Disk BASIC's disk routines are timed for 0.89 MHz, so `exist`, `bsave` and
  `bload` slow the CPU for every sector and, after `speed fast`, put it back to fast when they finish. Without `speed fast`
  they simply leave it at normal.
- **Not checked on hardware yet.** Timing loops in the runtime (the joystick comparator wait, the sound routines)
  were written for 0.89 MHz and have not been tried at the fast speed, so check them before shipping a game with
  `speed fast`.

```
sum of 0..999 = 499500
back to the normal speed
```
