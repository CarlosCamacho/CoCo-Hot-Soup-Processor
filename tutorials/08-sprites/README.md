# 08 Sprites

`sprload id,"file.gif",x,y,w,h` cuts a w-by-h rectangle at x,y out of an indexed GIF, at build time, and compiles it into straight-line 6809 code: every visible pixel becomes a store instruction at a fixed spot, and transparent pixels (palette color 0) are never touched. `sprput id,x,y` draws it with its top-left corner at x,y. All numbers in `sprload` must be constants; `x` and `y` in `sprput` can be anything.

Rules to know:

- A sprite is drawn only if it fits entirely on the screen. A sprite that is partly outside is skipped, so bullets and ships vanish a moment early at the edges (the edge-clipping variant is future work).
- The sprite can sit on any column, odd or even, so each one is compiled twice. A final `1` in `sprload` ("even only") compiles one copy, rounds `x` down to an even column and uses about half the memory. The third ship here is drawn that way.
- Sprites are code, so they cost memory: a 48x56 ship is roughly 1.5 to 2.5 KB, a 16x16 sprite around 600 bytes per copy. The image budget (`$3600` to `$7000`) fills up quickly; moving sprite code into banked memory is future work.
- Speed: a 16x16 sprite takes about 1,200 CPU cycles, a 48x56 ship about 3,600. One 60 fps frame is about 30,000 cycles, so a screen full of ships is out of reach; keep big sprites few and make bullets small.

`screen.png` is what the CoCo 3 emulator model shows. The program uses art from the asset collection in `assets/arcade-v11/`.

Try: change `sprput 3,200,20` to `sprput 3,201,20` and see that the even-only ship does not move by one pixel, then change the `sprload` to drop the final `1`.
