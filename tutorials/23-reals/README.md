# 23 Reals

Numbers with a fraction. `expected.txt` is the real OpenHSP runtime's output, and this program was chosen so the CoCo gives exactly the same text (see "How it differs" below).

- Write a real with a point: `1.5`, `0.25`, `100.0`, `1.0e3`. A variable that is first set to a real is a real. `ddim name,size` makes an array of reals.
- **The left side decides.** `10/4` is whole numbers and gives 2, `10/4.0` also gives 2 (the 4.0 is cut to 4), but `10.0/4` gives 2.5. `2*1.5` is 2 and `1.5*2` is 3.0. This is how HSP works, and it catches everyone once.
- `+ - * / \` work on reals (`\` is the remainder, like C's `fmod`), and so do the comparisons, which give 1 or 0. `a+=0.5`, `a*=2`, `a++` work too. The bit operators (`& | ^ << >>`) are refused, as in HSP.
- `int(x)` cuts off the fraction toward zero. `double(n)` turns a whole number into a real. A real used where a whole number is needed (`repeat 2.9`, `if x`, a position in `pset`) is cut off the same way.
- Math: `sqrt`, `sin`, `cos`, `tan`, `atan(x)` and `atan(y,x)`, `deg2rad`, `rad2deg`, `absf`, `limitf(x,lo,hi)`. Angles are radians. (`abs` and `limit` stay whole-number functions, as in HSP.) `powf`, `expf` and `logf` are not here yet.
- `mes` and `str` print a real with 6 decimals. `strf` has `%f` with width, precision and the flags `- 0 + space`: `strf("%8.2f",x)`. Ties round to even, like C.

## How it differs from a PC

A CoCo real is **16.16 fixed point** in a 32-bit int: 16 bits for the whole part and 16 for the fraction, so it holds about -32768 to 32767.99998 in steps of 1/65536. HSP's reals are 64-bit doubles.

- Numbers like 0.5, 1.25 or 3.0 are stored exactly and print exactly like HSP. A number like 0.1 is stored as the nearest step, so `mes 0.1` shows 0.100006. That is not a bug in `mes`; the value really is a hair off.
- The math functions are accurate to about four decimal places, not six.
- A real constant outside the range is refused when you build. A result that goes out of range wraps around.
- A variable keeps one kind. `a=1.5` then `a=2` is refused (HSP would quietly change `a` into a whole number). A `ddim` array refuses `p(0)=2`; write `2.0` (HSP refuses this too).
- Reals need 32-bit ints, so they cannot be used with `#int16`.
- **Speed** (Core emulator cycles): add 100, multiply about 1,400, divide about 3,700, sin about 13,000, sqrt about 18,000, atan about 37,000. For per-bullet code in a game, whole numbers are much cheaper; use reals where the convenience matters more than the speed.

Try it: change the ball's starting height to `11.5`, bounce with `*(-0.75)`, or print a circle's points with `sin` and `cos`.
