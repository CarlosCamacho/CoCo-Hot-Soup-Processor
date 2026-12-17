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
- **It hands the machine back.** A program that uses `speed` ends at the normal speed, whether it finishes, stops, or
  stops on an error, because BASIC and the disk ROM expect it.
- **Compiled code is not "full speed" by itself.** The CPU clock is a hardware setting, the same `POKE 65497,0` BASIC
  programmers use. A compiled program is much faster per clock than BASIC, but it starts at 0.89 MHz like everything else.
- **Not checked on hardware yet.** The joystick comparator wait and the sound routines are timed for 1.79 MHz (the sound engine's
  sample rate assumes it), but none of it has been heard or felt on a real machine.

```
sum of 0..999 = 499500
back to the normal speed
```

## Smaller and faster arrays: #nocheck

HSP stops with `Array overflow` when a subscript is out of range, so every array access with a variable index checks it.
`#nocheck` on a line of its own (a CoCo extension, not in real HSP) drops those checks: the shooter's code shrank by
1.7K and got faster. The cost: an index out of range then reads or writes other memory instead of stopping. Use it once a
program works.
