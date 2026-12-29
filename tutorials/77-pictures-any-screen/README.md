# 77 Pictures on any screen

`expected-screen.txt` is a thumbnail of the screen the program draws and `screen.png` is the same screen at 2x. There is no OpenHSP check: its console runtime has no graphics. The tests compare the screen with an independent JS model.

- `buffer`, `picload`, `gsel 0`, `gcopy`, `gzoom` and `grotate` now work on every screen: 256 or 320 wide, 200 or 225 high, plain, scrolling and double buffered. Lessons 75 and 76 used the 160x200 map screen.
- On the map screen they are fast assembly. Elsewhere `gcopy` copies whole bytes (two pixels each) a row at a time when the screen x, the picture x and the width are all even: a 16x16 copy takes about 54,000 cycles, about a frame at 30 fps, and it follows the scroll and the page for you. With an odd value, and for `gzoom` and `grotate`, they are HSP routines that read one picture pixel and `pset` it, about ten times slower. Keep even values for anything drawn often, and use the sprite and object commands to move many things.
- `gmode 0` copies every pixel, `gmode 2` leaves picture color 0 undrawn. `gmode 5` and `6` (add, subtract) are only on the map screen and stop the build elsewhere.
- Like HSP, `gcopy` and `gzoom` leave `pos` where it was. They do change the drawing color, so set it again before drawing with `color` or `palcolor`.
- Pictures are kept in the program, so they take memory: a 16x16 cell is 130 bytes.
