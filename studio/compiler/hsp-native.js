// Native image assembly for HSP programs. Core owns code generation, the
// runtime helpers, the linker and the exporters; this file only chooses the
// target and the memory budget.
import { CompileError } from './hsp-lexer.js';
import {
  Cpu, GlobalValue, HostOS, IRType, Machine, SectionKind, Target,
  buildRuntimeObject, compileIRToObject, link, toDECB, toDSK,
} from '../../shared/core/sdk.js';

// Same RS-DOS budget CoCo BASIC Studio uses: load at $3600, stay below $4000
// (after PCLEAR 1 and CLEAR 1000,&H27FF).
export const imageOrigin = 0x3600;
export const imageLimit = 0x4000;
export const imageBudget = imageLimit - imageOrigin;

export function createConsole(module, ir) {
  const helpers = new Map();
  const encoder = new TextEncoder();
  let textNumber = 0;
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
      if (!value) return;
      const bytes = encoder.encode(value + '\0');
      const global = module.addGlobal(new GlobalValue(`hsp_text_${textNumber++}`, {
        size: bytes.length, initBytes: bytes, isConst: true, linkage: 'internal',
      }));
      call('__rsdos_printz', global);
    },
  };
}

export function compileNativeImage(module, helpers, { optLevel = 2 } = {}) {
  const target = new Target({ machine: Machine.COCO3, cpu: Cpu.M6809, os: HostOS.RSDOS, ramKB: 128 });
  const program = compileIRToObject(module, target, { optLevel, verifyEachPass: true });
  if (!program.assembled?.ok || program.diags.hasErrors) {
    throw new CompileError('Core rejected the program: ' + program.diags.format());
  }
  const objects = [program.object];
  const wanted = [...helpers.keys()].filter(name => program.object.symbols.has(name));
  const runtime = buildRuntimeObject(target, [...wanted, ...program.object.helpers]);
  if (runtime) {
    if (!runtime.assembled.ok) throw new CompileError('Core runtime failed: ' + runtime.diags.format());
    objects.push(runtime.object);
  }
  const linked = link(objects, { origin: imageOrigin });
  if (linked.errors.length) throw new CompileError('Link failed: ' + linked.errors.join('; '));
  if (linked.layout.bssEnd > imageLimit) {
    throw new CompileError(`Native image needs $${linked.layout.bssEnd.toString(16)} but the budget ends at $${imageLimit.toString(16)}.`);
  }
  const bin = toDECB(linked.bytes, linked.origin, linked.entry);
  const dsk = toDSK(linked.bytes, linked.origin, linked.entry, { file: bin });
  return {
    ok: true, diagnostics: [], bin, dsk, linked,
    imageBytes: linked.bytes.length,
    runtimeBytes: runtime?.object.section(SectionKind.TEXT).bytes.length ?? 0,
  };
}
