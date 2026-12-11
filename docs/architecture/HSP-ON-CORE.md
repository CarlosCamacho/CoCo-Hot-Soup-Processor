# HSP on CoCo Studio Core

**Status: design, not implementation.** Nothing below has been built in this repository. Statements about HSP
behavior marked *verified* were checked against the real OpenHSP 3.7 beta10a runtime (`hsp3cl`) while
prototyping; the rest come from reading OpenHSP source or documentation and are unverified.

## 1. Direction

HSP is a bytecode-interpreted language: `hspcmp` produces `.ax` and the runtime interprets it. This project does
not port that runtime. It follows the CoCo Studio rule of standalone native output with no interpreter or VM, so the
Studio parses HSP, resolves types on the host, lowers to Core's typed IR and lets Core generate 6809 code.
The throwaway VM prototype that preceded this plan is retired (see `docs/research/PROTOTYPE-FINDINGS.md`).

| Stage | Owner | Notes |
|---|---|---|
| Preprocessor (`#define`, `#const`, `#enum`, `#include`, `#deffunc`, `#defcfunc`, `#module`) | this repo | HSP does this inside `hspcmp`; it must be reimplemented in JS to run in the browser |
| Lexer, parser, diagnostics, source spans | this repo | Case-insensitive identifiers, `:` and newline separators, `{ }` blocks, `*label` |
| Type inference and specialization | this repo | See section 2 |
| Lowering to typed IR | this repo | Through `shared/core/sdk.js` (`IRBuilder`, `IRModule`) |
| Optimization, 6809 codegen, link, DECB/DSK export | Core | Pinned by `core.lock.json` |
| Graphics, text, input, sound, files | Kit, bound here | HSP command semantics stay in this repo |
| Editor, project navigation, build UI | IDE | HSP syntax and settings supplied from here |

## 2. Typing: the central problem

HSP variables are dynamically typed. A plain variable may hold an int, a double or a string, and assigning a
different type changes it (*verified for string+int; the general rule is from OpenHSP source*). A native compiler
needs a static answer. Proposed strategy, in order of preference:

1. **Infer per variable** across the whole program. If every assignment to a variable has one type, give it that
   type and emit no tags. This should cover most real programs.
2. **Diagnose** variables that change type, at first. A later phase can add a tagged variant for them.
3. Expression types follow HSP's rule that the **left operand decides the result type** (so `"a"+1` is a string
   concatenation and an int on the left converts the right operand to int). This needs confirming against the
   runtime before it is relied on; the earlier prototype did not test int-plus-string.

Integers are **32-bit signed** (`I32`), matching HSP, which removes the 16-bit limit of the prototype. Doubles need
software floating point from Core or Kit and are deferred: a program using them is diagnosed until a float profile
is qualified. HSP 3.7 has an optional 32-bit float boot option, which is the more likely CoCo fit.

## 3. Language mapping (first dispositions)

| HSP feature | Plan |
|---|---|
| `repeat`/`loop`, `cnt`, `break`, `continue` | IR blocks plus a compile-time loop stack. `cnt` is a per-loop counter; *verified:* `break` restores the outer `cnt` |
| `if`/`else` with `{ }` and inline `:` forms | IR conditional branches |
| `goto`/`gosub`/`return` with `*label` | Direct jumps; `gosub` as IR function or return-stack pattern (open) |
| Computed labels (`goto lv`), `on x goto` | Jump table when the set of labels is static; otherwise diagnose |
| `dim`, `sdim`, arrays up to 4D | Static allocation when sizes are constants; runtime `dim` sizes diagnosed at first |
| `#deffunc`, `#defcfunc`, modules | IR functions with HSP parameter modes |
| `#uselib`, `dll`, `exec`, COM, `mci`, `dialog` | Not applicable: diagnose with the command name |
| Strings | 8-bit. HSP 3.7 is Shift-JIS/ANSI; **3.8 beta moves to UTF-8**. Scope is ASCII until a font decision is made |

Every HSP command and function gets a row in a command inventory (supported, mapped, unsupported-with-diagnostic,
not applicable). The OpenHSP help sources under `hsphelp_en/` list them with groups and are the source for it.

## 4. Graphics model (not started)

HSP's drawing model is a current color, a current position and a window size. Facts from the Win32 source
(`hspwnd_win.cpp`, **read, not run**):

- `boxf x1,y1,x2,y2` fills inclusive of x2,y2 and does not swap an inverted rectangle.
- `pset` plots one pixel and does not move the position. `line` draws from the position to x2,y2, then moves there.
- `cls n` resets the position to 0,0 and the color to black, and clears with a stock brush (0 white, 1 light gray,
  2 gray, 3 dark gray, 4 black).
- `color r,g,b` is 24-bit; the CoCo screen has 16 palette entries, so a nearest-color rule is required.
- `hsp3cl` has no graphics, so pixels cannot be diffed against it. Graphics conformance needs an independent
  model or a `hsp3dish` build.

The prototype settled on 256x200x16 (128 bytes per row, so rows never cross an 8 KB bank) as the cleanest GIME
layout, from the CoCo-Skills bring-up sequence. Core #118 (graphics entry safety) and the draft `RTGABORT` ABI must
be read before any graphics binding is written.

## 5. Conformance strategy

`conformance/hsp/*.hsp` are compiled by the real `hspcmp` and run on the real `hsp3cl`; the output is stored in
`conformance/golden/`. A native build passes when the same program, run in a Core-qualified machine, prints the same
text. Screen text will differ only by wrapping and font, to be stated per test. Venues are labeled separately:
Core JS machine, independent XRoar, real hardware.

## 6. Open questions

1. Variant type for variables that change type, or reject them permanently?
2. `gosub` as function or return stack, given Core's calling convention and stack-depth checks?
3. 32-bit float versus no floating point in the first release?
4. Default screen: HSP's 640x480 window must map to something. A fixed Kit mode, or a `screen` mapping table?
5. Is the 3.8 UTF-8 transition worth tracking, or is ASCII enough for CoCo?
6. Which of HSP's `await`/`wait` timings map to VSYNC at 50/60 Hz?
