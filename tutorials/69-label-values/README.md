# 69 Labels as values

`expected.txt` is the output of the real OpenHSP runtime.

- `*name` written where a value goes is a **label value**. Keep it in a variable (`handler = *loud`) or an array.
- `ldim table, 3` (or `newlab`) makes an array meant for labels. Fill it like any array: `table(0) = *a, *b, *c`.
- `goto v` and `gosub v` jump to the label held in `v`, where `v` can be `table(i)`. This is how menus, state machines and "which routine next" tables are written in HSP.
- On a CoCo a label value is a small whole number (1, 2, 3 in the order the labels first appear as values), and one shared piece of code turns it back into a jump. A variable holding 0, or anything else, stops the program with `INVALID LABEL` instead of jumping somewhere random.
- `cnt` and `stat` still work as usual, but inside a routine reached this way `cnt` is refused (as for any subroutine) because the compiler cannot see which `repeat` it was called from. Copy `cnt` into a variable first, as this lesson does with `choice`.

Try it: add `*extra` after `*loud`, put it in the table, and change the `3` to `4`.
