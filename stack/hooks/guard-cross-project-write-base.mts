// guard-cross-project-write-base.mts - the module bindings of guard-cross-project-write-command.mts: the two helper modules it reads, each required once.
// Each value is the same on every load (the module it comes from is cached), so it lives here and not in the per-run state cell.
import { createRequire } from 'node:module';
import type { CrossRead } from './guard-cross-project-write-types.mts';
const require = createRequire(import.meta.url);
export let layout: typeof import('./layout.mts') | null = null;
try { layout = require('./layout.mts') as typeof import('./layout.mts'); } catch { /* an older copy route: no layout reader */ }
export let crossRead: CrossRead | null = null;
try { crossRead = require('./cross-read.mts') as typeof import('./cross-read.mts'); } catch { /* an older copy route: no read half */ }
