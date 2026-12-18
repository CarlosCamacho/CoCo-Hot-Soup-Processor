# CoCo HSP tutorials: all the HSP code

Each lesson is one small program. The README next to it explains it, and `expected.txt` (or a screenshot) shows what it does.


## 01 Hello
`tutorials/01-hello/hello.hsp`

```hsp
; Tutorial 1: printing text and numbers.
; Lines starting with ; are comments. mes prints one line.
mes "Hello, CoCo 3!"
mes 6*7
mes "6 x 7 = "+6*7
stop
```


## 02 Variables
`tutorials/02-variables/variables.hsp`

```hsp
; Tutorial 2: variables, strings and decisions.
; A variable holds either a whole number or text, and keeps that type.
lives=3
name="Ace"
score=0
score+=250
mes name+" has "+lives+" lives and "+score+" points"
if score>=200 {
  mes "Bonus ship!"
  lives++
} else {
  mes "Keep going"
}
mes "Lives now: "+lives
stop
```


## 03 Loops
`tutorials/03-loops/loops.hsp`

```hsp
; Tutorial 3: repeat/loop. cnt counts 0,1,2,... inside the loop.
repeat 5
  mes "wave "+(cnt+1)
loop

; break leaves the loop early; continue skips to the next pass.
total=0
repeat 100
  if cnt\2=0 : continue
  total+=cnt
  if total>50 : break
loop
mes "odd total: "+total
stop
```


## 04 Subroutines
`tutorials/04-subroutines/subroutines.hsp`

```hsp
; Tutorial 4: labels, gosub and return.
; A label starts with *. gosub runs the code there, then return comes back.
hp=10
gosub *hit
gosub *hit
mes "hp is "+hp
stop

*hit
  hp-=3
  mes "ouch, hp "+hp
  return
```


## 05 Arrays
`tutorials/05-arrays/arrays.hsp`

```hsp
; Tutorial 5: arrays. A game keeps many bullets, enemies and tiles in arrays.
; dim makes an array of 32-bit numbers, all starting at 0.
dim bulletY,8
dim bulletOn,8

; Fire three bullets at different heights.
repeat 3
  bulletY(cnt)=180-cnt*10
  bulletOn(cnt)=1
loop

; Move every active bullet up 5 pixels, three times.
repeat 3
  repeat 8
    if bulletOn(cnt) {
      bulletY(cnt)-=5
    }
  loop
loop

repeat 8
  if bulletOn(cnt) : mes "bullet "+cnt+" is at y="+bulletY(cnt)
loop

; Two subscripts make a grid: dim map,width,height.
dim map,4,3
map(2,1)=7
mes "map(2,1)="+map(2,1)
stop
```


## 06 Fast numbers
`tutorials/06-fast-numbers/fastnumbers.hsp`

```hsp
#int16
; Tutorial 6: fast numbers. A CoCo is an 8-bit-style machine that handles 16-bit
; numbers natively. The #int16 line above makes every number 16-bit, which
; roughly halves the time of game math. Whole numbers now run from -32768 to 32767
; and wrap around past either end.
;
; HSP on a PC has no #int16 line, so a PC would ignore the rule. This program
; stays inside the safe range, so it prints the same thing everywhere.
dim x,4
dim dx,4
repeat 4
  x(cnt)=cnt*50
  dx(cnt)=cnt+1
loop

repeat 3
  repeat 4
    x(cnt)+=dx(cnt)
    if x(cnt)>150 : x(cnt)=0
  loop
loop

repeat 4
  mes "x("+cnt+")="+x(cnt)
loop
stop
```


## 07 First pixels
`tutorials/07-first-pixels/pixels.hsp`

```hsp
#int16
; Tutorial 7: your first pixels on the CoCo 3's 320x225, 16-color screen.
; screen opens the graphics screen (only 256 or 320 wide, 200 or 225 high).
; The 16 colors are palette entries 0-15; palcolor picks one by number.
screen 0,320,225

cls 4                       ; clear to black (palette entry 0)

palcolor 9                  ; light blue
boxf 20,20,300,40           ; a filled box; both corners are included

palcolor 11                 ; red
boxf 40,80,120,160

palcolor 13                 ; yellow
repeat 16
  pset 160+cnt*8,100+cnt*4  ; pset sets one pixel
loop

palcolor 5                  ; white
boxf 200,120,280,200
palcolor 8                  ; blue frame inside it
boxf 210,130,270,190
end
```


