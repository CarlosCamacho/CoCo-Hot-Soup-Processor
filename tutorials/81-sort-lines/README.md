# 81 Sorting lines

`expected.txt` is the output of the real OpenHSP runtime for `sortnote.hsp`.

- `sortnote text` sorts the lines of a text in place, A to Z. `sortnote text, 1` sorts Z to A.
- Lines are compared byte by byte, so capitals come before small letters and `100` comes before `30`.
- Every line in the result ends with a line break, and empty lines sort first.
- A text with no lines at all stays empty (real HSP stops with an error).
