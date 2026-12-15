// guard-fresh-session-start-base.mts - the module bindings of guard-fresh-session-start-command.mts: each is a `require` of a module the cache holds once, so
// its value is the same on every load and the part keeps no per-run state (R2 of the file-splits plan).
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { guardFreshSessionStartState } from './guard-fresh-session-start-state.mts';
import type { Layout } from './guard-fresh-session-start-types.mts';
const require = createRequire(import.meta.url);
export const ENTRY_FILE = fileURLToPath(new URL('./guard-fresh-session-start.js', import.meta.url));
// A copy route without the permissions module leaves the contract's permissions line out; the guard itself still loads.
export let permissionModeLine: ((mode: unknown) => string) | null = null;
try { permissionModeLine = (require('./guard-fresh-session-start-permissions.mts') as typeof import('./guard-fresh-session-start-permissions.mts')).permissionModeLine; } catch { /* no module: no line */ }
// 2.8.0: the hooks' state lives under <data root>/state/ (layout.mts) - the auto-mode stamp in approvals/, the PreCompact
// snapshot in sessions/; the pre-2.8.0 <docs-path>/flow/ is still read for the 2.x line, and is the only home when
// layout.mts is not beside this file.
export let layout: Layout | null = null;
try { layout = require('./layout.mts') as Layout; } catch { /* an older copy route: the pre-2.8.0 flow/ */ }
// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(guardFreshSessionStartState.envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
export const docsRootEnv = () => guardFreshSessionStartState.envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;
