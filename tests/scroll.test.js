// Hardware vertical scroll and save-under objects on a scrolling buffer (screen 0,W,H,V). The reference model
// below is written from the documented behavior, not from the compiler's address arithmetic: a V+H row buffer whose
// rows V.. mirror rows 0.. for pset/boxf, screen row y at buffer row s+y, objects that save and restore the bytes
// under their footprint. UNQUALIFIED against hardware: the scroll takes effect at the next frame there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics, readBuffer } from './run-native.js';
import { writeGif } from './gif-writer.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const random = seed => { let s = seed; return n => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 8) % n; }; };
const n = v => (v < 0 ? `0-${-v}` : String(v));
const n_ = n;
const shades = [6, 5, 4, 2, 0];

class Model {
  constructor(W, H, V, sprites, tiles = {}) {
    Object.assign(this, { W, H, V, sprites, tiles });
    this.pitch = W / 2;
    this.buf = new Uint8Array(W * (V + H));
    this.s = 0; this.color = 0; this.objects = new Map();
  }
  partner(row) { return row < this.H ? row + this.V : row >= this.V ? row - this.V : null; }
  put(x, row, v) { this.buf[row * this.W + x] = v; }
  cls(mode) { this.buf.fill(shades[mode]); this.color = 0; }
  pset(x, y) {
    if (x < 0 || x >= this.W || y < 0 || y >= this.H) return;
    const row = y + this.s;
    this.put(x, row, this.color);
    const other = this.partner(row);
    if (other !== null) this.put(x, other, this.color);
  }
  boxf(x1, y1, x2, y2) {
    const [a, b] = [Math.max(0, Math.min(x1, x2)), Math.min(this.W - 1, Math.max(x1, x2))];
    const [c, d] = [Math.max(0, Math.min(y1, y2)), Math.min(this.H - 1, Math.max(y1, y2))];
    for (let y = c; y <= d; y++) {
      for (let x = a; x <= b; x++) {
        const row = y + this.s;
        this.put(x, row, this.color);
        const other = this.partner(row);
        if (other !== null) this.put(x, other, this.color);
      }
    }
  }
  scroll(v) { this.s = ((v % this.V) + this.V) % this.V; }
  fits(sp, x, y) { return x >= 0 && y >= 0 && x + sp.w <= this.W && y + sp.h <= this.H; }
  draw(sp, x, row) {
    for (let r = 0; r < sp.h; r++) for (let c = 0; c < sp.w; c++) if (sp.pixels[r * sp.w + c]) this.put(x + c, row + r, sp.pixels[r * sp.w + c]);
  }
  tilerow(id, x, y, r) {
    const t = this.tiles[id];
    const xx = x & ~1;
    if (x < 0 || xx > this.W - t.w || y < 0 || y >= this.H) return;
    const row = y + this.s;
    const src = (((r % t.h) + t.h) % t.h) * t.w;
    const targets = [row];
    const other = this.partner(row);
    if (other !== null) targets.push(other);
    for (const target of targets) for (let c = 0; c < t.w; c++) this.put(xx + c, target, t.pixels[src + c]);
  }
  objsync(g, count, xs, ys, n, id) {
    for (let i = count - 1; i >= 0; i--) this.objerase(g, i);
    for (let i = 0; i < n; i++) this.objput(g, i, xs[i], ys[i], id);
  }
  sprput(id, x, y) { const sp = this.sprites[id]; if (this.fits(sp, x, y)) this.draw(sp, x, y + this.s); }
  objerase(g, i) {
    const o = this.objects.get(`${g}.${i}`);
    if (!o) return;
    this.objects.delete(`${g}.${i}`);
    for (let r = 0; r < o.sp.h; r++) for (let k = 0; k < o.foot * 2; k++) this.put(o.x0 + k, o.row + r, o.saved[r * o.foot * 2 + k]);
  }
  objput(g, i, x, y, id) {
    this.objerase(g, i);
    const sp = this.sprites[id];
    if (!this.fits(sp, x, y)) return;
    const row = y + this.s;
    const foot = (x & 1) ? (sp.w + 2) >> 1 : (sp.w + 1) >> 1;
    const x0 = 2 * (x >> 1);
    const saved = new Uint8Array(sp.h * foot * 2);
    for (let r = 0; r < sp.h; r++) for (let k = 0; k < foot * 2; k++) saved[r * foot * 2 + k] = this.buf[(row + r) * this.W + x0 + k];
    this.draw(sp, x, row);
    this.objects.set(`${g}.${i}`, { sp, foot, x0, row, saved });
  }
}

