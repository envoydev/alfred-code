// What a typed drop leaves in a FRESH layer table (stack-select.js --table --dropped), and the `back:` line of `apply-plan.js final`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

const ROOT = path.join(import.meta.dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typed-table-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const file = (name: string, value: unknown): string => { const p = path.join(dir, name); fs.writeFileSync(p, typeof value === 'string' ? value : JSON.stringify(value)); return p; };
const node = (script: string, ...args: string[]) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', script), ...args], { encoding: 'utf8' });

const RAW = file('raw.json', { rules: [], agents: [], skills: [], hooks: [], plugins: [] });
const DROPPED = file('dropped.json', { rules: ['csharp-conventions', 'markdown-docs'], agents: [], skills: ['csharp'], hooks: [], plugins: [] });
const table = (layer: string, ...extra: string[]): string => node('stack-select.js', '--selection', RAW, '--table', layer, '--recs', path.join(ROOT, 'meta', 'recommendations.json'), '--stacks', 'aspnet', ...extra).stdout;
const row = (text: string, name: string): string[] => (text.split('\n').find((l) => l.split('|')[1]?.trim() === name) ?? '').split('|').map((c) => c.trim());
const marked = (text: string): number => Number(/^counts: (\d+) marked/m.exec(text)?.[1]);

test('a dropped row of a fresh table loses its mark and keeps its place; a locked row stays locked', () =>
{
    const before = table('rules');
    const after = table('rules', '--dropped', DROPPED);
    assert.match(row(before, 'csharp-conventions')[2] ?? '', /^stack:/);
    assert.deepStrictEqual(row(after, 'csharp-conventions').slice(2, 4), ['-', 'your request']);
    assert.strictEqual(row(after, 'markdown-docs')[2], 'locked');
    assert.strictEqual(marked(after), marked(before) - 1);
});
test('a child\'s fresh table: a parent row the line drops reads ignored, and counts as unmarked', () =>
{
    const parent = file('parent.json', { rules: ['csharp-conventions'], agents: [], skills: [], hooks: [], plugins: [], mcps: [], root: dir, failures: 0 });
    const held = table('rules', '--inherited', parent);
    const after = table('rules', '--inherited', parent, '--dropped', DROPPED);
    assert.strictEqual(row(held, 'csharp-conventions')[2], 'from root');
    assert.deepStrictEqual(row(after, 'csharp-conventions').slice(2, 4), ['ignored', 'your request']);
    assert.strictEqual(marked(after), marked(held) - 1);
});
test('a table over an installed set does not read the mark', () =>
{
    const installed = file('installed.json', { rules: ['csharp-conventions'], agents: [], skills: [], hooks: [], plugins: [] });
    assert.strictEqual(row(table('rules', '--installed', installed, '--dropped', DROPPED), 'csharp-conventions')[2], 'yes');
});

const INSTALLED = file('set.json', { rules: ['csharp-conventions'], agents: [], skills: ['csharp', 'dotnet-testing', 'npm'], hooks: [], plugins: [], mcps: [] });
const final = (accepted: string, ...extra: string[]) => node('apply-plan.js', 'final', '--installed', INSTALLED, '--accepted', file('accepted.txt', accepted), '--out', path.join(dir, 'final.json'), ...extra);
test('final names a removed row the closure brings back, and stays quiet on any other', () =>
{
    const r = final('- skill dotnet-testing\n- skill npm\n');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(r.stdout.trimEnd().split('\n').filter((l) => l.startsWith('back:')), ['back: skill dotnet-testing - required by rule csharp-conventions']);
    assert.ok(!JSON.parse(fs.readFileSync(path.join(dir, 'final.json'), 'utf8')).skills.includes('dotnet-testing'), 'the written selection is as before');
    assert.doesNotMatch(final('+ skill sqlite\n').stdout, /^back:/m);
});
test('final with a graph it cannot read goes on, and says so', () =>
{
    const r = final('- skill dotnet-testing\n', '--graph', path.join(dir, 'none.json'));
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /^back: not checked - /m);
    assert.match(r.stdout, /^final: \+0 -1 -> /m);
});
