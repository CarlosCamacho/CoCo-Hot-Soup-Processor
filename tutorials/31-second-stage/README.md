# 31 A second stage

Stage 2 is the same boss code with one more number, `lvl` (0 = stage 1, 1 = stage 2). Everything that should get harder is written as `base + lvl*extra`:

| | stage 1 (disc destroyer) | stage 2 (armored titan) |
|---|---|---|
| sweep speed | 2 | 3 |
| fan | 5 bullets, speeds -2..2 | 7 bullets, speeds -3..3 |
| volley every | 26 frames | 20 frames |
| hit points | 30 | 50 |
| kills before it appears | 8 | 12 |
| score for beating it | 10 | 20 |

- Both bosses are one object group with two frames (`objdef 8,50,1,2`), so `objput 8,0,x,y,lvl` picks the ship. Frames of a group must be the same size, so both are cut from an 80x80 cell of the sheet (40x40 after halving) even though the ships inside are 38x28 and 34x40.
- Beating the titan flips `lvl` back to 0 (`lvl=1-lvl`), so the game loops.
- Memory: the two ships' drawing code is about 3.2 KB more than the one before. Page `$37` of the sprite bank is full, so the rest spills into page `$3C` (`spriteBankPages`). That spill works in Core's emulator but has not been tried on a real CoCo 3.

Try it: set `lvl=0` for stage 1, or make the fan wider.
