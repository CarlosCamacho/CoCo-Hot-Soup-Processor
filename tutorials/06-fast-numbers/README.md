# 06 Fast numbers

Put `#int16` on a line by itself at the top of the program (or build with `--int16`). Every whole number, loop counter (`cnt`) and array element then uses 16 bits instead of HSP's 32.

On a 1.79 MHz CoCo 3 that matters: the bullet-update loop in the benchmark drops from about 230 to about 140 cycles per bullet, and arrays use half the memory. Numbers must stay between -32768 and 32767; going past wraps around (`32767+1` is `-32768`), and constants outside -32768 to 65535 are a compile error.

`#int16` is a CoCo extension. Real HSP does not know it, so only use values that fit in 16 bits if you also want the program to run on a PC. The `expected.txt` here comes from real HSP with that line removed, and the CoCo build prints exactly the same text.

Try: add `x(0)=30000` and `x(0)+=5000` and see the wrap.
