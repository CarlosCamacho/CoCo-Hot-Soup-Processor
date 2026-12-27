// mes on a graphics screen (Kit text's 5x7 font, shared/kit/text): the compiled program runs in Core's JS machine and
// the screen is decoded from RAM; the pixels are compared with a reference drawn straight from the Kit font table
// (6-pixel advance, 8-row lines, CR starts a line, transparent background, clipped at the screen edges).
// hsp3cl has no graphics, so there is no OpenHSP oracle for the pixels. UNQUALIFIED against hardware and XRoar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHsp } from '../studio/compiler/hsp-build.js';
import { loadMachine, runGraphics } from './run-native.js';
import { glyphRows } from '../shared/kit/text/index.js';

const emu = await loadMachine();
const skip = emu ? false : 'Core checkout not found: set COCO_STUDIO_CORE to a checkout at the pinned commit';
const build = (source, options = {}) => {
  const r = buildHsp(source, { exit: 'return', ...options });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  return r;
};
const draw = source => runGraphics(emu, build(source).linked, {});

// The pixels the reference lights for 'mes text' at (x, y); returns the new y.
function reference(set, text, x, y) {
  let cx = x;
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if (c === 13) { cx = x; y += 8; continue; }
    if (c === 10) continue;
    glyphRows(c).forEach((bits, row) => { for (let col = 0; col < 5; col++) if (bits & (0x80 >> col)) set(cx + col, y + row); });
    cx += 6;
  }
  return y + 8;
}

function compare(width, height, lines, texts, virtual = '') {
  const g = draw(`screen 0,${width},${height}${virtual}\ncls 4\npalcolor 11\n${lines}\n`);
  const want = new Uint8Array(width * height);
  const set = (x, y) => { if (x >= 0 && x < width && y >= 0 && y < height) want[y * width + x] = 1; };
  for (const [text, x, y] of texts) reference(set, text, x, y);
  let wrong = 0, lit = 0;
  for (let i = 0; i < want.length; i++) {
    const on = g.screen.pixels[i] === 11;
    if (on) lit++;
    if (on !== Boolean(want[i])) wrong++;
  }
  assert.equal(wrong, 0, `${wrong} pixels differ`);
  assert.ok(lit > 50, 'some text was drawn');
}

for (const [w, h] of [[256, 200], [320, 225]]) {
  test(`mes draws text at pos on ${w}x${h}, a line lower each time`, { skip }, () => {
    compare(w, h, 'pos 10,10\nmes "Hello, CoCo!"\nn = 42\nmes "n = " + n + " and " + (0-7)\ns = "lower case: xyz"\nmes s',
      [['Hello, CoCo!', 10, 10], ['n = 42 and -7', 10, 18], ['lower case: xyz', 10, 26]]);
  });
}

test('mes: "\\n" starts a new line at the same x; text is clipped at the edges', { skip }, () => {
  compare(256, 200, 'pos 40,100\nmes "one\\ntwo"\nmes "three"\npos 250,0\nmes "EDGE"\npos 0-3,196\nmes "W"',
    [['one\r\ntwo', 40, 100], ['three', 40, 116], ['EDGE', 250, 0], ['W', -3, 196]]);
});

test('mes on a scrolling screen (a mirrored buffer) draws the same pixels', { skip }, () => {
  compare(256, 200, 'pos 10,10\nmes "Scrolling buffer"\npos 100,196\nmes "low"', [['Scrolling buffer', 10, 10], ['low', 100, 196]], ',250');
});

test('mes on a graphics screen links only the glyphs the program can show', { skip }, () => {
  const few = build('screen 0,256,200\nmes "HI"\n').imageBytes;
  const digits = build('screen 0,256,200\nn=5\nmes "HI" + n\n').imageBytes;
  const all = build('screen 0,256,200\ns="HI"\nmes s\n').imageBytes;
  assert.ok(digits - few >= 10 * 7, `digits add their glyphs (${few} -> ${digits})`);
  assert.ok(all - few >= 90 * 7, `a string variable links the whole font (${few} -> ${all})`);
});

// mes text,1 (mesopt_nocr): no line feed, the next mes continues the line. 'font' has no effect on the CoCo's single font.
const lit = g => { const set = new Set(); g.screen.pixels.forEach((p, i) => { if (p === 11) set.add(i); }); return set; };
const same = (a, b) => a.size === b.size && [...a].every(i => b.has(i));
const head = 'screen 0,256,200\ncls 4\npalcolor 11\npos 10,20\n';
for (const [label, size] of [['256x200', '256,200'], ['320x225', '320,225']]) {
  test(`mes with mesopt_nocr continues the line (${label})`, { skip }, () => {
    const h = head.replace('256,200', size);
    const joined = lit(draw(h + 'mes "ABCD"\n'));
    assert.ok(same(lit(draw(h + 'mes "AB",1\nmes "CD"\n')), joined), 'mes "AB",1 then mes "CD" is the same pixels as one line');
    assert.ok(same(lit(draw(h + 'mes "AB",mesopt_nocr\nmes "C",mesopt_nocr\nmes "D"\n')), joined), 'three pieces');
    assert.ok(!same(lit(draw(h + 'mes "AB"\nmes "CD"\n')), joined), 'without the option the second mes starts a new line');
  });
}
test('font changes nothing on a graphics screen; the other mes option bits only decorate', { skip }, () => {
  const plain = lit(draw(head + 'mes "AB"\nmes "CD"\n'));
  assert.ok(same(lit(draw(head + 'font "MS Gothic", 12, 1\nmes "AB", mesopt_shadow\nmes "CD", mesopt_outline\n')), plain));
});
test('mes options and font refuse what they cannot do', { skip }, () => {
  const message = source => { const r = buildHsp(source); assert.equal(r.ok, false, source); return r.diagnostics[0].message; };
  assert.match(message(head + 'o = 1\nmes "A", o\n'), /option must be a constant/);
  assert.match(message(head + 'mes "A", 1, 2\n'), /takes a value and one option/);
  assert.match(message(head + 'font 3\n'), /first argument of 'font' is the font's name/);
  assert.match(message(head + 'font "x", "big"\n'), /size and style of 'font' are whole numbers/);
  assert.match(message(head + 'font\n'), /'font' takes a name/);
});

test('the fast whole-glyph drawer is linked only where mes uses it (a plain screen), not on a scrolling or paged one', { skip }, () => {
  const has = source => { const r = buildHsp(source, { exit: 'return', baseDir: new URL('../games/shooter/art/', import.meta.url).pathname }); assert.ok(r.ok, JSON.stringify(r.diagnostics)); return r.linked.symbols.has('hsp_pchar_raw'); };
  assert.equal(has('screen 0,256,200\nmes "A"\n'), true);
  assert.equal(has('screen 0,256,200,208\nmes "A"\n'), false, 'a scrolling screen draws a glyph pixel by pixel');
  assert.equal(has('screen 0,160,200,24,2\nterrain "terrain.gif",0,0,16,24,2\nterrfill\nmes "A"\nredraw\n'), false, 'so does a paged one: 234 bytes of the image saved');
});
