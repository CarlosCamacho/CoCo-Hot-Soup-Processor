# 43 Music

HSP plays music with `mmload` and `mmplay`. Here they take a standard MIDI file:

```
mmload "intro.mid",0,1    ; tune 0, looped (mode 1); mode 0 plays it once
mmplay 0                  ; start it (from the beginning)
mmstop                    ; stop it
```

The CoCo 3 has no sound chip, only a 6-bit DAC, so the tune is cut down when the program is built:

- two square-wave voices: the highest note sounding (the lead) and the lowest under middle C (the bass)
- a noise voice for the drums: kick, snare, hat and crash
- times rounded to frames (1/30 s, one per `redraw`), so a slow frame slows the music

The notes fade a little each frame, so repeated notes are heard. Notes are moved by octaves into the range the DAC plays
well (MIDI 36 to 84). It plays while `redraw` waits for the screen, so a light frame leaves more time for it. A sound
effect (`sfx`) plays over it.

The shooter's menu loops its intro tune, and the death tune plays when the last ship is lost.

Try it: load `intro.mid` too and play it after the death tune.
