# 25 Files

`exist`, `bsave` and `bload` keep data on the disk between runs.

```
exist "hi.dat"          ; sets strsize to the file's size, or -1 when it is not there
bsave "hi.dat",score    ; write a variable's bytes to the file
bload "hi.dat",again    ; read them back
```

- **Names** are `NAME.EXT` (8 and 3 characters, upper-cased) with an optional drive, `NAME.EXT:1`.
  Anything longer, empty, or with `/ \ * ?` is refused: `exist` says -1 and `bsave`/`bload` stop with `FILE I/O ERROR`.
- **Sizes.** With no size, `bsave` writes the whole variable and `bload` reads the whole file (up to the variable's size).
  A size moves only that many bytes, and it is cut down to what the variable holds. `bload "f",v,size,offset` starts
  `offset` bytes into the file. A text variable is 64 bytes unless `sdim` made it bigger (so `bsave "n.dat",note` writes
  64 bytes, which is why the lesson gives `14`). An int is 4 bytes, an array is 4 bytes an element.
- **Same files as HSP.** Ints are saved as HSP saves them (least significant byte first), so a file written here loads in
  HSP on a PC and the other way round. On the disk they are Disk BASIC data files (file type 1, ASCII flag 0), listed by `DIR`.
- **Errors.** A missing file, a full disk, a full directory or a disk error stops the program with `FILE I/O ERROR`
  (HSP's error 12). `bsave` with a file offset (a fourth argument) is not supported.
- **Text mode only.** The disk ROM is paged out while a program has a `screen`, so these commands are refused there for now.
- `stat` is 0 afterwards, as in HSP.

The expected output comes from the real HSP runtime (`expected-disk.txt`); the test runs the program against a model of a
Disk BASIC floppy and also reads the disk image back with a separate reader to check the files are valid.

```
no save file yet
saved 16 bytes
best score: 1200
third: 300
note file is 14 bytes
CoCo 3 shooter
```
