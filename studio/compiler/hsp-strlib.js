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
  // The note commands work on one string variable chosen by notesel. A routine cannot take a variable here, so the
  // chosen buffer is copied into __note, changed, and copied back (__note_load and __note_store are written at the end of
  // the program, once every notesel variable is known). Lines end at LF, CR or CRLF; noteadd ends its line with LF.
  notes: `
#defcfunc __nnext int p, local n, local c
  n = strlen(__note)
  while p < n
    c = peek(__note, p)
    p++
    if c = 13 {
      if p < n : if peek(__note, p) = 10 : p++
      return p
    }
    if c = 10 : return p
  wend
  return p
#defcfunc __nstart int idx, local p, local k, local n
  n = strlen(__note)
  p = 0
  k = 0
  while k < idx
    if p >= n : return -1
    p = __nnext(p)
    k++
  wend
  return p
#defcfunc __nlineend int p, local e, local n, local c
  n = strlen(__note)
  e = p
  while e < n
    c = peek(__note, e)
    if c = 13 | c = 10 : _break
    e++
  wend
  return e
#defcfunc __notemax local p, local k, local n
  __note_load
  n = strlen(__note)
  p = 0
  k = 0
  while p < n
    p = __nnext(p)
    k++
  wend
  return k
#defcfunc __notesize
  __note_load
  return strlen(__note)
#defcfunc __noteinfo int mode
  if mode = 0 : return __notemax()
  return __notesize()
#defcfunc __noteget int idx, local p, local e
  __note_load
  p = __nstart(idx)
  if p < 0 : return ""
  e = __nlineend(p)
  return strmid(__note, p, e - p)
#deffunc __noteadd str t, int i, int m, local p, local e, local n, local c
  n = strlen(__note)
  if i < 0 {
    if n > 0 {
      c = peek(__note, n - 1)
      if c != 10 & c != 13 : __note = __note + strf("%c", 10)
    }
    __note = __note + t + strf("%c", 10)
    return
  }
  p = __nstart(i)
  if p < 0 : return
  if m = 0 {
    __note = strmid(__note, 0, p) + t + strf("%c", 10) + strmid(__note, p, n - p)
    return
  }
  if p >= n : return
  e = __nlineend(p)
  __note = strmid(__note, 0, p) + t + strmid(__note, e, n - e)
  return
#deffunc __notedel int i, local p, local e, local n
  n = strlen(__note)
  p = __nstart(i)
  if p < 0 : return
  if p >= n : return
  e = __nnext(p)
  __note = strmid(__note, 0, p) + strmid(__note, e, n - e)
  return
#defcfunc __notefind str t, int m, local k, local p, local n, local e, local lt, local ln, local hit, local ln2
  __note_load
  lt = strlen(t)
  if lt = 0 : return -1
  n = strlen(__note)
  p = 0
  k = 0
  while p < n
    e = __nlineend(p)
    ln = e - p
    ln2 = strmid(__note, p, ln)
    hit = 0
    if m = 0 {
      if ln = lt : if ln2 = t : hit = 1
    }
    if m = 1 : if instr(ln2, 0, t) = 0 : hit = 1
    if m >= 2 : if instr(ln2, 0, t) >= 0 : hit = 1
    if hit : return k
    p = __nnext(p)
    k++
  wend
  return -1
`,
};
