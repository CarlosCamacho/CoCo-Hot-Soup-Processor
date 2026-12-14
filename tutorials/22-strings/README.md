# 22 Strings

Everything here was checked against the real OpenHSP runtime; `expected.txt` is its output.

- `sdim name,size` makes a text variable that holds up to `size-1` characters and starts it empty. A variable you only assign to gets 64 bytes. Here the size must be a constant, at most 2048.
- `strlen(t)` is the length. `instr(t,start,find)` looks for `find` from position `start` and counts from `start` (so it can be 0 even when `start` is 5); it gives -1 if there is no match, if `start` is past the end, or if `find` is empty.
- `strmid(t,start,len)` cuts a piece out. A negative start takes the end of the text, and a piece that runs past the end is shortened.
- `str(n)` turns a number into text. `int(t)` reads the number at the start of text: spaces, a sign, then digits or `$hex`, stopping at the first other character (`int("42 apples")` is 42, `int("abc")` is 0).
- `strf("fmt",...)` formats like C's `printf`: `%d %i %u %x %X %o %c %s %%`, the flags `- 0 + space`, a width and a `.precision`. The format must be written in quotes in the program and its values must match it; `%f`, `%e` and `%g` wait for real numbers.
- `poke`, `wpoke` and `lpoke` write 1, 2 or 4 bytes at a byte offset of a variable, and `peek`, `wpeek` and `lpeek` read them. A text variable is just its characters; an int or an array is its little-endian image, the same as on a PC, even though the 6809 stores numbers the other way round. `poke msg,1,"EY"` writes the characters and the closing NUL too. A byte offset outside the variable stops the program with `ARRAY OVERFLOW`.

Differences from a PC: a text variable cannot grow past its size, so longer text is cut off (real HSP makes the buffer bigger). String arrays (`sdim a,size,count`) are not supported yet. With `#int16` an int is two bytes, so its image is two bytes.

Try it: change `instr(msg,5,"o")` to start at 8, format your own score with `%05d`, or `poke` a lowercase letter into `msg`.
