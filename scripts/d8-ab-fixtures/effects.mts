// Everything the fixtures touch: the tracked tasks, the laid project, the toolchains' own commands and git.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnCommand } from '../install/runtime.mts';
import { relPosix } from '../core/paths.mts';
import { MARKERS, fixture } from '../profile-fixture.mts';
import { BASE_IGNORE, COMMON, DEFAULTS, IDENTITY, OUTPUT_BYTES, SESSION_KEYS, TASK_FILE, TIMEOUT_MS } from './constants.mts';
import { GENERATORS } from './ingest-log.mts';
import { checkText, greenReference, redBase, steps, suiteLine, triggerLine } from './outcome.mts';
import type { Built, CheckLine, Layer, RunOptions, RunResult, Task } from './types.mts';

const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures', 'd8-ab');

export const defaultCache = (): string => path.join(os.tmpdir(), 'alfred-d8-ab', 'cache');
export const say = (line: string): void => { console.log(line); };
export const complain = (line: string): void => { console.error(line); };

export function walk(dir: string, base = dir, out: string[] = []): string[]
{
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)))
    {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, base, out);
        else if (e.isFile()) out.push(relPosix(base, p));
    }
    return out;
}

export function list(): string[]
{
    return fs.readdirSync(FIXTURES, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name !== COMMON && fs.existsSync(path.join(FIXTURES, e.name, TASK_FILE)))
        .map((e) => e.name).sort();
}

export function loadTask(id: string): Task
{
    const file = path.join(FIXTURES, id, TASK_FILE);
    if (!fs.existsSync(file)) throw new Error(`d8-ab-fixtures: no task '${id}' - one of ${list().join(', ')}`);
    const own: Partial<Task> = JSON.parse(fs.readFileSync(file, 'utf8'));
    const inherited: Partial<Task> = own.from ? loadTask(own.from) : {};
    return { ...DEFAULTS, ...inherited, ...own, id, from: own.from || null } as Task;
}

// The folder whose files/ and reference/ a task lays: its own, or the one it inherits from.
function sourceOf(id: string): string
{
    const own: Partial<Task> = JSON.parse(fs.readFileSync(path.join(FIXTURES, id, TASK_FILE), 'utf8'));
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
            if (layer === 'base' && rel === BASE_IGNORE) continue;
            entries.push({ layer, from: `${dir}/${rel}`, rel });
        }
    };
    if (task.base) add('base', task.base);
    add('files', `${src}/files`);
    if (reference) add('reference', `${src}/reference`);
    return entries;
}

function lay(entries: Layer[], project: string): void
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
        const f = path.join(FIXTURES, b, BASE_IGNORE);
        if (fs.existsSync(f)) out.push(...fs.readFileSync(f, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean));
    }
    return [...new Set(out)];
}

function writeGitignore(project: string, task: Task): void
{
    const file = path.join(project, '.gitignore');
    const had = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean) : [];
    fs.writeFileSync(file, `${[...new Set([...had, ...gitignoreLines(task)])].join('\n')}\n`);
}

// The profile's marker files the laid layers did not write (a stub `app.component.ts`, a `src/App` the task does not
// use) would be stray code in the run's base, so they go.
function removeStrayMarkers(profile: string, project: string, entries: Layer[]): string[]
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

function toolEnv(cacheDir: string, home: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv
{
    const env = { ...base };
    for (const k of Object.keys(env)) if (/^ALFRED_CODE_/.test(k) || SESSION_KEYS.includes(k)) delete env[k];
    return {
        ...env,
        HOME: home,
        USERPROFILE: home,
        npm_config_cache: path.join(cacheDir, 'npm'),
        npm_config_update_notifier: 'false',
        npm_config_fund: 'false',
        npm_config_audit: 'false',
        NG_CLI_ANALYTICS: 'false',
        NUGET_PACKAGES: path.join(cacheDir, 'nuget', 'packages'),
        NUGET_HTTP_CACHE_PATH: path.join(cacheDir, 'nuget', 'http'),
        NUGET_PLUGINS_CACHE_PATH: path.join(cacheDir, 'nuget', 'plugins'),
        DOTNET_CLI_HOME: path.join(cacheDir, 'dotnet-home'),
        DOTNET_NOLOGO: '1',
        DOTNET_CLI_TELEMETRY_OPTOUT: '1',
        DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1',
    };
}

function runLine(line: string, { cwd, env, log }: RunOptions): RunResult
{
    let output = '';
    for (const argv of steps(line))
    {
        const [bin = '', ...args] = argv;
        const r = spawnCommand(bin, args, { cwd, env, encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: OUTPUT_BYTES });
        const said = `${r.stdout || ''}${r.stderr || ''}`;
        output += `$ ${argv.join(' ')}\n${said}\n[exit ${r.status}]\n`;
        if (log) fs.appendFileSync(log, `$ ${argv.join(' ')}\n${said}\n[exit ${r.status}]\n\n`);
        if (r.status !== 0) return { status: r.status === null ? 1 : r.status, output };
    }
    return { status: 0, output };
}

function install(task: Task, project: string, env: NodeJS.ProcessEnv, log: string | undefined): void
{
    if (task.base === 'common/angular' || (task.also || []).includes('angular'))
    {
        const r = runLine('npm ci', { cwd: project, env, log });
        if (r.status !== 0) throw new Error(`d8-ab-fixtures: npm ci failed in ${project} - see ${log}`);
    }
    if (task.base === 'common/dotnet' || (task.also || []).includes('dotnet'))
    {
        const r = runLine('dotnet restore', { cwd: project, env, log });
        if (r.status !== 0) throw new Error(`d8-ab-fixtures: dotnet restore failed in ${project} - see ${log}`);
    }
}

// Files a task generates instead of tracking (t3's seeded log); filled in by the tasks that need it.
function generate(task: Task, project: string): { path: string; bytes: number }[]
{
    const written: { path: string; bytes: number }[] = [];
    for (const g of [task.generate || []].flat())
    {
        const gen = GENERATORS[g.kind];
        if (!gen) throw new Error(`d8-ab-fixtures: unknown generator '${g.kind}'`);
        const p = path.join(project, g.path);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, gen(g));
        written.push({ path: g.path, bytes: fs.statSync(p).size });
    }
    return written;
}

