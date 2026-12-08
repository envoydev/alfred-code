// What every area of `status-tables` shares: the bounded child runner (20 s a child, 60 s for the usage children, one 100 s
// deadline for the whole call), the plugin listing read once, the workspace view that adds the `from` column, and the small
// readers and table helpers the area renderers use. Nothing here writes a file.
import fs from 'node:fs';
import path from 'node:path';
import * as rt from './install/runtime.mts';
import * as stampLib from './install/stamp-command.mts';
import { readJson } from './install/json-file.mts';
import { spawnRunner, type Runner } from './variables-env.mts';

export const CHILD_MS = 20_000;
export const USAGE_MS = 60_000;
export const DEADLINE_MS = 100_000;
export const AREAS = ['skills', 'agents', 'rules', 'hooks', 'plugins', 'environment', 'usage', 'generated docs & data'] as const;

// An area that cannot be read: its message is the why, printed as `<area>: unavailable - <why>`.
export class Unavailable extends Error {}

// The runner a CLI run uses: `claude` through the one Windows-safe spawn, anything else as a node script.
export const defaultRun: Runner = (argv, opts) =>
{
    if (argv[0] !== 'claude') return spawnRunner(argv, opts);
    const got = rt.spawnCommand('claude', argv.slice(1), { ...(opts.cwd ? { cwd: opts.cwd } : {}), encoding: 'utf8', timeout: opts.timeoutMs, windowsHide: true });
    const timedOut = got.status === null && (got.signal != null || (got.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT');
    if (timedOut) return { status: null, stdout: got.stdout, stderr: got.stderr };
    if (got.error) return { status: 1, stdout: got.stdout, stderr: got.error.message };
    return { status: got.status, stdout: got.stdout, stderr: got.stderr };
};

export interface Reply { status: number | null; out: string; err: string; why: string }
export interface PluginRow { id: string; name: string; market: string; version: string; scope: string; enabled: boolean; errors: string[]; details: string[]; installPath: string }
export interface WorkspaceView { child: boolean; inWorkspace: boolean; own: Set<string>; ignored: string[]; ruleLines: string[] }

export interface Ctx
{
    root: string;
    pluginRoot: string;
    env: NodeJS.ProcessEnv;
    /** A node script or `claude` call, bounded: `bound` caps the child, the time left caps `bound`. `why` is `timed out` when it never finished or never started. */
    go(argv: string[], bound?: number): Reply;
    /** The stdout of a child that must exit 0, else the area is unavailable. */
    must(argv: string[], bound?: number): string;
    script(rel: string, ...args: string[]): string[];
    /** The listing of `claude plugin list --json` for this project, or null without a usable CLI. Read once. */
    plugins(): PluginRow[] | null;
    workspace(): WorkspaceView;
    /** The core entry's marketplace key and whether the core row is enabled. */
    core(): { key: string; on: boolean };
    carried(): { skills: string[]; agents: string[] };
    /** The ms left of the whole call's 100 s. */
    left(): number;
    run: Runner;
}

// A value read once; a failure is kept too, so the areas after a hung child fail at once and do not each wait their own bound.
function once<T>(read: () => T): () => T
{
    let done: { ok: true; value: T } | { ok: false; error: unknown } | undefined;
    return () =>
    {
        if (!done) { try { done = { ok: true, value: read() }; } catch (error) { done = { ok: false, error }; } }
        if (!done.ok) throw done.error;
        return done.value;
    };
}

const firstLine = (text: string): string => text.trim().split(/\r?\n/)[0] ?? '';
const keyOf = (p: string): string => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

export function makeCtx(o: { root: string; pluginRoot: string; run: Runner; env: NodeJS.ProcessEnv; now: () => number }): Ctx
{
    const start = o.now();
    const left = (): number => DEADLINE_MS - (o.now() - start);
    let listing: PluginRow[] | null | undefined;
    const ctx: Ctx = {
        root: o.root, pluginRoot: o.pluginRoot, env: o.env, run: o.run, left,
        script: (rel, ...args) => [path.join(o.pluginRoot, rel), ...args],
        go(argv, bound = CHILD_MS)
        {
            const timeoutMs = Math.min(bound, left());
            if (timeoutMs <= 0) return { status: null, out: '', err: '', why: 'timed out' };
            const got = o.run(argv, { timeoutMs, cwd: o.root });
            return { status: got.status, out: got.stdout, err: got.stderr, why: got.status === null ? 'timed out' : '' };
        },
        must(argv, bound)
        {
            const got = ctx.go(argv, bound);
            if (got.why) throw new Unavailable(got.why);
            if (got.status !== 0) throw new Unavailable(`failed - ${firstLine(got.err) || `exit ${got.status}`}`);
            return got.out;
        },
        plugins()
        {
            if (listing !== undefined) return listing;
            listing = null;
            const got = ctx.go(['claude', 'plugin', 'list', '--json']);
            if (got.why || got.status !== 0) return listing;
            try
            {
                const data: unknown = JSON.parse(got.out);
                if (!Array.isArray(data)) return listing;
                const here = keyOf(o.root);
                listing = data.flatMap((raw: Record<string, unknown>): PluginRow[] =>
                {
                    if (!raw || typeof raw !== 'object') return [];
                    const [name = '', market = ''] = String(raw.id ?? '').split('@');
                    if (!name) return [];
                    if (typeof raw.projectPath === 'string' && raw.projectPath && keyOf(raw.projectPath) !== here) return [];
                    const details = Array.isArray(raw.errorDetails) ? (raw.errorDetails as { type?: unknown }[]).map((d) => String(d?.type ?? '')).filter(Boolean) : [];
                    const errors = Array.isArray(raw.errors) ? (raw.errors as unknown[]).map(String) : [];
                    return [{ id: String(raw.id), name, market, version: String(raw.version ?? '?'), scope: String(raw.scope ?? ''), enabled: raw.enabled !== false, errors, details, installPath: String(raw.installPath ?? '') }];
                });
            }
            catch { listing = null; }
            return listing;
        },
        core()
        {
            const rows = (ctx.plugins() ?? []).filter((r) => r.name === 'alfred-code');
            const row = rows.find((r) => r.enabled) ?? rows[0];
            return { key: row?.market ?? '', on: rows.some((r) => r.enabled) };
        },
        workspace: once((): WorkspaceView =>
        {
            const text = ctx.must(ctx.script('scripts/workspace.js', 'status', '--root', '.'));
            const lines = text.split(/\r?\n/);
            const field = (key: string): string => (lines.find((l) => l.startsWith(`${key}: `)) ?? '').slice(key.length + 2).trim();
            const role = field('role');
            const names = (value: string): string[] => (value === '' || value === '-' ? [] : value.split(',').map((s) => s.trim()).filter(Boolean));
            return { child: /^child of/.test(role), inWorkspace: /^(child of|root)/.test(role), own: new Set(names(field('own'))), ignored: names(field('ignored')), ruleLines: lines.filter((l) => l.startsWith('rules: ')) };
        }),
        carried: once((): { skills: string[]; agents: string[] } =>
        {
            const { key, on } = ctx.core();
            const items = [...new Set((ctx.plugins() ?? []).filter((r) => r.enabled && r.market === key && key !== '').map((r) => r.name))];
            const out = on && items.length ? ctx.must(ctx.script('scripts/selection-plugins.js', '--items', items.join(','))) : '';
            const pick = (kind: string): string[] => out.split(/\r?\n/).flatMap((l) => { const m = new RegExp(`^${kind} (\\S+)$`).exec(l.trim()); return m ? [m[1] as string] : []; });
            return { skills: pick('skill'), agents: pick('agent') };
        }),
    };
    return ctx;
}

// A markdown table: the head, the rule line and one line a row.
export const table = (head: string[], rows: string[][]): string[] => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)];

