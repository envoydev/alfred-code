// The writer of `<data root>/.variables` and its CLI (workspace roles and variables, D5 writer, D6 tracked-file rule, D7
// writer half): routing, the lock, the rename, the refusals and `show`'s sources. Each case reads the files it left.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import * as variablesModule from '../scripts/install/variables.mts';
import { parse } from '../scripts/variables-command.mts';
import { putWorkspace } from './workspace-fixture.mts';
import { heldValues, heldFile } from './variables-fixture.mts';
import { seedRun, POSIX_ONLY } from '../scripts/seed-sandbox.mts';
import { VARIABLE_JSON_NAMES, LIST_KEYS, jsonNameOf } from '../stack/hooks/layout-variables.mts';

type Env = Record<string, string | undefined>;
interface SetOptions
{
    scope?: string;
    env?: Env;
    log?: (line: string) => void;
    team?: boolean;
    teamKeys?: string[];
}
interface SetResult
{
    written: string[];
    toLocal: string[];
    toSettings: string[];
    refused: string[];
}
interface WriteOptions
{
    now?: () => number;
    sleep?: (ms: number) => unknown;
    retryMs?: number;
    staleMs?: number;
    refuseTracked?: boolean;
    rename?: (from: string, to: string) => void;
}
interface WriteResult
{
    changed: boolean;
    why?: string;
    file?: string;
}
interface VariableRow
{
    key: string;
    value: string;
    source: string;
}
interface VariablesApi
{
    set: (projectRoot: string, pairs: (string | string[])[], options: SetOptions) => SetResult;
    write: (file: string, updates: Record<string, string>, options?: WriteOptions) => WriteResult;
    ignoreVerdict: (projectRoot: string, dataRoot: string, rel?: string | null) => { ignored: boolean };
    fileOf: (projectRoot: string, options: { env: Env }) => string;
    heldNameByGit: (dataDir: string, name: string) => string | null;
    read: (file: string) => { values: Record<string, string> };
    show: (projectRoot: string, options: { env: Env }) => VariableRow[];
    ignoredLine: (dataRoot: string, verdict: { ignored: boolean, source?: string, line?: number }, name?: string) => string;
}
const variables = variablesModule as unknown as VariablesApi;

const CLI = path.join(import.meta.dirname, '..', 'scripts', 'variables.js');
const MOD = path.join(import.meta.dirname, '..', 'scripts', 'install', 'variables.mts');
// Built at run time: a literal of this shape in a tracked file is the staged scan's credential.
const TOKEN = `ghp_${'Q7'.repeat(14)}`;

function sandbox(t: TestContext)
{
    // .native: Windows CI's temp is an 8.3 name (RUNNER~1); a worktree's main checkout is read back long.
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ac-vars-')));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const env = { CLAUDE_CONFIG_DIR: path.join(dir, 'acct') };
    fs.mkdirSync(env.CLAUDE_CONFIG_DIR);
    return { dir, env };
}
function project(dir: string, rel = 'p', { stamp = true }: { stamp?: boolean } = {}): string
{
    const root = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    if (stamp) fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'sha: x\nscope: project\n');
    return root;
}
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const dataOf = (root: string, data = '.alfred'): string => path.join(root, ...data.split('/'));
const varsOf = (root: string, data = '.alfred'): string => path.join(root, ...data.split('/'), '.variables');
const jsonOf = (root: string, data = '.alfred'): string => path.join(root, ...data.split('/'), 'variables.json');
const localOf = (root: string): string => path.join(root, '.claude', 'settings.local.json');
const cli = (args: string[], env?: Env) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } });
const logger = () => { const lines: string[] = []; const log = (l: unknown) => lines.push(String(l)); log.lines = lines; return log; };
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' });

test('set writes a catalog key into variables.json and reports it', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    const log = logger();
    const got = variables.set(root, ['ALFRED_CODE_SCORING_LEVEL=80'], { env, log });
    assert.deepStrictEqual(got, { written: ['ALFRED_CODE_SCORING_LEVEL'], toLocal: [], toSettings: [], refused: [] });
    assert.deepStrictEqual(heldValues(dataOf(root)), { ALFRED_CODE_SCORING_LEVEL: '80' });
    assert.ok(log.lines.some((l) => l.includes('ALFRED_CODE_SCORING_LEVEL') && l.includes('.alfred/variables.json')), log.lines.join('\n'));
    assert.strictEqual(read(varsOf(root)), null, 'no .variables is made');
});

test('set writes a catalog key into an unconverted .variables and reports it', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(varsOf(root), '');
    const log = logger();
    variables.set(root, ['ALFRED_CODE_SCORING_LEVEL=80'], { env, log });
    assert.strictEqual(read(varsOf(root)), 'ALFRED_CODE_SCORING_LEVEL=80\n');
    assert.ok(log.lines.some((l) => l.includes('ALFRED_CODE_SCORING_LEVEL') && l.includes('.alfred/.variables')), log.lines.join('\n'));
    assert.strictEqual(read(jsonOf(root)), null, 'no variables.json beside it');
});

test('set names variables.json where the project holds it: the override line and the ignored line', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(localOf(root), `${JSON.stringify({ env: { ALFRED_CODE_HISTORY: '3' } }, null, 2)}\n`);
    put(path.join(root, '.alfred', 'variables.json'), '{ "History": "5" }\n');
    const log = logger();
    variables.set(root, ['ALFRED_CODE_HISTORY=9'], { env, log });
    assert.ok(log.lines.includes('variables: ALFRED_CODE_HISTORY set in .claude/settings.local.json (it overrides variables.json here)'), log.lines.join('\n'));
    const removed = logger();
    variables.set(root, ['ALFRED_CODE_HISTORY='], { env, log: removed });
    assert.ok(removed.lines.includes('variables: ALFRED_CODE_HISTORY removed from .claude/settings.local.json - variables.json answers for it here'), removed.lines.join('\n'));
    // An ignored data root: the line names the held file, and the re-include it asks for.
    git(root, 'init', '-q');
    put(path.join(root, '.gitignore'), '.alfred/*\n');
    const ignored = logger();
    variables.set(root, ['ALFRED_CODE_MEMORY=on'], { env, scope: 'project', log: ignored });
    assert.ok(ignored.lines.some((l) => l.startsWith('!! variables: .alfred/variables.json is ignored by .gitignore:1') && l.endsWith('re-include !/.alfred/variables.json, then update')), ignored.lines.join('\n'));
});

test('set names .variables where only that stands', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(localOf(root), `${JSON.stringify({ env: { ALFRED_CODE_HISTORY: '3' } }, null, 2)}\n`);
    put(varsOf(root), 'ALFRED_CODE_HISTORY=5\n');
    const log = logger();
    variables.set(root, ['ALFRED_CODE_HISTORY=9'], { env, log });
    assert.ok(log.lines.includes('variables: ALFRED_CODE_HISTORY set in .claude/settings.local.json (it overrides .variables here)'), log.lines.join('\n'));
});

test('ignoredLine names the file it is given and variables.json where it is given none', () =>
{
    const verdict = { ignored: true, source: '.gitignore', line: 2 };
    assert.strictEqual(variables.ignoredLine('.alfred', verdict, 'variables.json'),
        '!! variables: .alfred/variables.json is ignored by .gitignore:2 - the keys are kept in settings.local.json; ignore /.alfred/* and re-include !/.alfred/variables.json, then update');
    assert.strictEqual(variables.ignoredLine('.alfred', verdict, '.variables'),
        '!! variables: .alfred/.variables is ignored by .gitignore:2 - the keys are kept in settings.local.json; ignore /.alfred/* and re-include !/.alfred/.variables, then update');
    assert.match(variables.ignoredLine('.alfred', verdict), /^!! variables: \.alfred\/variables\.json is ignored by .*re-include !\/\.alfred\/variables\.json, then update$/);
});

test('set routes a key settings.local.json holds to that file and prints the variables: ... overrides line', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(localOf(root), `${JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, env: { ALFRED_CODE_HISTORY: '3' } }, null, 2)}\n`);
    put(varsOf(root), '# mine\nALFRED_CODE_HISTORY=5\n');
    const before = read(varsOf(root));
    const log = logger();
    const got = variables.set(root, ['ALFRED_CODE_HISTORY=9'], { env, log });
    assert.deepStrictEqual(got, { written: [], toLocal: ['ALFRED_CODE_HISTORY'], toSettings: [], refused: [] });
    const local = JSON.parse(read(localOf(root)) ?? '');
    assert.strictEqual(local.env.ALFRED_CODE_HISTORY, '9');
    assert.deepStrictEqual(local.permissions, { allow: ['Bash(ls)'] }, 'the rest of the file is kept');
    assert.strictEqual(read(varsOf(root)), before, '.variables is left as it was (AC10)');
    assert.ok(log.lines.includes('variables: ALFRED_CODE_HISTORY set in .claude/settings.local.json (it overrides .variables here)'), log.lines.join('\n'));
});

// T12c, C7: a seed of the TEAM's value (stamp-docs-root's --seed-versioning at project scope) writes the shared file even
// where a developer's settings.local.json holds the key - their file is theirs and stays as it was.
test('set with team: true writes .variables where settings.local.json holds the key, and leaves that file byte-identical', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(localOf(root), `${JSON.stringify({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' } }, null, 2)}\n`);
    const before = read(localOf(root));
    const got = variables.set(root, ['ALFRED_CODE_DOCS_VERSIONING=git'], { env, log: logger(), team: true });
    assert.deepStrictEqual(got, { written: ['ALFRED_CODE_DOCS_VERSIONING'], toLocal: [], toSettings: [], refused: [] });
    assert.deepStrictEqual(heldValues(dataOf(root)), { ALFRED_CODE_DOCS_VERSIONING: 'git' });
    assert.strictEqual(read(localOf(root)), before);
});

test('a local-scope set on a git-tracked .variables writes nothing and prints the tracked line (AC16)', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(varsOf(root), 'ALFRED_CODE_HISTORY=5\n');
    git(root, 'init', '-q');
    git(root, 'add', '-f', '.alfred/.variables');
    git(root, 'commit', '-qm', 'team values');
    const log = logger();
    const got = variables.set(root, ['ALFRED_CODE_HISTORY=9'], { env, scope: 'local', log });
    assert.deepStrictEqual(got, { written: [], toLocal: [], toSettings: [], refused: ['ALFRED_CODE_HISTORY'] });
    assert.strictEqual(read(varsOf(root)), 'ALFRED_CODE_HISTORY=5\n', 'byte-identical');
    assert.ok(log.lines.includes('!! variables: ALFRED_CODE_HISTORY - .variables is tracked here; change it with the team'), log.lines.join('\n'));
    // The same set at project scope writes: the team's file is the place.
    assert.deepStrictEqual(variables.set(root, ['ALFRED_CODE_HISTORY=9'], { env, scope: 'project', log: () => {} }).written, ['ALFRED_CODE_HISTORY']);
});

