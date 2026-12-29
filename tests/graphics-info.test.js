// pget, ginfo and palette on a graphics screen. hsp3cl has no graphics (and no ginfo), so there is no OpenHSP oracle; the
// compiled program runs in Core's JS machine and the screen is decoded from RAM. UNQUALIFIED against hardware and XRoar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics } from './run-native.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const build = source => buildHsp(source, { exit: 'return' });
// Each value v is shown as a span on its own row: the last lit pixel is at x = v.
const spans = (body, rows, width = 256, height = 200) => {
  const r = build(`screen 0,${width},${height}\ncls 4\npalcolor 11\n${body}\n`);
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const g = runGraphics(emu, r.linked, {});
  return Array.from({ length: rows }, (_, y) => { let last = -1; for (let x = 0; x < width; x++) if (g.screen.pixels[y * width + x] === 11) last = x; return last; });
};

test('ginfo: the screen size, the position and the drawing color', { skip }, () => {
  const out = spans(`boxf 0,0,ginfo(11)-1,0
boxf 0,1,ginfo_sizex/2,1
pos 12,34
boxf 0,2,ginfo_cx,2
boxf 0,3,ginfo_cy,3
boxf 0,4,ginfo_winy-1,4
boxf 0,5,ginfo_dispy-1,5
boxf 0,6,ginfo_mx,6
boxf 0,7,ginfo_act,7
palcolor 11
pset 5,150
palcolor 0
pget 5,150
boxf 0,8,ginfo_r,8
boxf 0,9,ginfo_g,9
boxf 0,10,ginfo_b,10
pget 100,100
boxf 0,11,ginfo_r,11
pget 999,999
boxf 0,12,ginfo_r,12
pos 5,150
pget
boxf 0,13,ginfo_g,13
`, 14);
  // the first row's span is a vertical size (200 rows -> last pixel 199); rows 6 and 7 are 0: a one-pixel span at x = 0
  assert.deepEqual(out.slice(0, 8), [199, 128, 12, 34, 199, 199, 0, 0]);
  // the pixel at (5,150) is palette entry 11 (255,85,85); (100,100) is black; off the screen leaves the color alone; bare pget reads at pos
  assert.deepEqual(out.slice(8, 14), [255, 85, 85, -1, -1, 85]);
});

