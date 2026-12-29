# 79 No clock

On a PC `gettime(n)` is the year (0), month (1), day of the week (2), day (3), hour (4), minute (5), second (6) or millisecond (7), and `getdatestr` and `gettimestr` give `yyyy/mm/dd` and `hh:mm:ss`. A CoCo running RS-DOS has no clock, so here:

- `gettime(n)` is always 0, `getdatestr` gives `0000/00/00` and `gettimestr` gives `00:00:00`.
- There is no OpenHSP check: a PC run prints the real date and time, so the output cannot match, and `expected.txt` was made with this compiler. `tests/clock.test.js` checks the zeros and the formats.
- To measure time passing, count frames or loops (`await`, `wait` and the frame timing of a `screen` program), or ask the player. A cartridge clock (a Disto or CoCoSDC real-time clock, say) may be read in a later release.
