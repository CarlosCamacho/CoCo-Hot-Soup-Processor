# 54 String tools

`expected.txt` is the output of the real OpenHSP runtime.

- `split text, ",", a, b, c` cuts `text` at every `,` and puts the pieces in `a`, `b`, `c`. `stat` is how many pieces there are, even if you gave fewer variables; a variable with no piece is set to empty.
- `getstr word, text, at, ';'` reads from position `at` up to the next `;` (or the end of a line when you leave the delimiter out). `strsize` is the bytes taken, delimiter included, so `at += strsize` moves on; `stat` is the delimiter's character code, and 0 when the text ended.
- `strtrim(text)` removes spaces from both ends; the second value picks the side (1 left, 2 right) and the third the character (`strtrim(x, 0, '0')`).
- `strrep text, "old", "new"` replaces every `old` in place; `stat` counts the changes.
- `length(a)`, `length2(a)`... are the sizes the array was made with.
- A `#defcfunc` can now give text back: `return text + "!"`. All of a function's returns must give the same kind of value.
- Texts are at most 63 characters on the CoCo, and `split`, `getstr` and `strrep` work on whole texts that fit.

These commands are written in HSP itself and added to your program only if you use them.

Try it: `strtrim(line, 2, ' ')` trims only the end; print its length.
