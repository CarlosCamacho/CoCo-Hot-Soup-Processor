# Findings from the retired VM prototype

An earlier pass built a throwaway bytecode VM for a subset of HSP in `CarlosCamacho/CoCo-Skills` under `hsp-coco/`
(a 6809 interpreter of about 1.5 KB, a Python converter from `.ax`, and a differential test harness). It is retired:
interpretation conflicts with the Studio direction. These findings carry over.

Venue for all of it: the real OpenHSP 3.7 beta10a `hspcmp` and `hsp3cl` on Linux x86-64, and a pure-Python 6809
emulator (`mc6809` 0.9.0). No XRoar run, no hardware.

## `.ax` format (read from `hsp3struct.h`, confirmed by decoding compiled programs)

- Header `HSP3` plus int32 fields; code segment is 16-bit words.
- Token: u16 `type | EXFLG` then u16 value, or u32 value if bit 15 is set. `EXFLG_1` (0x2000) starts a statement.
  `EXFLG_2` (0x4000) marks the **first token of each later parameter**, not the last.
- `CMPCMD` (`if`/`else`) is followed by an extra u16 skip counted in words from just after it.
- The label table (OT) holds **word** offsets into the code segment.
- Expressions are RPN. Operator numbers: 0 `+` 1 `-` 2 `*` 3 `/` 4 `\` 5 `&` 6 `|` 7 `^` 8 `=` 9 `!` 10 `>` 11 `<`
  12 `>=` 13 `<=` 14 `>>` 15 `<<`. Array indexing appears as marks 40 and 41.
- Extended command numbers seen: `mes`=0x0f, `pset`=0x0c, `pos`=0x11, `circle`=0x12, `cls`=0x13, `color`=0x18,
  `redraw`=0x1b, `screen`=0x2a, `line`=0x2f, `boxf`=0x31. Program commands: goto 0, gosub 1, return 2, break 3,
  repeat 4, loop 5, continue 6, wait 7, await 8, end 16, stop 17. `cnt` is system variable 4.
- Tool: `docs/research/axdump.py` dumps a `.ax` (header, tokens, strings).

## Semantics checked against the real runtime (all five conformance programs matched)

- 32-bit signed integer arithmetic, `\` is modulus, division truncates toward zero in the tested cases.
- Comparisons return 1 or 0. String `=` returns 1 or 0, but **string `!` returns the sign of `strcmp` (-1, 0 or 1)**.
- `break` restores the outer `cnt`; `repeat` with a zero count skips the loop; `continue` carries a label token.
- `""+n` and `"text"+n` build strings from ints. `n+"text"` was not tested.

## Practical notes

- `hsp3cl` crashes at exit and loses piped output. Run it as `stdbuf -o0 hsp3cl file.ax`.
- Building `hsp3cl` on Linux needed `USE_GPIOD` disabled in `devctrl_io.cpp`, `-lgpiod` dropped from the link, and
  `libcurl4-openssl-dev` and `libffi-dev` installed. `hspcmp` built without changes.
- `hsp3cl` has no graphics commands, so a graphics prototype could only be checked against an independent model.

## What the prototype got wrong or never tested

- 16-bit ints (HSP is 32-bit) and a 31-character string cap were prototype limits, not HSP behavior.
- Graphics (GIME 256x200x16, pset/line/boxf/mes with an 8x8 font) were designed but the edit was abandoned
  half-done and not committed anywhere. No graphics code from the prototype exists to reuse.

## Operator precedence (verified against OpenHSP 3.7 beta10a, `conformance/hsp/precedence.hsp`)

Lowest to highest, all left-associative:

1. `&  |  ^` (one level)
2. `=  ==  !  !=  <  >  <=  >=`
3. `<<  >>` (binds tighter than comparisons; the docs omit shifts)
4. `+  -`
5. `*  /  \`

Ints wrap at 32 bits. `/` and `\` truncate toward zero. `7\4*2` is 6.
