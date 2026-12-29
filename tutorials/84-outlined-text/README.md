# 84 Shadows and outlines

`emes` draws text like `mes`, decorated the way `textmode` last said.

- `textmode 1` draws a shadow and `textmode 2` an outline, in the color that was current when `textmode` ran. Set the letter color afterwards.
- A second number moves the shadow or outline further out: `textmode 1, 1` is 2 dots. `textmode 0` turns it off.
- `text 100` makes `emes` wait 100 ms after each letter. `text 0` draws all at once. On a double-buffered screen nothing shows until `redraw`, so use it on a single screen.
- `emes` needs a graphics screen. There is no OpenHSP check (`hsp3cl` has no graphics), so `expected-screen.txt` was made with this compiler.
