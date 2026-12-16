# 28 Powers, exponentials and logarithms

`expected.txt` is the output of the real OpenHSP runtime.

- `powf(x,y)` is x to the power y, `expf(x)` is e to the power x and `logf(x)` is the natural logarithm. Whole numbers are fine as arguments: `powf(2,3)` is 8.
- A whole-number power (up to 32 either way) is worked out by repeated multiplication, so `powf(2,3)`, `powf(10,2)` and `powf(0-2,3)` are exact. Any other power, `expf` and `logf` come from a short series and land within a few thousandths of a percent of the right answer (a large power such as `powf(1.5,7.5)` can be off by 0.03 percent). That is why the tutorial prints them with `strf("%.3f",...)`.
- Reals are 16.16 fixed point, so results stop at about 32768. Where a PC would print `inf` or `nan` you get an end value instead: `logf(0)` and `logf` of a negative give -32768, `expf(20)` and `powf(0,0-1)` give the largest real, `expf(0-20)` gives 0, and a negative base with a fractional power gives 0.
- The left side decides int or real, as always: `100*powf(1.05,10)` is whole-number math, so write `100.0*...`.

Costs in cycles (Core model): about 13K for `logf`, 17K for `expf`, 6K to 16K for a whole-number `powf` (it takes one or two multiplications per bit of the exponent) and about 32K for any other `powf`. Use them outside the hot loop.

Try it: find how many years it takes 100 to double at 7 percent with `logf(2)/logf(1.07)`.
