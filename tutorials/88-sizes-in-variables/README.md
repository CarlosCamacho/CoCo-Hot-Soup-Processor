# 88 Sizes in variables

`dim ex, enemies` works when `enemies` is set **once**, by a plain `=` with a constant value (numbers, or other such variables). The compiler then knows the size when it builds the program, which it must: nothing is allocated while a CoCo program runs. The same goes for `sdim` and `screen`.

If the variable changes anywhere (`enemies++`, a second `=`, or a command that fills it), the build stops and says the size must be constant. Use the largest size you need as a number.

`expected.txt` is what real OpenHSP prints.
