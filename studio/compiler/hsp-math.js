// What '#include "hspmath.as"' gives a program. Real HSP reads these from its common/hspmath.as; this repo does not copy OpenHSP
// source, so the same names are written again here from HSP's documentation, over the compiler's own 16.16 reals
// (see docs/COMMANDS.md). The constants are 16.16 too, so they carry about five decimal places. The DBL_* limits (a 64-bit
// double's range) have no meaning for a 16.16 real and are left out, and distance2 takes two arrays by name
// and uses the two-sided __hypot below, so a distance of hundreds of pixels does not overflow 16.16.
export const mathLibrary = `
#define M_E 2.7182818
#define M_LOG2E 1.442695
#define M_LOG10E 0.4342945
#define M_LN2 0.6931472
#define M_LN10 2.3025851
#define M_SQRTPI 1.7724539
#define M_SQRT2 1.4142136
#define M_SQRT3 1.7320508
#const INT_DIGIT 32
#const INT_DIGIT10 9
#const INT_MAX 2147483647
#const INT_MIN -2147483647-1
#define ctype pow(%1,%2) powf((%1),(%2))
#define ctype log10(%1) (logf(%1)/logf(10))
#define ctype log2(%1) (logf(%1)/logf(2))
#define ctype asin(%1) atan((%1),sqrt(1.0-double(%1)*(%1)))
#define ctype acos(%1) atan(sqrt(1.0-double(%1)*(%1)),(%1))
#define ctype sinh(%1) ((expf(%1)-expf(-(%1)))/2)
#define ctype cosh(%1) ((expf(%1)+expf(-(%1)))/2)
#define ctype tanh(%1) (sinh(%1)/cosh(%1))
#define ctype asinh(%1) logf(sqrt(double(%1)*(%1)+1.0)+(%1))
#define ctype acosh(%1) logf(sqrt(double(%1)*(%1)-1.0)+(%1))
#define ctype atanh(%1) (logf((1.0+(%1))/(1.0-(%1)))/2.0)
#define ctype isfinite(%1) ((%1)*0=0)
#define ctype isnan(%1) ((%1)!(%1))
#define ctype sgn(%1) (((%1)>0)-((%1)<0))
#define ctype round(%1) double(int((%1)+0.5*sgn(%1))-sgn(%1)*((absf((%1)-double(int(%1)))=0.5)&(int((%1)+0.5*sgn(%1))&1)))
#define ctype intf(%1) double(int(%1))
#define ctype floor(%1) (double(int(%1))-((%1)<double(int(%1))))
#define ctype ceil(%1) (double(int(%1))+((%1)>double(int(%1))))
#define ctype fmod(%1,%2) ((%1)\\(%2))
#define ctype distance2(%1,%2) __hypot(double(%2(0)-%1(0)), double(%2(1)-%1(1)))
`;

// The function behind distance2. It is added with the string routines at the end of a program that names distance2, because
// everything after a #defcfunc belongs to that function.
export const hypotRoutine = `
#defcfunc __hypot double a, double b
  a = absf(a)
  b = absf(b)
  if b > a : return b * sqrt(1.0 + (a / b) * (a / b))
  if a = 0 : return a
  return a * sqrt(1.0 + (b / a) * (b / a))
`;