## 08 Sprites
`tutorials/08-sprites/sprites.hsp`

```hsp
#int16
; Tutorial 8: sprites. A sprite is a small picture drawn over the background; its
; pixels of palette color 0 are see-through. The compiler cuts each sprite out of a
; GIF and turns it into a fast, custom drawing routine at build time.
screen 0,320,225
cls 4

; sprload id,"file",x,y,width,height  cuts a rectangle out of the GIF.
; The sheet below holds 48x56 ships; each one is a cell in a grid.
; (The file name is relative to this program's folder.)
sprload 1,"../../assets/arcade-v11/01_ships_and_effects/ships.gif",48,0,48,56
sprload 2,"../../assets/arcade-v11/01_ships_and_effects/ships.gif",192,0,48,56
sprload 3,"../../assets/arcade-v11/01_ships_and_effects/ships.gif",336,0,48,56,1

; a backdrop, so you can see that the transparent parts leave it alone
palcolor 2
boxf 0,60,319,110
palcolor 3
boxf 0,120,319,130

; sprput id,x,y draws the sprite with its top-left corner at x,y.
sprput 1,40,20
sprput 2,120,20
sprput 3,200,20
repeat 5
  sprput 1,20+cnt*55,150+cnt*4
loop
end
```


## 09 Scrolling and moving sprites
`tutorials/09-scrolling/scrolling.hsp`

```hsp
#int16
; Tutorial 9: hardware scrolling and a moving sprite.
;
; The 5th number of 'screen' turns the bitmap into a circular buffer taller than the screen:
; screen 0,320,200,208 keeps 208+200 rows. Rows 208.. are a mirror of rows 0.., so any 200
; consecutive rows starting at the "scroll row" make a complete picture. 'scroll n' picks the
; first row. It only changes the video start address, so it costs almost nothing.
screen 0,320,200,208
cls 4

sprload 1,"../../assets/arcade-v11/01_ships_and_effects/ships.gif",48,0,48,56

; objdef group,sprite,count makes movable objects. Each remembers the background under it,
; so objput can erase it from the old place and draw it in the new one. One group here, one ship.
objdef 0,1,1

; Terrain: bands of 16 rows in four colors. The row number decides the color, so a row looks the
; same whenever it is drawn. boxf and pset write the mirror copy for you.
repeat 200
  palcolor 2+((cnt/16)\4)
  boxf 0,cnt,319,cnt
loop

; Each frame: scroll up two rows, draw the two rows that just came into view at the bottom,
; then move the ship. Rows drawn at the bottom of the screen are the new ones.
repeat 20
  f=cnt+1
  scroll f*2
  palcolor 2+(((198+f*2)/16)\4)
  boxf 0,198,319,199
  objput 0,0,136,140-f*3
loop
stop
```


## 10 Keyboard and joystick
`tutorials/10-keyboard/keyboard.hsp`

```hsp
#int16
; Tutorial 10: moving a ship with the keyboard.
;
; stick k,15 reads the keys into k as one number: left 1, up 2, right 4, down 8, space 16, enter 32.
; Several keys add up (right and up together is 6), so test one key at a time with "&".
; The 15 means "report the four arrow keys for as long as they are held". Any key left out of
; that number is reported only on the frame it goes down, which is what you want for a fire button.
screen 0,320,200,208
cls 4
sprload 1,"../../assets/arcade-v11/01_ships_and_effects/ships.gif",48,0,48,56
objdef 0,1,1

x=136 : y=140
repeat 30
  stick k,15
  if k&1 : x-=3      ; left
  if k&4 : x+=3      ; right
  if k&2 : y-=3      ; up
  if k&8 : y+=3      ; down
  objput 0,0,x,y     ; the ship is erased from where it was and drawn at x,y
loop
stop
```


## 11 Terrain
`tutorials/11-terrain/terrain.hsp`

