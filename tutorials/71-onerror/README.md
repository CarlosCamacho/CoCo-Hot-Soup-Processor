# 71 Catching run-time errors

`expected.txt` is the output of the real OpenHSP runtime.

- `onerror goto *label` says where to go when a run-time error would otherwise stop the program. `err` (and `wparam`) then hold HSP's error number. `onerror 0` switches the handler off again.
- The numbers a CoCo program can raise are the real HSP ones: 7 array overflow, 10 `return` without `gosub`, 12 file error, 19 divide by zero, 29 `gosub` nested too deep. Three CoCo-only stops use the nearest numbers: INVALID LABEL 8, MODULE POOL FULL 26, BAD OBJECT 30.
- The handler stays set after it has been used, so the next error is caught too. Fix the cause (or `onerror 0`) before going back, or it will loop.
- `lparam` (the line) and `iparam` are always 0 here.
- `onerror gosub` is refused: after a CoCo run-time error there is no half-finished statement to return into. Use `goto`.
- A program without `onerror` builds exactly the same code as before.

Try it: change `tries < 3` to `tries < 6` and watch the count.