test('ginfo on a 320 wide screen, and palette: entries and refusals', { skip }, () => {
  assert.deepEqual(spans('boxf 0,0,ginfo(10)-1,0\n', 1, 320, 225), [319]);
  const text = source => { const r = build(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  assert.match(text('mes ginfo(10)\n'), /needs a graphics screen/);
  assert.match(text('screen 0,256,200\nn = 3\nmes ginfo(n)\n'), /needs a constant number/);
  assert.match(text('screen 0,256,200\npget 1\n'), /takes x,y or nothing/);
  assert.match(text('screen 0,256,200\nmes ginfo(99)\n'), /not available on a CoCo/);
  assert.match(text('screen 0,256,200\npalette 20,1,2,3\n'), /entry 0-15/);
  assert.match(text('screen 0,256,200\nmes ginfo_r\npalette 2,1,2,3\n'), /after 'ginfo_r\/g\/b'/);
  assert.match(text('screen 0,256,200\npalette 2,1,2,3\nmes ginfo_r\n'), /standard palette/);
  // palette 3,r,g,b is palrgb, and a negative entry is ignored as in HSP
  const r = build('screen 0,256,200\npalette 3,255,0,0,1\npalette -1,9,9,9\npalrgb 4,0,255,0\n');
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
});

test('hsvcolor and rgbcolor pick the same palette entry as color does for the same red, green and blue', { skip }, () => {
  // each pair draws a bar with the new command and one with color; pget then reports the entry, shown as a bar of that length
  const pairs = [
    ['hsvcolor 0,255,255', 'color 255,0,0'], ['hsvcolor 32,255,255', 'color 255,255,0'], ['hsvcolor 64,255,255', 'color 0,255,0'],
    ['hsvcolor 96,255,255', 'color 0,255,255'], ['hsvcolor 128,255,255', 'color 0,0,255'], ['hsvcolor 160,255,255', 'color 255,0,255'],
    ['hsvcolor 192,255,255', 'color 255,0,0'], ['hsvcolor 40,0,255', 'color 255,255,255'], ['hsvcolor 40,255,0', 'color 0,0,0'],
    ['hsvcolor 16,128,200', 'color 200,150,100'], ['rgbcolor $ff8000', 'color 255,128,0'], ['rgbcolor $0000ff', 'color 0,0,255'],
  ];
  const entry = line => {
    const out = spans(`${line}\npset 3,150\npget 3,150\nr = ginfo_r : g = ginfo_g : b = ginfo_b\npalcolor 11\nboxf 0,0,r,0\nboxf 0,1,g,1\nboxf 0,2,b,2`, 3);
    return out.join();
  };
  for (const [a, b] of pairs) assert.equal(entry(a), entry(b), `${a} vs ${b}`);
  assert.notEqual(entry('hsvcolor 0,255,255'), entry('hsvcolor 64,255,255'));
  const message = source => { const r = build(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  assert.match(message('screen 0,256,200\nh = 3\nhsvcolor h,255,255\n'), /needs constant hue/);
  assert.match(message('screen 0,256,200\nc = 3\nrgbcolor c\n'), /needs a constant color code/);
  assert.match(message('screen 0,256,200\nhsvcolor 1,2\n'), /./);
});

test('a program that draws without a screen command gets a 256x200 screen, as HSP always has a window', { skip }, () => {
  const body = 'color 255,255,0\nboxf 10,20,59,69\npos 8,100\nmes "HI"\n';
  const implicit = build(body);
  const explicit = build('screen 0,256,200\n' + body);
  assert.ok(implicit.ok, JSON.stringify(implicit.diagnostics));
  const a = runGraphics(emu, implicit.linked, {}).screen, b = runGraphics(emu, explicit.linked, {}).screen;
  assert.equal(a.width, 256);
  assert.equal(a.height, 200);
  assert.deepEqual([...a.pixels], [...b.pixels]);
  assert.ok(a.pixels.some(p => p !== a.pixels[0]), 'something was drawn');
  // text-only programs stay on the console, and an explicit screen wins
  assert.equal(build('mes "x"\n').ok, true);
  const own = build('screen 0,320,200\nboxf 0,0,5,5\n');
  assert.equal(runGraphics(emu, own.linked, {}).screen.width, 320);
});

test('color with values known only at run time picks the same palette entry as the build-time color does', { skip }, () => {
  // every combination of three channel values around the level thresholds, through a variable and through constants
  const values = [0, 42, 43, 85, 127, 128, 170, 212, 213, 255];
  const rows = [];
  for (const r of values) for (const g of [0, 128, 255]) for (const b of [43, 213]) rows.push([r, g, b]);
  const entry = (line) => spans(`${line}\npset 3,150\npget 3,150\nr = ginfo_r : g = ginfo_g : b = ginfo_b\npalcolor 11\nboxf 0,0,r,0\nboxf 0,1,g,1\nboxf 0,2,b,2`, 3).join();
  for (const [r, g, b] of rows) assert.equal(entry(`r = ${r} : g = ${g} : b = ${b}\ncolor r,g,b`), entry(`color ${r},${g},${b}`), `color ${r},${g},${b}`);
  assert.equal(entry('x = 300 : y = -5 : z = 90\ncolor x,y,z'), entry('color 255,0,90'));    // beyond 0-255 counts as the nearest end
  const r = build('screen 0,256,200\nr = 1.5\ncolor r,0,0\n');
  assert.equal(r.ok, false);
  assert.match(r.diagnostics[0].message, /integers|whole-number/);
});

// The size of the last line 'mes' drew, in dots: 6 a character across (the 5x7 font's advance) and one line down.
test('ginfo_mesx and ginfo_mesy: the last line mes drew', { skip }, () => {
  const out = spans(`pos 0,100
boxf 0,0,ginfo_mesx,0
mes "HELLO"
a = ginfo_mesx
b = ginfo_mesy
mes "AB\\nCDEFG"
c = ginfo_mesx
mes "XY",1
d = ginfo_mesx
mes "Z"
e = ginfo_mesx
palcolor 11
boxf 0,1,a,1
boxf 0,2,b,2
boxf 0,3,c,3
boxf 0,4,d,4
boxf 0,5,e,5`, 6);
  assert.deepEqual(out, [0, 30, 8, 30, 12, 6]);
  assert.match(JSON.stringify(buildHsp('mes ginfo_mesx\n').diagnostics), /needs a graphics screen/);
});
