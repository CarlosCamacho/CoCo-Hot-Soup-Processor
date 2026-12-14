# 24 Typing

`input name` waits for a line typed at the keyboard and puts it in a variable. The characters show on the screen as they are typed, BACKSPACE deletes one, and ENTER ends the line. `expected-typed.txt` is what the screen shows when `Ann` and ENTER, then `5` and ENTER, are typed (the tests type those keys for you).

- A **text** variable takes what was typed. Make one with `sdim name,size`; the line is cut off at `size-1` characters. A variable that does not exist yet becomes a text variable.
- An **int** variable takes the number at the start of the line, the same way `int("...")` reads text: `abc` gives 0.
- Only a variable name goes after `input`. On a PC `input` takes the size of a box to draw; there is no box here.
- `input` works in text mode. A program that opens a `screen` cannot use it yet, because the ROM keyboard routine is switched off under a screen. Use `stick` and `getkey` there.

## How it differs from a PC

There is no real-HSP output to compare with: the console version of HSP (`hsp3cl`) keeps the line ending in the text and cannot read into a number, so this follows what `input` does in a normal HSP window (a line without its ending, and numbers for int variables).

Try it: ask for two numbers and print their sum, or keep asking until the number typed is 7.
