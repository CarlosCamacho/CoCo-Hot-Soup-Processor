# 20 More control flow

`for`, `while`, `do`/`until`, `switch`, `on ... goto/gosub` and `return value`. In real HSP most of these are macros; here they are built in with the same behavior, and the lessons' expected output comes from the real OpenHSP runtime.

- `for i,start,end,step` runs while `i < end` (or `i > end` when the step is negative). `end` and `step` are re-read on every pass, and after the loop `i` holds the first value that failed the test.
- `while cond` tests before each pass; `do ... until cond` tests after. Leave `cond` out and `while` runs forever, while `until` stops after one pass.
- Inside these three loops use `_break` and `_continue`. (`break` and `continue` belong to `repeat`, and `cnt` is only changed by `repeat`.)
- `switch x` compares `x` with each `case` in turn (numbers or strings). A case that does not end with `swbreak` falls into the next one. `default` runs whenever control reaches it, so put it last.
- `on n goto *a,*b,*c` jumps to the n-th label (from 0); a number outside the list falls through to the next line. `on n gosub` does the same with a return.
- `return value` hands a number back: the caller reads it as `stat`. A plain `return` leaves `stat` as it was.
- `foreach a` is `repeat` over the first dimension of array `a`.

Try it: change the step in the first `for` to a negative number and swap the start and end.
