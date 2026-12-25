# 56 Sorting

`expected.txt` is the output of the real OpenHSP runtime.

- `sortval scores, 0` sorts a number array from smallest to largest, in place. `sortval scores, 1` goes the other way. `sortstr names, 0` and `1` do the same for a text array, comparing by character code (so capital letters come before lowercase ones).
- Equal entries keep the order they had (BOB and DEV both have 450 above, and BOB stays first).
- `sortget who, n` tells where the entry that is now in position `n` was before the sort. Use it to keep a second array in step: here `names(who)` is the name that goes with `scores(n)`. It refers to the latest sort.
- The array must be one-dimensional and made with a constant size (`dim scores, 5`, `sdim names, 8, 5`) so the compiler can write a sorting routine for it. It is a simple insertion sort, fine for tables of a few dozen entries; a long array would be slow on a 0.9 MHz CPU.
- Sorting `scores` does not move `names`: after a sort, re-sort or re-order the other array with `sortget` as shown.

Try it: after the first loop, make a second array `ranked` and fill it with `names(who)` in order.
