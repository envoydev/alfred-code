// guard-read-whole-file-base.mts - what guard-read-whole-file-command.mts knows about itself: its entry file's path and the data root it reads.
// A part of that command: neither value changes between runs, and the data root reads its environment at call time, so the part keeps no per-run state.
import { fileURLToPath } from 'node:url';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';
export const ENTRY_FILE = fileURLToPath(new URL('./guard-read-whole-file.js', import.meta.url));
// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
export const dataRoot = (env = process.env) => { const raw = String(guardReadWholeFileState.envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
export const docsRootEnv = () => guardReadWholeFileState.envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;
