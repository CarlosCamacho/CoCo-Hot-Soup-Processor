# Short forms, self-append and split into an array

- `x+` and `x-` add and take away 1, the same as `x++` and `x--`. On text, `x+` appends `"1"`.
- `word+=word` doubles a text. A text buffer is fixed in size (64 characters unless `sdim` says more), so what does not fit is cut off.
- `split text,delimiter,array` with an `sdim`-ed string array fills one element for each part; `stat` is the number of parts. Parts that do not fit the array are dropped (real HSP grows the array).
- `sortval array` with no direction sorts from smallest to largest.

`expected.txt` is what real OpenHSP prints.
