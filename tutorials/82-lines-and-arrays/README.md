# 82 Lines and arrays

`note2array` splits a text into lines, one to an array element. `array2note` joins the elements back into lines.
`hsp3cl` does not have these two commands, so `expected.txt` was made with this compiler, from the HSP help text.

- The array is a one-dimensional text array made with `sdim name, size, count` before the command.
- Elements past the last line are cleared. More lines than elements stop the program with `ARRAY OVERFLOW`, because the array cannot grow as it does on a PC.
- `array2note` writes every element, empty ones too.
- The array's `size x count` may be at most 2000.
