# 45 Modules

`expected.txt` is the output of the real OpenHSP runtime.

- Code between `#module name` and `#global` is a module. Its variables, labels, `#const` and `#define` (without `global`) are its own, so the `score` and `lives` modules can each have a `total`, and a module's `*show` is not the main program's `*show`.
- `#deffunc` and `#defcfunc` written in a module are global: call them from anywhere. They are the way into a module.
- `name@module` reaches a module's variable from outside (`total@score`). Inside a module, `name@` is the main program's variable.
- When the program runs into a module, it skips over it, so modules can sit at the top of the program.
- `#module "name"` and a plain `#module` (no name) work too. A module cannot contain another one: end it with `#global` first.
- Module variables are ordinary variables with their own names, so modules cost nothing at run time.

Not supported yet: module variables for objects (`#module name v1,v2`), `#modfunc`, `#modinit`, `#modterm` and `newmod`. Each stops the build with a message.

Try it: add a `#define global` macro to the `score` module and use it from the main program.
