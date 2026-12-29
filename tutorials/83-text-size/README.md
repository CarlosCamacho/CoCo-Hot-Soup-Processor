# 83 How big is a line of text?

`ginfo_mesx` and `ginfo_mesy` give the width and height, in dots, of the last line `mes` drew. The program draws a word, reads its size, then draws a frame that fits it.

- Each character is 6 dots wide and a line is 8 dots high.
- After text with line breaks, `ginfo_mesx` is the width of the last line.
- They need a graphics screen. There is no OpenHSP check: `hsp3cl` has no graphics, so `expected-screen.txt` was made with this compiler.