```hsp
#int16
; Tutorial 11: a scrolling terrain field with a ship over it.
;
; screen 0,256,200,248 is the shape this game targets: 256 pixels wide, 200 high, a 248-row
; scrolling buffer. (256 wide keeps every screen row inside one 8K memory block, and
; 448 rows of 128 bytes is exactly 7 blocks, leaving the eighth free.)
screen 0,256,200,248
cls 4

; tileload id,"file",x,y,w,h cuts an opaque picture out of a GIF. Tiles live in the program, so
; each 64x64 tile costs 2K of the memory the program has. Width must be even.
tileload 1,"../../assets/arcade-v11/05_terrain/tiles/00_rocky_surface.gif",0,0,64,64
tileload 2,"../../assets/arcade-v11/05_terrain/tiles/01_rocky_surface.gif",0,0,64,64
sprload 1,"../../assets/arcade-v11/01_ships_and_effects/ships.gif",48,0,48,56
objdef 0,1,1

; tilerow id,x,y,r copies row r of the tile to screen row y at column x. r wraps at the tile's
; height, so any number works and a 64-row tile repeats forever. Each call draws both copies of
; the row for the scrolling buffer. Here: fill the first screen, one pixel row at a time.
repeat 200
  tilerow 1,0,cnt,cnt
  tilerow 2,64,cnt,cnt
  tilerow 1,128,cnt,cnt
  tilerow 2,192,cnt,cnt
loop

x=104 : y=140
repeat 40
  f=cnt+1
  scroll 0-f                ; the picture moves down one row
  r=0-f                     ; the row that just appeared at the top is world row -f
  tilerow 1,0,0,r
  tilerow 2,64,0,r
  tilerow 1,128,0,r
  tilerow 2,192,0,r
  stick k,15
  if k&1 : x-=3
  if k&4 : x+=3
  if k&2 : y-=3
  if k&8 : y+=3
  objput 0,0,x,y
loop
stop
```


## 12 Bullets
`tutorials/12-bullets/bullets.hsp`

```hsp
#int16
; Tutorial 12: a field of bullets with objsync.
;
; Moving many small objects one at a time costs a lot of bookkeeping. objsync does the whole
; group in one call: it puts back the background under every object (last first), then draws
; objects 0..n-1 at the positions found in two arrays. Keep the positions in dim16 arrays
; (16-bit) or in a #int16 program's dim arrays; objsync reads either.
screen 0,256,200,248
cls 4
sprload 1,"../../assets/arcade-v11/01_ships_and_effects/projectiles_explosions.gif",258,22,10,10,1
objdef 0,1,48        ; 48 bullet objects, all drawn with sprite 1

dim16 bx,48
dim16 by,48
dim16 vy,48
repeat 48
  bx(cnt)=8+((cnt*37)\236)
  by(cnt)=(cnt*53)\180
  vy(cnt)=2+(cnt\6)
loop

; a striped background shows that every bullet puts back exactly what was under it
repeat 12
  palcolor 1+(cnt\3)
  boxf 0,cnt*16,255,cnt*16+7
loop

repeat 40
  repeat 48                      ; move every bullet down; wrap to the top at the bottom
    by(cnt)+=vy(cnt)
    if by(cnt)>188 : by(cnt)-=188
  loop
  objsync 0,bx,by,48
loop
stop
```


## 13 Built-in functions
`tutorials/13-builtins/builtins.hsp`

```hsp
; Small built-in functions: abs() and limit().
; Games use them all the time: abs for distances, limit to keep a ship on screen.
x = 0 - 7
mes abs(x)
mes abs(12)
p = 250
p = limit(p, 0, 232)
mes p
p = limit(0 - 5, 0, 232)
mes p
repeat 4
	v = limit(cnt * 100, 50, 250)
	mes "" + cnt + " -> " + v
loop
stop
```


## 14 Digits and frames
`tutorials/14-digits/digits.hsp`

```hsp
#int16
; Tutorial 14: numbers on the screen. An object group can have several "frames": sprites that
; all have the same size. objput's last number picks which frame to draw. Here ten frames hold
; the digits 0 to 9, so a number is drawn one digit at a time.
screen 0,256,200,248
cls 4
; sprload must be written out one line per sprite (it is compiled before the program runs).
sprload 1,"hud-font.gif",0,0,8,10,1
sprload 2,"hud-font.gif",8,0,8,10,1
sprload 3,"hud-font.gif",16,0,8,10,1
sprload 4,"hud-font.gif",24,0,8,10,1
sprload 5,"hud-font.gif",32,0,8,10,1
sprload 6,"hud-font.gif",40,0,8,10,1
sprload 7,"hud-font.gif",48,0,8,10,1
sprload 8,"hud-font.gif",56,0,8,10,1
sprload 9,"hud-font.gif",64,0,8,10,1
sprload 10,"hud-font.gif",72,0,8,10,1
objdef 0,1,8,10                 ; group 0: 8 objects, 10 frames (sprites 1 to 10)
; Draw 12345678, bold with a black outline (the font picture has both built in). Each digit is its own object; the last number is the digit to show.
repeat 8
  objput 0,cnt,60+cnt*16,90,cnt+1
loop
stop
```


