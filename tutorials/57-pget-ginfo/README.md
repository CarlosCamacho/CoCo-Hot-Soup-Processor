# 57 pget and ginfo

The screen below is checked pixel by pixel in `npm test`. (The real OpenHSP runtime in `hsp3cl` has no graphics, so there is no `expected.txt`; the check is against what the compiled program draws in Core's emulator.)

- `pget x,y` reads one pixel and makes its palette entry the drawing color, as if you had used `palcolor`. A point off the screen leaves the color alone. `pget` with nothing after it reads the spot set by `pos`.
- `ginfo(n)` reports on the screen. On a CoCo: `ginfo(10)` and `ginfo(11)` (`ginfo_sizex`, `ginfo_sizey`) are the width and height, and so are `ginfo(12..13)` and `ginfo(20..21)`. `ginfo(22)` and `ginfo(23)` (`ginfo_cx`, `ginfo_cy`) are the `pos` position. `ginfo(16..18)` (`ginfo_r`, `ginfo_g`, `ginfo_b`) are the red, green and blue of the drawing color, as 0, 85, 170 or 255, the four levels the CoCo 3 can show. The mouse, window and id numbers give 0 because a CoCo has none. The number must be a constant.
- `palette n,r,g,b` sets palette entry `n` (0 to 15 here, not 0 to 255) the same way `palrgb` does, and shows it at once. A program that changes the palette cannot also read `ginfo_r/g/b`, because those report the standard colors; the compiler tells you if you try.

Try it: make the picked bar the color of the fourth swatch instead.
