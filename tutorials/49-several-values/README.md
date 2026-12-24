# 49 Several values in one assignment

`expected.txt` is the output of the real OpenHSP runtime.

- `a = 1,2,3` sets `a(0)`, `a(1)` and `a(2)`. Naming an element starts there: `a(3) = 77,88` sets `a(3)` and `a(4)`. A name with no element means element 0.
- The values are ordinary expressions, evaluated in order. It works on string arrays too (`sdim word,8,3`).
- On a 2D array the values count up the first index only: `b(0,1) = 7,8,9` sets `b(0,1)`, `b(1,1)` and `b(2,1)`.
- A variable that was never dimensioned becomes an array of as many numbers as the longest such assignment gives it (`level = 5,6,7`). It is the one case where this compiler sizes an array for you; a string array needs its `sdim`.
- Only `=` takes several values. `a += 1,2` is refused, as it is in HSP.
- **A difference from HSP:** if the values run past the end of the array, real HSP quietly makes the array bigger. This compiler allocates every array when the program is built, so it stops with a message instead, and a value that runs past the end at run time hits the usual `ARRAY OVERFLOW`. `dim` the array large enough.

Try it: fill a 3 by 2 table with one assignment per row, `t(0,0) = 1,2,3` and `t(0,1) = 4,5,6`.