test('a local-scope set over a git-tracked variables.json with no .variables refuses, names variables.json and writes nothing', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(jsonOf(root), '{\n  "History": "5"\n}\n');
    git(root, 'init', '-q');
    git(root, 'add', '-f', '.alfred/variables.json');
    git(root, 'commit', '-qm', 'team values');
    const log = logger();
    const got = variables.set(root, ['ALFRED_CODE_HISTORY=9'], { env, scope: 'local', log });
    assert.deepStrictEqual(got, { written: [], toLocal: [], toSettings: [], refused: ['ALFRED_CODE_HISTORY'] });
    assert.strictEqual(read(jsonOf(root)), '{\n  "History": "5"\n}\n', 'byte-identical');
    assert.strictEqual(read(varsOf(root)), null, 'no .variables made');
    assert.ok(log.lines.includes('!! variables: ALFRED_CODE_HISTORY - variables.json is tracked here; change it with the team'), log.lines.join('\n'));
    // Project scope writes: the team's file is the place.
    assert.deepStrictEqual(variables.set(root, ['ALFRED_CODE_HISTORY=9'], { env, scope: 'project', log: () => {} }).written, ['ALFRED_CODE_HISTORY']);
});

test('set: the agents key refused at local scope with a tracked file names --mine', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(jsonOf(root), '{\n  "Agents": ["claude"]\n}\n');
    git(root, 'init', '-q');
    commitTracked(root, '.alfred/variables.json');
    const log = logger();
    const got = variables.set(root, ['ALFRED_CODE_AGENTS=cursor'], { env, scope: 'local', log });
    assert.deepStrictEqual(got.refused, ['ALFRED_CODE_AGENTS']);
    assert.strictEqual(read(jsonOf(root)), '{\n  "Agents": ["claude"]\n}\n', 'byte-identical');
    assert.ok(log.lines.includes('!! variables: ALFRED_CODE_AGENTS - variables.json is tracked here; change it with the team - to choose for yourself alone, add --mine'), log.lines.join('\n'));
});

test('a local-scope set over a tracked variables.json deleted from the working tree refuses and does not re-create it', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(jsonOf(root), '{\n  "History": "5"\n}\n');
    git(root, 'init', '-q');
    git(root, 'add', '-f', '.alfred/variables.json');
    git(root, 'commit', '-qm', 'team values');
    fs.rmSync(jsonOf(root));
    const log = logger();
    const got = variables.set(root, ['ALFRED_CODE_HISTORY=9'], { env, scope: 'local', log });
    assert.deepStrictEqual(got, { written: [], toLocal: [], toSettings: [], refused: ['ALFRED_CODE_HISTORY'] });
    assert.strictEqual(read(jsonOf(root)), null, 'not re-created');
    assert.strictEqual(read(varsOf(root)), null, 'no .variables made either');
});

test('the settings-key refusal names the file the values are in', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    const say = (): string => { const log = logger(); variables.set(root, ['ALFRED_CODE_HOOKS_OFF=x'], { env, log }); return log.lines.join('\n'); };
    assert.match(say(), /ALFRED_CODE_HOOKS_OFF lives in \.claude\/settings\.local\.json - not written to variables\.json$/, 'no file yet: the name a write would make');
    put(jsonOf(root), '{}\n');
    assert.match(say(), /ALFRED_CODE_HOOKS_OFF lives in \.claude\/settings\.local\.json - not written to variables\.json$/);
    const old = project(dir, 'old');
    put(varsOf(old), '');
    const log = logger();
    variables.set(old, ['ALFRED_CODE_HOOKS_OFF=x'], { env, log });
    assert.match(log.lines.join('\n'), /ALFRED_CODE_HOOKS_OFF lives in \.claude\/settings\.local\.json - not written to \.variables$/, 'an unconverted file is named as it is');
});

test('show prints the HOOKS_OFF line, the not-read line and the credential line for a hand-edited .variables, never a value (AC17)', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(varsOf(root), `ALFRED_CODE_HISTORY=4\nALFRED_CODE_HOOKS_OFF=guard-secret-value\nALFRED_CODE_CONFIG_PROTECT=0\nALFRED_CODE_X_TOKEN=${TOKEN}\n`);
    const run = cli(['show', '--root', root], env);
    assert.strictEqual(run.status, 0, run.stderr);
    const out = run.stdout + run.stderr;
    assert.match(out, /^!! variables: ALFRED_CODE_HOOKS_OFF in \.variables is not read - it lives in \.claude\/settings\.local\.json$/m);
    assert.match(out, /^!! variables: ALFRED_CODE_CONFIG_PROTECT in \.variables is not read - only the stack's variables are; a guard switch stays in \.claude\/settings\.json$/m);
    assert.match(out, /^!! variables: ALFRED_CODE_X_TOKEN in \.variables looks like a credential - keep it in \.alfred\/\.secrets$/m);
    assert.strictEqual((out.match(/ALFRED_CODE_X_TOKEN/g) || []).length, 1, 'one line for the key: the credential line, not the not-read line too');
    assert.ok(!out.includes(TOKEN) && !out.includes('guard-secret-value'), 'no value printed');
});

test('set ALFRED_CODE_HOOKS_OFF=x exits 1 naming settings.local.json', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    const run = cli(['set', '--root', root, 'ALFRED_CODE_HOOKS_OFF=guard-secret-value'], env);
    assert.strictEqual(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout + run.stderr, /ALFRED_CODE_HOOKS_OFF.*\.claude\/settings\.local\.json/);
    assert.strictEqual(fs.existsSync(heldFile(dataOf(root))), false, 'no file written');
    // The data root and a key outside the catalog are refused the same way, each named.
    const other = variables.set(root, ['ALFRED_CODE_DATA_PATH=x', 'ALFRED_CODE_PUSH_GATE=0', 'ALFRED_CODE_HISTORY=4'], { env, log: () => {} });
    assert.deepStrictEqual(other, { written: ['ALFRED_CODE_HISTORY'], toLocal: [], toSettings: [], refused: ['ALFRED_CODE_DATA_PATH', 'ALFRED_CODE_PUSH_GATE'] });
    assert.deepStrictEqual(heldValues(dataOf(root)), { ALFRED_CODE_HISTORY: '4' });
});

test('set refuses a mode key: exit 1, the command named, nothing written - another pair in the call included', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(varsOf(root), 'ALFRED_CODE_HISTORY=5\n');
    put(localOf(root), '{ "env": { "MY_KEY": "a" } }\n');
    const commands = { ALFRED_CODE_AUTO_RUN: 'auto-run on\\|off', ALFRED_CODE_AUTO_COMPACT: 'auto-compact on\\|off',
        ALFRED_CODE_SCORING: 'scoring on\\|off', ALFRED_CODE_SCORING_LEVEL: 'scoring on\\|off <level>',
        ALFRED_CODE_SCORING_ROUNDS: 'scoring on\\|off <level> <rounds>', ALFRED_CODE_SCORING_END: 'scoring on\\|off <level> level \\[stall\\]',
        ALFRED_CODE_SCORING_STALL: 'scoring on\\|off <level> level <stall>', ALFRED_CODE_GUARD_LEVEL: 'guard-level high\\|medium\\|low' };
    for (const [key, words] of Object.entries(commands))
    {
        const run = cli(['set', '--root', root, 'ALFRED_CODE_HISTORY=4', `${key}=1`], env);
        assert.strictEqual(run.status, 1, run.stdout + run.stderr);
        assert.match(run.stdout + run.stderr, new RegExp(`${key} is a mode - type /alfred-code:mode:${words}`));
        assert.strictEqual(read(varsOf(root)), 'ALFRED_CODE_HISTORY=5\n', key);
        assert.strictEqual(read(localOf(root)), '{ "env": { "MY_KEY": "a" } }\n', key);
    }
});

test('set ALFRED_CODE_AGENTS takes the canonical values only: a malformed one exits 1 with the reader\'s words, nothing written', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(varsOf(root), 'ALFRED_CODE_HISTORY=5\n');
    for (const bad of ['claude, cursor', 'vscode', 'Cursor', 'cursor,claude'])
    {
        const run = cli(['set', '--root', root, 'ALFRED_CODE_HISTORY=4', `ALFRED_CODE_AGENTS=${bad}`], env);
        assert.strictEqual(run.status, 1, `${bad}: ${run.stdout}${run.stderr}`);
        assert.match(run.stdout + run.stderr, /ALFRED_CODE_AGENTS is '.*' - it takes claude, cursor or claude,cursor/, bad);
        assert.strictEqual(read(varsOf(root)), 'ALFRED_CODE_HISTORY=5\n', `${bad}: nothing written, the other pair included`);
    }
    // A value with other characters shows by its length, the same form as the installer's flag.
    const odd = cli(['set', '--root', root, 'ALFRED_CODE_AGENTS=abc123'], env);
    assert.strictEqual(odd.status, 1);
    assert.match(odd.stdout + odd.stderr, /ALFRED_CODE_AGENTS is \(6 chars\) - it takes claude, cursor or claude,cursor/);
    assert.ok(!(odd.stdout + odd.stderr).includes('abc123'), 'the value is not echoed');
    for (const good of ['claude', 'cursor', 'claude,cursor'])
    {
        const run = cli(['set', '--root', root, `ALFRED_CODE_AGENTS=${good}`], env);
        assert.strictEqual(run.status, 0, `${good}: ${run.stdout}${run.stderr}`);
        assert.strictEqual(heldValues(dataOf(root)).ALFRED_CODE_AGENTS, good);
    }
    assert.strictEqual(cli(['set', '--root', root, 'ALFRED_CODE_AGENTS='], env).status, 0, 'an empty value removes the key');
});

// --mine (one developer's own agents value) and the team write beside it. HOME is the throwaway folder, so no global git
// excludes file of this machine answers for settings.local.json.
const TEAM_FILE = '{\n  "Agents": [\n    "claude"\n  ]\n}\n';
const LOCAL_REL = '.claude/settings.local.json';
function teamProject(t: TestContext, { tracked = true, ignored = true, held = TEAM_FILE, local }: { tracked?: boolean; ignored?: boolean; held?: string; local?: string | Record<string, string> } = {})
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(jsonOf(root), held);
    git(root, 'init', '-q');
    if (tracked) commitTracked(root, '.alfred/variables.json');
    put(path.join(root, '.git', 'info', 'exclude'), ignored ? `${LOCAL_REL}\n` : '');
    if (local !== undefined) put(localOf(root), typeof local === 'string' ? local : `${JSON.stringify({ env: local }, null, 2)}\n`);
    const run = (words: string[], more: Env = {}) =>
        cli(['set', '--root', root, ...words], { ...env, HOME: dir, ...more });
    const bytes = () => ({ held: read(jsonOf(root)), local: read(localOf(root)) });
    return { dir, root, env, run, bytes };
}
const localEnv = (root: string): Record<string, string> => (JSON.parse(read(localOf(root)) ?? '{}') as { env?: Record<string, string> }).env ?? {};
const GIT_REAL = process.platform === 'win32' ? '' : execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
// A git on PATH that fails the one call `match` names and passes every other through.
function brokenGit(dir: string, match: string): Env
{
    const bin = path.join(dir, `bin${fs.readdirSync(dir).length}`);
    put(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in ${match}) exit 128;; esac\nexec ${GIT_REAL} "$@"\n`);
    fs.chmodSync(path.join(bin, 'git'), 0o755);
    return { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` };
}
const MINE_SET = 'variables: ALFRED_CODE_AGENTS set in .claude/settings.local.json (it overrides variables.json here)';

