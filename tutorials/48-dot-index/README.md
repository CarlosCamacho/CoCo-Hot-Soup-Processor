# 48 The dot index

`expected.txt` is the output of the real OpenHSP runtime.

- HSP writes an array index two ways: `v(1)` and `v.1`. They mean the same thing, as a value and as the target of `=`, `+=` and `++`.
- The index after the dot is a number or a variable name: `v.3`, `v.i`, `v.cnt`. A second dimension adds another dot: `v.2.1` is `v(2,1)`.
- It works on string arrays (`name.1 = "dot"`) as well as number arrays.
- The dot must touch the name. `v .1` is not an index, and `v.(i+1)` is not allowed; use `v(i + 1)` for an expression.
- Because `2.1` after a dot is two indexes and not the real number 2.1, the compiler reads a number that follows `name.` as a whole number. A real such as `x = 2.1` is not affected.

Try it: make `v` three-dimensional with `dim v, 2, 2, 2` and set `v.1.1.1`.
