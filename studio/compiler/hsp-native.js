// Native image assembly for HSP programs. Core owns code generation, the
// runtime helpers, the linker and the exporters; this file only chooses the
// target and the memory budget.
import { CompileError } from './hsp-lexer.js';
import {
  Assembler, DiagnosticEngine, Cpu, GlobalValue, HostOS, IRType, Machine, SectionKind, Target,
  buildRuntimeObject, compileIRToObject, link, toDECB, toDSK,
} from '../../shared/core/sdk.js';
// Not in sdk.js yet (worth asking Core to export it): the DECB writer that also loads banked pages.
import { toDECBBanked } from '../../shared/core/src/driver/formats.js';

// The image loads at $3600 (above PCLEAR 1 and the DOS buffers). CoCo BASIC
// Studio stops at $4000; HSP strings are fixed buffers and need more room, so
// this stops at $7F00 (the drawing window starts at $8000). Run with CLEAR 200,&H35FF so BASIC leaves the image alone.
// Not yet qualified on hardware; graphics pages will have to move this again.
export const imageOrigin = 0x3600;
export const imageLimit = 0x7f00;
// The test machine starts the stack at the top of this region and it grows down, so the program's data must leave room
// for it (gosub, graphics calls and the Core runtime all push). A real CoCo keeps BASIC's own stack below the image.
export const stackReserve = 256;
export const imageBudget = imageLimit - stackReserve - imageOrigin;

export function createConsole(module, ir) {
  const helpers = new Map();
  const encoder = new TextEncoder();
  let textNumber = 0;
  const constants = new Map();
  const call = (helper, value) => {
    if (!helpers.has(helper)) helpers.set(helper, module.addGlobal(new GlobalValue(helper, { isFunction: true })));
    ir.call(IRType.VOID, helpers.get(helper), [value]);
  };
  return {
    helpers,
    integer: value => call('__rsdos_printi32', value),
    // The CoCo ends a line with CR alone; HSP's "\n" arrives here as CR LF.
    text(value) {
      value = value.replaceAll('\n', '');
      if (value) call('__rsdos_printz', this.constant(value));
    },
    // A NUL-terminated read-only copy of the text, shared between uses.
    constant(value) {
      value = value.replaceAll('\n', '');
      if (!constants.has(value)) {
        const bytes = encoder.encode(value + '\0');
        constants.set(value, module.addGlobal(new GlobalValue(`hsp_text_${textNumber++}`, {
          size: bytes.length, initBytes: bytes, isConst: true, linkage: 'internal',
        })));
      }
      return constants.get(value);
    },
    string: pointer => call('__rsdos_printz', pointer),
  };
}

// Sprite code is the biggest thing in the image, so it can live in a Core bank: physical page $37 mapped at $E000
// (the 8K block just above the screen's seven at 256 wide; it holds code up to $FDFF). A call reaches it through a
// 12-byte resident veneer that maps the page and puts the old one back. A screen that needs all eight blocks (320
// wide with a scroll buffer) leaves nothing free, so then the sprites stay resident. `bank: false` forces that.
export const spriteBankPage = 0x37;
// More sprite code than one page holds spills into the next pages: $3C-$3E are the blocks BASIC maps at $8000-$DFFF,
// which a graphics program has remapped to its screen anyway, and nothing else of ours uses them. Unverified on hardware.
export const spriteBankPages = [0x37, 0x3c, 0x3d, 0x3e];
export const spriteBankWindow = 0xe000;
// LOADM copies each bank through this window of the CPU's map. Core's default ($2000) holds BASIC's stack and string
// space under CLEAR 200,&H35FF, so remapping it mid-load pulls the stack out from under LOADM and it crashes. $4000-$5FFF
// is above BASIC's memory top and is only filled by our own image, which loads last.
export const bankLoadWindow = 0x4000;
const bankRoom = 0xfe00 - spriteBankWindow;

export function compileNativeImage(module, helpers, { optLevel = 2, objects: assembly = [], screenBytes = 0, bank = true, ignoreBudget = false, diskName = 'PROGRAM' } = {}) {
  const banked = bank && screenBytes <= 7 * 0x2000;
  const target = new Target({ machine: Machine.COCO3, cpu: Cpu.M6809, os: HostOS.RSDOS, ramKB: 128 });
  const program = compileIRToObject(module, target, { optLevel, verifyEachPass: true });
  if (!program.assembled?.ok || program.diags.hasErrors) {
    throw new CompileError('Core rejected the program: ' + program.diags.format());
  }
  const objects = [program.object];
  const used = spriteBankPages.map(() => 0);
  // Hand-written assembly (the stack-blasting screen fill) assembles with Core's assembler and links like the rest.
  for (const unit of assembly) {
    const diags = new DiagnosticEngine({ errorLimit: 50 });
    const assembled = new Assembler(diags, target, { relocatable: true }).assemble(unit.text, unit.name);
    if (!assembled.ok || !assembled.object) throw new CompileError(`Assembly ${unit.name} failed: ` + diags.format());
    assembled.object.name = unit.name;
    if (banked && /^hsp_spr_\d+\.asm$/.test(unit.name)) {
      // First fit: each sprite goes to the first page with room for it.
      const size = assembled.object.sections.get(SectionKind.TEXT)?.bytes.length ?? 0;
      const slot = spriteBankPages.findIndex((_, i) => used[i] + size <= bankRoom);
      if (slot >= 0) { used[slot] += size; assembled.object.bank = spriteBankPages[slot]; }
    }
    objects.push(assembled.object);
  }
  const wanted = [...helpers.keys()].filter(name => program.object.symbols.has(name));
  const runtime = buildRuntimeObject(target, [...wanted, ...program.object.helpers]);
  if (runtime) {
    if (!runtime.assembled.ok) throw new CompileError('Core runtime failed: ' + runtime.diags.format());
    objects.push(runtime.object);
  }
  let linked = link(objects, { origin: imageOrigin, bankWindow: spriteBankWindow });
  // Each page holds 7,680 bytes. Sprites that still do not fit go back into the image.
  if (linked.errors.some(e => /^bank \$[0-9a-f]+ needs/.test(e))) {
    for (const object of objects) if (spriteBankPages.includes(object.bank)) object.bank = null;
    linked = link(objects, { origin: imageOrigin, bankWindow: spriteBankWindow });
  }
  if (linked.errors.length) throw new CompileError('Link failed: ' + linked.errors.join('; '));
  if (!ignoreBudget && linked.layout.bssEnd > imageLimit - stackReserve) {
    throw new CompileError(`Native image needs $${linked.layout.bssEnd.toString(16)} but the budget ends at $${(imageLimit - stackReserve).toString(16)} (the last ${stackReserve} bytes below $${imageLimit.toString(16)} are the stack).`);
  }
  const bin = linked.banks.length ? toDECBBanked(linked.bytes, linked.origin, linked.entry, linked.banks, { loadWindow: bankLoadWindow }) : toDECB(linked.bytes, linked.origin, linked.entry);
  const dsk = toDSK(linked.bytes, linked.origin, linked.entry, { file: bin, name: diskName });
  linked.bin = bin;                      // the tests load this the way LOADM would, banked pages included
  return {
    ok: true, diagnostics: [], bin, dsk, linked,
    imageBytes: linked.bytes.length,
    runtimeBytes: runtime?.object.section(SectionKind.TEXT).bytes.length ?? 0,
  };
}