test('set --mine writes ALFRED_CODE_AGENTS into settings.local.json in a team project, variables.json unchanged', (t) =>
{
    const p = teamProject(t);
    const first = p.run(['ALFRED_CODE_AGENTS=cursor', '--mine']);
    assert.strictEqual(first.status, 0, first.stdout + first.stderr);
    assert.ok(first.stdout.includes(MINE_SET), first.stdout);
    assert.strictEqual(localEnv(p.root).ALFRED_CODE_AGENTS, 'cursor');
    assert.strictEqual(read(jsonOf(p.root)), TEAM_FILE);
    const before = p.bytes();
    const again = p.run(['ALFRED_CODE_AGENTS=cursor', '--mine']);
    assert.strictEqual(again.status, 0, again.stdout + again.stderr);
    assert.deepStrictEqual(p.bytes(), before);
});

test('set --mine keeps the rest of settings.local.json, and serves a local-scope run', (t) =>
{
    const p = teamProject(t, { local: '{\n  "permissions": { "allow": ["Bash(ls)"] },\n  "env": { "MY_KEY": "a", "ALFRED_CODE_AGENTS": "Cursor" }\n}\n' });
    const run = p.run(['--scope', 'local', 'ALFRED_CODE_AGENTS=claude,cursor', '--mine']);
    assert.strictEqual(run.status, 0, run.stdout + run.stderr);
    assert.deepStrictEqual(JSON.parse(read(localOf(p.root)) ?? ''), { permissions: { allow: ['Bash(ls)'] }, env: { MY_KEY: 'a', ALFRED_CODE_AGENTS: 'claude,cursor' } });
    assert.strictEqual(read(jsonOf(p.root)), TEAM_FILE);
});

test('set --mine refuses outside a team project with the D3.1 line', (t) =>
{
    const p = teamProject(t, { tracked: false, local: { MY_KEY: 'a' } });
    const before = p.bytes();
    const run = p.run(['ALFRED_CODE_AGENTS=cursor', '--mine']);
    assert.strictEqual(run.status, 1, run.stdout + run.stderr);
    assert.ok((run.stdout + run.stderr).includes("!! agents: variables.json is not the team's here - pass --agents"), run.stdout + run.stderr);
    assert.deepStrictEqual(p.bytes(), before);
});

const MINE_REFUSED: { what: string; line: string; lay?: Parameters<typeof teamProject>[1]; git?: string; words?: string[]; broken?: 'project' }[] = [
    { what: 'a git that cannot say whose the file is', line: "!! agents: git could not say whether variables.json is the team's here - your own choice is not written", git: '*ls-files*' },
    { what: 'a git that cannot say whether it is tracked', line: '!! agents: git could not say whether .claude/settings.local.json is tracked - your own choice is not written', git: '*ls-files*icase*' },
    { what: 'no ignore rule', line: '!! agents: git does not ignore .claude/settings.local.json here - your own choice is not written; add it to .gitignore', lay: { ignored: false } },
    { what: 'a git that cannot say whether it is ignored', line: '!! agents: git could not say whether .claude/settings.local.json is ignored - your own choice is not written', git: '*check-ignore*settings.local.json*' },
    { what: 'a settings.local.json that is not JSON', line: '!! agents: .claude/settings.local.json is not valid JSON - your own choice is not written', lay: { local: '{' } },
    { what: 'a team file that cannot be read', line: '!! agents: variables.json cannot be read - your own choice is not written', lay: { held: '{' } },
    // With no team key, a settings.json that does not parse may hold the value: the installer refuses there, and so does this verb.
    { what: 'a broken .claude/settings.json over no team key', line: '!! agents: .claude/settings.json cannot be read - your own choice is not written', lay: { held: '{}\n' }, broken: 'project' },
    { what: 'a value that is none of the three', line: "ALFRED_CODE_AGENTS is 'Cursor' - it takes claude, cursor or claude,cursor", words: ['ALFRED_CODE_AGENTS=Cursor', '--mine'] },
    { what: 'another key beside it', line: '!! variables: ALFRED_CODE_MEMORY - --mine takes ALFRED_CODE_AGENTS alone - not written', words: ['ALFRED_CODE_AGENTS=cursor', 'ALFRED_CODE_MEMORY=docs', '--mine'] },
    { what: 'docs versioning alone', line: '!! variables: ALFRED_CODE_DOCS_VERSIONING - --mine takes ALFRED_CODE_AGENTS alone - not written', words: ['ALFRED_CODE_DOCS_VERSIONING=git', '--mine'] },
];
for (const c of MINE_REFUSED)
    test(`set --mine with ${c.what} exits 1 and writes nothing`, c.git ? POSIX_ONLY : {}, (t) =>
    {
        const p = teamProject(t, { local: { MY_KEY: 'a' }, ...c.lay });
        if (c.broken) put(path.join(p.root, '.claude', 'settings.json'), '{');
        const before = p.bytes();
        for (const words of [c.words ?? ['ALFRED_CODE_AGENTS=cursor', '--mine'], ...(c.words ? [] : [['ALFRED_CODE_AGENTS=', '--mine']])])
        {
            const run = p.run(words, c.git ? brokenGit(p.dir, c.git) : {});
            assert.strictEqual(run.status, 1, run.stdout + run.stderr);
            assert.ok((run.stdout + run.stderr).includes(c.line), run.stdout + run.stderr);
            assert.deepStrictEqual(p.bytes(), before);
        }
    });

// The value written and removed stands in settings.local.json, which outranks the account file: a broken one is said only.
test('set --mine writes and removes over a broken account settings.json, and says it cannot be read', (t) =>
{
    const p = teamProject(t, { held: '{}\n', local: { MY_KEY: 'a' } });
    put(path.join(p.env.CLAUDE_CONFIG_DIR ?? path.join(p.dir, '.claude'), 'settings.json'), '{');
    for (const [word, held] of [['ALFRED_CODE_AGENTS=cursor', 'cursor'], ['ALFRED_CODE_AGENTS=', undefined]] as const)
    {
        const run = p.run([word, '--mine']);
        assert.strictEqual(run.status, 0, run.stdout + run.stderr);
        assert.match(run.stdout, /!! agents: the account settings\.json cannot be read \(not valid JSON\)/);
        assert.strictEqual(localEnv(p.root).ALFRED_CODE_AGENTS, held);
    }
});

// Every file of the project but git's own, a link by its target, and what git says of the tree.
function treeOf(root: string): { files: Record<string, string>; status: string }
{
    const files: Record<string, string> = {};
    const walk = (dir: string): void =>
    {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true }))
        {
            const at = path.join(dir, entry.name);
            const rel = path.relative(root, at).split(path.sep).join('/');
            if (entry.isSymbolicLink()) files[rel] = `-> ${fs.readlinkSync(at)}`;
            else if (entry.isDirectory()) { if (entry.name !== '.git') walk(at); }
            else files[rel] = fs.readFileSync(at, 'utf8');
        }
    };
    walk(root);
    return { files, status: String(git(root, 'status', '--porcelain')) };
}
// Both --mine calls, the write and the removal, refused with `line`, the tree and git status as they were.
function refusesBoth(p: ReturnType<typeof teamProject>, line: string): void
{
    const before = treeOf(p.root);
    for (const word of ['ALFRED_CODE_AGENTS=cursor', 'ALFRED_CODE_AGENTS='])
    {
        const run = p.run([word, '--mine']);
        assert.strictEqual(run.status, 1, run.stdout + run.stderr);
        assert.ok((run.stdout + run.stderr).includes(line), run.stdout + run.stderr);
        assert.deepStrictEqual(treeOf(p.root), before);
    }
}

const LINK_LINE = '!! agents: .claude/settings.local.json is a link - your own choice is not written; replace the link with a plain file';
const LINKS: [string, string, { commit?: boolean; make?: boolean; ignore?: string }][] = [
    ['a tracked settings.json', 'settings.json', { commit: true }],
    ['a tracked shared/dev.json', '../shared/dev.json', { commit: true }],
    ['an ignored file', 'own.json', { ignore: '.claude/own.json' }],
    ['nothing (a dangling link)', '../shared/gone.json', { make: false }],
];
for (const [what, target, { commit = false, make = true, ignore }] of LINKS)
    test(`set --mine over a settings.local.json that links to ${what} writes nothing`, POSIX_ONLY, (t) =>
    {
        const p = teamProject(t);
        const at = path.resolve(p.root, '.claude', target);
        fs.mkdirSync(path.dirname(at), { recursive: true }); // the folder is there, so a write through a dangling link would land
        if (make) put(at, '{ "env": { "MY_KEY": "a" } }\n');
        if (commit) commitTracked(p.root, path.relative(p.root, at));
        if (ignore) fs.appendFileSync(path.join(p.root, '.git', 'info', 'exclude'), `${ignore}\n`);
        fs.symlinkSync(target, localOf(p.root));
        refusesBoth(p, LINK_LINE);
        assert.strictEqual(fs.existsSync(at), make, 'a dangling link creates nothing');
    });

const TRACKED_LINE = '!! agents: .claude/settings.local.json is tracked by git - git rm --cached it - your own choice is not written';
test('set --mine over a tracked settings.local.json gives the git rm --cached advice, not the ignore one', (t) =>
{
    const p = teamProject(t, { local: { MY_KEY: 'a' } });
    commitTracked(p.root, LOCAL_REL);
    refusesBoth(p, TRACKED_LINE);
});