## 15 Making sprites easy to see
`tutorials/15-visibility/visibility.hsp`

```hsp
#int16
; Tutorial 15: making sprites easy to see. Three tools:
;   sprload flag 4   a one-pixel black outline round the shape (the sprite grows by 2 pixels each way)
;   sprload flag 8   thick half size: keeps thin wings that plain half size loses
;   tileload flag 1  muted terrain: the near-black cracks and the bright speckles are pulled into two calm grays
; Left half of the screen: busy terrain and a plain ship. Right half: muted terrain and the same ship, thick and outlined.
screen 0,256,200
cls 4
tileload 1,"../../assets/arcade-v11/05_terrain/tiles/00_rocky_surface.gif",0,0,64,64
tileload 2,"../../assets/arcade-v11/05_terrain/tiles/00_rocky_surface.gif",0,0,64,64,1
sprload 1,"../../assets/arcade-v11/01_ships_and_effects/ships.gif",336,56,48,56,3
sprload 2,"../../assets/arcade-v11/01_ships_and_effects/ships.gif",336,56,48,56,15
repeat 200
  tilerow 1,0,cnt,cnt
  tilerow 1,64,cnt,cnt
  tilerow 2,128,cnt,cnt
  tilerow 2,192,cnt,cnt
loop
sprput 1,52,80
sprput 2,180,80
stop
```


## 16 Double buffering
`tutorials/16-double-buffer/flip.hsp`

```hsp
#int16
; Tutorial 16: double buffering. No flicker, ever.
;
; screen 0,256,200,24,2 makes TWO pages. One is on the screen while you draw into the other; 'redraw' swaps them.
; The 24 is the terrain period: the background repeats every 24 rows, which is what lets two pages fit in 128K,
; and it means an object is erased by copying the pattern back (nothing has to be saved).
screen 0,256,200,24,2
terrain "../../assets/arcade-v11/05_terrain/tiles/00_rocky_surface.gif",0,10,64,12,1
sprload 1,"../../assets/arcade-v11/01_ships_and_effects/ships.gif",48,0,48,56,15
objdef 0,1,1
x=20
repeat 40
  scroll 0-cnt                ; the page being drawn starts one row higher each frame
  objclear 0                  ; put the terrain back under last time's ship (on this page)
  objput 0,0,x,60           ; draw the ship
  redraw                      ; wait two fields, then show this page and start drawing on the other
  x+=4
loop
end
```


## 17 Sound effects and palette themes
`tutorials/17-sound-palette/sound.hsp`

```hsp
#int16
; Tutorial 17: sound effects and palette themes.
;
; sfx n plays one of six built-in effects: 0 shot, 1 explosion, 2 hurt, 3 select, 4 start, 5 game over.
; The GIME timer plays it while the program runs; it steps once a 'redraw', so it needs a double-buffered screen. A stronger effect
; is never cut off by a weaker one (an explosion keeps playing if a shot is fired).
; palrgb i,r,g,b changes palette entry i (0-15) to a color. Each channel has four levels on the CoCo 3: 0, 85, 170, 255.
screen 0,256,200,20,2
terrain "../../assets/arcade-v11/05_terrain/tiles/03_rocky_surface.gif",0,10,64,10,1
repeat 12
  scroll 0-cnt
  if cnt=2 : sfx 0              ; a shot
  if cnt=6 : palrgb 3,0,170,85  ; the terrain's light gray becomes green
  if cnt=6 : sfx 1              ; an explosion
  redraw
loop
end
```


## 18 A background from several tiles
`tutorials/18-tile-map/map.hsp`

