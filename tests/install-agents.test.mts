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
import { putWorkspace } from './workspace-fixture.mts';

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
interface Seen { vars: Record<string, string>; file: string; answered: string; told: string; managed: string; local: string }
// A case that breaks the file has no values to read back.
const varsOrNone = (repo: string): Record<string, string> => { try { return vars(repo); } catch { return {}; } };
const seen = (repo: string): Seen => ({ vars: varsOrNone(repo), file:file(repo), answered: stampLine(repo, 'answered-env'), told: stampLine(repo, 'told-tracked'), managed: stampLine(repo, 'managed-env'), local: readOr(path.join(repo, '.claude', 'settings.local.json')) });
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
test('agents: a garbage team value at local scope is refused though --agents is given - the flag is dropped there', POSIX_ONLY, () =>
{
    const r = run(['install'], { failOk: true, prepare: tracked('vscode'), args: ['--scope', 'local', '--agents', 'cursor'] });
    assert.strictEqual(r.code, 1);
    assert.match(r.err, /ALFRED_CODE_AGENTS is 'vscode' .* \(in \.alfred\/\.variables\); fix that line with the team$/m);
    assert.strictEqual(r.result.told, '');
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
test('agents: a tracked .variables with no key - a settings.local.json value is the developer\'s; the same flag is dropped and named', POSIX_ONLY, () =>
{
    const r = run(['install'], { prepare: (repo: string) => { tracked('claude')(repo); settingsLocal('cursor')(repo); fs.writeFileSync(path.join(repo, '.alfred', '.variables'), '# team\n'); }, args: ['--scope', 'local', '--agents', 'cursor'] });
    assert.match(r.out, /the chain reads nothing \(read as claude,cursor\); change it with the team - to choose for yourself alone, pass --agents-mine cursor$/m);
    assert.match(r.out, /^agents: claude,cursor \(default - both\)\nagents: cursor \(yours, \.claude\/settings\.local\.json\)$/m);
    assert.match(r.result.told, /\bagents-asked\b/);
});
test('agents: a tracked .variables with no key and settings.local.json claude - the drop line names the team read, and claude is yours', POSIX_ONLY, () =>
{
    const r = run(['install'], { prepare: (repo: string) => { tracked('claude')(repo); settingsLocal('claude')(repo); fs.writeFileSync(path.join(repo, '.alfred', '.variables'), '# team\n'); }, args: ['--scope', 'local', '--agents', 'cursor'] });
    assert.match(r.out, /the chain reads nothing \(read as claude,cursor\); change it with the team - to choose for yourself alone, pass --agents-mine cursor$/m);
    assert.match(r.out, /^agents: claude,cursor \(default - both\)\nagents: claude \(yours, \.claude\/settings\.local\.json\)$/m);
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

// A team project: an install that writes the team's value, variables.json committed, then the developer's own value (when given) in
// settings.local.json, then a run with `args`. `before` holds both files' bytes as the second run found them.
const LOCAL_FILE = ['.claude', 'settings.local.json'];
const setLocal = (repo: string, value: string): void =>
{
    const at = path.join(repo, ...LOCAL_FILE);
    const data = JSON.parse(readOr(at) || '{}') as { env?: Record<string, string> };
    fs.writeFileSync(at, `${JSON.stringify({ ...data, env: { ...data.env, ALFRED_CODE_AGENTS: value } }, null, 2)}\n`);
};
const gitIn = (repo: string, ...a: string[]): void => { execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', repo, ...a], { stdio: 'ignore' }); };
interface Extra { rules: string; shared: string; held?: string }
interface TeamCase { team?: string; scope?: string; local?: string; commit?: boolean; args: string[]; tools?: Record<string, string>; lay?: (repo: string) => void; also?: (repo: string) => Extra }
const teamRun = ({ team = 'claude', scope = 'project', local, commit = true, args, tools = {}, lay, also }: TeamCase) =>
{
    const before = { local: '', file: '' };
    let after: Extra | null = null;
    const r = run(['install', 'update'], { failOk: true, tools, inspect: (repo: string) => { after = also?.(repo) ?? null; return seen(repo); }, prepare: (repo: string) =>
    {
        fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '.claude/settings.local.json\n');
    }, args: [['--scope', scope, '--agents', team], (repo: string) =>
    {
        if (commit) { gitIn(repo, 'add', '-f', '.alfred/variables.json'); gitIn(repo, 'commit', '-qm', 'team values'); }
        if (local !== undefined) setLocal(repo, local);
        lay?.(repo);
        Object.assign(before, { local: readOr(path.join(repo, ...LOCAL_FILE)), file: file(repo) });
        return ['--scope', scope, '--installed-only', ...args];
    }] });
    assert.strictEqual(r.codes[0], 0, r.errs[0]);
    return { ...r, before, after: after as Extra | null };
};
const count = (text: string, part: string): number => text.split(part).length - 1;
// The unsure git from the second run on: the first install must still write the team's file. HOME is the folder above the project.
const GIT_UNSURE_LATER = `if [ -f "$HOME/unsure" ]; then\n${GIT_UNSURE}\nfi\nexec ${GIT_REAL} "$@"`;
const unsureNow = (repo: string): void => fs.writeFileSync(path.join(repo, '..', 'unsure'), '');

test('agents: a developer\'s settings.local.json value serves beside the team\'s, each named', POSIX_ONLY, () =>
{
    const r = teamRun({ local: 'cursor', args: ['--auto-compact', 'on'] });
    assert.strictEqual(r.code, 0, r.err);
    assert.match(r.out, /^agents: claude \(saved\)\nagents: cursor \(yours, \.claude\/settings\.local\.json\)$/m);
    assert.match(r.out, /^auto-compact: Claude Code is not served here \(ALFRED_CODE_AGENTS\) - --auto-compact not applied$/m);
    assert.strictEqual(r.result.file, r.before.file);
});
test('agents: --agents in a team project with no developer value adds no yours line', POSIX_ONLY, () =>
{
    const r = teamRun({ args: ['--agents', 'cursor'] });
    assert.strictEqual(r.code, 0, r.err);
    assert.match(r.out, /^agents: cursor \(--agents\)$/m);
    assert.doesNotMatch(r.out, /\(yours, /);
});
test('agents: --agents-mine in a team project names the choice as yours', POSIX_ONLY, () =>
{
    const r = teamRun({ args: ['--agents-mine', 'cursor'] });
    assert.strictEqual(r.code, 0, r.err);
    assert.match(r.out, /^agents: claude \(saved\)\nagents: cursor \(yours, \.claude\/settings\.local\.json\)$/m);
    assert.doesNotMatch(r.out, /!! agents:/);
});
test('agents: --agents-mine outside a team project is refused and the run goes on', POSIX_ONLY, () =>
{
    const r = teamRun({ commit: false, args: ['--agents-mine', 'cursor'] });
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(count(r.out, "!! agents: variables.json is not the team's here - pass --agents"), 1);
    assert.doesNotMatch(r.out, /\(yours, /);
    assert.strictEqual(r.result.file, r.before.file);
});
test('agents: a git that answers 128 for ls-files is no team project on the read side', POSIX_ONLY, () =>
{
    const r = teamRun({ local: 'cursor', args: [], tools: { git: GIT_UNSURE_LATER }, lay: unsureNow });
    assert.strictEqual(r.code, 0, r.err);
    assert.match(r.out, /^agents: cursor \(saved\)$/m);
    assert.doesNotMatch(r.out, /\(yours, /);
    assert.strictEqual(r.result.file, r.before.file);
});
test('agents: --agents-mine where ls-files exits 128 and check-ignore exits 0 is refused - git could not say', POSIX_ONLY, () =>
{
    const r = teamRun({ scope: 'local', local: 'cursor', args: ['--agents-mine', 'claude'], tools: { git: GIT_UNSURE_LATER }, lay: unsureNow });
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(count(r.out, "!! agents: git could not say whether variables.json is the team's here - your own choice is not written"), 1);
    assert.strictEqual(r.result.local, r.before.local);
    assert.match(r.result.local, /"ALFRED_CODE_AGENTS": "cursor"/);
    assert.match(r.result.managed, /settings\.local\.json:/);
    assert.doesNotMatch(r.result.managed, /settings\.local\.json:ALFRED_CODE_AGENTS=/);
    assert.strictEqual(r.result.file, r.before.file);
});
const HINT_MINE = 'fix that line or pass --agents-mine claude|cursor|claude,cursor';
const HINT_TEAM = 'fix that line or pass --agents claude|cursor|claude,cursor';
test('agents: a malformed settings.local.json value in a team project names --agents-mine', POSIX_ONLY, () =>
{
    const r = teamRun({ scope: 'local', local: 'Cursor', args: [] });
    assert.strictEqual(r.code, 1);
    assert.ok(r.err.trim().endsWith(`(in .claude/settings.local.json); ${HINT_MINE}`), r.err);
    const mine = teamRun({ scope: 'local', local: 'Cursor', args: ['--agents-mine', 'cursor'] });
    assert.strictEqual(mine.code, 0, mine.err);
    assert.doesNotMatch(mine.err, /ALFRED_CODE_AGENTS is/);
});
test('agents: a malformed team-file value at local scope ends fix that line with the team; outside a team project the hint names --agents', POSIX_ONLY, () =>
{
    const bad = teamRun({ scope: 'local', lay: (repo) => { plantHeld(repo, 'vscode'); gitIn(repo, 'commit', '-qam', 'bad'); }, args: [] });
    assert.strictEqual(bad.code, 1);
    assert.ok(bad.err.trim().endsWith('(in .alfred/variables.json); fix that line with the team'), bad.err);
    const project = teamRun({ lay: (repo) => plantHeld(repo, 'vscode'), args: [] });
    assert.ok(project.err.trim().endsWith(`(in .alfred/variables.json); ${HINT_TEAM}`), project.err);
    const alone = teamRun({ commit: false, local: 'Cursor', args: [] });
    assert.strictEqual(alone.code, 1);
    assert.ok(alone.err.trim().endsWith(`(in .claude/settings.local.json); ${HINT_TEAM}`), alone.err);
});
// A variables file that is there but cannot give its values: the run says so once, serves both and changes nothing.
const HELD_AT = (repo: string): string => path.join(repo, '.alfred', 'variables.json');
const BROKEN: [string, RegExp, (repo: string) => void][] = [
    ['unparseable', /not valid JSON, line \d+, column \d+/, (repo) => fs.writeFileSync(HELD_AT(repo), '{ "Agents": "claude", }\n')],
    ['unreadable', /EACCES/, (repo) => fs.chmodSync(HELD_AT(repo), 0o000)],
    ['a folder in its place', /not a file/, (repo) => { fs.rmSync(HELD_AT(repo)); fs.mkdirSync(HELD_AT(repo)); }],
];
const UNKNOWN = 'the saved choice is unknown, so this run serves both agents and removes nothing for either';
// The file's mode and bytes (a locked one is opened for the read and locked again), or what its folder holds.
const heldState = (repo: string): string =>
{
    const at = HELD_AT(repo);
    const stat = fs.statSync(at);
    if (stat.isDirectory()) return `folder:${fs.readdirSync(at).join(',')}`;
    fs.chmodSync(at, 0o644);
    const text = fs.readFileSync(at, 'utf8');
    fs.chmodSync(at, stat.mode & 0o777);
    return `${stat.mode & 0o777}:${text}`;
};
const root = process.getuid?.() === 0;
for (const [what, why, lay] of BROKEN)
    for (const scope of ['project', 'local'])
        for (const mine of [false, true])
            test(`agents: a team file ${what}, ${scope} scope${mine ? ', with --agents-mine' : ''}`, { skip: POSIX_ONLY.skip || (root && what === 'unreadable' && 'root reads it anyway') }, () =>
            {
                const found = { rules: '', shared: '', held: '' };
                const rulesAt = (repo: string): string => { try { return fs.readdirSync(path.join(repo, '.claude', 'rules')).sort().join(','); } catch { return ''; } };
                const r = teamRun({ scope, local: 'cursor', args: mine ? ['--agents-mine', 'claude'] : [], lay: (repo) =>
                {
                    lay(repo);
                    Object.assign(found, { rules: rulesAt(repo), shared: readOr(path.join(repo, '.claude', 'settings.json')), held: heldState(repo) });
                }, also: (repo) => ({ rules: rulesAt(repo), shared: readOr(path.join(repo, '.claude', 'settings.json')), held: heldState(repo) }) });
                assert.strictEqual(r.code, 0, r.err);
                const line = new RegExp(`^==> {3}!! agents: variables\\.json cannot be read \\(${why.source}\\) - ${UNKNOWN}$`, 'm');
                assert.match(r.out, line);
                assert.strictEqual(count(r.out, UNKNOWN), 1);
                assert.ok(r.out.indexOf(UNKNOWN) < r.out.indexOf('\nagents: claude,cursor (default - both)'), r.out);
                assert.doesNotMatch(r.out, /\(yours, /);
                assert.strictEqual(count(r.out, '!! agents: variables.json cannot be read - your own choice is not written'), mine ? 1 : 0);
                // At local scope the variables step seeds its other keys into settings.local.json over a file it cannot read, so the
                // agents value alone is held there.
                const agentsLineOf = (text: string): string[] => text.match(/"ALFRED_CODE_AGENTS": "[^"]*"/g) ?? [];
                if (scope === 'local') assert.deepStrictEqual(agentsLineOf(r.result.local), agentsLineOf(r.before.local));
                else assert.strictEqual(r.result.local, r.before.local);
                assert.deepStrictEqual(r.after, found);
            });
test('agents: a broken file git does not track removes nothing a developer value would have removed', POSIX_ONLY, () =>
{
    const rulesAt = (repo: string) => ({ rules: fs.readdirSync(path.join(repo, '.claude', 'rules')).sort().join(','), shared: '' });
    let found = '';
    const r = teamRun({ commit: false, local: 'cursor', args: [], lay: (repo) => { fs.writeFileSync(HELD_AT(repo), '{ oops\n'); found = rulesAt(repo).rules; }, also: rulesAt });
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(count(r.out, UNKNOWN), 1);
    assert.match(r.out, /^agents: claude,cursor \(default - both\)$/m);
    assert.notStrictEqual(found, '');
    assert.strictEqual(r.after!.rules, found);
});
test('agents: a readable team file says nothing of it, and an --agents that holds is the run\'s choice over a broken one', POSIX_ONLY, () =>
{
    const fine = teamRun({ args: ['--agents-mine', 'cursor'] });
    assert.doesNotMatch(fine.out, /cannot be read/);
    const flagged = teamRun({ lay: (repo) => fs.writeFileSync(HELD_AT(repo), '{ oops\n'), args: ['--agents', 'cursor'] });
    assert.strictEqual(flagged.code, 0, flagged.err);
    assert.doesNotMatch(flagged.out, /removes nothing for either/);
    assert.match(flagged.out, /^agents: cursor \(--agents\)$/m);
});
// Cursor's rule files, by name ('' for none).
const cursorFiles = (repo: string): string => { try { return fs.readdirSync(path.join(repo, '.cursor', 'rules')).sort().join(','); } catch { return ''; } };
const cursorAlso = (repo: string): Extra => ({ rules: cursorFiles(repo), shared: '' });
for (const [what, , lay] of BROKEN)
    for (const commit of [true, false])
        test(`agents: a team file ${what} with Cursor files and an own claude, ${commit ? 'tracked' : 'untracked'} - none removed or added`, { skip: POSIX_ONLY.skip || (root && what === 'unreadable' && 'root reads it anyway') }, () =>
        {
            let found = '';
            const r = teamRun({ team: 'claude,cursor', commit, local: 'claude', args: [], lay: (repo) => { lay(repo); found = cursorFiles(repo); }, also: cursorAlso });
            assert.strictEqual(r.code, 0, r.err);
            assert.notStrictEqual(found, '');
            assert.strictEqual(r.after!.rules, found);
        });

// A team value that is malformed stays the run's to refuse, whatever the developer's own value says.
const badTeam = (repo: string): void => { plantHeld(repo, 'vscode'); gitIn(repo, 'commit', '-qam', 'bad'); };
for (const scope of ['project', 'user', 'local'])
    test(`agents: a malformed team value hidden by a valid developer value is refused, ${scope} scope`, POSIX_ONLY, () =>
    {
        const hint = scope === 'local' ? 'fix that line with the team' : HINT_TEAM;
        for (const args of [[], ['--agents-mine', 'cursor'], ['--agents-mine', 'team']])
        {
            const r = teamRun({ scope, local: 'claude', args, lay: badTeam, also: cursorAlso });
            assert.strictEqual(r.code, 1, `${args.join(' ')}: ${r.out}`);
            assert.ok(r.err.trim().endsWith(`ALFRED_CODE_AGENTS is 'vscode' - it takes claude, cursor or claude,cursor (in .alfred/variables.json); ${hint}`), r.err);
            assert.strictEqual(r.after!.rules, '');
            assert.strictEqual(r.result.file, r.before.file);
            assert.strictEqual(r.result.local, r.before.local);
        }
        const flagged = teamRun({ scope, local: 'claude', args: ['--agents', 'claude'], lay: badTeam });
        assert.strictEqual(flagged.code, scope === 'local' ? 1 : 0, flagged.err);
    });
test('agents: an update with no --scope takes the stamp\'s local scope for the refusal', POSIX_ONLY, () =>
{
    const r = run(['install', 'update'], { failOk: true, args: [['--scope', 'local', '--agents', 'claude'], (repo: string) =>
    {
        gitIn(repo, 'add', '-f', '.alfred/variables.json');
        badTeam(repo);
        return ['--installed-only', '--agents', 'claude'];
    }] });
    assert.strictEqual(r.code, 1);
    assert.ok(r.err.trim().endsWith('(in .alfred/variables.json); fix that line with the team'), r.err);
});
test('agents: --print-plan names a malformed team value hidden by a developer value', POSIX_ONLY, () =>
{
    const r = teamRun({ local: 'claude', args: ['--print-plan'], lay: badTeam });
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(count(r.out, "!! ALFRED_CODE_AGENTS is 'vscode' - it takes claude, cursor or claude,cursor (in .alfred/variables.json) - read as claude,cursor"), 1);
});

// --agents-mine lifts a malformed own value only where the choice will be written.
const NOT_IGNORED = '!! agents: git does not ignore .claude/settings.local.json here - your own choice is not written; add it to .gitignore';
const errLines = (err: string): string[] => err.trim().split('\n');
test('agents: --agents-mine lifts no malformed own value where D3 would refuse the write', POSIX_ONLY, () =>
{
    const unignored = teamRun({ local: 'Cursor', args: ['--agents-mine', 'cursor'], lay: (repo) => fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '') });
    assert.strictEqual(unignored.code, 1, unignored.out);
    assert.deepStrictEqual([errLines(unignored.err).length, errLines(unignored.err)[0]], [2, NOT_IGNORED]);
    assert.ok(errLines(unignored.err)[1]!.endsWith(HINT_MINE), unignored.err);
    assert.strictEqual(unignored.result.local, unignored.before.local);
    if (!root)
    {
        const locked = teamRun({ local: 'Cursor', args: ['--agents-mine', 'cursor'], lay: (repo) => fs.chmodSync(path.join(repo, ...LOCAL_FILE), 0o444) });
        assert.strictEqual(locked.code, 1, locked.out);
        assert.strictEqual(errLines(locked.err)[0], '!! agents: .claude/settings.local.json is not writable - your own choice is not written');
    }
    const alone = teamRun({ commit: false, local: 'Cursor', args: ['--agents-mine', 'cursor'] });
    assert.strictEqual(alone.code, 1, alone.out);
    assert.strictEqual(errLines(alone.err).length, 1);
    assert.ok(alone.err.trim().endsWith(HINT_TEAM), alone.err);
    const removal = teamRun({ local: 'Cursor', args: ['--agents-mine', 'team'] });
    assert.strictEqual(removal.code, 1, removal.out);
    assert.strictEqual(errLines(removal.err).length, 1);
    assert.ok(removal.err.trim().endsWith("delete the ALFRED_CODE_AGENTS line from .claude/settings.local.json by hand - the team's value then serves"), removal.err);
    const unread = teamRun({ local: 'Cursor', args: ['--agents-mine', 'cursor'], lay: (repo) => fs.writeFileSync(HELD_AT(repo), '{ oops\n') });
    assert.strictEqual(unread.code, 1, unread.out);
    assert.strictEqual(errLines(unread.err)[0], '!! agents: variables.json cannot be read - your own choice is not written');
});

// A team file with no agents key: the account file and the team's settings.json are reached.
const dropTeamKey = (repo: string): void =>
{
    const data = JSON.parse(fs.readFileSync(HELD_AT(repo), 'utf8')) as Record<string, unknown>;
    delete data.Agents;
    fs.writeFileSync(HELD_AT(repo), `${JSON.stringify(data, null, 2)}\n`);
};
const noTeamKey = (repo: string): void =>
{
    dropTeamKey(repo);
    gitIn(repo, 'commit', '-qam', 'no key');
};
const badIn = (file: string): void =>
{
    const data = JSON.parse(readOr(file) || '{}') as { env?: Record<string, string> };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ ...data, env: { ...data.env, ALFRED_CODE_AGENTS: 'Cursor' } }, null, 2)}\n`);
};
test('agents: a malformed account value in a team project is the developer\'s own - --agents-mine is named and lifts it', POSIX_ONLY, () =>
{
    const lay = (repo: string): void => { noTeamKey(repo); badIn(path.join(repo, '..', 'acct', 'settings.json')); };
    for (const scope of ['project', 'local'])
    {
        const plain = teamRun({ scope, args: [], lay });
        assert.strictEqual(plain.code, 1, scope);
        assert.ok(plain.err.trim().endsWith(`(in the account settings.json); ${HINT_MINE}`), plain.err);
        const mine = teamRun({ scope, args: ['--agents-mine', 'cursor'], lay });
        assert.strictEqual(mine.code, 0, mine.err);
        const removal = teamRun({ scope, args: ['--agents-mine', 'team'], lay });
        assert.strictEqual(removal.code, 1, scope);
        const flagged = teamRun({ scope, args: ['--agents', 'claude'], lay });
        assert.strictEqual(flagged.code, scope === 'local' ? 1 : 0, flagged.err);
    }
});
test('agents: a malformed value in the team\'s .claude/settings.json hints as the team\'s file does', POSIX_ONLY, () =>
{
    const lay = (repo: string): void => { noTeamKey(repo); badIn(path.join(repo, '.claude', 'settings.json')); };
    for (const [scope, hint] of [['project', HINT_TEAM], ['local', 'fix that line with the team']] as const)
        for (const args of [[], ['--agents-mine', 'cursor']])
        {
            const r = teamRun({ scope, args, lay });
            assert.strictEqual(r.code, 1, scope);
            assert.ok(r.err.trim().endsWith(`(in .claude/settings.json); ${hint}`), r.err);
        }
});

// A .claude/settings.json that does not parse may hold the team's value: what lies beneath it must not prune.
const brokenShared = (repo: string): void => fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), '{ oops\n');
const rulesAndCursor = (repo: string): string =>
    `${fs.readdirSync(path.join(repo, '.claude', 'rules')).sort().join(',')}|${cursorFiles(repo)}`;
const SHARED_UNREAD = `  !! agents: .claude/settings.json cannot be read (not valid JSON) - ${UNKNOWN}\n`;
for (const scope of ['project', 'user', 'local'])
    test(`agents: a .claude/settings.json that does not parse, with no key above it, is unknown - nothing removed, ${scope} scope`, POSIX_ONLY, () =>
    {
        for (const [commit, account] of [[true, 'claude'], [false, 'claude'], [false, 'cursor']] as const)
        {
            const what = `${commit ? 'tracked' : 'untracked'}, account ${account}`;
            let found = '';
            const r = teamRun({ team: 'claude,cursor', scope, commit, args: ['--agents-mine', 'claude'], lay: (repo) =>
            {
                if (commit) noTeamKey(repo);
                else dropTeamKey(repo);
                brokenShared(repo);
                fs.mkdirSync(path.join(repo, '..', 'acct'), { recursive: true });
                fs.writeFileSync(path.join(repo, '..', 'acct', 'settings.json'), `${JSON.stringify({ env: { ALFRED_CODE_AGENTS: account } })}\n`);
                found = rulesAndCursor(repo);
            }, also: (repo) => ({ rules: rulesAndCursor(repo), shared: '' }) });
            assert.strictEqual(r.code, 0, `${what}: ${r.err}`);
            assert.strictEqual(count(r.out, SHARED_UNREAD), 1, `${what}: ${r.out}`);
            assert.match(r.out, /^agents: claude,cursor \(default - both\)$/m, what);
            assert.strictEqual(count(r.out, '!! agents: .claude/settings.json cannot be read - your own choice is not written'), 1, what);
            assert.doesNotMatch(found, /^\||\|$/, what);
            assert.strictEqual(r.after!.rules, found, what);
        }
    });
test('agents: a broken .claude/settings.json under a team key variables.json holds says nothing of the choice', POSIX_ONLY, () =>
{
    const r = teamRun({ args: [], lay: brokenShared });
    assert.strictEqual(r.code, 0, r.err);
    assert.doesNotMatch(r.out, /agents: \.claude\/settings\.json cannot be read/);
    assert.match(r.out, /^agents: claude \(saved\)$/m);
});

test('agents: a --agents dropped over an unread file is named without the chain or --agents-mine, and leaves no mark', POSIX_ONLY, () =>
{
    for (const flag of ['cursor', 'claude,cursor'])
    {
        const r = teamRun({ scope: 'local', args: ['--agents', flag], lay: (repo) => fs.writeFileSync(HELD_AT(repo), '{ oops\n') });
        assert.strictEqual(r.code, 0, r.err);
        assert.strictEqual(count(r.out, `!! agents: --agents ${flag} dropped - variables.json cannot be read\n`), 1, r.out);
        assert.doesNotMatch(r.out, /--agents-mine|is tracked here and the chain/);
        assert.doesNotMatch(r.result.told, /\bagents-asked\b/);
    }
});
test('agents: a team Agents of the wrong type is unknown, named by its key', POSIX_ONLY, () =>
{
    let found = '';
    const r = teamRun({ team: 'claude,cursor', commit: false, local: 'claude', args: [], lay: (repo) =>
    {
        const data = JSON.parse(fs.readFileSync(HELD_AT(repo), 'utf8')) as Record<string, unknown>;
        fs.writeFileSync(HELD_AT(repo), JSON.stringify({ ...data, Agents: { private: 'zzz' } }));
        found = cursorFiles(repo);
    }, also: cursorAlso });
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(count(r.out, `!! agents: variables.json cannot be read (Agents holds a value that is not a string or a list of strings) - ${UNKNOWN}`), 1, r.out);
    assert.doesNotMatch(r.out, /zzz/);
    assert.notStrictEqual(found, '');
    assert.strictEqual(r.after!.rules, found);
});

test('agents: --agents does not lift a malformed settings.local.json value in a team project', POSIX_ONLY, () =>
{
    for (const scope of ['project', 'local'])
    {
        const r = teamRun({ scope, local: 'Cursor', args: ['--agents', 'claude'] });
        assert.strictEqual(r.code, 1, scope);
        assert.strictEqual(r.err.trim().split('\n').length, 1, r.err);
        assert.ok(r.err.trim().endsWith(HINT_MINE), r.err);
        assert.strictEqual(r.result.local, r.before.local);
        assert.strictEqual(r.result.file, r.before.file);
        const alone = teamRun({ scope, commit: false, local: 'Cursor', args: ['--agents', 'claude'] });
        assert.strictEqual(alone.code, 0, `${scope}: ${alone.err}`);
    }
});

// A broken account settings.json: it may hold the agents value or the workspace switch, so where nothing above it decides the
// choice is unknown. Each row: an install, the state it is left in, then a run over it with the rule files compared.
const ACCOUNT_UNKNOWN = new RegExp(`!! agents: the account settings\\.json cannot be read \\(not valid JSON\\) - ${UNKNOWN}`);
const bothRules = (repo: string): string => [path.join(repo, '.claude', 'rules'), path.join(repo, '.cursor', 'rules')]
    .map((dir) => { try { return fs.readdirSync(dir).sort().join(','); } catch { return ''; } }).join(' | ');
const account = (repo: string, text: string): void =>
{
    fs.mkdirSync(path.join(repo, '..', 'acct'), { recursive: true });
    fs.writeFileSync(path.join(repo, '..', 'acct', 'settings.json'), text);
};
const brokenAccount = (repo: string, env = '"ALFRED_CODE_AGENTS": "cursor"'): void => account(repo, `{ "env": { ${env} }, }\n`);
const dropAgentsKey = (repo: string): void =>
{
    const held = JSON.parse(fs.readFileSync(HELD_AT(repo), 'utf8')) as Record<string, unknown>;
    delete held.Agents;
    fs.writeFileSync(HELD_AT(repo), `${JSON.stringify(held, null, 2)}\n`);
};
// The parent folder as a stamped workspace root that serves Cursor, this project its child.
const joinCursorParent = (repo: string): void =>
{
    const parent = path.dirname(repo);
    fs.mkdirSync(path.join(parent, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(parent, '.claude', 'alfred-code.stamp'), 'sha: aaa111\nversion: 0.2.60\n');
    putWorkspace(parent, { children: [path.basename(repo)] });
    putWorkspace(repo, { parent: '..' });
    fs.writeFileSync(path.join(parent, '.alfred', 'variables.json'), '{ "Agents": ["cursor"] }\n');
};
const overAccount = (scope: string, team: string, before: ((repo: string) => void)[]) =>
{
    let rules = '';
    const steps = before.map((lay) => (repo: string): string[] => { lay(repo); rules = bothRules(repo); return ['--scope', scope, '--installed-only']; });
    const r = run(['install', ...before.map(() => 'update')], { failOk: true, inspect: (repo: string) => ({ ...seen(repo), rules: bothRules(repo) }), args: [['--scope', scope, '--agents', team], ...steps] });
    assert.strictEqual(r.codes.at(-1), 0, r.errs.at(-1));
    return { out: r.out, before: rules, after: (r.result as Seen & { rules: string }).rules };
};
test('account: a team key still decides over a broken account file, with no change', POSIX_ONLY, () =>
{
    const r = overAccount('project', 'claude', [brokenAccount]);
    assert.strictEqual(r.after, r.before);
    assert.doesNotMatch(r.out, /the account settings\.json cannot be read/);
    assert.match(r.out, /^agents: claude \(saved\)$/m);
});
for (const scope of ['project', 'local'])
    test(`account: no key and no parent, ${scope} scope - a broken account file is an unknown choice`, POSIX_ONLY, () =>
    {
        const r = overAccount(scope, 'claude', [(repo) => { dropAgentsKey(repo); brokenAccount(repo); }]);
        assert.match(r.out, ACCOUNT_UNKNOWN);
        assert.ok(r.after.startsWith(r.before.split(' | ')[0]!), `${r.before} -> ${r.after}`);
    });
test('account: no value in the project, account cursor, then broken - the Cursor files stay', POSIX_ONLY, () =>
{
    const r = overAccount('project', 'claude,cursor', [(repo) => { dropAgentsKey(repo); account(repo, '{ "env": { "ALFRED_CODE_AGENTS": "cursor" } }\n'); }, brokenAccount]);
    assert.match(r.out, ACCOUNT_UNKNOWN);
    assert.strictEqual(r.after.split(' | ')[1], r.before.split(' | ')[1]);
});
for (const [what, env] of [['a joined child of a cursor parent', undefined], ['a joined child whose broken account file holds the switch', '"ALFRED_CODE_WORKSPACE": "0"']] as const)
    test(`account: ${what} removes no rule file for the parent's value`, POSIX_ONLY, () =>
    {
        const r = overAccount('project', 'claude,cursor', [(repo) => { dropAgentsKey(repo); joinCursorParent(repo); brokenAccount(repo, env); }]);
        assert.match(r.out, ACCOUNT_UNKNOWN);
        assert.match(r.before, /alfred-security\.md.* \| .*alfred-security\.mdc/);
        assert.strictEqual(r.after, r.before);
    });
