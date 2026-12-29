# Roadmap: the open HSP commands, in small releases

Each release is one idea, ships with a test, a conformance program where OpenHSP can check it, and a short lesson, and is committed and pushed on its own. The order is smallest and most useful first. "No oracle" means the OpenHSP console runtime cannot run it, so the check is a JS model or the emulator's screen.

| # | Release | Size | Notes |
|---|---|---|---|
| 1 | `gradf`, and the window/DLL/COM/fixed-buffer commands refused as not applicable | done | commit 311f28d |
| 2 | `varptr(var)` | done | the address of a variable's first byte; the portable facts match OpenHSP, the number is checked against the linker |
| 3 | `gzoom` on the pictures the map screen already has | done | nearest-neighbor, any rectangle, `gmode 0` and `2` (see-through); lesson 75 |
| 4 | `grotate` on the map screen's pictures | done | an HSP library routine over a picture lookup; lesson 76 |
| 5-7 | `buffer`, `picload`, `gcopy`, `gzoom`, `grotate` on 256 and 320 wide screens | done | library routines over a picture lookup and pset; `gcopy` on whole bytes has a fast row copy (about 10x); lesson 77. A whole-rectangle assembly copy, and fast gzoom, could be faster still |
| 8 | `memfile` | done | `bload "MEM:name"` from a variable, one load per `memfile`, as OpenHSP; lesson 78 |
| 9 | `gettime`, `getdatestr`, `gettimestr` | done | zeros and `0000/00/00`, `00:00:00` (owner's decision); a cartridge clock is a possible later release; lesson 79 |

Not planned (refused with a reason): `cnvstow` family, `strexchange`, `width`, `groll`, `gfade`, `callfunc`, `libptr`, `mcall`, `comevdisp`, `memexpand`, `#use`.