```hsp
#int16
; Tutorial 18: a background built from several tiles.
;
; Each 'terrain' command adds one tile to a row of tiles, left to right, repeated across the 256-pixel screen.
; The tiles are the top half of a pattern that repeats every 20 rows, so each tile here is 10 rows tall.
; Pick tiles from the same family (here two rocky surfaces and two crater fields) so the joins match.
screen 0,256,200,20,2
terrain "../../assets/arcade-v11/05_terrain/tiles/03_rocky_surface.gif",0,10,64,10,1
terrain "../../assets/arcade-v11/05_terrain/tiles/08_crater_field.gif",0,10,64,10,1
terrain "../../assets/arcade-v11/05_terrain/tiles/06_rocky_surface.gif",0,10,64,10,1
terrain "../../assets/arcade-v11/05_terrain/tiles/12_crater_field.gif",0,10,64,10,1
repeat 4
  scroll 0-cnt
  redraw
loop
end
```


## 19 A boss
`tutorials/19-boss/boss.hsp`

```hsp
#int16
; Tutorial 19: a boss. A boss is just one more object with a state: where it is, how much life it has, and a timer.
;
;   boss  0 = absent, 1 = fighting      bhp = hit points      bxp = x      bdir = +1 or -1      bclk = frames until the next volley
;
; Each frame the boss moves sideways, bounces off the edges and, when its clock runs out, fires a fan of five bullets
; whose sideways speeds are -2 -1 0 1 2. A shot that overlaps it takes one hit point; at zero it is gone.
; (The boss art is cut with flag 11 = half size, thick, even x, no outline: outlines cost memory and the boss is big.)
screen 0,256,200,18,2
terrain "../../assets/arcade-v11/05_terrain/tiles/03_rocky_surface.gif",0,10,64,9,1
sprload 50,"../../assets/arcade-v11/02_bosses/bosses/disc_destroyer.gif",106,20,76,56,11
sprload 4,"../../assets/arcade-v11/01_ships_and_effects/projectiles_explosions.gif",258,22,10,10,7
objdef 8,50,1
objdef 2,4,14
dim16 bx,14 : dim16 by,14 : dim16 bvx,14 : dim16 bvy,14
nb=0 : boss=1 : bhp=30 : bxp=108 : bdir=1 : bclk=10
repeat 40
  scroll 0-cnt
  objclear 2 : objclear 8
  if boss : objput 8,0,bxp,20
  objdraw 2,bx,by,nb
  redraw
  bxp+=bdir*2                       ; sweep, bounce
  if bxp<4 : bdir=1
  if bxp>214 : bdir=0-1
  bclk-=1
  if bclk<=0 : if nb<9 {            ; a volley: five bullets leave together
    bclk=26
    repeat 5
      bx(nb)=bxp+17 : by(nb)=48 : bvx(nb)=cnt-2 : bvy(nb)=3
      nb+=1
    loop
  }
  repeat nb                          ; move the bullets
    bx(cnt)+=bvx(cnt) : by(cnt)+=bvy(cnt)
  loop
loop
end
```


## 20 More control flow
`tutorials/20-control-flow/control.hsp`

```hsp
; Tutorial 20: more ways to control the flow of a program.
;
;   for i,0,5         counts i = 0..4 (the loop runs while i < end; use a negative step to count down)
;   while cond        repeats while the condition is true, tested BEFORE each pass
;   do ... until cond runs the body first, then repeats until the condition is true
;   _break, _continue leave / restart the innermost for, while or do loop  (break and continue are for repeat)
;   switch x          picks a case. A case without swbreak falls into the next one. default runs if nothing broke out.
;   on n gosub *a,*b  calls the n-th label (counting from 0); out of range does nothing
;   return value      hands a number back to the caller, who reads it as stat
for i,0,10,3
  mes "for "+i
next
n=3
while n>0
  mes "while "+n
  n-=1
wend
do
  n+=1
  if n=2 : _continue
  mes "do "+n
until n>=3
repeat 4
  switch cnt
  case 0
    mes "zero"
    swbreak
  case 1
    mes "one, and..."
  case 2
    mes "two"
    swbreak
  default
    mes "many"
  swend
loop
repeat 4
  on cnt-1 gosub *low,*mid
loop
gosub *square3
mes "3 squared is "+stat
stop

*low
mes "low"
return
*mid
mes "mid"
return
*square3
return 3*3
```


