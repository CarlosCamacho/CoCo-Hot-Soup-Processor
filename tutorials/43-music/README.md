# 43 Music

HSP plays music with `mmload` and `mmplay`. Here they take a standard MIDI file:

```
mmload "intro.mid",0,1    ; tune 0, looped (mode 1); mode 0 plays it once
mmplay 0                  ; start it (from the beginning)
mmstop                    ; stop it
```

The CoCo 3 has no sound chip, only a 6-bit DAC, so the tune is cut down when the program is built:

- a pulse lead, the highest note sounding: a square whose width keeps sweeping (pulse-width modulation), with a little
  vibrato once a note has held for a few frames
- the chords: the other notes sounding (up to three), played as an arpeggio, one note a frame, so the harmony is heard
- a triangle bass, the lowest note under middle C
- a drum voice: the kick is a low thump (a tone), the snare, hat and crash are short noise, softened by a filter
- times rounded to frames (1/30 s); the tune keeps time by the samples it has played, so a slow frame does not slow it

Each note starts loud and settles. Notes are moved by octaves into the range the DAC plays well (MIDI 36 to 84). A
passage that repeats is stored once and played again by reference, so a long tune stays small. The GIME timer interrupts
the program 5,100 times a second and each time mixes one sample, so the music never breaks up, but it takes about half
of the CPU: use it where the frame is light, like a menu. A sound effect (`sfx`) plays over it, and the music comes back
when the effect ends. (The voices follow the owner's Kabomb title tune; the filter and the timer calibration, which keeps
the pitch right on every GIME, follow the owner's Gataga.)

The shooter's menu loops its intro tune, and the death tune plays when the last ship is lost.

Try it: load `intro.mid` too and play it after the death tune.
