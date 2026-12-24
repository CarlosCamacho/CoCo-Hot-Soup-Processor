// String commands written in HSP itself. The preprocessor adds only the routines a program uses (see hsp-preproc.js), so a
// program that never calls them pays nothing. Results follow OpenHSP: getstr sets strsize (bytes read) and stat (the
// delimiter's code, or 0 at the end); split sets stat to the number of pieces; strrep sets stat to the number of changes.
export const stringLibrary = {
  strtrim: `
#defcfunc __strtrim str s, int mode, int ch, local c, local i, local j
  c = ch
  if c = 0 : c = 32
  i = 0 : j = strlen(s)
  if mode != 2 {
    while i < j
      if peek(s, i) != c : _break
      i++
    wend
  }
  if mode != 1 {
    while j > i
      if peek(s, j - 1) != c : _break
      j--
    wend
  }
  return strmid(s, i, j - i)
`,
  strrep: `
#defcfunc __strrep str s, str a, str b, local r, local i, local k, local la
  la = strlen(a)
  r = ""
  i = 0
  __rcount = 0
  if la = 0 : return s
  while 1
    k = instr(s, i, a)
    if k < 0 : _break
    r += strmid(s, i, k) + b
    i += k + la
    __rcount++
  wend
  r += strmid(s, i, strlen(s) - i)
  return r
#deffunc __strrep_stat
  return __rcount
`,
  getstr: `
#defcfunc __getstr str s, int p, int d, local n, local i, local c
  n = strlen(s)
  i = p
  c = 0
  __gdelim = 0
  while i < n
    c = peek(s, i)
    if d = 0 {
      if c = 13 | c = 10 : __gdelim = c : _break
    } else {
      if c = d : __gdelim = c : _break
    }
    i++
  wend
  __gsize = i - p
  if i < n {
    __gsize++
    if d = 0 & c = 13 & i + 1 < n {
      if peek(s, i + 1) = 10 : __gsize++
    }
  }
  return strmid(s, p, i - p)
#deffunc __getstr_stat
  return __gdelim
`,
  split: `
#defcfunc __splitn str s, str d, int k, local i, local n, local at, local ld
  ld = strlen(d)
  if ld = 0 {
    if k = 0 : return s
    return ""
  }
  i = 0
  n = 0
  while 1
    at = instr(s, i, d)
    if n = k {
      if at < 0 : return strmid(s, i, strlen(s) - i)
      return strmid(s, i, at)
    }
    if at < 0 : return ""
    i += at + ld
    n++
  wend
  return ""
#deffunc __splitcount str s, str d, local i, local n, local at
  n = 1
  i = 0
  if strlen(d) = 0 : return 1
  while 1
    at = instr(s, i, d)
    if at < 0 : _break
    i += at + strlen(d)
    n++
  wend
  return n
`,
};
