// docs-session-base.mts - the module binding of docs-session-command.mts: layout.mts's module, which the hook reads when it is beside it.
// A part of docs-session-command.mts: the value is the same on every load (the module it comes from is cached), so it keeps no per-run state.
import { createRequire } from 'node:module';
import type { Layout } from './docs-session-types.mts';
const require = createRequire(import.meta.url);
// 2.8.0: the hooks' state lives under <data root>/state/ (layout.mts); the pre-2.8.0 <docs-path>/flow/ is still read for
// the 2.x line, and is the only path when layout.mts is not beside this file.
export let layout: Layout | null = null;
try { layout = require('./layout.mts') as typeof import('./layout.mts'); } catch { /* an older copy route: the pre-2.8.0 flow/ */ }
