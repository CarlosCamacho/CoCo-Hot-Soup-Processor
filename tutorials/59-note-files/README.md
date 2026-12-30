# 59 Notes on disk

`expected-disk.txt` is the output of the real OpenHSP runtime, and `npm test` also checks the file the program leaves on the disk.

- `notesave "list.txt"` writes the selected note (as many bytes as its text is long) to a file. `noteload "list.txt"` replaces the note with the file's contents; `noteload "list.txt", 5` reads at most 5 bytes. `stat` is 0 afterward. A missing file stops the program with `FILE I/O ERROR`, as `bload` does.
- On a CoCo the file is an RS-DOS disk file, so the name is `NAME.EXT` of up to 8 and 3 characters, and the note is the `sdim` variable you chose with `notesel`: a file bigger than that variable is cut to fit (up to 2047 characters).
- `noteadd` ends each line with a CR (13), the CoCo's line end, so the saved file reads correctly on a CoCo. Real HSP on a PC writes LF or CR+LF.
- Another difference: a note saved with `notesave` that is empty (no characters) is not supported here.

Try it: add a line to the loaded note with `noteadd` and save it under another name.
