# 61 Copying and deleting files

`expected-disk.txt` is what the program should print, and `npm test` also checks the disk it leaves behind.

- `bcopy "a.dat","b.dat"` copies a disk file. It replaces `b.dat` if it exists. A missing source stops with `FILE I/O ERROR`, and so does a file bigger than 2,304 bytes (the copy goes through one buffer, so the compiler reserves that much only in programs that use `bcopy`). The real OpenHSP copies any size and checked the same results here on 3-byte files, empty files and an overwrite.
- `delete "a.dat"` removes a file and frees its disk space, as BASIC's `KILL` does. A missing file stops with `FILE I/O ERROR`, as the HSP manual says.
- **Not checked against OpenHSP:** the OpenHSP runtime this repo is compared with (`hsp3cl` on Linux) does the opposite of its manual for `delete`: it removes the file and then stops with an error, and does nothing for a file that is not there. `delete` here follows the manual and is tested in this repo only. `bcopy` matches the real runtime. Copying a file onto itself is also left alone: the real runtime damages the file, so a program must not do it.
- Like `bsave` and `bload`, these work in text mode only.

Try it: copy a file, change the copy with `bsave`, and print both sizes.
