# 78 A variable as a file

`expected.txt` is the output of the real OpenHSP runtime for `memfile.hsp`.

- `memfile var[,offset[,size]]` makes a variable stand in for a file. The next `bload "MEM:anyname", target, size` reads from the variable instead of the disk. The name after `MEM:` is ignored.
- `offset` is where in the variable the stream starts and `size` is how many bytes it holds (0 or left out is the rest of the variable). Reading more than the stream holds copies only what is there and leaves the rest of the target as it was.
- A `memfile` serves one load. In real HSP and here, a second `bload "MEM:..."` without a new `memfile` stops with a file I/O error (`FILE I/O ERROR` here).
- The file offset argument of `bload` is ignored for a memory stream, as in OpenHSP.
- Only `bload` reads a memory stream here. `picload` and the sound commands load at build time on a CoCo, so `"MEM:"` is refused there, and `exist`, `bsave` and `delete` with `"MEM:"` are refused too (the OpenHSP console runtime errors on `exist`).
- Only a file name written as text in the program is checked for `"MEM:"`; a name built at run time goes to the disk.
