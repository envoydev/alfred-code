// tools-base.mts - what every part of tools-command.mts reads first: the hooks' loader and its variables, and the adapter table.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import type { Adapters, Loader } from './tools-types.mts';

const require = createRequire(import.meta.url);
// The built table beside this script (scripts/tool-adapters.mts builds it from meta/tool-adapters.json).
const ADAPTERS = path.join(import.meta.dirname, 'tool-adapters.json');

// A hook engine beside the skills folder (the plugin, a real copy in .claude), else in the project's .claude/hooks: a
// script reached through a link runs from the store, .alfred/stack, where no engine sits.
export const hookEngine = <T extends object>(name: string, root: string): T | null => [path.join(import.meta.dirname, '..', '..', '..', 'hooks'), path.join(root, '.claude', 'hooks')].map((d) => path.join(d, name)).filter((f) => fs.existsSync(f)).map((f) => require(f))[0] || null;
// The stack's variables (D4) set on the process env before the first read: the hooks' loader; with none, the env as it is.
export let loader: Loader | null = null;
try
{
    loader = hookEngine<Loader>('layout.mts', process.env.CLAUDE_PROJECT_DIR || process.cwd());
    if (loader) loader.applyVariables(process.env.CLAUDE_PROJECT_DIR || loader.projectRootOf(process.cwd()).checkout);
}
catch { /* the process env as it stands */ }

// Where the code assumes the hook engine loaded, a missing one throws as it always did.
export const engine = (): Loader => loader as Loader;

// ---------------------------------------------------------------- the adapter table

let adapterCache: Adapters | null = null;
export function readAdapters(): Adapters
{
    if (!adapterCache) adapterCache = JSON.parse(fs.readFileSync(ADAPTERS, 'utf8')) as Adapters;
    return adapterCache;
}