const caseBlind = (): boolean =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-case-'));
    try { fs.writeFileSync(path.join(dir, 'a'), ''); return fs.existsSync(path.join(dir, 'A')); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
test('set --mine over a settings.local.json git tracks under another case writes nothing', { skip: caseBlind() ? false : 'this disk tells the two names apart' }, (t) =>
{
    const p = teamProject(t);
    put(path.join(p.root, '.claude', 'Settings.local.json'), '{ "env": { "MY_KEY": "a" } }\n');
    commitTracked(p.root, '.claude/Settings.local.json');
    refusesBoth(p, TRACKED_LINE);
});

for (const [what, text] of [['a string', '{ "env": "x" }\n'], ['a list', '{ "env": ["x"] }\n']] as const)
    test(`set --mine over an env that is ${what} writes nothing`, (t) =>
    {
        refusesBoth(teamProject(t, { local: text }), '!! agents: .claude/settings.local.json is not usable (its env is not an object) - your own choice is not written');
    });

for (const [what, text] of [['empty', ''], ['whitespace only', ' \n\n']] as const)
    test(`a settings.local.json that is ${what} reads as no settings: --mine writes it, a removal finds nothing`, (t) =>
    {
        const p = teamProject(t, { local: text });
        const none = p.run(['ALFRED_CODE_AGENTS=', '--mine']);
        assert.strictEqual(none.status, 0, none.stdout + none.stderr);
        assert.ok(none.stdout.includes('agents: no choice of yours is held here - nothing removed'), none.stdout);
        assert.strictEqual(read(localOf(p.root)), text);
        const team = p.run(['--scope', 'project', 'ALFRED_CODE_AGENTS=claude,cursor']);
        assert.strictEqual(team.status, 0, team.stdout + team.stderr);
        assert.strictEqual(read(localOf(p.root)), text);
        const run = p.run(['ALFRED_CODE_AGENTS=cursor', '--mine']);
        assert.strictEqual(run.status, 0, run.stdout + run.stderr);
        assert.deepStrictEqual(localEnv(p.root), { ALFRED_CODE_AGENTS: 'cursor' });
    });

test('set of the agents key over a tracked .variables and an ignored variables.json refuses and keeps the developer\'s value', (t) =>
{
    const p = teamProject(t, { tracked: false, local: { ALFRED_CODE_AGENTS: 'cursor' } });
    put(varsOf(p.root), 'ALFRED_CODE_AGENTS=claude\n');
    commitTracked(p.root, '.alfred/.variables');
    fs.appendFileSync(path.join(p.root, '.git', 'info', 'exclude'), '.alfred/variables.json\n');
    const before = treeOf(p.root);
    for (const value of ['claude,cursor', ''])
    {
        const run = p.run(['--scope', 'project', `ALFRED_CODE_AGENTS=${value}`]);
        assert.strictEqual(run.status, 1, run.stdout + run.stderr);
        assert.ok(run.stdout.includes('!! variables: ALFRED_CODE_AGENTS - git tracks .variables here and ignores variables.json, so nothing was written; run /alfred-code:update, which moves .variables into variables.json, then stop ignoring that file and commit it'), run.stdout);
        assert.deepStrictEqual(treeOf(p.root), before);
    }
});

test('a plain set over a held developer value says it still wins here', (t) =>
{
    const p = teamProject(t, { local: { ALFRED_CODE_AGENTS: 'cursor' } });
    const run = p.run(['--scope', 'project', 'ALFRED_CODE_AGENTS=claude,cursor']);
    assert.strictEqual(run.status, 0, run.stdout + run.stderr);
    assert.ok(run.stdout.includes('your own agents value cursor in .claude/settings.local.json still wins here - variables.js set ALFRED_CODE_AGENTS= --mine removes it'), run.stdout);
    const odd = teamProject(t, { local: { ALFRED_CODE_AGENTS: 'Cursor' } });
    const said = odd.run(['--scope', 'project', 'ALFRED_CODE_AGENTS=claude']);
    assert.ok(said.stdout.includes("your own agents value 'Cursor' in .claude/settings.local.json still wins here - variables.js set ALFRED_CODE_AGENTS=claude|cursor|claude,cursor --mine writes over it"), said.stdout);
    const none = teamProject(t);
    assert.doesNotMatch(none.run(['--scope', 'project', 'ALFRED_CODE_AGENTS=claude,cursor']).stdout, /still wins/);
});

// A root writes a read-only file, so the case needs an ordinary user.
test('set says a key is set in settings.local.json only once it is written', { ...POSIX_ONLY, ...(process.getuid?.() === 0 ? { skip: 'root' } : {}) }, (t) =>
{
    const p = teamProject(t, { local: { ALFRED_CODE_HISTORY: '3' } });
    fs.chmodSync(localOf(p.root), 0o444);
    const run = p.run(['--scope', 'project', 'ALFRED_CODE_HISTORY=9']);
    assert.notStrictEqual(run.status, 0, run.stdout + run.stderr);
    assert.doesNotMatch(run.stdout, /set in \.claude\/settings\.local\.json/);
});

test('set --mine with an empty value removes a literal and keeps a non-literal', (t) =>
{
    const literal = teamProject(t, { local: { MY_KEY: 'a', ALFRED_CODE_AGENTS: 'cursor' } });
    const removed = literal.run(['ALFRED_CODE_AGENTS=', '--mine']);
    assert.strictEqual(removed.status, 0, removed.stdout + removed.stderr);
    assert.ok(removed.stdout.includes('variables: ALFRED_CODE_AGENTS removed from .claude/settings.local.json - variables.json answers for it here'), removed.stdout);
    assert.deepStrictEqual(localEnv(literal.root), { MY_KEY: 'a' });
    assert.strictEqual(read(jsonOf(literal.root)), TEAM_FILE);
    const own = teamProject(t, { local: { ALFRED_CODE_AGENTS: 'claude, cursor' } });
    const before = own.bytes();
    const kept = own.run(['ALFRED_CODE_AGENTS=', '--mine']);
    assert.strictEqual(kept.status, 1, kept.stdout + kept.stderr);
    assert.ok(kept.stdout.includes('  !! settings.local.json env: ALFRED_CODE_AGENTS kept - (14 chars) is not one of claude, cursor, claude,cursor, so it is yours'), kept.stdout);
    assert.deepStrictEqual(own.bytes(), before);
    const none = teamProject(t);
    const nothing = none.run(['ALFRED_CODE_AGENTS=', '--mine']);
    assert.strictEqual(nothing.status, 0, nothing.stdout + nothing.stderr);
    assert.ok(nothing.stdout.includes('agents: no choice of yours is held here - nothing removed'), nothing.stdout);
    assert.strictEqual(read(localOf(none.root)), null, 'no file is made');
});

test('set without --mine in a team project writes the team key even where settings.local.json holds it (T7)', (t) =>
{
    const p = teamProject(t, { local: { ALFRED_CODE_AGENTS: 'cursor' } });
    const before = read(localOf(p.root));
    const run = p.run(['--scope', 'project', 'ALFRED_CODE_AGENTS=claude,cursor']);
    assert.strictEqual(run.status, 0, run.stdout + run.stderr);
    assert.strictEqual(heldValues(dataOf(p.root)).ALFRED_CODE_AGENTS, 'claude,cursor');
    assert.strictEqual(read(localOf(p.root)), before);
});

test('set without --mine outside a team project still routes to a held settings.local.json value (T7)', POSIX_ONLY, (t) =>
{
    // Untracked, and a git that cannot say whose the file is: neither is a team project.
    for (const [tracked, match] of [[false, ''], [true, '*ls-files*']] as const)
    {
        const p = teamProject(t, { tracked, local: { ALFRED_CODE_AGENTS: 'cursor' } });
        const run = p.run(['--scope', 'project', 'ALFRED_CODE_AGENTS=claude,cursor'], match ? brokenGit(p.dir, match) : {});
        assert.strictEqual(run.status, 0, run.stdout + run.stderr);
        assert.strictEqual(localEnv(p.root).ALFRED_CODE_AGENTS, 'claude,cursor', run.stdout);
        assert.strictEqual(read(jsonOf(p.root)), TEAM_FILE);
    }
});

test('set without --mine in a team project: a held ALFRED_CODE_MEMORY still routes to settings.local.json (Non-goal 1)', (t) =>
{
    const p = teamProject(t, { local: { ALFRED_CODE_AGENTS: 'cursor', ALFRED_CODE_MEMORY: 'docs' } });
    const run = p.run(['--scope', 'project', 'ALFRED_CODE_AGENTS=claude', 'ALFRED_CODE_MEMORY=default']);
    assert.strictEqual(run.status, 0, run.stdout + run.stderr);
    assert.deepStrictEqual(heldValues(dataOf(p.root)), { ALFRED_CODE_AGENTS: 'claude' });
    assert.ok(run.stdout.includes('variables: ALFRED_CODE_MEMORY set in .claude/settings.local.json'), run.stdout);
    assert.deepStrictEqual(localEnv(p.root), { ALFRED_CODE_AGENTS: 'cursor', ALFRED_CODE_MEMORY: 'default' });
});

test('set: teamKeys skips heldLocally for the named key alone', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(localOf(root), `${JSON.stringify({ env: { ALFRED_CODE_AGENTS: 'cursor', ALFRED_CODE_MEMORY: 'docs' } }, null, 2)}\n`);
    const got = variables.set(root, ['ALFRED_CODE_AGENTS=claude', 'ALFRED_CODE_MEMORY=default'], { env, log: logger(), teamKeys: ['ALFRED_CODE_AGENTS'] });
    assert.deepStrictEqual(got, { written: ['ALFRED_CODE_AGENTS'], toLocal: ['ALFRED_CODE_MEMORY'], toSettings: [], refused: [] });
});

test('a plain set that would write a settings.local.json whose env is no object refuses, and writes nothing', (t) =>
{
    for (const held of ['mine', ['a']])
    {
        const { dir, env } = sandbox(t);
        const root = project(dir);
        execFileSync('git', ['init', '-q', root]);
        put(path.join(root, '.gitignore'), '.alfred/\n');
        const text = `${JSON.stringify({ env: held, other: 1 })}\n`;
        put(localOf(root), text);
        const log = logger();
        const got = variables.set(root, ['ALFRED_CODE_HISTORY=9', 'ALFRED_CODE_MEMORY='], { env, log, scope: 'project' });
        assert.deepStrictEqual(got, { written: [], toLocal: [], toSettings: [], refused: ['ALFRED_CODE_HISTORY', 'ALFRED_CODE_MEMORY'] }, log.lines.join('\n'));
        assert.ok(log.lines.includes('!! variables: ALFRED_CODE_HISTORY - .claude/settings.local.json is not usable (its env is not an object) - not written'), log.lines.join('\n'));
        assert.strictEqual(read(localOf(root)), text);
    }
});

test('variables.js parse: --mine only on set', () =>
{
    assert.strictEqual(parse(['set', 'ALFRED_CODE_AGENTS=cursor', '--mine'])?.mine, true);
    assert.strictEqual(parse(['set', 'ALFRED_CODE_AGENTS=cursor'])?.mine, false);
    for (const cmd of ['show', 'recommend', 'agents', 'env']) assert.strictEqual(parse([cmd, '--mine']), null, cmd);
    assert.strictEqual(parse(['set', '--mine']), null, 'a set still needs a pair');
});

test('agents: a stamp naming another data root reads that root\'s .variables, as status does', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'sha: x\nscope: project\ndata-root: var/data\n');
    put(path.join(root, 'var', 'data', '.variables'), 'ALFRED_CODE_AGENTS=cursor\n');
    put(varsOf(root), 'ALFRED_CODE_AGENTS=claude\n');
    const shown = cli(['agents', '--root', root], env);
    assert.strictEqual(shown.status, 0, shown.stdout + shown.stderr);
    assert.match(shown.stdout, /^agents: cursor \(saved\)$/m, 'the older root the stamp names, not .alfred');
});

test('a credential-shaped value is refused, the key named, the value in no output or file (AC17)', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(varsOf(root), 'ALFRED_CODE_HISTORY=5\n');
    const run = cli(['set', '--root', root, `ALFRED_CODE_SCORING_OUTPUTS=${TOKEN}`], env);
    assert.strictEqual(run.status, 1);
    const out = run.stdout + run.stderr;
    assert.match(out, /ALFRED_CODE_SCORING_OUTPUTS/);
    assert.ok(!out.includes(TOKEN) && !out.includes(TOKEN.slice(4, 16)), 'the value is in no output');
    assert.strictEqual(read(varsOf(root)), 'ALFRED_CODE_HISTORY=5\n');
    assert.ok(!fs.readdirSync(path.dirname(varsOf(root))).some((f) => (read(path.join(path.dirname(varsOf(root)), f)) || '').includes(TOKEN)), 'nor in any file');
    // A value on more than one line would write a second line: refused too.
    assert.deepStrictEqual(variables.set(root, [['ALFRED_CODE_HISTORY', '4\nALFRED_CODE_SCORING=1']], { env, log: () => {} }).refused, ['ALFRED_CODE_HISTORY']);
});

