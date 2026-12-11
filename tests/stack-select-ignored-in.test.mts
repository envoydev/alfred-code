// stack-select.js --redundant --ignored-in <dir>: a root's fit check skips what a child project already ignores.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { putWorkspace } from './workspace-fixture.mts';

const CLI = path.join(import.meta.dirname, '..', 'scripts', 'stack-select.js');
const RECS = path.join(import.meta.dirname, '..', 'meta', 'recommendations.json');
const GRAPH = path.join(import.meta.dirname, '..', 'meta', 'stack-graph.json');
const INVENTORY = { rules: ['wpf-conventions'], agents: ['wpf-implementer'], skills: ['dotnet-wpf', 'csharp'], mcps: [], plugins: [], hooks: [] };
const ALL_ROWS = ['redundant: agent wpf-implementer', 'redundant: rule wpf-conventions', 'redundant: skill dotnet-wpf'];

interface RunResult { rows: (string | undefined)[]; err: string; code: number | null }
type RunCli = (...extra: string[]) => RunResult;

function withChild(body: (run: RunCli, child: string, dir: string) => void): void
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-ignored-'));
    try
    {
        const inventory = path.join(dir, 'installed.json');
        fs.writeFileSync(inventory, JSON.stringify(INVENTORY));
        const child = path.join(dir, 'child');
        fs.mkdirSync(child);
        const run: RunCli = (...extra) =>
        {
            const r = spawnSync(process.execPath, [CLI, '--redundant', '--installed', inventory, '--recs', RECS, '--graph', GRAPH, '--stacks', 'aspnet', ...extra], { encoding: 'utf8' });
            const rows = r.stdout.split('\n').filter(Boolean).map((l) => l.split(' - ')[0]).sort();
            return { rows, err: r.stderr, code: r.status };
        };
        body(run, child, dir);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('--ignored-in drops the row the child already ignores and keeps the others', () =>
{
    withChild((run, child) =>
    {
        putWorkspace(child, { ignore: { skill: ['dotnet-wpf'] } });
        const got = run('--ignored-in', child);
        assert.strictEqual(got.code, 0, got.err);
        assert.deepStrictEqual(got.rows, ['redundant: agent wpf-implementer', 'redundant: rule wpf-conventions']);
    });
});

test('without --ignored-in the ignored row still prints', () =>
{
    withChild((run, child) =>
    {
        putWorkspace(child, { ignore: { skill: ['dotnet-wpf'] } });
        assert.deepStrictEqual(run().rows, ALL_ROWS);
    });
});

test('--ignored-in matches the category and the name together', () =>
{
    withChild((run, child) =>
    {
        putWorkspace(child, { ignore: { rule: ['dotnet-wpf'], skill: ['wpf-conventions'] } });
        assert.deepStrictEqual(run('--ignored-in', child).rows, ALL_ROWS, 'a name under another category drops nothing');
    });
});

test('--ignored-in on a folder with no workspace record prints every row and exits 0', () =>
{
    withChild((run, child) =>
    {
        const got = run('--ignored-in', child);
        assert.strictEqual(got.code, 0, got.err);
        assert.deepStrictEqual(got.rows, ALL_ROWS);
    });
});

test('--ignored-in on a folder that does not exist prints every row and exits 0', () =>
{
    withChild((run, child, dir) =>
    {
        const got = run('--ignored-in', path.join(dir, 'absent'));
        assert.strictEqual(got.code, 0, got.err);
        assert.deepStrictEqual(got.rows, ALL_ROWS);
    });
});

test('--ignored-in with a garbage workspace.json prints every row and exits 0', () =>
{
    withChild((run, child) =>
    {
        const file = putWorkspace(child, { ignore: { skill: ['dotnet-wpf'] } });
        fs.writeFileSync(file, '{ not json');
        const got = run('--ignored-in', child);
        assert.strictEqual(got.code, 0, got.err);
        assert.deepStrictEqual(got.rows, ALL_ROWS);
    });
});

test('--ignored-in with no value prints every row and exits 0', () =>
{
    withChild((run, child) =>
    {
        putWorkspace(child, { ignore: { skill: ['dotnet-wpf'] } });
        const got = run('--ignored-in');
        assert.strictEqual(got.code, 0, got.err);
        assert.deepStrictEqual(got.rows, ALL_ROWS);
    });
});

test('--only and --ignored-in both filter', () =>
{
    withChild((run, child, dir) =>
    {
        putWorkspace(child, { ignore: { skill: ['dotnet-wpf'] } });
        const only = path.join(dir, 'added.txt');
        fs.writeFileSync(only, 'skill dotnet-wpf\nrule wpf-conventions\n');
        const got = run('--only', only, '--ignored-in', child);
        assert.strictEqual(got.code, 0, got.err);
        assert.deepStrictEqual(got.rows, ['redundant: rule wpf-conventions']);
    });
});
