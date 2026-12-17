# 37 Banking frames

The art pack draws every ship three times: banking left, flying straight and banking right. A ship that leans into its
turns looks alive, and it costs nothing extra: an object's frame only decides which sprite's code is called.

- Load the three pictures as sprites with consecutive numbers (37, 38, 39 here).
- `objdef 3,37,1,3` makes group 3 hold one object with 3 frames, sprites 37 to 39. Frames must all be the same size.
- `objput 3,0,x,y,frame` draws it with frame 0, 1 or 2. Pick the frame from the way the ship moves: with `vx` of -2, 0
  or 2, the frame is `1+vx/2`.

The shooter does this for the player (from the arrow keys or joystick) and for every enemy (from its sideways speed).
The enemies face south, so the pack's first frame, the craft's own left, leans the way a ship flying right on the
screen does.

This program flies the ship to the right, leaning right.

Try it: start with `vx=0-2` and `x=120` and watch it lean the other way.
