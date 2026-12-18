import fs from 'node:fs';
import path from 'node:path';
import { MARKERS } from '../profile-fixture.mts';
import type { Layer, Task } from './types.mts';

const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures', 'd8-ab');
const COMMON = 'common';

export function walk(dir: string, base = dir, out: string[] = []): string[]
{
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)))
    {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, base, out);
        else if (e.isFile()) out.push(path.relative(base, p).split(path.sep).join('/'));
    }
    return out;
}

export function list(): string[]
{
    return fs.readdirSync(FIXTURES, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name !== COMMON && fs.existsSync(path.join(FIXTURES, e.name, 'task.json')))
        .map((e) => e.name).sort();
}

const DEFAULTS = { from: null, also: [], skills: [], base: null, first: null, second: null, size: null, rest: '', acceptance: '', oracle: [], acceptanceCount: 0, generate: null };

export function loadTask(id: string): Task
{
    const file = path.join(FIXTURES, id, 'task.json');
    if (!fs.existsSync(file)) throw new Error(`d8-ab-fixtures: no task '${id}' - one of ${list().join(', ')}`);
    const own: Partial<Task> = JSON.parse(fs.readFileSync(file, 'utf8'));
    const inherited: Partial<Task> = own.from ? loadTask(own.from) : {};
    return { ...DEFAULTS, ...inherited, ...own, id, from: own.from || null } as Task;
}

// The folder whose files/ and reference/ a task lays: its own, or the one it inherits from.
function sourceOf(id: string): string
{
    const own: Partial<Task> = JSON.parse(fs.readFileSync(path.join(FIXTURES, id, 'task.json'), 'utf8'));
    return own.from ? sourceOf(own.from) : id;
}

// What a project gets, in order: the base (its `gitignore` is folded into .gitignore, never laid), the task's files/,
// and only on request its reference/. `from` is relative to scripts/fixtures/d8-ab, `rel` to the project.
export function layout(id: string, { reference = false }: { reference?: boolean } = {}): Layer[]
{
    const task = loadTask(id);
    const src = sourceOf(id);
    const entries: Layer[] = [];
    const add = (layer: Layer['layer'], dir: string): void =>
    {
        const abs = path.join(FIXTURES, dir);
        if (!fs.existsSync(abs)) return;
        for (const rel of walk(abs))
        {
            if (layer === 'base' && rel === 'gitignore') continue;
            entries.push({ layer, from: `${dir}/${rel}`, rel });
        }
    };
    if (task.base) add('base', task.base);
    add('files', `${src}/files`);
    if (reference) add('reference', `${src}/reference`);
    return entries;
}

export function lay(entries: Layer[], project: string): void
{
    for (const e of entries)
    {
        const to = path.join(project, e.rel);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(path.join(FIXTURES, e.from), to);
    }
}

function gitignoreLines(task: Pick<Task, 'base' | 'also'>): string[]
{
    const bases = [task.base, ...(task.also || []).map((p) => `${COMMON}/${p}`)].filter((b): b is string => Boolean(b));
    const out: string[] = [];
    for (const b of bases)
    {
        const f = path.join(FIXTURES, b, 'gitignore');
        if (fs.existsSync(f)) out.push(...fs.readFileSync(f, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean));
    }
    return [...new Set(out)];
}

export function writeGitignore(project: string, task: Task): void
{
    const file = path.join(project, '.gitignore');
    const had = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean) : [];
    fs.writeFileSync(file, `${[...new Set([...had, ...gitignoreLines(task)])].join('\n')}\n`);
}

// The profile's marker files the laid layers did not write (a stub `app.component.ts`, a `src/App` the task does not
// use) would be stray code in the run's base, so they go.
export function removeStrayMarkers(profile: string, project: string, entries: Layer[]): string[]
{
    const laid = new Set(entries.map((e) => e.rel));
    const removed: string[] = [];
    for (const rel of Object.keys(MARKERS[profile] || {}))
    {
        if (laid.has(rel)) continue;
        const p = path.join(project, rel);
        if (!fs.existsSync(p)) continue;
        fs.rmSync(p, { force: true });
        removed.push(rel);
        for (let d = path.dirname(p); d.startsWith(project) && d !== project; d = path.dirname(d))
        {
            if (fs.readdirSync(d).length) break;
            fs.rmdirSync(d);
        }
    }
    return removed;
}
