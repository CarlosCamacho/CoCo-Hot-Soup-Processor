# 21 Macros, constants and your own functions

The preprocessor works on the program before it is compiled. The expected output comes from the real OpenHSP runtime.

- `#define NAME text` replaces `NAME` with `text` wherever it appears as a word. Text inside quotes is left alone.
- `#define ctype F(%1,%2=10) ...` makes a macro with parameters, used like a function: `F(3)`. The parameters `%1`, `%2`... are replaced by the arguments as plain text, so wrap them in parentheses when the order of operations matters (`((%1)*(%1))`). Without `ctype` the macro is used like a command (`SHOW "hi"`) and takes the rest of the line as its arguments.
- `#const NAME expr` works out a number once, when it is defined, so `#const M K*2` really is twice K. `#enum` gives consecutive numbers.
- `#ifdef`, `#ifndef`, `#if expr`, `#else`, `#endif` keep or drop whole blocks.
- `#include "file"` pastes another file in (its path is relative to the program).
- `#deffunc name int a, str b` makes a command with parameters, and `#defcfunc` makes a function you can use inside an expression. `local t` after the parameters makes a variable that belongs to the function. A plain `return` ends it; `return value` hands a number back (a command's caller reads it as `stat`).

How it is built here: a function is compiled as a subroutine. Its parameters and locals are variables of its own and the call copies the arguments into them, then runs the subroutine. That means a function must not call itself (it would overwrite its own parameters), and a function call cannot be used where a condition is tested again and again (`while`, `until`, the end of a `for`, a `case`); assign the result to a variable first. Parameters are `int` or `str` only for now.

Try it: change `LIVES` to 5, add a `#deffunc` of your own, or put `#ifndef LIVES` around a second `#define LIVES`.
