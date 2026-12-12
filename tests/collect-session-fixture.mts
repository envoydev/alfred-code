// TEST HELPER (not shipped): the collect runs and bundle readers the collect-session-*.test.mts suites share. Nothing here asserts
// beyond a collect's own exit code.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { line } from './collect-fixture.mts';
import type { Fixture } from './collect-fixture.mts';
import { parseArgs, collect, UsageError } from '../scripts/collect-session-command.mts';
import type { Receipt, ReceiptRow } from '../scripts/collect-session-command.mts';

export type Deps = NonNullable<Parameters<typeof collect>[1]>;
export interface Outcome { code: number; message: string; receipt?: Receipt | undefined }
export interface ContextJson
{
    variables: Record<string, { value: string; from: string }>;
    plugins: { id: string; scope: string; version: string }[];
    instrument: unknown;
}

// One collect of a fixture session: into <root>/out unless args name --out, the fixture's temp dir searched unless
// args name --tmp (the real temp dir is never read), the fixture's isolated env and clock.
export function attempt(fx: Fixture, args: string[] = [], deps: Deps = {}): Outcome
{
    const argv = [fx.transcript, ...args];
    if (!args.includes('--out')) argv.push('--out', fx.out);
    if (!args.includes('--tmp')) argv.push('--tmp', fx.tmp);
    try { return collect(parseArgs(argv), { env: fx.env, now: fx.now, ...deps }); }
    catch (e) { if (e instanceof UsageError) return { code: 2, message: e.message }; throw e; }
}
export function run(fx: Fixture, args: string[] = [], deps: Deps = {}): Receipt
{
    const r = attempt(fx, args, deps);
    assert.strictEqual(r.code, 0, r.message);
    const out = args.includes('--out') ? (args[args.indexOf('--out') + 1] ?? fx.out) : fx.out;
    return JSON.parse(fs.readFileSync(path.join(out, 'collected.json'), 'utf8'));
}
// The store's primary row (a denied file adds a row of the same id after it).
export const row = (rc: Receipt, id: string): ReceiptRow =>
{
    const found = rc.stores.find((s) => s.id === id);
    if (!found) throw new Error(`no row for the store ${id}`);
    return found;
};
export function grepBundle(out: string, text: string): boolean
{
    const walk = (dir: string): boolean => fs.readdirSync(dir, { withFileTypes: true }).some((e) =>
    {
        const full = path.join(dir, e.name);
        if (e.name.includes(text)) return true;
        if (e.isDirectory()) return walk(full);
        return e.isFile() && fs.readFileSync(full).includes(text);
    });
    return fs.existsSync(out) && walk(out);
}

// ---- Task 4: stores under another root - preferences, handoff - and approvals --------------------------------------

// No auto-maintenance: a commit spawns a detached `git maintenance run --auto`, whose objects/maintenance.lock came and
// went inside a tree hash's walk on the gate's macOS leg (2026-11-04) - git's own write, never the collector's.
export const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args],
    { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
export const skipped = (rc: Receipt, id: string): ReceiptRow[] => rc.stores.filter((s, i) => s.id === id && rc.stores.findIndex((x) => x.id === id) !== i);
// One docs-log row of the session naming project-relative paths.
export function docsLog(fx: Fixture, fields: Record<string, unknown>): void
{
    const file = path.join(fx.dataRoot, 'statistics', 'docs-log.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, line({ at: new Date(fx.firstMs + 20000).toISOString(), session: fx.sid, event: 'ask-update', ...fields }));
}
export const projectRel = (fx: Fixture, file: string): string => path.relative(fx.project, file).split(path.sep).join('/');
// A link, or a skip where this machine cannot make one (a Windows account without the right).
export function link(t: TestContext, target: string, at: string, dir: boolean): boolean
{
    try { fs.symlinkSync(target, at, dir ? (process.platform === 'win32' ? 'junction' : 'dir') : 'file'); return true; }
    catch (e) { t.skip(`no symlink here: ${e instanceof Error && 'code' in e ? String(e.code) : String(e)}`); return false; }
}
export const isEmptyOrGone = (dir: string): boolean => !fs.existsSync(dir) || fs.readdirSync(dir).length === 0;
