# 10 Keyboard and joystick

```
stick k,15      ; the keys, as one number
getkey a,32     ; 1 while the space bar is held
cocojoy j       ; the right joystick, same style of number (extension)
```

`stick` is HSP's own command. The number has one bit per key:

| value | key | | value | key |
|---|---|---|---|---|
| 1 | left arrow | | 2048 | Z |
| 2 | up arrow | | 4096 | X |
| 4 | right arrow | | 8192 | C |
| 8 | down arrow | | 16384 | A |
| 16 | space | | 32768 | W |
| 32 | enter | | 64 | CTRL |
| 128 | BREAK (HSP's ESC) | | | |

The second number is the **non-trigger mask**. A key whose value is not in the mask is reported
only on the frame it goes down, then not again until it is released. Arrows go in the mask so a ship
keeps moving; leave fire out so one press is one shot. `stick k,0` gives triggers only.
The mouse keys, Tab, S and D have no CoCo equivalent here. In a `#int16` program `W` reads as -32768
because it is bit 15, so test it with `k&32768`, not `k<0`.

`getkey a,code` takes a Windows key code (37-40 arrows, 32 space, 13 enter, 17 ctrl, 27 esc,
90 Z, 88 X, 67 C, 65 A, 87 W) and gives 1 or 0.

`cocojoy j[,port]` is an extension (HSP has no joystick command). Port 0 is the right joystick,
1 the left. Bits: 1 left, 2 up, 4 right, 8 down, 16 fire, 32 second fire. Each axis counts as
pressed outside the middle band (below 16 or at 48 and above, out of 0 to 63).

Cost (Core model): `stick` about 700 cycles, `getkey` about 670, `cocojoy` about 890. That is
2-3% of a 60 fps frame each, so read the keys once per frame.

This lesson is tested with the right and up arrows held down for the whole run (`held.txt`), so
the ship ends 90 pixels right and 90 up from where it began (`screen.png`).
Unverified on hardware: key bounce and the joystick comparator's settling time.