function git(project: string, args: string[]): string
{
    const r = spawnCommand('git', [...IDENTITY, ...args], { cwd: project, encoding: 'utf8', maxBuffer: OUTPUT_BYTES });
    if (r.status !== 0) throw new Error(`d8-ab-fixtures: git ${args.join(' ')} failed in ${project}: ${String(r.stderr || '').trim()}`);
    return r.stdout || '';
}

function commitBase(project: string): void
{
    git(project, ['add', '-A']);
    git(project, ['commit', '-q', '-m', 'base']);
}

// One run's project: the stack installed from an export, the task laid over it, the result committed as the run's base.
export function buildFixture(id: string, workdir: string, { exportDir, cacheDir }: { exportDir: string; cacheDir: string }): Built
{
    const task = loadTask(id);
    const { project, account, home, log } = fixture(task.profile, workdir, { exportDir, out: () => {} });
    const entries = layout(id);
    lay(entries, project);
    removeStrayMarkers(task.profile, project, entries);
    writeGitignore(project, task);
    generate(task, project);
    // profile-fixture's own install.log, so `profile-fixture.mts --clean` takes it with the rest.
    install(task, project, toolEnv(cacheDir, home), log);
    git(project, ['config', 'user.name', 'Fixture Dev']);
    git(project, ['config', 'user.email', 'dev@fixture.invalid']);
    commitBase(project);
    return { project, account, home, base: git(project, ['rev-parse', 'HEAD']).trim(), task };
}

// The check's own steps in a folder it is given: the base suite, then the reference's, then the size trigger.
function checkIn(task: Task, project: string, options: RunOptions, add: (line: CheckLine) => void): void
{
    lay(layout(task.id), project);
    writeGitignore(project, task);
    for (const made of generate(task, project)) add({ ok: true, name: 'log', detail: `${made.path} ${made.bytes}` });
    install(task, project, options.env, options.log);
    git(project, ['init', '-q']);
    commitBase(project);

    if (task.acceptance)
    {
        const rest = runLine(task.rest || task.suite, options);
        add(redBase(rest, runLine(task.acceptance, options), task));
    }
    else add(suiteLine('base', runLine(task.suite, options)));

    lay(layout(task.id, { reference: true }).filter((e) => e.layer === 'reference'), project);
    const suite = runLine(task.suite, options);
    add(task.acceptance ? greenReference(suite, runLine(task.acceptance, options), task) : suiteLine('reference', suite));

    git(project, ['add', '-A']);
    const names = git(project, ['diff', '--cached', '--name-only']).split('\n').filter(Boolean);
    add(triggerLine(task, names.length, git(project, ['diff', '--cached'])));
}

// The fixture's own suite in a temp folder, free, no stack install. A run that failed keeps its folder and names it.
export function checkFixture(id: string, { cacheDir, keep }: { cacheDir: string; keep: boolean }): { ok: boolean; lines: string[] }
{
    const task = loadTask(id);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `d8-check-${id}-`));
    const project = path.join(dir, 'project');
    const home = path.join(dir, 'home');
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    const log = path.join(dir, 'check.log');
    const found: CheckLine[] = [];
    try { checkIn(task, project, { cwd: project, env: toolEnv(cacheDir, home), log }, (line) => { found.push(line); }); }
    catch (err) { found.push({ ok: false, name: 'check', detail: err instanceof Error ? err.message : String(err) }); }
    const ok = found.every((line) => line.ok);
    const lines = found.map(checkText);
    if (ok && !keep) fs.rmSync(dir, { recursive: true, force: true });
    else lines.push(`kept: ${dir} (log ${log})`);
    return { ok, lines };
}