// A child's `from` column: `own` for a row the `own:` line names, `ignored` for one the `ignored:` line names, else `from root`.
export const fromOf = (view: WorkspaceView, category: string, name: string): string =>
    (view.own.has(`${category} ${name}`) ? 'own' : view.ignored.includes(`${category} ${name}`) ? 'ignored' : 'from root');
export const withFrom = (view: WorkspaceView, head: string[], rows: string[][], category: string, nameOf: (cell: string) => string = (cell) => cell): { head: string[]; rows: string[][] } =>
    (view.child ? { head: [head[0] as string, 'from', ...head.slice(1)], rows: rows.map((r) => [r[0] as string, fromOf(view, category, nameOf(r[0] as string)), ...r.slice(1)]) } : { head, rows });
// The rows a child lists though they are not installed: each `ignored:` entry of the category that no row has.
export const ignoredNames = (view: WorkspaceView, category: string, have: string[]): string[] =>
    (view.child ? view.ignored.filter((i) => i.startsWith(`${category} `)).map((i) => i.slice(category.length + 1)).filter((n) => !have.includes(n)) : []);

export const read = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; } };
export const names = (dir: string): string[] => { try { return fs.readdirSync(dir).sort(); } catch { return []; } };
export const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
export const stampText = (root: string): string | null => read(stampLib.stampFiles({ projectRoot: root }).read ?? '');
export const stampFileOf = (root: string): string | null => stampLib.stampFiles({ projectRoot: root }).read;
export const stampList = (text: string | null, key: string): string[] => ((new RegExp(`^${key}:(.*)$`, 'm').exec(text ?? '') ?? [])[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean);

// The frontmatter of a markdown file as key to raw value; a quoted value loses its quotes.
export function frontmatter(text: string | null): Record<string, string>
{
    const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text ?? '');
    const out: Record<string, string> = {};
    for (const line of (block?.[1] ?? '').split(/\r?\n/))
    {
        const m = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
        if (m) out[m[1] as string] = (m[2] as string).trim().replace(/^(["'])(.*)\1$/, '$2');
    }
    return out;
}

// The `paths:` globs of a rule's frontmatter: an inline list, a comma list or a block list; none means always-on.
export function pathsOf(text: string | null): string[]
{
    const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text ?? '');
    const lines = (block?.[1] ?? '').split(/\r?\n/);
    const at = lines.findIndex((l) => /^paths:/.test(l));
    if (at < 0) return [];
    const unquote = (s: string): string => s.trim().replace(/^(["'])(.*)\1$/, '$2');
    const inline = (lines[at] as string).slice('paths:'.length).trim();
    if (inline) return inline.replace(/^\[(.*)\]$/, '$1').split(',').map(unquote).filter(Boolean);
    const out: string[] = [];
    for (const l of lines.slice(at + 1)) { const m = /^\s+-\s+(.*)$/.exec(l); if (!m) break; out.push(unquote(m[1] as string)); }
    return out;
}

// The settings files' `env` laid as the body's STACK VIEW: settings.json with settings.local.json over it, key by key.
export function stackView(root: string): Record<string, string>
{
    const envOf = (file: string): Record<string, unknown> => { const e = (readJson(file) as { env?: unknown }).env; return e && typeof e === 'object' ? (e as Record<string, unknown>) : {}; };
    const merged = { ...envOf(path.join(root, '.claude', 'settings.json')), ...envOf(path.join(root, '.claude', 'settings.local.json')) };
    return Object.fromEntries(Object.entries(merged).map(([k, v]) => [k, v === null || v === undefined ? '' : String(v)]));
}

export const dateOf = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const total = (n: number): string[] => ['', `total: ${n}`];
