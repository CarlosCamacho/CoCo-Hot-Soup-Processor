# 58 Math names (`hspmath.as`)

`expected.txt` is the output of the real OpenHSP runtime.

`#include "hspmath.as"` gives you `pow`, `log10`, `log2`, `asin`, `acos`, `sinh`, `cosh`, `tanh`, `asinh`, `acosh`, `atanh`, `round`, `sgn`, `intf`, `floor`, `ceil`, `fmod`, `isfinite`, `isnan`, the constants `M_E`, `M_LOG2E`, `M_LOG10E`, `M_LN2`, `M_LN10`, `M_SQRTPI`, `M_SQRT2`, `M_SQRT3`, and `INT_MAX`, `INT_MIN`, `INT_DIGIT`, `INT_DIGIT10`. (`M_PI` needs no include.)

- **It is not OpenHSP's file.** This compiler never copies OpenHSP source, so it writes the same names again over its own 16.16 reals. The constants carry about five decimals and results are within about 0.03 percent. `round` rounds a half to the even whole number, as OpenHSP does (`round(2.5)` is 2, `round(3.5)` is 4).
- **Left out:** the `DBL_*` limits (they describe a 64-bit double) and `distance2` (it takes two arrays). Using one stops the build.
- **Where the real file is broken:** in the OpenHSP runtime this repo is checked against, the stock `floor`, `ceil`, `fmod` on a real number, `isfinite` and `isnan` stop with "Type mismatch". Here they work: `floor(-2.5)` is -3, `ceil(-2.5)` is -2, `fmod(7.5, 2)` is 1.5, `isfinite(x)` is always 1 and `isnan(x)` always 0 (a 16.16 number is never infinite or not-a-number). Those four are tested in this repo only, not against OpenHSP.

Try it: print `int(pow(2, 0.5) * 1000)` and compare it with 1.414.
