import { CompileError } from './hsp-lexer.js';
import { parse } from './hsp-parser.js';
import { lower } from './hsp-lower.js';
import { compileNativeImage } from './hsp-native.js';

export function buildHsp(source, options = {}) {
  try {
    const { module, helpers } = lower(parse(source));
    return compileNativeImage(module, helpers, options);
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return {
      ok: false,
      diagnostics: [{ message: error.message, line: error.line, column: error.column, offset: error.offset }],
    };
  }
}
