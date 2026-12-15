import fs from 'node:fs';
import path from 'node:path';
import { spawnCommand } from '../install/runtime.mts';
import type { GeneratorSpec, RunOptions, RunResult, Task } from './types.mts';

const TIMEOUT_MS = 20 * 60 * 1000;
const IDENTITY = ['-c', 'user.name=Fixture Dev', '-c', 'user.email=dev@fixture.invalid', '-c', 'commit.gpgsign=false'];

// ---------------------------------------------------------------------------------------------
// Commands - argv steps, never a shell string
// ---------------------------------------------------------------------------------------------
export const steps = (line?: string | null): string[][] => String(line || '').split('&&').map((s) => s.trim()).filter(Boolean).map((s) => s.split(/\s+/));

export function toolEnv(cacheDir: string, home: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv
{
    const env = { ...base };
    for (const k of Object.keys(env)) if (/^ALFRED_CODE_/.test(k) || ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PROJECT_DIR', 'CLAUDE_PLUGIN_ROOT', 'CLAUDE_CONFIG_DIR'].includes(k)) delete env[k];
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

export function runLine(line: string, { cwd, env, log }: RunOptions): RunResult
{
    let output = '';
    for (const argv of steps(line))
    {
        const [bin = '', ...args] = argv;
        const r = spawnCommand(bin, args, { cwd, env, encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024 });
        const said = `${r.stdout || ''}${r.stderr || ''}`;
        output += `$ ${argv.join(' ')}\n${said}\n[exit ${r.status}]\n`;
        if (log) fs.appendFileSync(log, `$ ${argv.join(' ')}\n${said}\n[exit ${r.status}]\n\n`);
        if (r.status !== 0) return { status: r.status === null ? 1 : r.status, output };
    }
    return { status: 0, output };
}

const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
// How many tests a runner reports passed: Vitest's `Tests  <n> passed` (with or without a failed count before it), or
// dotnet's `Passed: <n>`. No line -> 0, so a filter that matched nothing never reads as a pass.
export function passedCount(output: string): number
{
    const text = String(output || '').replace(ANSI, '');
    let n = 0;
    for (const m of text.matchAll(/^\s*Tests\s+(?:.*?\|\s*)?(\d+) passed/gm)) n = Math.max(n, Number(m[1]));
    for (const m of text.matchAll(/Passed:\s*(\d+)/g)) n = Math.max(n, Number(m[1]));
    return n;
}
// How many tests a runner reports failed - the proof a red acceptance ran and failed on its assertions, not on a
// compile error.
export function failedCount(output: string): number
{
    const text = String(output || '').replace(ANSI, '');
    let n = 0;
    for (const m of text.matchAll(/^\s*Tests\s+(\d+) failed/gm)) n = Math.max(n, Number(m[1]));
    for (const m of text.matchAll(/Failed:\s*(\d+)/g)) n = Math.max(n, Number(m[1]));
    return n;
}
export const acceptanceResult = (exit: number, output: string, task: Pick<Task, 'acceptanceCount'>): boolean => exit === 0 && passedCount(output) >= Math.max(1, task.acceptanceCount || 0);

export function install(task: Task, project: string, env: NodeJS.ProcessEnv, log: string | undefined): void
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
export function generate(task: Task, project: string): { path: string; bytes: number }[]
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
// A small seeded PRNG (mulberry32), so a log is the same bytes on every machine.
function prng(seed: number): () => number
{
    let a = seed >>> 0;
    return () =>
    {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const PLAIN_REGIONS = ['Airport', 'Central', 'Downtown', 'Harbor', 'Lakeside', 'South', 'West'];
const COMMA_REGIONS = ['North, East', 'Old Town, Center', 'South, West'];

// t3's nightly ingest log: the job's own INFO lines, one CSV record per sale (timestamp, order id, region, kind, amount,
// currency, store, terminal), and - right after each record whose region is quoted because it holds a comma - the
// app's `WARN skipped line <n>: amount not a number`, where its split-on-every-comma parser lost the record. About 2%
// of the records are quoted, and the closing totals leave those three regions out. `lines` is the file's line count.
export function ingestLog({ seed, lines }: { seed: number; lines: number }): string
{
    const rand = prng(seed);
    const pick = <T,>(list: readonly T[]): T =>
    {
        const item = list[Math.floor(rand() * list.length)];
        if (item === undefined) throw new Error('d8-ab-fixtures: pick from an empty list');
        return item;
    };
    const pad = (n: number, w: number): string => String(n).padStart(w, '0');
    const iso = (ms: number): string => new Date(ms).toISOString().replace('.000Z', 'Z');
    let at = Date.UTC(2026, 10, 1, 0, 0, 0);
    const out = [`${iso(at)} INFO ingest started: business day 2026-11-01`];
    const footer = 2 + PLAIN_REGIONS.length;
    const totals = new Map(PLAIN_REGIONS.map((r) => [r, 0]));
    let records = 0;
    let skipped = 0;
    while (out.length < lines - footer)
    {
        at += (1 + Math.floor(rand() * 9)) * 1000;
        const room = lines - footer - out.length;
        const quoted = room >= 2 && rand() < 0.021;
        const region = quoted ? pick(COMMA_REGIONS) : pick(PLAIN_REGIONS);
        const kind = rand() < 0.05 ? 'REFUND' : 'ORDER';
        const cents = 500 + Math.floor(rand() * 29500);
        const fields = [iso(at), `ord-${100001 + records}`, quoted ? `"${region}"` : region, kind, (cents / 100).toFixed(2), 'USD',
            `store-${pad(1 + Math.floor(rand() * 40), 2)}`, `t-${pad(1 + Math.floor(rand() * 12), 2)}`];
        out.push(fields.join(','));
        records++;
        if (quoted)
        {
            out.push(`${iso(at)} WARN skipped line ${out.length}: amount not a number`);
            skipped++;
        }
        else totals.set(region, (totals.get(region) ?? 0) + (kind === 'REFUND' ? -cents : cents));
    }
    at += 1000;
    out.push(`${iso(at)} INFO ingest finished: ${records} records, ${skipped} skipped`);
    out.push(`${iso(at)} INFO totals for ${PLAIN_REGIONS.length} regions`);
    for (const r of PLAIN_REGIONS) out.push(`${iso(at)} INFO total ${r}: ${((totals.get(r) ?? 0) / 100).toFixed(2)}`);
    return `${out.join('\n')}\n`;
}

const GENERATORS: Record<string, (spec: GeneratorSpec) => string> = { ingestLog };

export function git(project: string, args: string[]): string
{
    const r = spawnCommand('git', [...IDENTITY, ...args], { cwd: project, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`d8-ab-fixtures: git ${args.join(' ')} failed in ${project}: ${String(r.stderr || '').trim()}`);
    return r.stdout || '';
}
