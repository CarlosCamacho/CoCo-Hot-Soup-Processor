# 29 Recursion

`expected.txt` is the output of the real OpenHSP runtime.

- A `#deffunc` or `#defcfunc` can call itself, or call another function that calls it back (`isEven` and `isOdd` can take turns).
- Parameters and `local` variables belong to each call, like on a PC. Every other variable is shared by all the calls, so `moves++` in the Hanoi example counts across the whole run.
- The compiler saves the caller's parameters, locals and temporary values just before a call that can come back into it, and puts them back when the call returns. A function that nothing calls back into pays nothing.
- When a function calls itself, all the new arguments are worked out from the old values before any parameter changes, so `gcd(b, a \ b)` is correct.
- Each call is a `gosub`, so the depth is limited: a program that uses recursion allows 32 nested calls (others allow 16). Going deeper stops the program with `GOSUB STACK OVERFLOW`. Keep recursions shallow; Fibonacci of 10 is fine, but remember its cost grows quickly.
- Calls cost more when they save a frame (a few hundred cycles for a small one). A loop is faster than recursion when you have the choice.

Same limits as before: a function call cannot be used in a `while`/`until` condition, the end of a `for`, or a `case` value; assign it to a variable first. Real HSP also needs a variable (not a parameter) as the first argument of `strmid`, so copy a text parameter into a `local` first, as the conformance program does.

Try it: write `power(b,e)` that multiplies `b` by `power(b,e-1)`, and count how deep `fib(12)` goes.
