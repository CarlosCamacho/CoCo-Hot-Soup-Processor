// String commands written in HSP itself. The preprocessor adds only the routines a program uses (see hsp-preproc.js), so a
// program that never calls them pays nothing. Results follow OpenHSP: getstr sets strsize (bytes read) and stat (the
// delimiter's code, or 0 at the end); split sets stat to the number of pieces; strrep sets stat to the number of changes.
const rawLibrary = {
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
  // getpath follows the Windows build of OpenHSP (its Linux build leaves the extension on for type 1): a drive ("c:"), the
  // directory up to the last "/" or "\\", then the name and its extension (from the last "." of the name).
  getpath: `
#defcfunc __getpath str s, int t, local w, local n, local i, local c, local de, local es, local base, local cut
  w = s
  n = strlen(w)
  if (t & 16) {
    i = 0
    while i < n
      c = peek(w, i)
      if c >= 65 : if c <= 90 : poke w, i, c + 32
      i++
    wend
  }
  de = 0
  if n >= 2 : if peek(w, 1) = 58 : de = 2
  i = de
  while i < n
    c = peek(w, i)
    if c = 47 | c = 92 : de = i + 1
    i++
  wend
  es = n
  i = de
  while i < n
    if peek(w, i) = 46 : es = i
    i++
  wend
  if (t & 7) = 2 : return strmid(w, es, n - es)
  base = w
  if (t & 8) {
    base = strmid(w, de, n - de)
  } else : if (t & 32) {
    base = strmid(w, 0, de)
  }
  if (t & 7) = 1 {
    cut = strlen(base) - (n - es)
    if cut < 0 : cut = 0
    return strmid(base, 0, cut)
  }
  return base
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
  // bcopy copies a file through one 2304-byte buffer (one granule's worth of sectors): a bigger file stops with the file error.
  bcopy: `
#deffunc __bcopy str s, str d, local n
  exist s
  n = strsize
  if n < 0 : bload s, __bcbuf, 1
  if n > 2304 : bload "?", __bcbuf, 1
  if n = 0 {
    bsave d, __bcbuf, 0
  } else {
    bload s, __bcbuf, n
    bsave d, __bcbuf, n
  }
  stat = 0
  return
`,
  // sortval and sortstr sort an array in place (a stable insertion sort) and remember where each element came from, for sortget.
  // A routine cannot take an array here, so the preprocessor writes one routine for each array a program sorts (sortRoutine).
  sortval: '',
  sortstr: `
#defcfunc __scmp str a, str b, local i, local x, local y
  i = 0
  while 1
    x = peek(a, i)
    y = peek(b, i)
    if x < y : return -1
    if x > y : return 1
    if x = 0 : return 0
    i++
  wend
  return 0
`,
  sortget: `
#defcfunc __sortget int k
  return __sidx(k)
`,
};

// Every parameter and local of the library's routines gets a leading '__', so a program's own variables and arrays (a, i, c,
// text...) can never be taken for them: '#defcfunc f int p, local k' becomes '#defcfunc f int __p, local __k'.
function prefixed(text) {
  const parts = text.split(/(#def(?:c)?func[^\n]*)/);
  let names = [];
  return parts.map(part => {
    if (/^#def(?:c)?func/.test(part)) {
      names = [...part.matchAll(/(?:\b(?:int|str|local)\s+)([A-Za-z_][A-Za-z0-9_]*)/g)].map(m => m[1]);
      return part.replace(/((?:\bint|\bstr|\blocal)\s+)([A-Za-z_][A-Za-z0-9_]*)/g, '$1__$2');
    }
    return part.split(/("[^"]*")/).map((piece, k) => (k % 2 ? piece : piece.replace(/(?<![A-Za-z0-9_@$.])([A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_])/g, (m, id) => (names.includes(id) ? `__${id}` : m)))).join('');
  }).join('');
}
export const stringLibrary = Object.fromEntries(Object.entries(rawLibrary).map(([name, text]) => [name, prefixed(text)]));


// The routine that sorts array 'name' of n elements: kind 'val' (numbers) or 'str' (text).
export const sortHeader = name => `#deffunc __sort_${name} int __mode, local __i, local __j, local __v, local __x, local __c`;
export function sortRoutine(name, n, kind) {
  const keep = kind === 'val'
    ? 'if __mode = 0 { if @A(__j) <= __v : _break } else { if @A(__j) >= __v : _break }'
    : '__c = __scmp(@A(__j), __v)\n      if __mode = 0 { if __c <= 0 : _break } else { if __c >= 0 : _break }';
  return `
${sortHeader(name)}
  __i = 0
  while __i < ${n}
    __sidx(__i) = __i
    __i++
  wend
  __i = 1
  while __i < ${n}
    __v = ${name}(__i)
    __x = __sidx(__i)
    __j = __i - 1
    while __j >= 0
      ${keep.replaceAll('@A', name)}
      ${name}(__j + 1) = ${name}(__j)
      __sidx(__j + 1) = __sidx(__j)
      __j--
    wend
    ${name}(__j + 1) = __v
    __sidx(__j + 1) = __x
    __i++
  wend
  return
`;
}
