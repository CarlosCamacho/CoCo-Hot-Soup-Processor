# Roadmap: the open HSP commands, in small releases

Each release is one idea, ships with a test, a conformance program where OpenHSP can check it, and a short lesson, and is committed and pushed on its own. The order is smallest and most useful first. "No oracle" means the OpenHSP console runtime cannot run it, so the check is a JS model or the emulator's screen.

| # | Release | Size | Notes |
|---|---|---|---|
| 1 | `gradf`, and the window/DLL/COM/fixed-buffer commands refused as not applicable | done | commit 311f28d |
| 2 | `varptr(var)` | done | the address of a variable's first byte; the portable facts match OpenHSP, the number is checked against the linker |
| 3 | `gzoom` on the pictures the map screen already has | small | nearest-neighbor, whole pictures and sub-rectangles, `gmode 0` and `2` (see-through) |
| 4 | `grotate` on the same pictures | small | rotates about the `pos` point by inverse mapping; same source rules as `gzoom` |
| 5 | `buffer` and `picload` on 256 and 320 wide screens | medium | pictures stored in the image, no copying yet; the picture size limits are the work |
| 6 | `gcopy` on those screens | medium | the same nibble copy as the map screen, with the screen's own row pitch and its bank windows |
| 7 | `gzoom` and `grotate` on those screens | small after 5 and 6 | reuse releases 3 and 4 |
| 8 | `memfile` | medium | bload/picload read from a memory buffer instead of a disk file; needs the disk routines split from the file open |
| 9 | `gettime`, `getdatestr`, `gettimestr` | small, but needs a decision | RS-DOS has no clock: zeros, a refusal, or a cartridge clock |

Not planned (refused with a reason): `cnvstow` family, `strexchange`, `width`, `groll`, `gfade`, `callfunc`, `libptr`, `mcall`, `comevdisp`, `memexpand`, `#use`.
