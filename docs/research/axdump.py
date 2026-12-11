#!/usr/bin/env python3
"""Dump an HSP3 .ax file: header, code-segment tokens, data segment."""
import struct, sys

HDR = "<4s" + "i" * 26  # see hsp3struct.h HSPHED (HSP3.6 layout, 0x60 bytes + 2 shorts)
TYPES = ["MARK","VAR","STRING","DNUM","INUM","STRUCT","XLABEL","LABEL","INTCMD",
         "EXTCMD","EXTSYSVAR","CMPCMD","MODCMD","INTFUNC","SYSVAR","PROGCMD",
         "DLLFUNC","DLLCTRL","USERDEF"]

def parse(path):
    d = open(path, "rb").read()
    if d[:4] != b"HSP3":
        raise SystemExit("not an HSP3 .ax file")
    f = struct.unpack_from("<4s3i" "8i" "8i" "i2hi" "i" "4i", d, 0)
    # magic, version, max_val, allsize, cs,ncs, ds,nds, ot,not, di,ndi,
    # li,nli, fi,nfi, mi,nmi, fi2,nfi2, hpi, maxhpi,maxvarhpi, boot, runtime, sr,nsr,ex,nex
    h = dict(version=f[1], max_val=f[2], allsize=f[3], cs=f[4], ncs=f[5],
             ds=f[6], nds=f[7], ot=f[8], not_=f[9], boot=f[-6 + 0] if False else None)
    h["ot_off"], h["ot_n"] = f[8], f[9]
    return d, h

def tokens(d, h):
    cs = d[h["cs"]:h["cs"] + h["ncs"]]
    i = 0
    while i < len(cs):
        pos = i
        (w,) = struct.unpack_from("<H", cs, i); i += 2
        typ, ex = w & 0xfff, w & 0x7000
        if w & 0x8000:
            (v,) = struct.unpack_from("<i", cs, i); i += 4
        else:
            (v,) = struct.unpack_from("<H", cs, i); i += 2
        if typ == 11:  # CMPCMD (if/else) carries a 16-bit skip distance
            (skip,) = struct.unpack_from("<H", cs, i); i += 2
            yield pos, typ, ex, v | (skip << 16)
            continue
        yield pos, typ, ex, v

def main():
    d, h = parse(sys.argv[1])
    print("version %x  vars %d  cs %d bytes  ds %d bytes  ot %d bytes" %
          (h["version"], h["max_val"], h["ncs"], h["nds"], h["ot_n"]))
    ds = d[h["ds"]:h["ds"] + h["nds"]]
    for pos, typ, ex, v in tokens(d, h):
        tn = TYPES[typ] if typ < len(TYPES) else str(typ)
        extra = ""
        if typ == 2:
            extra = repr(ds[v:ds.index(b"\0", v)].decode("cp932", "replace"))
        flags = ("E1" if ex & 0x2000 else "") + ("E2" if ex & 0x4000 else "")
        print("%04x %-9s %6d %-3s %s" % (pos, tn, v, flags, extra))

if __name__ == "__main__":
    main()
