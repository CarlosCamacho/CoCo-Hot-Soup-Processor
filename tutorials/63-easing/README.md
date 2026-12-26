# 63 Easing: smooth motion between two values

`expected.txt` is the output of the real OpenHSP runtime.

- `setease low, high, type` picks the range and the curve. Types: `ease_linear`, `ease_quad_in`/`_out`/`_inout`, the same for `cubic` and `quartic`, `ease_bounce_in`/`_out`/`_inout` and `ease_shake_in`/`_out`/`_inout`. Add `ease_loop` to repeat: every second lap runs backwards. Leave the type out to keep the last one.
- `getease(i, n)` is the whole-number value `i` steps into `n` (4096 if `n` is left out). `geteasef(x, max)` does the same with reals (max is 1.0 if left out). A time before 0 counts as 0 and a time past the end counts as the end, unless the loop flag is on.
- Use it for menus that slide in, a ship that eases into place, or bouncing text.
- **Limit:** a CoCo real keeps 16.16 bits, so a value that lands within about 0.0001 of a whole number can come out one lower than on a PC (the whole-number result is cut, not rounded). The conformance program avoids those knife-edge points.
- This lesson also uses `double` parameters, which `#deffunc` and `#defcfunc` now take: `#defcfunc half double a`. A function whose `return` gives a real hands back a real. A whole number passed to a `double` parameter is converted.

Try it: slide a number from 0 to 100 with `ease_quad_out` and print it every step.
