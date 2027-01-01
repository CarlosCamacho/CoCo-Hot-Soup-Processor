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
      if c != 10 & c != 13 : __note = __note + strf("%c", 13)
    }
    __note = __note + t + strf("%c", 13)
    return
  }
  p = __nstart(i)
  if p < 0 : return
  if m = 0 {
    __note = strmid(__note, 0, p) + t + strf("%c", 13) + strmid(__note, p, n - p)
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
#deffunc __sortnote int order, local p, local bp, local e, local k, local x, local y, local n
  __nsort = ""
  while strlen(__note) > 0
    bp = 0
    p = 0
    while p < strlen(__note)
      e = __nlineend(p)
      __nline = strmid(__note, p, e - p)
      n = 0
      if p = 0 : n = 1
      k = 0
      while n = 0
        x = peek(__nline, k)
        y = peek(__nbest, k)
        if order != 0 : e = x : x = y : y = e
        if x < y : n = 1
        if x > y : n = -1
        if x = y : if x = 0 : n = -1
        k++
      wend
      if n > 0 : __nbest = __nline : bp = p
      p = __nnext(p)
    wend
    __nsort += __nbest + strf("%c", 13)
    e = __nnext(bp)
    __note = strmid(__note, 0, bp) + strmid(__note, e, strlen(__note) - e)
  wend
  __note = __nsort
  return
`,
  // gradf fills a rectangle with a gradient between two RGB color codes, one column (mode 0) or row (mode 1) at a time with boxf.
  // The colors are mixed in whole numbers (the fraction in 128ths, so the products stay small). The color codes are 24 bits, so a #int16 program cannot give them and each step is the nearest of
  // the 16 palette colors (the same rule color r,g,b uses): a gradient is bands of that many colors, not a smooth blend.
  // grotate id,sx,sy,angle[,dw,dh]: the picture area (sx,sy) of the size gmode set (32x32 unless 'gmode mode,w,h' said otherwise) is drawn
  // turned by angle (radians, clockwise on the screen) and scaled to dw x dh, centered on pos. Each screen pixel in the turned shape
  // looks up its source pixel (nearest), so there are no gaps. Palette entry 0 of the picture is not drawn. Slow: one lookup a pixel.
  grotate: `
#deffunc __grotate int gid, int gsx, int gsy, double gang, int gdw, int gdh, local c, local s, local sw, local sh, local hx, local hy, local a, local b, local u, local v, local e, local px, local py, local ac, local asn, local keep, local gw, local gh
  keep = __gcolor(0) : gw = ginfo(12) : gh = ginfo(13)
  sw = __gmw : sh = __gmh
  if sw <= 0 : sw = 32
  if sh <= 0 : sh = 32
  if gdw <= 0 : gdw = sw
  if gdh <= 0 : gdh = sh
  c = int(cos(gang) * 256.0) : s = int(sin(gang) * 256.0)
  ac = abs(c) : asn = abs(s)
  hx = (ac * gdw + asn * gdh) / 512 + 1
  hy = (asn * gdw + ac * gdh) / 512 + 1
  px = ginfo(22) : py = ginfo(23)
  repeat hy * 2 + 1
    b = cnt - hy
    if py + b >= 0 {
    if py + b < gh {
    repeat hx * 2 + 1
      a = cnt - hx
      u = (a * c + b * s) / 256 + gdw / 2
      v = (b * c - a * s) / 256 + gdh / 2
      if u >= 0 : if u < gdw : if v >= 0 : if v < gdh {
        if px + a >= 0 : if px + a < gw {
          e = __picget(gid, gsx + u * sw / gdw, gsy + v * sh / gdh)
          if e > 0 {
            palcolor e
            pset px + a, py + b
          }
        }
      }
    loop
    }
    }
  loop
  keep = __gsetcolor(keep)
  return
`,
  // gcopy and gzoom off the 160x200 map screen: the same copy as the fast assembly one there, a pixel at a time through pset, so it
  // follows the scroll, the page and the mirror rows of any screen. gmode 0 copies every pixel, gmode 2 skips picture entry 0.
  pcopy: `
#deffunc __gcopy int cid, int cx, int cy, int cw, int ch, local px, local py, local a, local b, local e, local iw, local ih, local r, local keep
  px = ginfo(22) : py = ginfo(23)
  if ((px | cx | cw) & 1) = 0 {
    ; whole bytes (even x, source x and width): clip, then one assembly copy of the rectangle
    iw = __picinfo(cid, 0, 0) : ih = __picinfo(cid, 1, 0)
    if iw <= 0 : return
    if cx < 0 : cw += cx : px -= cx : cx = 0
    if cy < 0 : ch += cy : py -= cy : cy = 0
    if px < 0 : cw += px : cx -= px : px = 0
    if py < 0 : ch += py : cy -= py : py = 0
    if cx + cw > iw : cw = iw - cx
    if cy + ch > ih : ch = ih - cy
    if px + cw > ginfo(12) : cw = ginfo(12) - px
    if py + ch > ginfo(13) : ch = ginfo(13) - py
    if cw <= 0 : return
    if ch <= 0 : return
    r = __picinfo(cid, 2, cy)
    a = __gcrect(px, py, r + cx / 2, cw / 2, ch, iw / 2)
    return
  }
  keep = __gcolor(0)
  repeat ch
    b = cnt
    repeat cw
      a = cnt
      e = __picget(cid, cx + a, cy + b)
      if e >= 0 {
        if e > 0 : palcolor e : pset px + a, py + b
        if e = 0 : if __gmm != 2 : palcolor 0 : pset px + a, py + b
      }
    loop
  loop
  keep = __gsetcolor(keep)
  return
#deffunc __gzoom int zdw, int zdh, int zid, int zsx, int zsy, int zsw, int zsh, local px, local py, local a, local b, local e, local iw, local ih, local r, local buf, local keep
  if zdw <= 0 : return
  if zdh <= 0 : return
  px = ginfo(22) : py = ginfo(23)
  ; whole bytes (even x and width), the source inside the picture and the result on the screen: a row at a time in assembly
  if ((px | zdw) & 1) = 0 : if zsw > 0 : if zsh > 0 : if zsw <= 255 : if zdw <= 320 {
    iw = __picinfo(zid, 0, 0) : ih = __picinfo(zid, 1, 0)
    if zsx >= 0 : if zsy >= 0 : if zsx + zsw <= iw : if zsy + zsh <= ih : if px >= 0 : if py >= 0 : if px + zdw <= ginfo(12) : if py + zdh <= ginfo(13) {
      repeat zdh
        r = __picinfo(zid, 2, zsy + cnt * zsh / zdh)
        buf = __gzrow(r, zsx, zsw, zdw)
        a = __gcrect(px, py + cnt, buf, zdw / 2, 1, 0)
      loop
      return
    }
  }
  keep = __gcolor(0)
  repeat zdh
    b = cnt
    repeat zdw
      a = cnt
      e = __picget(zid, zsx + a * zsw / zdw, zsy + b * zsh / zdh)
      if e >= 0 {
        if e > 0 : palcolor e : pset px + a, py + b
        if e = 0 : if __gmm != 2 : palcolor 0 : pset px + a, py + b
      }
    loop
  loop
  keep = __gsetcolor(keep)
  return
`,
  gradf: `
#deffunc __gradf int gx, int gy, int gw, int gh, int gm, int c1, int c2, local n, local i, local t, local r, local g, local b, local r1, local g1, local b1, local r2, local g2, local b2, local lo, local hi, local room, local local_max
  n = gw
  if gm : n = gh
  if n <= 0 : return
  r1 = (c1 >> 16) & 255 : g1 = (c1 >> 8) & 255 : b1 = c1 & 255
  r2 = (c2 >> 16) & 255 : g2 = (c2 >> 8) & 255 : b2 = c2 & 255
  ; only the columns or rows that can be on a screen (320 by 225 at most); boxf clips the rest
  i = gx : local_max = 320
  if gm : i = gy : local_max = 225
  if i >= local_max : return
  lo = 0
  if i < 0 : lo = 0 - i
  if lo < 0 or lo >= n : return
  hi = n
  room = local_max - i
  if room > 0 and hi > room : hi = room
  if hi <= lo : return
  repeat hi - lo, lo
    t = 0
    if n > 1 : t = cnt * 128 / (n - 1)
    r = r1 + (r2 - r1) * t / 128
    g = g1 + (g2 - g1) * t / 128
    b = b1 + (b2 - b1) * t / 128
    color r, g, b
    if gm {
      boxf gx, gy + cnt, gx + gw - 1, gy + cnt
    } else {
      boxf gx + cnt, gy, gx + cnt, gy + gh - 1
    }
  loop
  return
`,
  // grect and gsquare fill a four-sided shape one row at a time: for each row, the leftmost and rightmost points where the four
  // edges cross it, drawn with boxf. The corners are in __gpx/__gpy. A shape that is not convex still fills each row from its
  // leftmost to its rightmost crossing.
  shapes: `
#deffunc __gpoly local lo, local hi, local yy, local k, local xa, local xb, local x1, local y1, local x2, local y2, local xi, local have, local j
  lo = __gpy(0) : hi = lo
  repeat 3
    if __gpy(cnt + 1) < lo : lo = __gpy(cnt + 1)
    if __gpy(cnt + 1) > hi : hi = __gpy(cnt + 1)
  loop
  ; only the rows that can be on a screen: a shape of any size costs at most 225 of them
  if lo < 0 : lo = 0
  if hi > 224 : hi = 224
  yy = lo
  while yy <= hi
    have = 0
    k = 0
    while k < 4
      j = (k + 1) \\ 4
      x1 = __gpx(k) : y1 = __gpy(k) : x2 = __gpx(j) : y2 = __gpy(j)
      if y1 = y2 {
        if y1 = yy {
          xi = x1
          gosub *__gpoly_take
          xi = x2
          gosub *__gpoly_take
        }
      } else {
        if (yy >= y1 and yy <= y2) or (yy >= y2 and yy <= y1) {
          if abs(x2 - x1) > 2000 or abs(y2 - y1) > 2000 {
            ; the whole-number products would not fit 32 bits
            xi = x1 + int(double(yy - y1) / double(y2 - y1) * double(x2 - x1))
          } else {
            xi = x1 + ((yy - y1) * (x2 - x1) * 2 + (y2 - y1)) / (2 * (y2 - y1))
          }
          gosub *__gpoly_take
        }
      }
      k++
    wend
    if have : boxf xa, yy, xb, yy
    yy++
  wend
  return
*__gpoly_take
  ; just past either side is as far as it matters
  if xi < -1 : xi = -1
  if xi > 320 : xi = 320
  if have = 0 {
    xa = xi : xb = xi : have = 1
  } else {
    if xi < xa : xa = xi
    if xi > xb : xb = xi
  }
  return
#deffunc __grect int cx, int cy, double a, int w, int h, local s, local c, local hx, local hy
  s = sin(a)
  c = cos(a)
  hx = double(w) * 0.5
  hy = double(h) * 0.5
  __gpx(0) = cx + int(0.0 - hx * c + hy * s + 1000.5) - 1000
  __gpy(0) = cy + int(0.0 - hx * s - hy * c + 1000.5) - 1000
  __gpx(1) = cx + int(hx * c + hy * s + 1000.5) - 1000
  __gpy(1) = cy + int(hx * s - hy * c + 1000.5) - 1000
  __gpx(2) = cx + int(hx * c - hy * s + 1000.5) - 1000
  __gpy(2) = cy + int(hx * s + hy * c + 1000.5) - 1000
  __gpx(3) = cx + int(0.0 - hx * c - hy * s + 1000.5) - 1000
  __gpy(3) = cy + int(0.0 - hx * s + hy * c + 1000.5) - 1000
  __gpoly
  return
#deffunc __gsquare int id, int x0, int x1, int x2, int x3, int y0, int y1, int y2, int y3
  palcolor (0 - id - 1) & 15
  __gpx(0) = x0 : __gpx(1) = x1 : __gpx(2) = x2 : __gpx(3) = x3
  __gpy(0) = y0 : __gpy(1) = y1 : __gpy(2) = y2 : __gpy(3) = y3
  __gpoly
  return
`,
  // The easing functions (setease, getease, geteasef): curves for animation. Each curve is written for a run from 0 to 1, then
  // scaled by the range set with setease. In ease_loop mode the whole part of the time counts the laps, and every second lap runs
  // backwards.
  ease: `
#deffunc __setease double lo, double hi, int ty = -1
  if ty >= 0 : __ez_type = ty
  __ez_start = lo
  __ez_diff = hi - lo
  return
#defcfunc __ez_bounce double t, local u
  u = t
  if u < 0.363636 {
    return 7.5625 * u * u
  }
  if u < 0.727272 {
    u = u - 0.545454
    return 7.5625 * u * u + 0.75
  }
  if u < 0.909090 {
    u = u - 0.818181
    return 7.5625 * u * u + 0.9375
  }
  u = u - 0.954545
  return 7.5625 * u * u + 0.984375
#defcfunc __ez_shake double t, local u, local n
  u = t * t * 8.0
  n = int(u)
  u = u - double(n)
  if n & 1 : return 1.0 - u
  return u
#defcfunc __ez_curve int ty, double t, local u, local v
  if ty = 1 : return t * t
  if ty = 2 : return 0.0 - t * (t - 2.0)
  if ty = 3 {
    u = t * 2.0
    if u < 1.0 : return 0.5 * u * u
    u = u - 1.0
    return 0.0 - 0.5 * (u * (u - 2.0) - 1.0)
  }
  if ty = 4 : return t * t * t
  if ty = 5 {
    u = t - 1.0
    return u * u * u + 1.0
  }
  if ty = 6 {
    u = t * 2.0
    if u < 1.0 : return 0.5 * u * u * u
    u = u - 2.0
    return 0.5 * (u * u * u + 2.0)
  }
  if ty = 7 : return t * t * t * t
  if ty = 8 {
    u = t - 1.0
    return 0.0 - (u * u * u * u - 1.0)
  }
  if ty = 9 {
    u = t * 2.0
    if u < 1.0 : return 0.5 * u * u * u * u
    u = u - 2.0
    return 0.0 - 0.5 * (u * u * u * u - 2.0)
  }
  if ty = 10 {
    u = 1.0 - t
    v = __ez_bounce(u)
    return 1.0 - v
  }
  if ty = 11 {
    v = __ez_bounce(t)
    return v
  }
  if ty = 12 {
    if t < 0.5 {
      u = 1.0 - t * 2.0
      v = __ez_bounce(u)
      return (1.0 - v) * 0.5
    }
    u = t * 2.0 - 1.0
    v = __ez_bounce(u)
    return v * 0.5 + 0.5
  }
  if ty = 13 {
    u = 1.0 - t
    v = __ez_shake(u)
    return v * u - 0.5 * u
  }
  if ty = 14 {
    v = __ez_shake(t)
    return v * t - 0.5 * t
  }
  if ty = 15 {
    u = t * 2.0
    if u < 1.0 {
      u = 1.0 - u
      v = __ez_shake(u)
      return v * u - 0.5 * u
    }
    u = u - 1.0
    v = __ez_shake(u)
    return v * u - 0.5 * u
  }
  return t
#defcfunc __ez_get double x, local t, local st, local df, local lap, local u
  t = x
  st = __ez_start
  df = __ez_diff
  if __ez_type & 4096 {
    lap = int(t)
    t = t - double(lap)
    if lap & 1 {
      st = st + df
      df = 0.0 - df
    }
  } else {
    if t < 0.0 : t = 0.0
    if t > 1.0 : t = 1.0
  }
  u = __ez_curve(__ez_type & 4095, t)
  return 0.0 + st + df * u
#defcfunc __geteasef double x, double mx = 1.0, local t, local r
  if mx = 0.0 : return 0.0
  t = x / mx
  r = __ez_get(t)
  return r
#defcfunc __getease int i, int mx = 4096, local t, local r
  t = double(i) / double(mx)
  if mx <= 0 : t = double(i) * 0.000244140625
  r = __ez_get(t)
  return int(r)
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
  // emes draws text a character at a time, so that 'text ms' can pace it: with no wait, every shadow or outline first and then
  // every letter; with a wait, each letter with its decoration. textmode 1 is a shadow, 2 an outline, in the drawing color of
  // the moment textmode ran; the adjustment adds to the 1-dot distance. A character is 6 dots, a line 8 (as mes).
  emes: `
#deffunc __textmode int m, int adj
  __tm_mode = m
  __tm_color = __gcolor(0)
  __tm_off = adj + 1
  return
#deffunc __textwait int ms
  __tm_wait = ms
  return
#deffunc __emes str t, local x, local y, local x0, local y0, local main, local i, local c, local s, local k, local p
  x0 = ginfo(22)
  y0 = ginfo(23)
  main = __gcolor(0)
  p = 0
  if __tm_wait > 0 : p = 1
  while p < 2
    x = x0
    y = y0
    i = 0
    while i < strlen(t)
      c = peek(t, i)
      if c = 13 | c = 10 {
        if c = 13 : if peek(t, i + 1) = 10 : i++
        x = x0
        y += 8
      } else {
        s = strmid(t, i, 1)
        if __tm_mode = 1 | __tm_mode = 2 {
          if p = 0 | __tm_wait > 0 {
            k = __gsetcolor(__tm_color)
            if __tm_mode = 1 {
              pos x + __tm_off, y + __tm_off
              mes s, 1
            } else {
              k = 0
              while k < 9
                if k != 4 : pos x + (k \\ 3 - 1) * __tm_off, y + (k / 3 - 1) * __tm_off : mes s, 1
                k++
              wend
            }
            k = __gsetcolor(main)
          }
        }
        if p = 1 {
          pos x, y
          mes s, 1
          if __tm_wait > 0 : await __tm_wait
        }
        x += 6
      }
      i++
    wend
    p++
  wend
  pos x0, y + 8
  return
`,
  // arraysave and arrayload write a text array to a file, a line to an element, and read it back (one routine for each array, from
  // arrayRoutines below); this entry only marks that a program uses them.
  arrayfiles: '',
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
// arraysave / arrayload for the one-dimensional text array 'name' of n elements of cap characters: the lines (LF-ended) go through
// the shared buffer __abuf. A missing file stops with the file error, as bload does.
export const arrayHeader = (name, kind) => kind === 'save'
  ? `#deffunc __asave_${name} str __f, local __i`
  : `#deffunc __aload_${name} str __f, local __i, local __n, local __p, local __q, local __c`;
export function arrayRoutine(name, n, cap, kind) {
  if (kind === 'save') {
    return `
${arrayHeader(name, kind)}
  __abuf = ""
  __i = 0
  while __i < ${n}
    __abuf += ${name}(__i) + "\\n"
    __i++
  wend
  bsave __f, __abuf, strlen(__abuf)
  return
`;
  }
  return `
${arrayHeader(name, kind)}
  exist __f
  __n = strsize
  if __n < 0 : bload "?", __abuf, 1
  if __n > ${n * cap} : __n = ${n * cap}
  if __n > 0 : bload __f, __abuf, __n
  poke __abuf, __n, 0
  __i = 0
  while __i < ${n}
    ${name}(__i) = ""
    __i++
  wend
  __i = 0
  __p = 0
  while __p < __n
    if __i >= ${n} : _break
    __q = __p
    while __p < __n
      __c = peek(__abuf, __p)
      if __c = 10 | __c = 13 : _break
      __p++
    wend
    ${name}(__i) = strmid(__abuf, __q, __p - __q)
    __i++
    if __p < __n {
      if peek(__abuf, __p) = 13 {
        if __p + 1 < __n {
          if peek(__abuf, __p + 1) = 10 : __p++
        }
      }
      __p++
    }
  wend
  stat = 0
  return
`;
}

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

// note2array and array2note, one routine for each array a program names (a routine cannot take an array here). Lines past the
// array's size stop the program with ARRAY OVERFLOW, and elements past the last line are cleared.
export const noteArrayHeader = (name, kind) => kind === 'split'
  ? `#deffunc __n2a_${name} local __i, local __p, local __e`
  : `#deffunc __a2n_${name} local __i`;
export function noteArrayRoutine(name, n, kind) {
  if (kind === 'join') {
    return `
${noteArrayHeader(name, kind)}
  __note = ""
  __i = 0
  while __i < ${n}
    __note = __note + ${name}(__i) + strf("%c", 13)
    __i++
  wend
  return
`;
  }
  return `
${noteArrayHeader(name, kind)}
  __i = 0
  __p = 0
  while __p < strlen(__note)
    __e = __nlineend(__p)
    ${name}(__i) = strmid(__note, __p, __e - __p)
    __p = __nnext(__p)
    __i++
  wend
  while __i < ${n}
    ${name}(__i) = ""
    __i++
  wend
  return
`;
}
