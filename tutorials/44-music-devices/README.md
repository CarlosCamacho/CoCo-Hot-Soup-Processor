# 44 Music on a sound cartridge

`mmplay` takes two more numbers (an extension: HSP on Windows plays music through the PC's own sound):

```
mmplay 1,1,2       ; tune 1 on a CoCo PSG in Multi-Pak slot 2
if stat=1 : mmplay 1   ; not there: play it on the CoCo's own DAC
```

| device | cartridge |
|---|---|
| 0 | none: the CoCo 3's 6-bit DAC (the default) |
| 1 | CoCo PSG (a YM2149 sound chip) |
| 2 | Speech/Sound Cartridge (its AY-3-8913 sound chip) |
| 3 | Orchestra-90 (two 8-bit DACs, left and right) |
| 4 | Game Master Cartridge (an SN76489 sound chip) |

The slot is the Multi-Pak slot the cartridge is in, 1 to 4, or 0 when there is no Multi-Pak. `stat` is then 0 when the
tune plays, 1 when the cartridge does not answer (nothing plays), 2 for a tune or device the program has not got. The
PSG and the Speech/Sound Cartridge can be asked whether they are there; the Orchestra-90 and the Game Master cannot (they
are write-only), so they always count as there.

On a sound chip the tune's three voices (lead, bass, chords) are its three channels at the same pitches, and the CPU is
nearly free: the chip makes the sound. Sound effects (`sfx`) still play on the DAC. Only the players for the devices a
program can name are put in it: a number written in the program links just that one; a variable links all five.

The players are written from the owner's Wulfenstein-3D and checked only against models of the cartridges' registers;
no cartridge has been heard yet. The shooter's menu has a MUSIC line that picks the device (fire) and the slot (left and
right), and says MISSING when the cartridge is not there.

This program asks for a PSG in slot 1. With none there, the box is red and the tune plays on the DAC; with one, green.

Try it: change `dev` to 4 (the Game Master): the box is always green.
