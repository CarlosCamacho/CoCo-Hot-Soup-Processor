# 80 Declaring variables and measuring a distance

`expected.txt` is the output of the real OpenHSP runtime for `declare.hsp`.

- You never have to declare a variable, but `#varint`, `#varstr` and `#vardouble` say what type it is before anything is assigned. That is why `player` prints as empty text and `speed` as `0.000000`.
- `#var a,b` declares names without choosing a type. Declaring the same name twice is an error.
- `distance2(a,b)` needs `#include "hspmath.as"`. Each argument is an array holding x then y. Real numbers here are 16.16, so round the result when you want a whole number.
- `varuse(boss)` is 1 while the module variable holds an instance and 0 after `delmod`.
