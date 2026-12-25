# 55 Notes

`expected.txt` is the output of the real OpenHSP runtime.

- `notesel list` chooses a text variable as the note. Its lines end at a line break (LF, CR or CR+LF). `noteunsel` lets go of it.
- `noteadd "text"` adds a line at the end. `noteadd "text", n` inserts it before line `n` (the first line is 0); `noteadd "text", n, 1` replaces line `n`. A line number past the end changes nothing.
- `noteget item, n` copies line `n` into `item` (empty if there is none). `notedel n` removes it.
- `notemax` is the number of lines and `notesize` the size of the whole text in characters; `noteinfo(0)` and `noteinfo(1)` give the same two numbers.
- `notefind("text", mode)` gives the first line that is exactly the text (mode 0), starts with it (1) or contains it (2), or -1.
- The CoCo copies the chosen variable in and out for each command, so the variable you choose must be big enough: make it with `sdim list, 200` (up to 2048 characters). `noteload`, `notesave` and the other note commands are not built yet.
- `notemax` and `notesize` count as function calls, so write `n = notemax` first when you need them in a `while` or `for` condition.

Try it: add three more items and print only the ones that start with "m" using `notefind(..., 1)`.
