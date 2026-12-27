// guard-fresh-session-start-base.mts - the module bindings of guard-fresh-session-start-command.mts (each is a `require` of a module the cache holds once, so its value is the
// same on every load and the part keeps no per-run state), the project's paths and the two numbers every offer reads, which read the cell.
import { createRequire } from 'node:module';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import { REOFFER_GROWTH_FALLBACK } from './guard-fresh-session-start-constants.mts';
import { guardFreshSessionStartState } from './guard-fresh-session-start-state.mts';
import type { Layout, Usage } from './guard-fresh-session-start-types.mts';
const require = createRequire(import.meta.url);
export const ENTRY_FILE = fileURLToPath(new URL('./guard-fresh-session-start.js', import.meta.url));
// A copy route without the permissions module leaves the contract's permissions line out; the guard itself still loads.
export let permissionModeLine: typeof import('./guard-fresh-session-start-permissions.mts').permissionModeLine | null = null;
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
/** The project this call belongs to. */
export const projectRoot = () => process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
/** The pre-2.8.0 state folder. */
export const legacyFlow = () => nodePath.resolve(projectRoot(), docsRootEnv(), 'flow');
// One snapshot per session, so a parallel session's PreCompact never overwrites it (loading audit 2026-10-21 G10).
export const COMPACT_NAME = () => `COMPACT-STATE-${String(guardFreshSessionStartState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_').slice(-80)}`;
export const COMPACT_STATE = () => (layout ? layout.statePath(projectRoot(), 'sessions', COMPACT_NAME()) : nodePath.join(legacyFlow(), COMPACT_NAME()));
/** The tokens a reply's request carried: the context the session held then, 0 with no usage. */
export const carryOf = (usage: Usage | null | undefined): number => (usage
  ? (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.input_tokens || 0) : 0);
/** How far the carry must grow before an offer is made again (fresh-session.mts REOFFER_GROWTH). */
export const reofferGrowth = (): number => Number(guardFreshSessionStartState.fresh.REOFFER_GROWTH) || REOFFER_GROWTH_FALLBACK;
