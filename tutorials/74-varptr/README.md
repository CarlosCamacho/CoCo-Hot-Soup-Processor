# 74 Where a variable lives

`expected.txt` is the output of the real OpenHSP runtime for `varptr.hsp`.

- `varptr(name)` is the address of a variable's first byte: a number you can compare, subtract and print. Two variables never share one, and the same variable always gives the same one.
- On a CoCo it is a 16-bit address (1 to 65535). On a PC it is a much bigger number, so this lesson prints only what is true on both: that addresses differ, repeat and are not zero.
- It works on a number variable, an array and an `sdim` text variable. A string array, an element such as `a(2)`, and a real are refused when the program is built.
- The 6809 keeps a whole number with its high byte first, so a raw read at the address sees that order. `peek`, `wpeek` and `lpeek` turn it around for you, so they give the same bytes as on a PC.
- There is no `dupptr` or `memcpy` yet, so for now the address is for comparing and printing.
