# Tutorials

Small lessons that build up to the shooter in `games/shooter/`. Each folder holds one idea:

- `NAME.hsp`, the program to read and change.
- `README.md`, a short explanation of what each line does and what to try next.
- `expected.txt`, the output the real OpenHSP runtime prints for the program.

**Every tutorial program is compiled for the CoCo 3 and run in the test suite (`npm test`), and its output must match `expected.txt`.** A lesson that stops working fails the build, so the tutorials cannot drift out of date. Later lessons that draw graphics will be checked the same way once the graphics binding exists.

Build and run one yourself:

```bash
node tools/hsp.js tutorials/01-hello/hello.hsp --bin HELLO.BIN --dsk HELLO.DSK
```

| # | Lesson | Ideas |
|---|--------|-------|
| 01 | `01-hello` | `mes`, numbers, joining text |
| 02 | `02-variables` | variables, strings, `if`/`else` |
| 03 | `03-loops` | `repeat`/`loop`, `cnt`, `break`, `continue` |
| 04 | `04-subroutines` | labels, `gosub`, `return` |
| 05 | `05-arrays` | `dim`, subscripts, grids, `dim16` |
| 06 | `06-fast-numbers` | `#int16`, 16-bit wrap-around |

Planned next (each waits on a compiler feature): the GIME screen and page flip, scrolling terrain, drawing sprites, reading the joystick, bullets, enemy waves, bosses, sound, and finally the whole game, built up one piece at a time.