// Complexity stage 1 B9: the ref watch left, so its key leaves the catalog and a migration takes the seeded line out.
test('stage 1 B9: ALFRED_CODE_FORGE_WATCH is out of the catalog and retired by a migration', () =>
{
    assert.ok(!JSON.parse(fs.readFileSync(new URL('../meta/environment.json', import.meta.url), 'utf8')).env.some((r: { key: string }) => r.key === 'ALFRED_CODE_FORGE_WATCH'));
    const m = JSON.parse(fs.readFileSync(new URL('../meta/migrations.json', import.meta.url), 'utf8')).migrations.find((x: { id: string }) => x.id === 'forge-watch-retired');
    assert.ok(m, 'the forge-watch-retired migration');
    assert.strictEqual(m.detect.settings_env_key, 'ALFRED_CODE_FORGE_WATCH');
    assert.strictEqual(m.remove_settings_env.key, 'ALFRED_CODE_FORGE_WATCH');
    assert.ok(!('when_value' in m.remove_settings_env), 'retired whatever its value');
});

test('comments and unknown lines survive every write (AC10)', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    const text = '# team values\n; old style\nexport ALFRED_CODE_HISTORY=5\nNOT A LINE\nMY_OWN=1\n\nALFRED_CODE_PUSH_GATE=0\n';
    put(varsOf(root), text);
    variables.set(root, ['ALFRED_CODE_HISTORY=6', 'ALFRED_CODE_SCORING_LEVEL=70', 'ALFRED_CODE_TURN_CHECK=1'], { env, log: () => {} });
    assert.strictEqual(read(varsOf(root)), '# team values\n; old style\nexport ALFRED_CODE_HISTORY=6\nNOT A LINE\nMY_OWN=1\n\nALFRED_CODE_PUSH_GATE=0\n'
        + 'ALFRED_CODE_TURN_CHECK=1\nALFRED_CODE_SCORING_LEVEL=70\n', 'kept in place, a new key appended in catalog order');
    // An empty value removes the key's line; the rest stays.
    variables.set(root, ['ALFRED_CODE_TURN_CHECK='], { env, log: () => {} });
    assert.ok(!/ALFRED_CODE_TURN_CHECK/.test(read(varsOf(root)) ?? ''));
    assert.ok(read(varsOf(root))?.startsWith('# team values\n; old style\n'));
    // A set that changes nothing writes nothing: the bytes and the inode stay.
    const ino = fs.statSync(varsOf(root)).ino;
    assert.deepStrictEqual(variables.write(varsOf(root), { ALFRED_CODE_HISTORY: '6' }), { changed: false });
    assert.strictEqual(fs.statSync(varsOf(root)).ino, ino);
    // CRLF stays CRLF.
    put(varsOf(root), '# crlf\r\nALFRED_CODE_HISTORY=5\r\n');
    variables.set(root, ['ALFRED_CODE_HISTORY=7', 'ALFRED_CODE_SCORING=1'], { env, log: () => {} });
    assert.strictEqual(read(varsOf(root)), '# crlf\r\nALFRED_CODE_HISTORY=7\r\nALFRED_CODE_SCORING=1\r\n');
});

test('a quoted value survives an unrelated set (Review Focus 3)', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(varsOf(root), 'ALFRED_CODE_SCORING_OUTPUTS="spec, plan"\nALFRED_CODE_MEMORY=\'on\'\n');
    variables.set(root, ['ALFRED_CODE_HISTORY=2'], { env, log: () => {} });
    assert.strictEqual(read(varsOf(root)), 'ALFRED_CODE_SCORING_OUTPUTS="spec, plan"\nALFRED_CODE_MEMORY=\'on\'\nALFRED_CODE_HISTORY=2\n');
    assert.deepStrictEqual(variables.read(varsOf(root)).values.ALFRED_CODE_SCORING_OUTPUTS, 'spec, plan');
    // A value the reader would strip is quoted on the way in, so it reads back as written.
    variables.set(root, ['ALFRED_CODE_SCORING_OUTPUTS="x"'], { env, log: () => {} });
    assert.strictEqual(variables.read(varsOf(root)).values.ALFRED_CODE_SCORING_OUTPUTS, '"x"');
});

test('two writers at once both land through the lock (AC11)', async (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(varsOf(root), '# shared\n');
    const writer = (key: string) => new Promise<{ status: number | null; err: string }>((resolve) =>
    {
        // A set that waited out the lock's budget is refused as 'locked by another run' and changes nothing: the writer
        // tries it again, at most 3 times - 18s of waits, under the lock's 30s stale mark, so a lock left behind still fails. Any other refusal, or a value missing at the end, still fails. On a busy
        // Windows runner the reader's open handle stretches each rename, and one waiter in 100 ran past 6s (CI, 2026-11-19).
        const code = `const v = require(${JSON.stringify(MOD)}); for (let i = 1; i <= 50; i++) { let r, why = ''; for (let tries = 0; tries < 3; tries++) { why = ''; r = v.set(${JSON.stringify(root)}, [\`${key}=\${i}\`], { env: ${JSON.stringify(env)}, log: (line) => { why += line; } }); if (r.written.length === 1 || !why.includes('locked by another run')) break; } if (r.written.length !== 1) { console.error('lost', i, why); process.exit(3); } }`;
        const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        child.stderr.on('data', (d) => { err += d; });
        child.on('close', (status) => resolve({ status, err }));
    });
    // A reader beside them: every read is a whole file (the rename, Review Focus 4).
    const reader = new Promise<number>((resolve) =>
    {
        const code = `const fs = require('fs'); let bad = 0; const end = Date.now() + 1500; while (Date.now() < end) { let t = ''; try { t = fs.readFileSync(${JSON.stringify(varsOf(root))}, 'utf8'); } catch { continue; } if (!t.startsWith('# shared\\n') || !t.endsWith('\\n')) bad++; } console.log(bad);`;
        const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'ignore'] });
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.on('close', () => resolve(Number(out.trim())));
    });
    const [a, b, partial] = await Promise.all([writer('ALFRED_CODE_HISTORY'), writer('ALFRED_CODE_SCORING_LEVEL'), reader]);
    assert.strictEqual(a.status, 0, a.err);
    assert.strictEqual(b.status, 0, b.err);
    assert.strictEqual(partial, 0, 'no reader saw a partial file');
    const values = variables.read(varsOf(root)).values;
    assert.strictEqual(values.ALFRED_CODE_HISTORY, '50');
    assert.strictEqual(values.ALFRED_CODE_SCORING_LEVEL, '50');
    assert.ok(read(varsOf(root))?.startsWith('# shared\n'));
    assert.ok(!fs.existsSync(`${varsOf(root)}.lock`), 'the lock is released');
});

// The Windows gate leg (2026-10-27): a rename over a file another process holds open fails with a transient EPERM, and
// the hook loader reads .variables at every hook start - the write retries it inside the lock's budget.
test('a rename a reader blocks for a moment (EPERM, EACCES, EBUSY) is retried; one blocked past the budget is unwritable', (t) =>
{
    const { dir } = sandbox(t);
    const root = project(dir);
    put(varsOf(root), 'ALFRED_CODE_HISTORY=5\n');
    let clock = 0;
    const seams = { now: () => clock, sleep: (ms: number) => { clock += ms; } };
    const blocked = (codes: string[]) => (from: string, to: string): void =>
    {
        const code = codes.shift();
        if (code) throw Object.assign(new Error(code), { code });
        fs.renameSync(from, to);
    };
    assert.deepStrictEqual(variables.write(varsOf(root), { ALFRED_CODE_HISTORY: '6' }, { ...seams, rename: blocked(['EPERM', 'EACCES', 'EBUSY']) }), { changed: true });
    assert.strictEqual(read(varsOf(root)), 'ALFRED_CODE_HISTORY=6\n');
    const always = () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); };
    assert.deepStrictEqual(variables.write(varsOf(root), { ALFRED_CODE_HISTORY: '7' }, { ...seams, retryMs: 200, rename: always }), { changed: false, why: 'unwritable' });
    assert.strictEqual(read(varsOf(root)), 'ALFRED_CODE_HISTORY=6\n');
    const other = () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); };
    let slept = 0;
    assert.deepStrictEqual(variables.write(varsOf(root), { ALFRED_CODE_HISTORY: '7' }, { now: () => 0, sleep: () => { slept++; }, rename: other }), { changed: false, why: 'unwritable' });
    assert.strictEqual(slept, 0, 'any other failure is not retried');
    assert.deepStrictEqual(fs.readdirSync(path.dirname(varsOf(root))).sort(), ['.variables'], 'no temp file or lock left');
});

test('the write is a rename - no reader sees a partial file (Review Focus 4)', (t) =>
{
    const { dir } = sandbox(t);
    const root = project(dir);
    put(varsOf(root), 'ALFRED_CODE_HISTORY=5\n');
    const ino = fs.statSync(varsOf(root)).ino;
    assert.deepStrictEqual(variables.write(varsOf(root), { ALFRED_CODE_HISTORY: '6' }), { changed: true });
    assert.notStrictEqual(fs.statSync(varsOf(root)).ino, ino, 'a new file renamed into place, never a write in place');
    assert.deepStrictEqual(fs.readdirSync(path.dirname(varsOf(root))).sort(), ['.variables'], 'no temp file or lock left');
    // A lock a live run holds: the write waits, then reports it, and the file is unchanged.
    put(`${varsOf(root)}.lock`, '');
    assert.deepStrictEqual(variables.write(varsOf(root), { ALFRED_CODE_HISTORY: '7' }, { retryMs: 120 }), { changed: false, why: 'locked' });
    assert.strictEqual(read(varsOf(root)), 'ALFRED_CODE_HISTORY=6\n');
    // One a dead run left (older than the stale bound) is taken over.
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(`${varsOf(root)}.lock`, old, old);
    assert.deepStrictEqual(variables.write(varsOf(root), { ALFRED_CODE_HISTORY: '7' }), { changed: true });
    assert.strictEqual(read(varsOf(root)), 'ALFRED_CODE_HISTORY=7\n');
});