const configs = [[320, 200, 208], [320, 200, 200], [256, 200, 250], [256, 225, 260]];
for (const [W, H, V] of configs) {
  test(`random scrolling, drawing and objects on ${W}x${H} with a ${V}-row buffer match the reference`, { skip }, () => {
    const rand = random(777 + W + H + V);
    const assets = new Map();
    const sprites = {};
    const lines = ['#int16', `screen 0,${W},${H},${V}`, 'cls 4'];
    for (let id = 1; id <= 2; id++) {
      const w = 5 + rand(26), h = 4 + rand(26);
      const pixels = Uint8Array.from({ length: w * h }, () => (rand(100) < 30 ? 0 : 1 + rand(15)));
      assets.set(`s${id}.gif`, writeGif(w, h, pixels, [[255, 0, 255]]));
      sprites[id] = { w, h, pixels };
      lines.push(`sprload ${id},"s${id}.gif",0,0,${w},${h}`);
    }
    const tiles = {};
    for (const [id, w, h] of [[1, 12, 7], [2, 34, 5]]) {
      const pixels = Uint8Array.from({ length: w * h }, () => rand(16));
      assets.set(`t${id}.gif`, writeGif(w, h, pixels, [[255, 0, 255]]));
      tiles[id] = { w, h, pixels };
      lines.push(`tileload ${id},"t${id}.gif",0,0,${w},${h}`);
    }
    lines.push('objdef 0,1,3', 'objdef 1,2,4', 'dim xs,4', 'dim ys,4');
    const model = new Model(W, H, V, sprites, tiles);
    model.cls(4);
    let objs = 0, scrolls = 0, syncs = 0;
    for (let step = 0; step < 90; step++) {
      const pick = rand(100);
      if (pick < 22) {
        const color = 1 + rand(15), x = rand(W + 20) - 10, y = rand(H + 20) - 10, w = rand(70), h = rand(40);
        lines.push(`palcolor ${color}`, `boxf ${n(x)},${n(y)},${n(x + w)},${n(y + h)}`);
        model.color = color; model.boxf(x, y, x + w, y + h);
      } else if (pick < 28) {
        const color = 1 + rand(15), x = rand(W + 10) - 5, y = rand(H + 10) - 5;
        lines.push(`palcolor ${color}`, `pset ${n(x)},${n(y)}`);
        model.color = color; model.pset(x, y);
      } else if (pick < 48) {
        const v = rand(3 * V) - V;
        lines.push(`scroll ${n(v)}`); model.scroll(v); scrolls++;
      } else if (pick < 74) {
        const g = rand(2), i = rand(g ? 4 : 3), id = g + 1;
        const x = rand(W - sprites[id].w + 8) - 4, y = rand(H - sprites[id].h + 8) - 4;
        lines.push(`objput ${g},${i},${n(x)},${n(y)}`); model.objput(g, i, x, y, id); objs++;
      } else if (pick < 77) {
        const id = 1 + rand(2), x = rand(W + 20) - 10, y = rand(H + 20) - 10, r = rand(40) - 12;
        lines.push(`tilerow ${id},${n(x)},${n(y)},${n(r)}`); model.tilerow(id, x, y, r);
      } else if (pick < 84) {
        const xs = [], ys = [], n = rand(5);
        for (let i = 0; i < 4; i++) {
          xs.push(rand(W - sprites[2].w + 8) - 4); ys.push(rand(H - sprites[2].h + 8) - 4);
          lines.push(`xs(${i})=${n_(xs[i])}`, `ys(${i})=${n_(ys[i])}`);
        }
        lines.push(`objsync 1,xs,ys,${n}`); model.objsync(1, 4, xs, ys, n, 2); syncs++;
      } else if (pick < 88) {
        const g = rand(2), i = rand(g ? 4 : 3);
        lines.push(`objerase ${g},${i}`); model.objerase(g, i);
      } else {
        const id = 1 + rand(2), x = rand(W - sprites[id].w + 8) - 4, y = rand(H - sprites[id].h + 8) - 4;
        lines.push(`sprput ${id},${n(x)},${n(y)}`); model.sprput(id, x, y);
      }
    }
    const r = buildHsp(lines.join('\n') + '\n', { exit: 'return', readAsset: name => assets.get(name) });
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    const g = runGraphics(emu, r.linked);
    const buffer = readBuffer(g.machine, W, V + H);
    let wrong = 0;
    for (let i = 0; i < buffer.length; i++) if (buffer[i] !== model.buf[i]) wrong++;
    assert.equal(wrong, 0, `${wrong} buffer pixels differ`);
    // The visible screen is rows s..s+H-1 of the buffer.
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (g.screen.pixels[y * W + x] !== model.buf[(model.s + y) * W + x]) assert.fail(`screen differs at ${x},${y}`);
    }
    assert.ok(objs > 10 && scrolls > 5 && syncs > 2, `${objs} objects, ${scrolls} scrolls, ${syncs} syncs`);
  });
}

