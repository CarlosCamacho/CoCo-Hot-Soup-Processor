# 52 Window events

`expected.txt` is the output of the real OpenHSP runtime.

- `onexit goto *label`, `onkey`, `onclick` and `oncmd` ask for a handler when the window is closed, a key or click message arrives, or Windows sends a message. A CoCo has no window and no such messages, so the compiler **checks the label exists and then never runs it**. The program prints exactly what it would without them, which is also what `hsp3cl` prints.
- `onexit 0` (or `1`) switches a handler off (or on). It changes nothing here.
- A missing label is still an error, so a typo in a handler is found when you build.
- `onerror` is different: it catches run-time errors such as an array index out of range, which stop a CoCo program with a message and cannot be handled, so `onerror` stops the build with its own explanation.
- To end a program, use `end` or `stop`. To read the keyboard, use `stick`, `getkey` or `input` (lessons 17 and 24).

Try it: change `*finish` to `*finis` in the first line and build.