// W1 (burn-down 2026-11-04, Windows CI 41861527066): a holder may spend the whole rename budget (retryMs, a reader
// blocking the rename) before it lets go, and the waiter gave up at that same budget - 'locked' while the holder was
// alive. The waiter now outlasts one full hold and the next writer's re-take.
test('a waiter outlasts a live holder that spends its whole rename budget (W1)', (t) =>
{
    const { dir } = sandbox(t);
    const root = project(dir);
    put(varsOf(root), 'ALFRED_CODE_HISTORY=5\n');
    put(`${varsOf(root)}.lock`, '');
    let clock = 0;
    const sleep = (ms: number) => { clock += ms; if (clock >= 2500) fs.rmSync(`${varsOf(root)}.lock`, { force: true }); };
    assert.deepStrictEqual(variables.write(varsOf(root), { ALFRED_CODE_HISTORY: '6' }, { now: () => clock, sleep }), { changed: true });
    assert.strictEqual(read(varsOf(root)), 'ALFRED_CODE_HISTORY=6\n');
    // A holder that never lets go is still reported, once the wait is spent.
    put(`${varsOf(root)}.lock`, '');
    clock = 0;
    assert.deepStrictEqual(variables.write(varsOf(root), { ALFRED_CODE_HISTORY: '7' }, { now: () => clock, sleep: (ms: number) => { clock += ms; } }), { changed: false, why: 'locked' });
    assert.ok(clock >= 6000 && clock < 6100, `the wait is three rename budgets: ${clock}`);
});

// An older install's folder, still named by its key and holding the stack's docs, until an update moves it into .alfred.
test('fixed root: variables set over a custom root writes into it', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(path.join(root, '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_DATA_PATH: 'data/al' } }));
    put(path.join(root, 'data', 'al', 'docs', 'x.md'), '# x\n');
    assert.strictEqual(variables.fileOf(root, { env }), jsonOf(root, 'data/al'), 'no file yet: the one a write makes');
    variables.set(root, ['ALFRED_CODE_HISTORY=3'], { env, log: () => {} });
    assert.deepStrictEqual(heldValues(dataOf(root, 'data/al')), { ALFRED_CODE_HISTORY: '3' });
    assert.ok(!fs.existsSync(path.join(root, '.alfred')), 'no .alfred folder is made');
});

test('a linked worktree with no own file reads and writes the main worktree\'s', (t) =>
{
    const { dir, env } = sandbox(t);
    const main = project(dir, 'main');
    git(main, 'init', '-q');
    git(main, 'commit', '-q', '--allow-empty', '-m', 'base');
    put(varsOf(main), 'ALFRED_CODE_HISTORY=5\n');
    const wt = path.join(dir, 'wt');
    git(main, 'worktree', 'add', '-q', '--detach', wt);
    assert.strictEqual(variables.fileOf(wt, { env }), varsOf(main));
    put(varsOf(wt), 'ALFRED_CODE_HISTORY=6\n');
    assert.strictEqual(variables.fileOf(wt, { env }), varsOf(wt), 'its own once it has one');
});

test('show names own, from <rel>, settings.local.json and default', (t) =>
{
    const { dir, env } = sandbox(t);
    const parent = project(dir, 'ws');
    const kid = project(dir, 'ws/kid');
    putWorkspace(parent, { children: ['kid'] });
    putWorkspace(kid, { parent: '..' });
    put(varsOf(parent), 'ALFRED_CODE_HISTORY=7\nALFRED_CODE_SCORING_LEVEL=60\n');
    put(varsOf(kid), 'ALFRED_CODE_SCORING_LEVEL=80\n');
    put(localOf(kid), JSON.stringify({ env: { ALFRED_CODE_TURN_CHECK: '1' } }));
    const on = { ...env, ALFRED_CODE_WORKSPACE: '1' };
    const rows = Object.fromEntries(variables.show(kid, { env: on }).map((r) => [r.key, r]));
    assert.deepStrictEqual(rows.ALFRED_CODE_SCORING_LEVEL, { key: 'ALFRED_CODE_SCORING_LEVEL', value: '80', source: 'own' });
    assert.deepStrictEqual(rows.ALFRED_CODE_HISTORY, { key: 'ALFRED_CODE_HISTORY', value: '7', source: 'from ..' });
    assert.deepStrictEqual(rows.ALFRED_CODE_TURN_CHECK, { key: 'ALFRED_CODE_TURN_CHECK', value: '1', source: 'settings.local.json' });
    const catalog = JSON.parse(fs.readFileSync(new URL('../meta/environment.json', import.meta.url), 'utf8')).env;
    const memory = catalog.find((r: { key: string }) => r.key === 'ALFRED_CODE_MEMORY');
    assert.deepStrictEqual(rows.ALFRED_CODE_MEMORY, { key: 'ALFRED_CODE_MEMORY', value: String(memory.default ?? ''), source: 'default' });
    assert.ok(!rows.ALFRED_CODE_HOOKS_OFF && !rows.ALFRED_CODE_DATA_PATH, 'the two settings keys are no variables');
    // The CLI prints the same rows, one per key, and the loader's notes.
    put(varsOf(kid), 'ALFRED_CODE_SCORING_LEVEL=80\nNOT A LINE\n');
    const run = cli(['show', '--root', kid], on);
    assert.strictEqual(run.status, 0, run.stderr);
    assert.match(run.stdout, /^ALFRED_CODE_HISTORY=7 \(from \.\.\)$/m);
    assert.match(run.stdout, /^ALFRED_CODE_SCORING_LEVEL=80 \(own\)$/m);
    assert.match(run.stdout, /^!! variables: \.variables line 2 is not a KEY=value line - not read$/m);
});

test('the CLI names its usage on a bad call', (t) =>
{
    const { env } = sandbox(t);
    for (const args of [[], ['nope'], ['set', '--root'], ['set', '--root', '.', 'NOEQUALS']])
    {
        const run = cli(args, env);
        assert.strictEqual(run.status, 2, `${args.join(' ')}: ${run.stdout}${run.stderr}`);
        assert.match(run.stderr, /usage: node scripts\/variables\.js/);
    }
});

// F3 / F15: `recommend` states the docs-versioning answer the walk lists first.
test('recommend: a folder with no repository, a local-scope child, a bad flag', () =>
{
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-'));
    try
    {
        const none = cli(['recommend', '--root', bare]);
        assert.strictEqual(none.status, 0, none.stderr);
        assert.strictEqual(none.stdout, 'docs-versioning: recommend local - no git repository, so nothing can commit the docs\n');
        git(bare, 'init', '-q');
        const kid = cli(['recommend', '--root', bare, '--scope', 'local', '--child']);
        assert.strictEqual(kid.stdout, 'docs-versioning: recommend local - a local-scope child keeps its data root out of git\n');
        assert.strictEqual(cli(['recommend', '--root', bare, '--scope', 'local']).stdout, 'docs-versioning: recommend local - a local install keeps its data root out of git\n');
        const plain = cli(['recommend', '--root', bare]);
        assert.strictEqual(plain.stdout, 'docs-versioning: recommend git - a git repository - the docs are committed and versioned per branch\n');
        assert.strictEqual(cli(['recommend', '--bogus']).status, 2);
    }
    finally { fs.rmSync(bare, { recursive: true, force: true }); }
});

// Task 9, the flip: a fresh install writes variables.json, an unconverted .variables stays the held file, and a tracked file of
// either name is the team's at local scope.
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '2.0.0', scope: 'local', enabled: true }]);
const SEL = 'skill markdown-style\n';
const commitTracked = (repo: string, rel: string): void => { git(repo, 'add', '-f', rel); git(repo, 'commit', '-qm', 'team values'); };

test('a fresh install writes variables.json with PascalCase keys and arrays', POSIX_ONLY, () =>
{
    const { result } = seedRun('install', SEL, {
        plugins: PLUGINS, args: ['--scope', 'project'],
        inspect: (repo) => ({ json: read(jsonOf(repo)), old: fs.existsSync(varsOf(repo)), held: path.basename(heldFile(dataOf(repo))) }),
    });
    assert.strictEqual(result.held, 'variables.json');
    assert.strictEqual(result.old, false, 'no .variables is made');
    const data = JSON.parse(result.json ?? 'null') as Record<string, unknown>;
    const names = new Set(Object.values(VARIABLE_JSON_NAMES));
    assert.ok(Object.keys(data).length > 0, 'the install seeded values');
    for (const key of Object.keys(data)) assert.ok(names.has(key), `${key} is not a PascalCase catalog name`);
    assert.ok(LIST_KEYS.some((list) => Object.hasOwn(data, jsonNameOf(list))), `no list key is present, so the array check below would pass on nothing: ${Object.keys(data).join(', ')}`);
    assert.ok(Array.isArray(data.ScoringOutputs), 'ScoringOutputs is an array');
    for (const list of LIST_KEYS) if (Object.hasOwn(data, jsonNameOf(list))) assert.ok(Array.isArray(data[jsonNameOf(list)]), `${list} is not an array`);
    for (const [key, value] of Object.entries(data)) if (!LIST_KEYS.includes(Object.keys(VARIABLE_JSON_NAMES).find((e) => VARIABLE_JSON_NAMES[e] === key) ?? '')) assert.strictEqual(typeof value, 'string', `${key} is not a string`);
});

test('an unconverted .variables is the held file: set writes it and creates no variables.json', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(varsOf(root), '# mine\nALFRED_CODE_HISTORY=5\n');
    assert.strictEqual(variables.fileOf(root, { env }), varsOf(root));
    const got = variables.set(root, ['ALFRED_CODE_SCORING_LEVEL=80'], { env, log: () => {} });
    assert.deepStrictEqual(got.written, ['ALFRED_CODE_SCORING_LEVEL']);
    assert.strictEqual(read(varsOf(root)), '# mine\nALFRED_CODE_HISTORY=5\nALFRED_CODE_SCORING_LEVEL=80\n');
    assert.strictEqual(read(jsonOf(root)), null, 'no variables.json beside it');
});

test('a fresh project writes variables.json from set, and an empty .variables that stands is written in place', (t) =>
{
    const { dir, env } = sandbox(t);
    const fresh = project(dir, 'fresh');
    variables.set(fresh, ['ALFRED_CODE_HISTORY=3'], { env, log: () => {} });
    assert.strictEqual(read(varsOf(fresh)), null, 'no .variables is made');
    assert.deepStrictEqual(JSON.parse(read(jsonOf(fresh)) ?? 'null'), { History: '3' });
    const empty = project(dir, 'empty');
    put(varsOf(empty), '');
    variables.set(empty, ['ALFRED_CODE_HISTORY=3'], { env, log: () => {} });
    assert.strictEqual(read(varsOf(empty)), 'ALFRED_CODE_HISTORY=3\n');
    assert.strictEqual(read(jsonOf(empty)), null);
    // A write asked of .variables with neither file present creates .variables (the caller named it); a fresh set never asks that.
    const bare = project(dir, 'bare');
    assert.deepStrictEqual(variables.write(varsOf(bare), { ALFRED_CODE_HISTORY: '4' }), { changed: true });
    assert.strictEqual(read(varsOf(bare)), 'ALFRED_CODE_HISTORY=4\n');
});