test('scroll writes the video start address and wraps at the buffer height', { skip }, () => {
  const check = (v, row) => {
    const r = buildHsp(`#int16\nscreen 0,320,200,208\nscroll ${n(v)}\n`, { exit: 'return' });
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    const g = runGraphics(emu, r.linked);
    const address = (g.machine.read8(0xff9d) << 8) | g.machine.read8(0xff9e);
    assert.equal(address, 0xc000 + row * 20, `scroll ${v}`);
  };
  check(0, 0); check(1, 1); check(207, 207); check(208, 0); check(209, 1); check(-1, 207); check(-208, 0); check(-209, 207);
});

test('an object restores exactly what was under it, and moving it leaves no trail', { skip }, () => {
  const assets = new Map([['a.gif', writeGif(8, 8, new Uint8Array(64).fill(9), [[255, 0, 255]])]]);
  const src = '#int16\nscreen 0,320,200,208\nsprload 1,"a.gif",0,0,8,8\nobjdef 0,1,1\ncls 4\npalcolor 5\nboxf 0,0,319,199\n' +
    'objput 0,0,20,20\nobjput 0,0,30,21\nobjput 0,0,41,22\n';
  const r = buildHsp(src, { exit: 'return', readAsset: name => assets.get(name) });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const g = runGraphics(emu, r.linked);
  const count = v => g.screen.pixels.filter(p => p === v).length;
  assert.equal(count(9), 64, 'one object on screen, none left behind');
  assert.equal(g.screen.pixels[22 * 320 + 41], 9);
  assert.equal(g.screen.pixels[20 * 320 + 20], 5, 'the old positions show the background again');
});

test('scrolling diagnostics', () => {
  const assets = new Map([['a.gif', writeGif(8, 8, new Uint8Array(64).fill(1), [[255, 0, 255]])]]);
  const rejects = (source, pattern) => {
    const r = buildHsp(source, { exit: 'return', readAsset: name => assets.get(name) });
    assert.equal(r.ok, false, source);
    assert.match(r.diagnostics[0].message, pattern);
  };
  rejects('screen 0,320,200\nscroll 1\n', /needs a scrolling screen/);
  rejects('screen 0,320,200,150\n', /at least 200 rows/);
  rejects('screen 0,320,200,300\n', /allows 200 to 209 rows/);
  rejects('screen 0,320,225,300\n', /none: use a shorter or narrower screen/);
  rejects('screen 0,320,200,208\nscreen 0,320,200,200\n', /one screen size only/);
  rejects('screen 0,320,200,208\nobjput 0,0,1,1\n', /has not been defined with 'objdef'/);
  rejects('screen 0,320,200,208\nobjdef 0,1,2\n', /Sprite 1 has not been defined/);
  rejects('screen 0,320,200,208\nsprload 1,"a.gif",0,0,8,8\nobjdef 0,1,2\nobjdef 0,1,2\n', /already defined/);
  rejects('screen 0,320,200,208\nsprload 1,"a.gif",0,0,8,8\nobjdef 0,1,300\n', /1 to 255 objects/);
  rejects('screen 0,320,200,208\nsprload 1,"a.gif",0,0,8,8\nobjdef 16,1,2\n', /numbered 0 to 15/);
  rejects('screen 0,320,200,208\nsprload 1,"a.gif",0,0,8,8\nobjdef 0,1,2\ng=0\nobjput g,0,1,1\n', /constant object group/);
  const head = 'dim a,4\ndim b,4\ndim16 c,4\ndim m,2,2\nscreen 0,320,200,208\nsprload 1,"a.gif",0,0,8,8\nobjdef 0,1,2\n';
  rejects(head + 'objsync 0,a,b\n', /takes a group, two array names and a count/);
  rejects(head + 'objsync 0,a,5,1\n', /names of two one-dimensional arrays/);
  rejects(head + 'objsync 0,a,m,1\n', /names of two one-dimensional arrays/);
  rejects(head + 'objsync 0,a,c,1\n', /same element size/);
  rejects(head + 'objsync 3,a,b,1\n', /has not been defined with 'objdef'/);
  rejects(head + 'g=0\nobjsync g,a,b,1\n', /constant object group/);
});

