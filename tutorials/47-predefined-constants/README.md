# 47 Predefined constants

`expected.txt` is the output of the real OpenHSP runtime.

- HSP gives every program a set of named constants with no `#include`. `M_PI` is pi, `celid_auto` is -1, and the `ease_*`, `gmode_*`, `screen_*`, `font_*`, `objlayer_*` and similar families name option values. Names are not case sensitive (`m_pi` works).
- Each one is a macro, so a program pays nothing for the constants it does not use, and a constant can go anywhere a number can: in an expression, an array element, `#if` or `case`.
- A CoCo real keeps 16.16 bits, so `M_PI` is 3.14158630 here, where real HSP holds more digits. That is why this lesson prints `int(M_PI * 1000)` (3141 on both) and the sine table in whole hundredths, not the real itself.
- A constant for a feature the CoCo does not have (a window style, a font flag) is still defined. The command that would take it reports the unsupported feature.
- Defining one of these names again stops the build with a message, as real HSP does ("symbol in use"). So do not name your own constant `M_PI` or `celid_auto`.

Try it: change the sine table to 16 steps, and print the value of `ease_quartic_inout`.