test('a local-scope install over a tracked .variables writes no variables.json and seeds nothing beside it', POSIX_ONLY, () =>
{
    const { out, result } = seedRun('install', SEL, {
        plugins: PLUGINS, args: ['--scope', 'local', '--memory', 'custom'],
        prepare: (repo) => { put(varsOf(repo), 'ALFRED_CODE_HISTORY=5\n'); commitTracked(repo, '.alfred/.variables'); },
        inspect: (repo) => ({ old: read(varsOf(repo)), json: read(jsonOf(repo)), local: read(path.join(repo, '.claude', 'settings.local.json')) }),
    });
    assert.strictEqual(result.old, 'ALFRED_CODE_HISTORY=5\n', 'byte-identical');
    assert.strictEqual(result.json, null, 'no variables.json made');
    assert.match(out, /!! variables: ALFRED_CODE_MEMORY - \.variables is tracked here; change it with the team$/m, out);
    // The refused value (custom) goes nowhere; the layers step seeds the stack's own default for the key, as it does for every key the file does not hold.
    assert.strictEqual((JSON.parse(result.local ?? '{}') as { env?: Record<string, string> }).env?.ALFRED_CODE_MEMORY, 'default', 'the refused value is not written to settings.local.json');
});

test('a local-scope install over a tracked variables.json alone refuses in the layers step and the agents step, and writes nothing', POSIX_ONLY, () =>
{
    const team = '{\n  "History": "5",\n  "Agents": ["claude"]\n}\n';
    const { out, result } = seedRun('install', SEL, {
        plugins: PLUGINS, args: ['--scope', 'local', '--memory', 'custom', '--agents', 'cursor'],
        prepare: (repo) => { put(jsonOf(repo), team); commitTracked(repo, '.alfred/variables.json'); },
        inspect: (repo) => ({ old: read(varsOf(repo)), json: read(jsonOf(repo)), entries: fs.readdirSync(dataOf(repo)).filter((n) => /variables/.test(n)).sort() }),
    });
    assert.strictEqual(result.json, team, 'the team\'s file is byte-identical');
    assert.strictEqual(result.old, null, 'no .variables made');
    assert.deepStrictEqual(result.entries, ['variables.json'], 'nothing else of the file\'s kind appears beside it');
    assert.match(out, /!! variables: ALFRED_CODE_MEMORY - variables\.json is tracked here; change it with the team$/m, out);
    assert.match(out, /!! variables: ALFRED_CODE_AGENTS - variables\.json is tracked here and the chain reads claude; change it with the team/, out);
});

test('a local-scope install over a tracked variables.json the tree lost still refuses --agents, and makes no file', POSIX_ONLY, () =>
{
    const team = '{\n  "Agents": ["claude"]\n}\n';
    const { out, result } = seedRun('install', SEL, {
        plugins: PLUGINS, args: ['--scope', 'local', '--agents', 'cursor'],
        prepare: (repo) => { put(jsonOf(repo), team); commitTracked(repo, '.alfred/variables.json'); fs.rmSync(jsonOf(repo)); },
        inspect: (repo) => ({ json: read(jsonOf(repo)), old: read(varsOf(repo)) }),
    });
    assert.match(out, /!! variables: ALFRED_CODE_AGENTS - variables\.json is tracked here and the chain reads \w[^;]*; change it with the team/, out);
    assert.strictEqual(result.json, null, 'the lost file is not re-created');
    assert.strictEqual(result.old, null);
});

// A local-scope write never lands in a variables.json git tracks, even one that appears while the write waits (the re-route's target).
test('write with refuseTracked: a re-route whose target git tracks is refused and leaves the file byte-identical', (t) =>
{
    const { dir } = sandbox(t);
    const tracked = project(dir, 'tracked');
    git(tracked, 'init', '-q');
    const team = '{\n  "History": "5"\n}\n';
    put(varsOf(tracked), 'ALFRED_CODE_HISTORY=1\n');
    put(jsonOf(tracked), team);
    commitTracked(tracked, '.alfred/variables.json');
    const refused = variables.write(varsOf(tracked), { ALFRED_CODE_HISTORY: '9' }, { refuseTracked: true });
    assert.deepStrictEqual(refused, { changed: false, why: 'tracked', file: jsonOf(tracked) });
    assert.strictEqual(read(jsonOf(tracked)), team, 'byte-identical');
    assert.strictEqual(read(varsOf(tracked)), 'ALFRED_CODE_HISTORY=1\n');
    assert.strictEqual(fs.existsSync(`${jsonOf(tracked)}.lock`), false, 'no lock is left');
    // The same call without the option follows the conversion (the project and user scopes), and an untracked target is written either way.
    const free = project(dir, 'free');
    git(free, 'init', '-q');
    put(varsOf(free), 'ALFRED_CODE_HISTORY=1\n');
    put(jsonOf(free), '{}\n');
    assert.deepStrictEqual(variables.write(varsOf(free), { ALFRED_CODE_HISTORY: '9' }, { refuseTracked: true }), { changed: true, file: jsonOf(free) });
    assert.deepStrictEqual(JSON.parse(read(jsonOf(free)) ?? 'null'), { History: '9' });
    const plain = project(dir, 'plain');
    git(plain, 'init', '-q');
    put(varsOf(plain), '');
    put(jsonOf(plain), team);
    commitTracked(plain, '.alfred/variables.json');
    assert.strictEqual(variables.write(varsOf(plain), { ALFRED_CODE_SCORING_LEVEL: '80' }).changed, true, 'no option: the write follows the re-route');
});

test('set at local scope refuses a variables.json that a re-route lands on and git tracks', POSIX_ONLY, (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    git(root, 'init', '-q');
    put(varsOf(root), 'ALFRED_CODE_MEMORY=custom\n');
    put(localOf(root), `${JSON.stringify({ env: { ALFRED_CODE_HISTORY: '3' } }, null, 2)}\n`);
    const team = '{\n  "History": "5"\n}\n';
    const lines: string[] = [];
    let done = false;
    // The first pair is judged (the held file: none, .variables untracked), then the local-held pair logs and the tracked file appears, before the write.
    const log = (line: string): void => { lines.push(line); if (!done) { done = true; put(jsonOf(root), team); commitTracked(root, '.alfred/variables.json'); } };
    const got = variables.set(root, ['ALFRED_CODE_SCORING_LEVEL=80', 'ALFRED_CODE_HISTORY=9'], { env, log, scope: 'local' });
    assert.deepStrictEqual(got.refused, ['ALFRED_CODE_SCORING_LEVEL']);
    assert.ok(lines.includes('!! variables: ALFRED_CODE_SCORING_LEVEL - variables.json is tracked here; change it with the team'), lines.join('\n'));
    assert.strictEqual(read(jsonOf(root)), team, 'byte-identical');
});

test('set: the agents key refused by a re-route onto a tracked variables.json names --mine too', POSIX_ONLY, (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    git(root, 'init', '-q');
    put(varsOf(root), 'ALFRED_CODE_MEMORY=custom\n');
    put(localOf(root), `${JSON.stringify({ env: { ALFRED_CODE_HISTORY: '3' } }, null, 2)}\n`);
    const team = '{\n  "Agents": ["claude"]\n}\n';
    const lines: string[] = [];
    let done = false;
    const log = (line: string): void => { lines.push(line); if (!done) { done = true; put(jsonOf(root), team); commitTracked(root, '.alfred/variables.json'); } };
    const got = variables.set(root, ['ALFRED_CODE_AGENTS=cursor', 'ALFRED_CODE_HISTORY=9'], { env, log, scope: 'local' });
    assert.deepStrictEqual(got.refused, ['ALFRED_CODE_AGENTS']);
    assert.ok(lines.includes('!! variables: ALFRED_CODE_AGENTS - variables.json is tracked here; change it with the team - to choose for yourself alone, add --mine'), lines.join('\n'));
    assert.strictEqual(read(jsonOf(root)), team, 'byte-identical');
});

// A tracked file the tree lost with its folder (rm -rf .alfred) is still the team's: git is asked from the nearest folder that exists.
test('heldNameByGit: a lost data folder is asked from its nearest parent; nothing tracked and no repository are not held', (t) =>
{
    const { dir } = sandbox(t);
    const lost = project(dir, 'lost');
    git(lost, 'init', '-q');
    put(jsonOf(lost), '{ "History": "5" }\n');
    commitTracked(lost, '.alfred/variables.json');
    fs.rmSync(dataOf(lost), { recursive: true, force: true });
    assert.strictEqual(variables.heldNameByGit(dataOf(lost), 'variables.json'), 'variables.json', 'tracked, the folder gone');
    assert.strictEqual(variables.heldNameByGit(dataOf(lost), '.variables'), 'variables.json', 'the held name asked is not the one tracked');
    const fresh = project(dir, 'fresh');
    git(fresh, 'init', '-q');
    git(fresh, 'commit', '-q', '--allow-empty', '-m', 'base');
    assert.strictEqual(variables.heldNameByGit(dataOf(fresh), 'variables.json'), null, 'a repository that tracks nothing there');
    const bare = project(dir, 'bare');
    assert.strictEqual(variables.heldNameByGit(path.join(dataOf(bare), 'deeper'), 'variables.json'), null, 'no repository');
});

test('set at local scope refuses a tracked variables.json whose folder the tree lost, and writes no file', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    git(root, 'init', '-q');
    const team = '{\n  "History": "5"\n}\n';
    put(jsonOf(root), team);
    commitTracked(root, '.alfred/variables.json');
    fs.rmSync(dataOf(root), { recursive: true, force: true });
    const log = logger();
    const got = variables.set(root, ['ALFRED_CODE_SCORING_LEVEL=80'], { env, log, scope: 'local' });
    assert.deepStrictEqual(got.refused, ['ALFRED_CODE_SCORING_LEVEL']);
    assert.deepStrictEqual(log.lines, ['!! variables: ALFRED_CODE_SCORING_LEVEL - variables.json is tracked here; change it with the team']);
    assert.strictEqual(fs.existsSync(dataOf(root)), false, 'the folder is not re-created');
    // The negative: a repository that tracks nothing there takes a local write.
    const free = project(dir, 'free');
    git(free, 'init', '-q');
    git(free, 'commit', '-q', '--allow-empty', '-m', 'base');
    assert.deepStrictEqual(variables.set(free, ['ALFRED_CODE_SCORING_LEVEL=80'], { env, log: () => {}, scope: 'local' }).written, ['ALFRED_CODE_SCORING_LEVEL']);
    assert.deepStrictEqual(JSON.parse(read(jsonOf(free)) ?? 'null'), { ScoringLevel: '80' });
});

test('a local-scope install over a tracked variables.json whose folder the tree lost refuses in both steps; a fresh repo takes its values', POSIX_ONLY, () =>
{
    const { out, result } = seedRun('install', SEL, {
        plugins: PLUGINS, args: ['--scope', 'local', '--memory', 'custom', '--agents', 'cursor'],
        prepare: (repo) => { put(jsonOf(repo), '{\n  "Agents": ["claude"]\n}\n'); commitTracked(repo, '.alfred/variables.json'); fs.rmSync(dataOf(repo), { recursive: true, force: true }); },
        inspect: (repo) => ({ json: read(jsonOf(repo)), old: read(varsOf(repo)) }),
    });
    assert.match(out, /!! variables: ALFRED_CODE_MEMORY - variables\.json is tracked here; change it with the team/, out);
    assert.match(out, /!! variables: ALFRED_CODE_AGENTS - variables\.json is tracked here and the chain reads [^;]+; change it with the team/, out);
    assert.strictEqual(result.json, null, 'the team\'s file is not re-created with local values');
    assert.strictEqual(result.old, null);
    const free = seedRun('install', SEL, {
        plugins: PLUGINS, args: ['--scope', 'local', '--memory', 'custom', '--agents', 'cursor'],
        prepare: (repo) => { git(repo, 'commit', '-q', '--allow-empty', '-m', 'base'); },
        inspect: (repo) => ({ json: read(jsonOf(repo)), local: read(path.join(repo, '.claude', 'settings.local.json')) }),
    });
    assert.doesNotMatch(free.out, /is tracked here/, free.out);
    assert.ok(/"ALFRED_CODE_AGENTS": "cursor"|"Agents"/.test((free.result.local ?? '') + (free.result.json ?? '')), 'the run\'s own values land');
});