test('objsync reads 16-bit and 32-bit arrays alike, and a bad count stops the program', { skip }, () => {
  const assets = new Map([['a.gif', writeGif(4, 4, new Uint8Array(16).fill(9), [[255, 0, 255]])]]);
  const build = (header, dimension) => buildHsp(`${header}${dimension} xs,3\n${dimension} ys,3\nscreen 0,256,200,248\nsprload 1,"a.gif",0,0,4,4\nobjdef 0,1,3\ncls 4\n` +
    'xs(0)=10 : ys(0)=20\nxs(1)=50 : ys(1)=60\nxs(2)=101 : ys(2)=150\nobjsync 0,xs,ys,3\nxs(0)=12\nobjsync 0,xs,ys,2\n', { exit: 'return', readAsset: name => assets.get(name) });
  const shots = [build('#int16\n', 'dim'), build('#int16\n', 'dim16'), build('', 'dim'), build('', 'dim16')].map(r => {
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    return runGraphics(emu, r.linked).screen.pixels;
  });
  for (const other of shots.slice(1)) assert.deepEqual([...other], [...shots[0]]);
  const at = (x, y) => shots[0][y * 256 + x];
  assert.equal(at(12, 20), 9, 'object 0 moved to 12');
  assert.equal(at(10, 20), 0, 'and left nothing at 10');
  assert.equal(at(101, 150), 0, 'object 2 was not drawn when n=2');
  assert.equal(at(50, 60), 9);
  const bad = buildHsp('#int16\ndim16 xs,3\ndim16 ys,3\nscreen 0,256,200,248\nsprload 1,"a.gif",0,0,4,4\nobjdef 0,1,3\nn=4\nobjsync 0,xs,ys,n\n', { exit: 'return', readAsset: name => assets.get(name) });
  assert.ok(bad.ok);
  const g = runGraphics(emu, bad.linked);
  assert.equal(g.machine.read8(0xffb0), 0x24, 'the background turned red');
  assert.equal(g.screen.pixels.filter(v => v === 9).length, 0, 'nothing was drawn');
});

test('objclear/objdraw: groups that overlap restore the background when cleared last-drawn first', { skip }, () => {
  const assets = new Map([['a.gif', writeGif(8, 8, new Uint8Array(64).fill(9), [[255, 0, 255]])], ['b.gif', writeGif(8, 8, new Uint8Array(64).fill(12), [[255, 0, 255]])]]);
  const head = '#int16\ndim16 ax,2\ndim16 ay,2\ndim16 bx,2\ndim16 by,2\nscreen 0,256,200,248\nsprload 1,"a.gif",0,0,8,8\nsprload 2,"b.gif",0,0,8,8\n' +
    'objdef 0,1,2\nobjdef 1,2,2\ncls 4\nrepeat 10\npalcolor 1+cnt\nboxf 0,cnt*20,255,cnt*20+9\nloop\n' +
    'ax(0)=40 : ay(0)=50 : ax(1)=100 : ay(1)=100\nbx(0)=44 : by(0)=54 : bx(1)=103 : by(1)=96\n';
  const frame = (clear) => `objdraw 0,ax,ay,2\nobjdraw 1,bx,by,2\n${clear}`;
  const shot = (source) => {
    const r = buildHsp(source, { exit: 'return', readAsset: name => assets.get(name) });
    assert.ok(r.ok, JSON.stringify(r.diagnostics));
    return [...runGraphics(emu, r.linked).screen.pixels];
  };
  const clean = shot(head);
  const right = shot(head + frame('objclear 1\nobjclear 0\n'));
  const wrong = shot(head + frame('objclear 0\nobjclear 1\n'));
  const drawn = shot(head + frame(''));
  assert.notDeepEqual(drawn, clean, 'objects are visible while drawn');
  assert.deepEqual(right, clean, 'clearing in the reverse of the drawing order restores the screen exactly');
  assert.notDeepEqual(wrong, clean, 'clearing in the same order leaves pixels behind (why the order matters)');
});
