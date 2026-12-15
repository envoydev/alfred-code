// The prelude's module binding `layout` and the statement that writes it. It requires a module Node has cached, so it holds the same
// value on every load. hook-prelude.mts applies the stack's variables through it.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// 2.8.0: the approval stamp lives in <data root>/state/approvals/ (layout.mts, beside this file on both routes); the pre-2.8.0
// <docs>/flow/ is still read for the 2.x line, and is the only path when layout.mts is not there.
export let layout: typeof import('./layout.mts') | null = null;
try { layout = require('./layout.mts') as typeof import('./layout.mts'); } catch { /* an older copy route: the pre-2.8.0 flow/ */ }
