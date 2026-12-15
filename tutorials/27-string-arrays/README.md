# 27 String arrays

`expected.txt` is the output of the real OpenHSP runtime.

- `sdim name,size,count` makes `count` text variables in one table, each holding up to `size-1` characters. Elements start empty, and running `sdim` again empties them all.
- Use them like text variables: `name(2)="Linus"`, `name(1)+="!"`, `mes name(0)`, `strlen(name(i))`, `if name(0)="Ada"`. A name used without a subscript means element 0.
- More subscripts make a table: `sdim grid,4,2,3` is 2 by 3, written `grid(column,row)`, and the first subscript changes fastest (as with `dim`). Up to 4 dimensions.
- A subscript outside the table stops the program with `ARRAY OVERFLOW`, the same as `dim` arrays. Subscripts can be any integer expression, including `cnt`.
- Each element is its own fixed buffer, laid out one after another in memory. The sizes and counts must be constants, and the whole table at most 65534 bytes.

Differences from a PC: an element that is too long is cut off at `size-1` characters (real HSP grows the string), and the cut text never spills into the next element. `peek`, `poke`, `bsave` and `bload` on a string array, `input a(i)` and `foreach` over one are not supported; use a plain `sdim` variable for those.

Try it: make a high-score table with `sdim initials,4,5` next to a `dim score,5`, and print them in a loop.
