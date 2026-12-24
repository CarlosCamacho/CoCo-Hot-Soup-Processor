# 53 Operator words

`expected.txt` is the output of the real OpenHSP runtime.

- `and`, `or` and `xor` are the operators `&`, `|` and `^`: they work on every bit of two whole numbers. `if flags and 2` tests one bit.
- `not` is **not** a prefix like in BASIC. In HSP it stands for `!`, which is "not equal": `flags not 6` is 0 when `flags` is 6 and 1 otherwise. To flip every bit, write `x ^ -1`.
- These words are defined by HSP itself, so a program cannot define them again (`#define and 1` stops the build, as in real HSP).
- The new table `docs/DISPOSITIONS.md` lists every standard HSP command and says which ones this compiler builds, maps, has not built yet, or can never build on a CoCo. Building that table is how this gap was found.

Try it: print `flags and 4` and `flags and 1`, then work out why `if` treats them differently.
