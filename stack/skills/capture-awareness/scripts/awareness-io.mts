// awareness-io.mts - small fail-soft readers of awareness-state-command.mts: text, a folder, a stat, a path shown and the run book's name.
import fs from 'node:fs';
import path from 'node:path';
import type { Dirent } from 'node:fs';
import type { Stats } from 'node:fs';
import type { DirEntry } from './awareness-types.mts';
import { AGENTS_DOC, AWARENESS_DIR, RUN_BOOK_NAMES } from './awareness-constants.mts';

// ---------------------------------------------------------------- small IO helpers (all fail-soft)

export const readText = (p: string): string | null => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
// A link (a store item linked into .claude) reads as what it points at; a dangling one as neither a folder nor a file.
const follow = (dir: string, e: Dirent): DirEntry => { if (!e.isSymbolicLink()) return e; const st = statOf(path.join(dir, e.name)); return { name: e.name, isDirectory: () => Boolean(st && st.isDirectory()), isFile: () => Boolean(st && st.isFile()) }; };
export const readDir = (p: string): DirEntry[] => { try { return fs.readdirSync(p, { withFileTypes: true }).map((e) => follow(p, e)); } catch { return []; } };
export const statOf = (p: string): Stats | null => { try { return fs.statSync(p); } catch { return null; } };
export const slash = (p: string): string => p.split(path.sep).join('/');
export const relTo = (root: string, p: string): string => slash(path.relative(root, p));
export const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();

export function argOf(flag: string): string | undefined
{
    const i = process.argv.indexOf(flag);
    return i > -1 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}

export function today()
{
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export const runBookOf = (docsDir: string): string => RUN_BOOK_NAMES.find((n) => statOf(path.join(docsDir, AWARENESS_DIR, n))) || RUN_BOOK_NAMES[0];
// Where AGENTS-AWARENESS.md lives, from the docs root as the settings name it (relative or absolute).
export const agentsDocPath = (projectRoot: string, docs: unknown): string => path.resolve(projectRoot, String(docs), AWARENESS_DIR, AGENTS_DOC);
export const docLabel = (projectRoot: string, file: string): string => { const rel = relTo(projectRoot, file); return rel.startsWith('..') ? slash(file) : rel; };
