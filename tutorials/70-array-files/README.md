# 70 Saving a text array

`expected-disk.txt` is what the program prints on an emulated Disk BASIC disk (Core's emulator, not real hardware). It is **not** from OpenHSP: the OpenHSP runtime this repo is compared with does not know `arraysave` or `arrayload`, so this lesson and its tests check the round trip and the file's bytes instead.

- `arraysave "file", names` writes a text array to a disk file, one line for each element. `arrayload "file", names` reads it back, one element for each line. Elements the file has no line for become empty, and extra lines are ignored.
- The array must be one-dimensional with constant sizes (`sdim names, 12, 3`). The compiler writes a small save routine and a small load routine for each array you use, and they share one buffer, so `elements x size` must be 2000 or less.
- On the CoCo a line ends with a single CR (13), the same character `"\n"` is in your strings. `arrayload` also accepts LF and CR+LF line ends, so a file made on a PC reads fine.
- A missing file stops the program with `FILE I/O ERROR`, as `bload` does.
- A high-score table is the usual use: `sortval`/`sortstr` (lesson 56) to order it, `arraysave` to keep it.

Try it: make the table five entries long, or save a second array to another file name.
