# 14 Digits and frames

`objdef group,firstSprite,count,frames` gives an object group several pictures. The frames are the sprites `firstSprite`, `firstSprite+1`, and so on. They must all be the same size. `objput group,i,x,y,frame` then picks which picture an object shows. The shooter uses this for its score.

`hud-font.gif` holds the digits and the letters G A M E O V R, each in an 8x10 cell: bold (strokes two pixels thick) with a one-pixel black outline already drawn in. `make_font.py` in `games/shooter/art/` makes it, and you can read it to see how bold and outline are made.

Two things to know:

- An object stays where it was drawn while the screen scrolls, so a score on a scrolling screen is redrawn every frame. The shooter keeps the score as one number per digit (adding with a carry) because dividing by 10 on a 6809 costs more than the drawing.
- `objsync` and `objdraw` always draw frame 0. Use `objput` for objects that change picture.

Run it: `node tools/hsp.js tutorials/14-digits/digits.hsp --bin D.BIN --dsk D.DSK`
