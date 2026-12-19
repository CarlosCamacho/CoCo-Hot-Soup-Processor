// HSP binding of Kit audio's engine (shared/kit/audio, pinned by kit.lock.json): sfx, mmplay and mmstop are Kit's
// effects and music player, linked with HSP's symbol prefix (hsp_). The engine itself, its venue and its limits are
// described in shared/kit/audio/README.md and engine.js.
import { soundAssembly as kitSound, firqAssembly as kitFirq } from '../../shared/kit/audio/index.js';

export { effects, FAST_CLOCK, SLOW_CLOCK, effectTimer } from '../../shared/kit/audio/index.js';
export const soundAssembly = (music = null) => kitSound(music, { prefix: 'hsp_' });
export const firqAssembly = (music = null) => kitFirq(music, { prefix: 'hsp_' });
