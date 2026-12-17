# 36 Ground stations

Buildings on the ground can be map tiles instead of objects. A tile costs memory once (384 bytes in the map's bank) and
nothing per frame: it scrolls with the ground, and nothing has to be erased.

- `terrmap row,col,tile` puts the station in the map; rows made ahead of the scroll show up when they scroll in.
- To destroy one, `terrmap` the plain ground tile back. The rows already on the screen were drawn earlier, so also call
  `terrcell row,col` (CoCo extension): it draws that one cell again on both pages, wherever it is in view.
- Its screen position is `row*24 - scroll`, which is how the game tests shots against it.

The shooter places one of the stage's three kinds of station every 3 to 5 map rows: stage 1 a base (supply bunker, fuel
depot, laser turret), stage 2 a missile line (missile pod, fuel depot, radar dish), stage 3 a listening post (radar dish,
laser turret, missile pod). The turret fires aimed shots and the missile pod two shots straight down. Three hits destroy
one, for three points. The art is cut from the owner's Shikoku-44 pack by `games/shooter/art/make_stations.py`.

This program shows a bunker and a turret, then destroys the bunker. Lesson 39 animates stations.

Try it: put back a crater instead of the plain ground.
