# 05 Arrays

`dim name,size` makes an array of `size` whole numbers, all zero. `name(i)` reads or writes element `i`, counting from 0, so `dim a,8` has `a(0)` to `a(7)`. `dim map,4,3` makes a 4-by-3 grid addressed `map(x,y)`.

An index outside the array stops the program with `ARRAY OVERFLOW` (the real HSP says "Array overflow"). The size must be a number written in the program; sizes that are computed at run time are not supported yet, because the CoCo program has no memory allocator.

**CoCo extension:** `dim16 name,size` stores 16-bit numbers (-32768 to 32767) in half the memory. Values wrap if they do not fit. Real HSP does not have `dim16`, so a program that uses it will not run on a PC. Use plain `dim` until you need the memory.

Try: fire a fourth bullet, then try writing `bulletY(8)=0` and see the error.
