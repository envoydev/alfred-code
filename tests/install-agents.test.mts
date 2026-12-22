// Agent targets, Task 3: the run's one choice of agents (agents-step.mts) - named, saved by the settings pass, recorded as answered.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { POSIX_ONLY, seedRun, treeHash } from '../scripts/seed-sandbox.mts';
import type { SeedRunOptions } from '../scripts/seed-sandbox.mts';
import { parseAgents } from '../stack/hooks/layout-variables.mts';
import { chooseAgents } from '../scripts/install/agents-step.mts';
import { heldFile, heldValues } from './variables-fixture.mts';

const SEL = 'rule markdown-docs\n';
const readOr = (file: string): string => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
// The values the data root's variables file holds, whichever file that is, and its raw text ('' when absent).
const vars = (repo: string): Record<string, string> => heldValues(path.join(repo, '.alfred'));
const file = (repo: string): string => readOr(heldFile(path.join(repo, '.alfred')));
// The value of one stamp line ('' when absent).
const stampLine = (repo: string, key: string): string =>
{
    const line = readOr(path.join(repo, '.claude', 'alfred-code.stamp')).split('\n').find((l) => l.startsWith(`${key}:`));
    return line ? line.slice(key.length + 1).trim() : '';
};
interface Seen { vars: Record<string, string>; file: string; answered: string; told: string; local: string }
const seen = (repo: string): Seen => ({ vars: vars(repo), file: file(repo), answered: stampLine(repo, 'answered-env'), told: stampLine(repo, 'told-tracked'), local: readOr(path.join(repo, '.claude', 'settings.local.json')) });
// `inspect` reads a Seen unless a case passes its own reader (then R is what it returns).
const run = <R = Seen,>(steps: string[], opts: SeedRunOptions<R, Seen> = {}) =>
    seedRun<R, Seen>(steps, SEL, { inspect: seen as unknown as (repo: string) => R, each: seen, ...opts });
