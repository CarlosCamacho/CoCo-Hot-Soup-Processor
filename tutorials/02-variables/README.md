# 02 Variables

A name followed by `=` creates a variable. Whole numbers are 32-bit and wrap around past about 2 billion. Text variables on the CoCo hold up to 63 characters. A variable keeps the type it started with: `lives=3` then `lives="x"` is a compile error. `+=`, `-=` and `++` change a variable in place.

`if score>=200 { ... } else { ... }` chooses a branch.

Try: change `score+=250` to `score+=100` and watch the branch change.
