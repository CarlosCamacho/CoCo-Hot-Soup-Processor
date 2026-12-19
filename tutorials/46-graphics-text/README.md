# 46 Text on a graphics screen

`screen.png` is the screen from Core's JS emulator; `expected-screen.txt` is checked by `npm test`. Real HSP draws with
a Windows font, so there is no OpenHSP oracle for the pixels; `tests/text.test.js` checks every pixel against the font.

- After `screen`, `mes` (or `print`) draws its text at `pos`, in the drawing color (`palcolor`, `color`), and moves
  `pos` down one line: 8 rows. The background is left as it is, so draw a `boxf` first for a solid panel.
- `"\n"` inside the text starts a new line at the same x. Anything `mes` can print works: text, numbers, reals and
  string variables, joined with `+`.
- The font is Kit text's 5x7 font (95 characters, upper and lower case, 6 pixels a character). Text that goes past
  an edge is clipped.
- Only the characters your program can show are put in the program: the letters of your quoted texts, the digits when
  you print a number, and the whole font (about 760 bytes) once you print a string variable.
- It is slow next to sprites: about 2,400 cycles a character (about 6,000 on a scrolling screen or at a screen edge, where
  each pixel is a `pset`), so a 20-character line takes about 1.5 frames. Draw titles and tables once; for a score that changes every frame, use digit sprites (lesson 14 and
  lesson 35).
- On a double-buffered screen `mes` draws on the hidden page, like every other drawing command.

Try it: give the title a shadow by drawing it in dark gray one pixel down and right, then again in white.
