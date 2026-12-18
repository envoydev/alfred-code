// guard-fresh-session-start-base.mts - the module bindings of guard-fresh-session-start-command.mts (each is a `require` of a module the cache holds once, so its value is the
// same on every load and the part keeps no per-run state) and the helpers of the PreCompact paths, which read the cell (R2 of the file-splits plan).
import { createRequire } from 'node:module';
import nodePath from 'node:path';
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
// PreCompact: the last moment the whole transcript is still there. Write what a resume needs to
// <data root>/state/sessions/COMPACT-STATE-<session> - one per session, so a parallel session's PreCompact never
// overwrites it (loading audit 2026-10-21 G10) - the live plan file, the open flows, the open flow stamps with their ages, the files this session wrote
// (from docs-session's per-actor attribution state) - with no model call; the SessionStart `compact`
// injection below points at it. Never blocks a compaction: every failure only leaves a line out.
export const projectRoot = () => process.env.CLAUDE_PROJECT_DIR || guardFreshSessionStartState.payload.cwd || process.cwd();
export const legacyFlow = () => nodePath.resolve(projectRoot(), docsRootEnv(), 'flow');
export const COMPACT_NAME = () => `COMPACT-STATE-${String(guardFreshSessionStartState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_').slice(-80)}`;
export const COMPACT_STATE = () => (layout ? layout.statePath(projectRoot(), 'sessions', COMPACT_NAME()) : nodePath.join(legacyFlow(), COMPACT_NAME()));
export const FILES_SHOWN = 50;
// The idle compaction's line (fresh-session.mts idleCompaction): no full context caused it, so nothing is offered. Claude
// Code compacts an idle conversation only while it is on the one-hour cache (code.claude.com/docs/en/prompt-caching,
// 'Compacting the conversation'), so this line and the idle-gap offer's one-hour wait (U16) meet the same gap: the
// compaction comes first, and the offer reads no context past it.
export const IDLE_NOTE = "This session was compacted while idle - Claude Code's idle compaction, which runs on the one-hour prompt cache "
  + 'about an hour after the last reply, before that cache expired - not because the context filled up, so no fresh session is offered. '
  + 'Continue the work from the summary.';