## 21 Macros, constants and your own functions
`tutorials/21-macros-functions/macros.hsp`

```hsp
; Tutorial 21: macros, constants and your own functions.
;
;   #define NAME text         replace NAME by text everywhere it appears (not inside "strings")
;   #define ctype SQ(%1) ((%1)*(%1))   a macro with parameters that you use like a function: SQ(3)
;   #define SHOW(%1) mes %1             without ctype it is used like a command: SHOW "hi"
;   #const NAME 3+4       a constant number, worked out when it is defined (here 7)
;   #enum NAME = 5        constants that count up: the next #enum is 6
;   #ifdef / #ifndef / #if / #else / #endif    leave parts of the program out when the program is built
;   #deffunc name int a   your own command:    name 3
;   #defcfunc name int a  your own function:   x = name(3)   ('return value' is what it gives back)
; A function may be defined after the line that uses it, but the lines after a #deffunc belong to that function,
; so put the main program first and finish it with end.
#define LIVES 3
#define ctype SQ(%1) ((%1)*(%1))
#define SHOW(%1) mes %1
#const WIDE 6*2
#enum RED = 1
#enum GREEN
#enum BLUE
SHOW "lives: "+LIVES
SHOW "SQ(1+2) = "+SQ(1+2)
SHOW "width: "+WIDE
SHOW "colors: "+RED+" "+GREEN+" "+BLUE
#ifdef LIVES
SHOW "LIVES is defined"
#endif
banner "CoCo"
SHOW "average: "+average(10,20)
SHOW "cube: "+cube(3)
end

#deffunc banner str text
mes "*** "+text+" ***"
return

#defcfunc average int a,int b
return (a+b)/2

#defcfunc cube int x
return x*x*x
```


## 22 Strings
`tutorials/22-strings/strings.hsp`

```hsp
; Strings: lengths, searching, slicing, converting, formatting and raw bytes.
sdim msg,100
msg="HSP on the CoCo 3"
mes msg
mes "length: "+strlen(msg)

; instr(text, start, find) counts from start and gives -1 when nothing is found.
mes "'CoCo' is at "+instr(msg,0,"CoCo")
mes "'o' after 5: "+instr(msg,5,"o")
mes "'zzz': "+instr(msg,0,"zzz")

; strmid(text, start, length); a negative start takes the end of the text.
mes "["+strmid(msg,0,3)+"]"
mes "["+strmid(msg,-1,6)+"]"

; str() makes text from a number and int() reads a number from text.
n=int("42 apples")
mes str(n+8)+"!"
mes int("$ff")+1

; strf() formats like C's printf: %d %x %o %c %s with flags, width and precision.
mes strf("[%5d] [%-5d] [%05d] [%x] [%02X]",42,42,42,255,10)
mes strf("%s scored %d (%c)","Ann",7,65)

; poke and peek reach single bytes; a string is its text, an int is little-endian.
poke msg,0,104
mes msg
x=$01020304
mes peek(x,0)
wpoke x,2,$ABCD
mes x
stop
```


## 23 Reals
`tutorials/23-reals/reals.hsp`

```hsp
; Reals: numbers with a fraction. Write them with a point (1.5, not 1).
x=1.5
y=0.25
mes x+y
mes x*y
mes x/y
mes 7.5\2

; The LEFT side decides the kind of answer, so 10/4 is still a whole number.
mes 10/4
mes 10/4.0
mes 2*1.5
mes 1.5*2

; int() cuts off the fraction; double() makes a real out of a whole number.
mes int(2.75)
mes int(-2.75)
n=3
mes double(n)/2

; A ball that falls and bounces. A real array is made with ddim.
ddim ball,2
ddim speed,2
ball(1)=10.0
speed(1)=0.0
repeat 6
  speed(1)+=0.5
  ball(1)+=speed(1)
  if ball(1)>14 : speed(1)=speed(1)*(-0.5)
  mes strf("t=%d  y=%.3f  vy=%.3f",cnt,ball(1),speed(1))
loop

; Math functions give reals.
mes sqrt(16)
mes sin(0)
mes absf(-2.5)
mes limitf(7.5,0,5)

; strf has %f for reals: width, precision and flags work as usual.
mes strf("[%8.2f] [%-8.1f] [%08.3f] [%+.1f]",3.14159,2.25,-1.5,0.5)
stop
```
