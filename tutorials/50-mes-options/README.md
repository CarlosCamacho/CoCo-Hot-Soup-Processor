# 50 mes options and font

`expected.txt` is the output of the real OpenHSP runtime.

- `mes text,1` (or `mes text, mesopt_nocr`) leaves out the line feed: the next `mes` continues the same line. It works in text mode and, after `screen`, on a graphics screen, where the text is drawn right after the previous piece.
- The option must be a constant (`1`, `mesopt_nocr`, or flags joined with `|`).
- **Text mode follows the real console runtime**, where any option other than 0 leaves out the line feed. **On a graphics screen only `mesopt_nocr` (1) does**; the shadow, outline, light and gmode flags decorate text on a PC, so they are accepted and have no effect with the CoCo's plain font. `hsp3cl` has no graphics, so the graphics behavior is checked against the same text drawn as one line, not against OpenHSP.
- `font "name", size, style` is accepted and does nothing: the CoCo has one 5x7 font (Kit text). The arguments are still checked: a name in quotes, then whole numbers. `hsp3cl` cannot run `font` at all, so this lesson's program leaves it out.

Try it: print a row of five numbers with `mesopt_nocr`, then print `"|"` after the last one with a plain `mes`.
