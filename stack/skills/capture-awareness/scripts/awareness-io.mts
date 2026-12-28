// awareness-io.mts - small fail-soft readers of awareness-state-command.mts: text, JSON, a folder, a stat, the docs engine's stale list, a path shown and the run book's name.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import type { Dirent, Stats } from 'node:fs';
import path from 'node:path';
import type { DirEntry } from './awareness-types.mts';
import { AGENTS_DOC, AWARENESS_DIR, DOCS_ENGINE_TIMEOUT_MS, RUN_BOOK_NAMES } from './awareness-constants.mts';

// ---------------------------------------------------------------- small IO helpers (all fail-soft)

export const readText = (p: string): string | null => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
// A JSON file's value; null for one that is absent, unreadable or malformed.
export const readJson = (p: string): unknown => { try { return JSON.parse(readText(p) || 'null'); } catch { return null; } };
// A link (a store item linked into .claude) reads as what it points at; a dangling one as neither a folder nor a file.
const follow = (dir: string, e: Dirent): DirEntry => { if (!e.isSymbolicLink()) return e; const st = statOf(path.join(dir, e.name)); return { name: e.name, isDirectory: () => Boolean(st && st.isDirectory()), isFile: () => Boolean(st && st.isFile()) }; };
export const readDir = (p: string): DirEntry[] => { try { return fs.readdirSync(p, { withFileTypes: true }).map((e) => follow(p, e)); } catch { return []; } };
export const statOf = (p: string): Stats | null => { try { return fs.statSync(p); } catch { return null; } };
// What the project's docs engine prints for `docs.js stale`: `out`, or null with why there is none.
export function staleReport(projectRoot: string): { out: string; why: null } | { out: null; why: 'no docs engine' | 'docs engine failed' }
{
    const engine = path.join(projectRoot, '.claude', 'hooks', 'docs.js');
    if (!statOf(engine)) return { out: null, why: 'no docs engine' };
    const r = spawnSync(process.execPath, [engine, 'stale'], { cwd: projectRoot, env: { ...process.env, CLAUDE_PROJECT_DIR: projectRoot }, encoding: 'utf8', timeout: DOCS_ENGINE_TIMEOUT_MS });
    return r.error || r.status !== 0 ? { out: null, why: 'docs engine failed' } : { out: String(r.stdout), why: null };
}
export const slash = (p: string): string => p.split(path.sep).join('/');
export const relTo = (root: string, p: string): string => slash(path.relative(root, p));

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
export const docLabel = (projectRoot: string, file: string): string => { const rel = relTo(projectRoot, file); return rel === '..' || rel.startsWith('../') || path.isAbsolute(rel) ? slash(file) : rel; };
