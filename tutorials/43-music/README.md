# 43 Music

HSP plays music with `mmload` and `mmplay`. Here they take a standard MIDI file:

```
mmload "intro.mid",0,1    ; tune 0, looped (mode 1); mode 0 plays it once
mmplay 0                  ; start it (from the beginning)
mmstop                    ; stop it
```

The CoCo 3 has no sound chip, only a 6-bit DAC, so the tune is cut down when the program is built:

- a sawtooth lead (bright, built from its first three harmonics so high notes stay clean) and a triangle bass (soft; square waves buzz at this sample rate): the highest note sounding (the lead) and the lowest under middle C (the bass)
- a drum voice: the kick is a low thump (a tone), the snare, hat and crash are short, quiet noise
- times rounded to frames (1/30 s, one per `redraw`), so a slow frame slows the music

The notes fade a little each frame, so repeated notes are heard. Notes are moved by octaves into the range the DAC plays
well (MIDI 36 to 84). The GIME timer interrupts the program 5,100 times a second and each time mixes one sample, so the music never breaks up,
but it takes about a third of the CPU: use it where the frame is light, like a menu. A sound effect (`sfx`) plays over
it, and the music comes back when the effect ends.

The shooter's menu loops its intro tune, and the death tune plays when the last ship is lost.

Try it: load `intro.mid` too and play it after the death tune.
