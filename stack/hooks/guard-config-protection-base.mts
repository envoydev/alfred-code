// guard-config-protection-base.mts - the module bindings of guard-config-protection-command.mts and its parts (-landed, -switches): the helper modules they read, each required once.
// Each value is the same on every load (the module it comes from is cached), so it lives here and not in the per-run state cell.
import { createRequire } from 'node:module';
import path from 'node:path';
import { guardConfigProtectionState } from './guard-config-protection-state.mts';
import type { Prelude, Shell } from './guard-config-protection-types.mts';
const require = createRequire(import.meta.url);

// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
export const dataRoot = (env = process.env) => { const raw = String(guardConfigProtectionState.envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
export const docsRootEnv = () => guardConfigProtectionState.envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;

// layout.mts finds the settings files; without it beside this file the settings paths are not read.
export let layout: typeof import('./layout.mts') | null = null;
try { layout = require('./layout.mts') as typeof import('./layout.mts'); } catch { /* an older copy route: the pre-2.8.0 flow/ */ }
// The prelude (hook-prelude.mts) supplies PROTECTIVE and HOOK_RENAMED (guard-config-protection-switches.mts); with no prelude PROTECTIVE falls back to a fixed list and HOOK_RENAMED to none.
export let prelude: Prelude | null = null;
try { prelude = (require('./hook-prelude.mts') as unknown as Prelude); } catch { prelude = null; }
// The shell route's one reader (scanShell, carriedScripts, the copy plans); without it the shell route is not judged.
export let shell: Shell | null = null;
try { shell = require(path.join(import.meta.dirname, 'shell-writes.mts')) as unknown as Shell; } catch { shell = null; }
// A call reached without the reader fails as a call on null always did; every call site that tests `shell` first reads it directly.
export function reader(): Shell
{
  if (!shell) throw new TypeError('shell-writes.mts did not load');
  return shell;
}
export let zlib: typeof import('zlib') | null = null;
try { zlib = require('zlib') as typeof import('zlib'); } catch { zlib = null; }
