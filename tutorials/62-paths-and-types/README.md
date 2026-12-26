# 62 Taking a path apart, and asking about variables

`expected.txt` is the output of the real OpenHSP runtime.

- `getpath(name, type)` returns part of a file name. Type 32 is the directory, 8 drops the directory, 2 is the extension (with its dot), 16 makes it lower case, and types add: `8 + 16` is the lower-case file name. Type 1 drops the extension, so `getpath("c:\\disk\\test.bmp", 8 + 1)` is `test`. Both `/` and `\` end a directory, and a leading `c:` is part of the directory.
- `vartype(v)` is 2 for text, 3 for a real and 4 for an integer. `vartype("int")` gives the number for a type name. `varsize(v)` is the bytes the variable takes: 4 for an integer, 8 for a real, and the buffer size for text. HSP counts a real as 8 bytes, so `varsize` reports 8 even though a CoCo real is 4 bytes.
- `hspver` is the HSP version number the checks were made with (3.7c).
- **What was checked against OpenHSP:** everything above except type 1 and a directory name with a dot in it. The Linux OpenHSP used here leaves the extension on for type 1 (a bug its Windows version does not have), so type 1 follows the HSP manual and the Windows source and is tested in this repo only. Type 33 (directory only, and drop the extension) is the one odd case: Windows HSP cuts as many characters from the directory as the extension has, so `getpath("/dir/sub/File.Name.TXT", 33)` is `/dir/`. This compiler does the same.

Try it: split `"/music/intro.mid"` into three variables.