test('ignoreVerdict\'s default file is the held one: a rule that ignores variables.json answers for it', (t) =>
{
    const { dir } = sandbox(t);
    const root = project(dir);
    git(root, 'init', '-q');
    put(path.join(root, '.gitignore'), '.alfred/variables.json\n');
    put(jsonOf(root), '{}\n');
    assert.strictEqual(variables.ignoreVerdict(root, '.alfred').ignored, true);
    const bare = project(dir, 'bare');
    git(bare, 'init', '-q');
    put(path.join(bare, '.gitignore'), '.alfred/.variables\n');
    assert.strictEqual(variables.ignoreVerdict(bare, '.alfred').ignored, false, 'a fresh project is judged by the file a write makes next: variables.json');
});

test('set prints the file, line and column for a malformed variables.json and writes nothing', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    const broken = '{\n  "History": "5",\n  oops\n}\n';
    put(jsonOf(root), broken);
    const log = logger();
    const got = variables.set(root, ['ALFRED_CODE_HISTORY=9'], { env, log });
    assert.deepStrictEqual(got, { written: [], toLocal: [], toSettings: [], refused: ['ALFRED_CODE_HISTORY'] });
    assert.strictEqual(read(jsonOf(root)), broken, 'byte-identical');
    assert.deepStrictEqual(log.lines, ['!! variables: .alfred/variables.json is not valid JSON (line 3, column 3) - nothing was written']);
    const shown = cli(['set', '--root', root, 'ALFRED_CODE_HISTORY=9'], env);
    assert.strictEqual(shown.status, 1, shown.stderr);
    assert.match(shown.stdout + shown.stderr, /!! variables: \.alfred\/variables\.json is not valid JSON \(line 3, column 3\) - nothing was written/);
});

test('the refusals keep their words on a JSON file: only the file name differs from a .variables', (t) =>
{
    const { dir, env } = sandbox(t);
    const pairs = ['ALFRED_CODE_HOOKS_OFF=x', 'NOT_A_KEY=1', 'ALFRED_CODE_HISTORY=a\nb', `ALFRED_CODE_MEMORY=${TOKEN}`, 'word', 'ALFRED_CODE_SCORING_LEVEL=80'];
    const linesFor = (rel: string, plant: (root: string) => void): { refused: string[], lines: string[] } =>
    {
        const root = project(dir, rel);
        plant(root);
        const log = logger();
        const got = variables.set(root, pairs, { env, log });
        assert.deepStrictEqual(got.written, ['ALFRED_CODE_SCORING_LEVEL']);
        return { refused: got.refused, lines: log.lines };
    };
    const json = linesFor('json', (root) => put(jsonOf(root), '{}\n'));
    const old = linesFor('old', (root) => put(varsOf(root), ''));
    assert.deepStrictEqual(json.refused, ['ALFRED_CODE_HOOKS_OFF', 'NOT_A_KEY', 'ALFRED_CODE_HISTORY', 'ALFRED_CODE_MEMORY', '(a word)']);
    assert.deepStrictEqual(json.refused, old.refused);
    const same = (line: string): string => line.replace(/variables\.json|\.variables/g, '<file>');
    assert.deepStrictEqual(json.lines.map(same), old.lines.map(same));
    assert.ok(json.lines.includes('!! variables: ALFRED_CODE_HOOKS_OFF lives in .claude/settings.local.json - not written to variables.json'), json.lines.join('\n'));
    assert.ok(json.lines.includes('!! variables: ALFRED_CODE_HISTORY - a value is one line - not written'), json.lines.join('\n'));
    assert.ok(json.lines.includes('!! variables: ALFRED_CODE_MEMORY - the value has a credential\'s shape; a credential goes in the data root\'s .secrets - not written'), json.lines.join('\n'));
    assert.ok(json.lines.includes('!! variables: (a word) is no KEY=value pair - not written'), json.lines.join('\n'));
    assert.ok(json.lines.some((l) => /^!! variables: NOT_A_KEY is not one of the stack's variables - not written/.test(l)), json.lines.join('\n'));
    assert.ok(!json.lines.join('\n').includes(TOKEN), 'the value is in no line');
});

// A write that lands in another file than the one set asked for - a conversion that ran, or a .variables that appeared - is worded from the file it wrote.
// The log callback of an earlier pair runs before the write, so it stands for the other run that changes the folder in between.
test('set words its lines from the file write returns after a re-route', (t) =>
{
    const { dir, env } = sandbox(t);
    const routed = (rel: string, between: (root: string) => void): { got: SetResult, lines: string[], root: string } =>
    {
        const root = project(dir, rel);
        put(localOf(root), `${JSON.stringify({ env: { ALFRED_CODE_HISTORY: '3' } }, null, 2)}\n`);
        put(varsOf(root), 'ALFRED_CODE_MEMORY=custom\n'); // set asks for .variables: it is the held file when the pairs are read
        const lines: string[] = [];
        let done = false;
        const log = (line: string): void => { lines.push(line); if (!done) { done = true; between(root); } };
        const got = variables.set(root, ['ALFRED_CODE_HISTORY=9', 'ALFRED_CODE_SCORING_LEVEL=80'], { env, log });
        return { got, lines, root };
    };
    // A variables.json appears beside the .variables: the write lands there, and the line names it.
    const landed = routed('landed', (root) => put(jsonOf(root), '{}\n'));
    assert.deepStrictEqual(landed.got.written, ['ALFRED_CODE_SCORING_LEVEL']);
    assert.ok(landed.lines.includes('variables: ALFRED_CODE_SCORING_LEVEL written to .alfred/variables.json'), landed.lines.join('\n'));
    assert.deepStrictEqual(heldValues(dataOf(landed.root)), { ALFRED_CODE_SCORING_LEVEL: '80' });
    // The same, with a variables.json that is not valid: nothing is written, and the line names it with its position.
    const bad = routed('bad', (root) => put(jsonOf(root), '{\n  "History": "5",\n  oops\n}\n'));
    assert.deepStrictEqual(bad.got.refused, ['ALFRED_CODE_SCORING_LEVEL']);
    assert.ok(bad.lines.includes('!! variables: .alfred/variables.json is not valid JSON (line 3, column 3) - nothing was written'), bad.lines.join('\n'));
    assert.strictEqual(read(varsOf(bad.root)), 'ALFRED_CODE_MEMORY=custom\n', 'the .variables is untouched');
});

test('set refuses a write to variables.json while only .variables stands, and says the values are in .variables', (t) =>
{
    const { dir, env } = sandbox(t);
    const root = project(dir);
    put(localOf(root), `${JSON.stringify({ env: { ALFRED_CODE_HISTORY: '3' } }, null, 2)}\n`);
    const lines: string[] = [];
    let done = false;
    // set asks for variables.json (neither file stands); a .variables appears before the write.
    const log = (line: string): void => { lines.push(line); if (!done) { done = true; put(varsOf(root), 'ALFRED_CODE_MEMORY=custom\n'); } };
    const got = variables.set(root, ['ALFRED_CODE_HISTORY=9', 'ALFRED_CODE_SCORING_LEVEL=80'], { env, log });
    assert.deepStrictEqual(got.refused, ['ALFRED_CODE_SCORING_LEVEL']);
    assert.ok(lines.includes('!! variables: .alfred/variables.json was not written - the values are in .variables until the update converts it'), lines.join('\n'));
    assert.strictEqual(read(jsonOf(root)), null, 'no variables.json is made beside the .variables');
    assert.strictEqual(read(varsOf(root)), 'ALFRED_CODE_MEMORY=custom\n');
});

test('fileOf in a linked worktree answers the held file of the place that has one: its own variables.json over the main worktree\'s .variables', (t) =>
{
    const { dir, env } = sandbox(t);
    const main = project(dir, 'main');
    git(main, 'init', '-q');
    git(main, 'commit', '-q', '--allow-empty', '-m', 'base');
    put(varsOf(main), 'ALFRED_CODE_HISTORY=5\n');
    const wt = path.join(dir, 'wt');
    git(main, 'worktree', 'add', '-q', '--detach', wt);
    assert.strictEqual(variables.fileOf(wt, { env }), varsOf(main), 'no file of its own: the main worktree\'s held file');
    put(jsonOf(wt), '{}\n');
    assert.strictEqual(variables.fileOf(wt, { env }), jsonOf(wt), 'a variables.json of its own beats the main worktree\'s .variables');
    fs.rmSync(jsonOf(wt));
    fs.rmSync(varsOf(main));
    put(jsonOf(main), '{ "History": "5" }\n');
    assert.strictEqual(variables.fileOf(wt, { env }), jsonOf(main), 'the main worktree\'s variables.json');
    fs.rmSync(jsonOf(main));
    assert.strictEqual(variables.fileOf(wt, { env }), jsonOf(wt), 'neither: the checkout\'s variables.json, which a write makes');
});

// trackedState asks git from the nearest folder that exists, with the path below it; a folder the tree lost is part of that
// path, and a data root named with a glob character must be read as the exact name, not as a pattern over other folders.
function trackedPair(t: TestContext, folder: string, lost: string): string
{
    const { dir } = sandbox(t);
    const root = path.join(dir, 'repo');
    fs.mkdirSync(root);
    git(root, 'init', '-q');
    put(path.join(root, folder, 'variables.json'), '{}\n');
    git(root, 'add', '-f', '--', `${folder}/variables.json`);
    git(root, 'commit', '-qm', 'values');
    return path.join(root, lost, 'variables.json');
}

test('trackedState reads a lost data root named with [ as an exact path: a sibling it would match is not it', (t) =>
{
    const file = trackedPair(t, 'data', 'd[a]ta');
    assert.strictEqual(variablesModule.trackedState(file), 'untracked', 'd[a]ta is no pattern over data');
});

test('trackedState finds a tracked file under a lost data root named with [', (t) =>
{
    const file = trackedPair(t, 'd[a]ta', 'd[a]ta');
    fs.rmSync(path.dirname(file), { recursive: true });
    assert.strictEqual(variablesModule.trackedState(file), 'tracked', 'the exact name is looked up');
});

const NO_STAR_NAMES = { skip: process.platform === 'win32' && 'Windows has no * or ? in a file name' };
test('trackedState reads a lost data root named with * or ? as an exact path', NO_STAR_NAMES, (t) =>
{
    assert.strictEqual(variablesModule.trackedState(trackedPair(t, 'data', '*')), 'untracked', '* is no wildcard');
    assert.strictEqual(variablesModule.trackedState(trackedPair(t, 'data', 'd?ta')), 'untracked', '? is no wildcard');
});
