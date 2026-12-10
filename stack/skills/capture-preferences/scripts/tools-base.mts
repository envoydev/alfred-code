// tools-base.mts - what every part of tools-command.mts reads first: the hooks' loader and its variables, the adapter table and two small helpers.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import type { Adapters, Loader } from './tools-types.mts';
import { ADAPTERS } from './tools-constants.mts';

const require = createRequire(import.meta.url);


// A hook engine beside the skills folder (the plugin, a real copy in .claude), else in the project's .claude/hooks: a
// script reached through a link runs from the store, .alfred/stack, where no engine sits.
export const hookEngine = <T extends object>(name: string, root: string): T | null => [path.join(import.meta.dirname, '..', '..', '..', 'hooks'), path.join(root, '.claude', 'hooks')].map((d) => path.join(d, name)).filter((f) => fs.existsSync(f)).map((f) => require(f))[0] || null;
// The stack's variables (D4) set on the process env before the first read: the hooks' loader; with none, the env as it is.
export let loader: Loader | null = null;
try
{
    loader = hookEngine<Loader>('layout.mts', process.env.CLAUDE_PROJECT_DIR || process.cwd());
    (loader as Loader).applyVariables(process.env.CLAUDE_PROJECT_DIR || (loader as Loader).projectRootOf(process.cwd()).checkout);
}
catch { /* the process env as it stands */ }
export const readText = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
export const shown = (projectRoot: string, abs: string): string =>
{
    const rel = path.relative(projectRoot, abs);
    return (rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : abs).split(path.sep).join('/');
};

// Where the code assumes the hook engine loaded, a missing one throws as it always did.
export const engine = (): Loader => loader as Loader;

// ---------------------------------------------------------------- the adapter table

let adapterCache: Adapters | null = null;
// The built table beside this script (scripts/tool-adapters.mts builds it from meta/tool-adapters.json).
export function readAdapters(): Adapters
{
    if (!adapterCache) adapterCache = JSON.parse(fs.readFileSync(ADAPTERS, 'utf8')) as Adapters;
    return adapterCache;
}
export const isOwn = (type: unknown): boolean => String(type).startsWith('own:');
