import { createRequire } from 'node:module';
import path from 'path';
import type { ForgeLib, Layout, Prelude, RunStore, ShellReader, ToolsLib } from './preferences-session-types.mts';
const require = createRequire(import.meta.url);


export let layout: Layout | null = null;
try { layout = require('./layout.mts'); } catch { /* an older copy route: the paths below are spelled inline */ }
export let shellReader: ShellReader | null = null;
try { shellReader = require(path.join(import.meta.dirname, 'shell-writes.mts')); } catch { /* no reader: the shell route judges nothing */ }
export let forgeLib: ForgeLib | null = null;
// The tool order's start line (the capture-preferences tools area); null when the copy is not there.
let toolsCache: ToolsLib | null | undefined;
export const toolsLib = (): ToolsLib | null => {
  if (toolsCache === undefined) {
    try { toolsCache = (require(path.join(import.meta.dirname, '..', 'skills', 'capture-preferences', 'scripts', 'tools-command.mts')) as ToolsLib); } catch { toolsCache = null; }
  }
  return toolsCache;
};
try { forgeLib = require(path.join(import.meta.dirname, 'forge.mts')); } catch { /* no classifier: forge writes past git go unread */ }
export const prelude = (): Prelude | null => { try { return require('./hook-prelude.mts') as Prelude; } catch { return null; } };
// The run files of /capture-quality and /loop-quality, read on a typed or called `resume`; null when the copy is not there.
export const runStore = (): RunStore | null => { try { return require('./quality-run-store.mts') as RunStore; } catch { return null; } };

const envOf = (env: NodeJS.ProcessEnv, suffix: string): string | undefined => { const v = env[`ALFRED_CODE_${suffix}`]; return v === '' ? undefined : v; };
export const dataRootRel = () => (layout ? layout.dataRoot() : '.alfred');
export const docsRootRel = () => (layout ? layout.docsRoot() : envOf(process.env, 'DOCS_PATH') || '.alfred/docs');
