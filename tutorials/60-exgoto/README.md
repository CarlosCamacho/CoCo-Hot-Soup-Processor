# 60 exgoto, logmes and assert

`expected.txt` is the output of the real OpenHSP runtime.

- `exgoto var, flag, value, *label` jumps to the label when `var >= value` if `flag` is 0 or more, or when `var <= value` if `flag` is negative. `var` is a number. It is the same test HSP's `for` and `repeat` loops use, and a plain `if` with `goto` does the same thing in a more readable way.
- `logmes`, `logmesv`, `logmesva` and `assert` are for debugging on a PC (the debug window, and a check that stops a test run). A program built for the CoCo accepts them and they do nothing, as in a release build of a PC program.

Try it: count down from 5 to 1 with a negative flag instead of counting up.