// A `prepare` that writes .alfred/.variables with ALFRED_CODE_AGENTS=<value>; `tracked` also commits it in the project's repo.
const plant = (repo: string, value: string): void =>
{
    fs.mkdirSync(path.join(repo, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.alfred', '.variables'), `ALFRED_CODE_AGENTS=${value}\n`);
};
// Sets the key in the file the run left (variables.json after an install): a `.variables` planted beside it would never be read.
const plantHeld = (repo: string, value: string): void =>
{
    const held = path.join(repo, '.alfred', 'variables.json');
    const data = JSON.parse(fs.readFileSync(held, 'utf8')) as Record<string, unknown>;
    fs.writeFileSync(held, `${JSON.stringify({ ...data, Agents: value }, null, 2)}\n`);
};
const planted = (value: string) => (repo: string): void => plant(repo, value);
const tracked = (value: string) => (repo: string): void =>
{
    plant(repo, value);
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', repo, ...a], { stdio: 'ignore' });
    git('add', '-f', '.alfred/.variables');
    git('commit', '-qm', 'team values');
};

test('agents: a flagless install saves nothing and names the default', POSIX_ONLY, () =>
{
    const r = run(['install']);
    assert.match(r.out, /^agents: claude,cursor \(default - both\)$/m);
    assert.strictEqual(r.result.vars.ALFRED_CODE_AGENTS, undefined);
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
    assert.strictEqual(r.result.vars.ALFRED_CODE_AGENTS, 'cursor');
    assert.match(r.result.answered, /\bALFRED_CODE_AGENTS\b/);
    assert.match(r.out, /^agents: cursor \(--agents\)$/m);
});
test('agents: the next flagless update reads it as saved and changes nothing', POSIX_ONLY, () =>
{
    const r = run(['install', 'update'], { args: [['--agents', 'cursor'], ['--installed-only']] });
    assert.match(r.outs[1]!, /^agents: cursor \(saved\)$/m);
    assert.deepStrictEqual(r.steps[1]!.vars, r.steps[0]!.vars);
    assert.strictEqual(r.steps[1]!.file, r.steps[0]!.file);
});
test('agents: --agents=claude,cursor over a saved cursor writes claude,cursor', POSIX_ONLY, () =>
{
    const r = run(['install', 'update'], { args: [['--agents', 'cursor'], ['--installed-only', '--agents=claude,cursor']] });
    assert.strictEqual(r.steps[1]!.vars.ALFRED_CODE_AGENTS, 'claude,cursor');
    assert.match(r.outs[1]!, /ALFRED_CODE_AGENTS 'cursor' -> 'claude,cursor' \(--agents\)/);
});

test('agents: a flagless update keeps ALFRED_CODE_AGENTS in the answered-env', POSIX_ONLY, () =>
{
    const r = run(['install', 'update'], { args: [['--agents', 'cursor'], ['--installed-only']] });
    assert.match(r.steps[0]!.answered, /\bALFRED_CODE_AGENTS\b/);
    assert.match(r.steps[1]!.answered, /\bALFRED_CODE_AGENTS\b/);
});

test('agents: a garbage saved value is refused before any write', POSIX_ONLY, () =>
{
    let before = '';
    const r = run<string>(['install'], { failOk: true, prepare: (repo: string) => { planted('vscode')(repo); before = treeHash(repo); }, inspect: (repo: string) => treeHash(repo) });
    assert.strictEqual(r.code, 1);
    assert.strictEqual(r.err.trim().split('\n').filter((l) => /ALFRED_CODE_AGENTS/.test(l)).length, 1);
    assert.match(r.err, /ALFRED_CODE_AGENTS .*claude, cursor or claude,cursor/);
    assert.strictEqual(r.result, before);
});
test('agents: the refusal names variables.json where the project holds it', POSIX_ONLY, () =>
{
    const r = run(['install'], { failOk: true, prepare: (repo: string) => { fs.mkdirSync(path.join(repo, '.alfred'), { recursive: true }); fs.writeFileSync(path.join(repo, '.alfred', 'variables.json'), '{ "Agents": "vscode" }\n'); } });
    assert.strictEqual(r.code, 1);
    assert.match(r.err, /ALFRED_CODE_AGENTS is 'vscode' .* \(in \.alfred\/variables\.json\);/);
    assert.doesNotMatch(r.err, /\.alfred\/\.variables/);
});
test('agents: the refusal names .variables where only that stands', POSIX_ONLY, () =>
{
    const r = run(['install'], { failOk: true, prepare: planted('vscode') });
    assert.strictEqual(r.code, 1);
    assert.match(r.err, /ALFRED_CODE_AGENTS is 'vscode' .* \(in \.alfred\/\.variables\);/);
});
test('agents: a garbage saved value does not stop --print-plan', POSIX_ONLY, () =>
{
    // The value is planted between the two runs: an install over it would be refused.
    const r = run(['install', 'update'], { args: [[], (repo: string) => { plantHeld(repo, 'vscode'); return ['--installed-only', '--print-plan']; }] });
    assert.deepStrictEqual(r.codes, [0, 0]);
    assert.match(r.out, /!! ALFRED_CODE_AGENTS .*read as claude,cursor/);
});
test('agents: --agents writes over a garbage saved value', POSIX_ONLY, () =>
{
    const r = run(['install'], { prepare: planted('vscode'), args: ['--agents', 'cursor'] });
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.result.vars.ALFRED_CODE_AGENTS, 'cursor');
});
test('agents: a garbage --agents is refused and writes nothing', POSIX_ONLY, () =>
{
    let before = '';
    const r = run<string>(['install'], { failOk: true, args: ['--agents', 'vscode'], prepare: (repo: string) => { before = treeHash(repo); }, inspect: (repo: string) => treeHash(repo) });
    assert.strictEqual(r.code, 1);
    assert.match(r.err, /--agents takes claude, cursor or claude,cursor \(got 'vscode'\)/);
    assert.strictEqual(r.result, before);
});
test('agents: local scope with a tracked .variables drops a differing --agents and writes the mark', POSIX_ONLY, () =>
{
    const r = run(['install'], { prepare: tracked('claude'), args: ['--scope', 'local', '--agents', 'cursor'] });
    assert.match(r.out, /^==> {3}!! variables: ALFRED_CODE_AGENTS - \.variables is tracked here and the chain reads claude; change it with the team - to choose for yourself alone, pass --agents-mine cursor$/m);
    assert.strictEqual(r.result.vars.ALFRED_CODE_AGENTS, 'claude');
    assert.match(r.out, /^agents: claude \(saved\)$/m);
    assert.match(r.result.told, /\bagents-asked\b/);
});
test('agents: a later flagless update keeps the agents-asked mark, and so does the one after it', POSIX_ONLY, () =>
{
    const r = run(['install', 'update', 'update'], { prepare: tracked('claude'), args: [['--scope', 'local', '--agents', 'cursor'], ['--scope', 'local', '--installed-only'], ['--scope', 'local', '--installed-only']] });
    for (const [i, step] of r.steps.entries()) assert.match(step.told, /\bagents-asked\b/, `step ${i}: ${step.told}`);
    assert.doesNotMatch(r.steps[2]!.file, /cursor/, 'the team file stays as it was');
});
test('agents: a garbage team value at local scope is named by its error in the drop line', POSIX_ONLY, () =>
{
    const r = run(['install'], { prepare: tracked('vscode'), args: ['--scope', 'local', '--agents', 'cursor'] });
    assert.match(r.result.told, /\bagents-asked\b/);
    assert.match(r.out + r.err, /!! variables: ALFRED_CODE_AGENTS - \.variables is tracked here and the chain holds an invalid value \(ALFRED_CODE_AGENTS is 'vscode' - it takes claude, cursor or claude,cursor\); change it with the team/);
    assert.doesNotMatch(r.out + r.err, /the chain reads claude,cursor/);
});
test('agents: the same value at local scope with a tracked .variables writes nothing - no line, no per-developer pin - and the mark', POSIX_ONLY, () =>
{
    const r = run(['install'], { prepare: tracked('cursor'), args: ['--scope', 'local', '--agents', 'cursor'] });
    assert.doesNotMatch(r.out, /!! variables: ALFRED_CODE_AGENTS/);
    assert.match(r.out, /^agents: cursor \(saved\)$/m);
    assert.doesNotMatch(r.result.local, /ALFRED_CODE_AGENTS/, 'the settings.local.json layer holds no pin');
    assert.strictEqual(r.result.vars.ALFRED_CODE_AGENTS, 'cursor', 'the team file is as it was');
    assert.doesNotMatch(r.result.answered, /ALFRED_CODE_AGENTS/, 'no answered-env entry for a write that did not happen');
    assert.match(r.result.told, /\bagents-asked\b/);
});
test('agents: --auto-compact with Claude Code left out is not applied', POSIX_ONLY, () =>
{
    const r = run(['install'], { args: ['--agents', 'cursor', '--auto-compact', 'on'] });
    assert.strictEqual(r.code, 0);
    assert.match(r.out, /^auto-compact: Claude Code is not served here \(ALFRED_CODE_AGENTS\) - --auto-compact not applied$/m);
    assert.strictEqual(r.result.vars.ALFRED_CODE_AUTO_COMPACT, undefined);
    assert.doesNotMatch(r.result.local, /ALFRED_CODE_AUTO_COMPACT|autoCompactEnabled/);
});
// A `git` first on the run's PATH that cannot answer `ls-files --error-unmatch` (exit 128, as for a repository it refuses) and
// passes every other call to the real one.
const GIT_REAL = process.platform === 'win32' ? '' : execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
const GIT_UNSURE = `case "$*" in *--error-unmatch*) exit 128;; esac\nexec ${GIT_REAL} "$@"`;
const settingsLocal = (value: string) => (repo: string): void =>
{
    fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_AGENTS: value } }));
};
test('agents: a garbage value in .claude/settings.json is refused naming that file', POSIX_ONLY, () =>
{
    const r = run(['install'], { failOk: true, prepare: (repo: string) =>
    {
        fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_AGENTS: 'vscode' } }));
    } });
    assert.strictEqual(r.code, 1);
    assert.match(r.err, /ALFRED_CODE_AGENTS is 'vscode' .* \(in \.claude\/settings\.json or the account settings\.json \(env\)\);/);
    assert.doesNotMatch(r.err, /\(in env\)/);
});
test('agents: a garbage value in settings.local.json is refused naming .claude/settings.local.json', POSIX_ONLY, () =>
{
    const r = run(['install'], { failOk: true, prepare: settingsLocal('vscode') });
    assert.strictEqual(r.code, 1);
    assert.match(r.err, /ALFRED_CODE_AGENTS is 'vscode' .* \(in \.claude\/settings\.local\.json\);/);
});
test('agents: a git that cannot answer holds the tracked .variables as the team\'s - the flag is dropped, the file unchanged', POSIX_ONLY, () =>
{
    const r = run(['install'], { prepare: tracked('claude'), args: ['--scope', 'local', '--agents', 'cursor'], tools: { git: GIT_UNSURE } });
    assert.match(r.out, /^==> {3}!! variables: ALFRED_CODE_AGENTS - \.variables is tracked here and the chain reads claude; change it with the team/m);
    assert.strictEqual(r.result.vars.ALFRED_CODE_AGENTS, 'claude');
    assert.doesNotMatch(r.result.file, /cursor/);
    assert.match(r.result.told, /\bagents-asked\b/);
});
test('variables: a git that cannot answer holds the tracked .variables as the team\'s for the layers\' flag check too', POSIX_ONLY, () =>
{
    const r = run(['install'], { prepare: (repo: string) => { tracked('claude')(repo); fs.appendFileSync(path.join(repo, '.alfred', '.variables'), 'ALFRED_CODE_AUTO_COMPACT=1\n'); execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', repo, 'commit', '-qam', 'compact'], { stdio: 'ignore' }); },
        args: ['--scope', 'local', '--auto-compact', 'off'], tools: { git: GIT_UNSURE } });
    assert.match(r.out, /!! variables: ALFRED_CODE_AUTO_COMPACT - \.variables is tracked here/);
    assert.strictEqual(r.result.vars.ALFRED_CODE_AUTO_COMPACT, '1');
});
test('agents: a tracked .variables with no key keeps a chain value - the same flag writes nothing and leaves the mark, with no line', POSIX_ONLY, () =>
{
    const r = run(['install'], { prepare: (repo: string) => { tracked('claude')(repo); settingsLocal('cursor')(repo); fs.writeFileSync(path.join(repo, '.alfred', '.variables'), '# team\n'); }, args: ['--scope', 'local', '--agents', 'cursor'] });
    assert.doesNotMatch(r.out, /!! variables: ALFRED_CODE_AGENTS/);
    assert.match(r.result.told, /\bagents-asked\b/);
    assert.match(r.out, /^agents: cursor \(saved\)$/m);
});
test('agents: a tracked .variables with no key and a differing chain value names the chain value in the drop line', POSIX_ONLY, () =>
{
    const r = run(['install'], { prepare: (repo: string) => { tracked('claude')(repo); settingsLocal('claude')(repo); fs.writeFileSync(path.join(repo, '.alfred', '.variables'), '# team\n'); }, args: ['--scope', 'local', '--agents', 'cursor'] });
    assert.match(r.out, /^==> {3}!! variables: ALFRED_CODE_AGENTS - \.variables is tracked here and the chain reads claude; change it with the team/m);
    assert.match(r.out, /^agents: claude \(saved\)$/m);
    assert.match(r.result.told, /\bagents-asked\b/);
});
// chooseAgents: [flag, team, tracked, scope] -> [value, source, dropped, line?]. `team` is the tracked file's read
// (parseAgents of its value); `saved` equals `team` in every row.
const TABLE: [string, string, boolean, string, string, string, boolean, string | null][] = [
    ['',       'cursor',  true,  'local',   'cursor',        'saved',          false, null],
    ['',       '',        true,  'local',   'claude,cursor', 'default - both', false, null],
    ['cursor', 'cursor',  true,  'local',   'cursor',        'saved',          true,  null],
    ['claude,cursor', '', true,  'local',   'claude,cursor', 'default - both', true,  null],
    ['cursor', 'claude',  true,  'local',   'claude',        'saved',          true,  'the chain reads claude'],
    ['cursor', '',        true,  'local',   'claude,cursor', 'default - both', true,  'the chain reads nothing (read as claude,cursor)'],
    ['cursor', 'claude',  false, 'local',   'cursor',        '--agents',       false, null],
    ['cursor', 'claude',  true,  'project', 'cursor',        '--agents',       false, null],
    ['cursor', 'vscode',  true,  'local',   'claude,cursor', 'saved',          true,  "the chain holds an invalid value (ALFRED_CODE_AGENTS is 'vscode' - it takes claude, cursor or claude,cursor)"],
    ['',       'vscode',  true,  'local',   'claude,cursor', 'saved',          false, null],
];
test('chooseAgents: the table', () =>
{
    for (const [flag, team, isTracked, scope, value, source, dropped, line] of TABLE)
    {
        const read = parseAgents(team || undefined);
        const { choice, lines } = chooseAgents({ flag, saved: read, scope, tracked: isTracked, team: read });
        assert.deepStrictEqual([choice.value, choice.source, choice.dropped], [value, source, dropped], JSON.stringify([flag, team, isTracked, scope]));
        if (line) assert.ok(lines.some((l) => l.includes(line)), line); else assert.deepStrictEqual(lines.filter((l) => l.includes('!! variables')), []);
    }
});
test('chooseAgents: the drop line names the file it is given, and variables.json where it is given none', () =>
{
    const read = parseAgents('claude');
    const line = (name?: string) => chooseAgents({ flag: 'cursor', saved: read, scope: 'local', tracked: true, team: read, ...(name ? { name } : {}) }).lines.join('\n');
    const end = 'change it with the team - to choose for yourself alone, pass --agents-mine cursor';
    assert.ok(line('variables.json').endsWith(`ALFRED_CODE_AGENTS - variables.json is tracked here and the chain reads claude; ${end}`), line('variables.json'));
    assert.ok(line('.variables').endsWith(`ALFRED_CODE_AGENTS - .variables is tracked here and the chain reads claude; ${end}`), line('.variables'));
    assert.ok(line().endsWith(`ALFRED_CODE_AGENTS - variables.json is tracked here and the chain reads claude; ${end}`), line());
});
test('chooseAgents: the drop line names the team read, not a developer value', () =>
{
    const team = parseAgents('claude');
    const { lines } = chooseAgents({ flag: 'cursor', saved: parseAgents('claude,cursor'), scope: 'local', tracked: true, team });
    assert.match(lines.join('\n'), /the chain reads claude; change it with the team - to choose for yourself alone, pass --agents-mine cursor$/);
});
