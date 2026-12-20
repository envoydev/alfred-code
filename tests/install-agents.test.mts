// Agent targets, Task 3: the run's one choice of agents (agents-step.mts) - named, saved by the settings pass, recorded as answered.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';

const SEL = 'rule markdown-docs\n';
const readOr = (file: string): string => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
// The text of .alfred/.variables ('' when absent).
const vars = (repo: string): string => readOr(path.join(repo, '.alfred', '.variables'));
// The value of one stamp line ('' when absent).
const stampLine = (repo: string, key: string): string =>
{
    const line = readOr(path.join(repo, '.claude', 'alfred-code.stamp')).split('\n').find((l) => l.startsWith(`${key}:`));
    return line ? line.slice(key.length + 1).trim() : '';
};
interface Seen { vars: string; answered: string; told: string }
const seen = (repo: string): Seen => ({ vars: vars(repo), answered: stampLine(repo, 'answered-env'), told: stampLine(repo, 'told-tracked') });
const run = (steps: string[], opts: { args?: string[] | string[][] } = {}) =>
    seedRun<Seen, Seen>(steps, SEL, { inspect: seen, each: seen, ...opts } as Parameters<typeof seedRun<Seen, Seen>>[2]);

test('agents: a flagless install saves nothing and names the default', POSIX_ONLY, () =>
{
    const r = run(['install']);
    assert.match(r.out, /^agents: claude,cursor \(default - both\)$/m);
    assert.doesNotMatch(r.result.vars, /ALFRED_CODE_AGENTS/);
});
test('agents: an --agents run keeps a stamp\'s earlier answered-env entry', POSIX_ONLY, () =>
{
    const r = run(['install', 'update'], { args: [['--docs-versioning', 'local'], ['--installed-only', '--agents', 'cursor']] });
    assert.strictEqual(r.steps[0]!.answered, 'ALFRED_CODE_DOCS_VERSIONING');
    assert.strictEqual(r.steps[1]!.answered, 'ALFRED_CODE_AGENTS,ALFRED_CODE_DOCS_VERSIONING');
});
test('agents: --agents cursor is saved, recorded as answered, and named', POSIX_ONLY, () =>
{
    const r = run(['install'], { args: ['--agents', 'cursor'] });
    assert.match(r.result.vars, /^ALFRED_CODE_AGENTS=cursor$/m);
    assert.match(r.result.answered, /\bALFRED_CODE_AGENTS\b/);
    assert.match(r.out, /^agents: cursor \(--agents\)$/m);
});
test('agents: the next flagless update reads it as saved and changes nothing', POSIX_ONLY, () =>
{
    const r = run(['install', 'update'], { args: [['--agents', 'cursor'], ['--installed-only']] });
    assert.match(r.outs[1]!, /^agents: cursor \(saved\)$/m);
    assert.strictEqual(r.steps[1]!.vars, r.steps[0]!.vars);
});
test('agents: --agents=claude,cursor over a saved cursor writes claude,cursor', POSIX_ONLY, () =>
{
    const r = run(['install', 'update'], { args: [['--agents', 'cursor'], ['--installed-only', '--agents=claude,cursor']] });
    assert.match(r.steps[1]!.vars, /^ALFRED_CODE_AGENTS=claude,cursor$/m);
    assert.match(r.outs[1]!, /ALFRED_CODE_AGENTS 'cursor' -> 'claude,cursor' \(--agents\)/);
});
