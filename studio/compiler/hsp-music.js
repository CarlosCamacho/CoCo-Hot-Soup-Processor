// HSP binding of Kit audio's MIDI conversion: 'mmload "tune.mid",id[,mode]' converts a standard MIDI file at build time
// with Kit's parseMidi/midiToStream (shared/kit/audio, pinned by kit.lock.json: run `npm run sync-kit`).
export { FRAME_RATE, CHORD_STEP, SAMPLE_RATE, parseMidi, midiToStream, compressStream, expandStream, pitchTable, DEVICES } from '../../shared/kit/audio/index.js';
