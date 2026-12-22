// update-preflight-agents.test.mts - the `agents:` line of --snapshot in every state (T12 of agent-targets).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { putWorkspace } from './workspace-fixture.mts';
import { run, scaffold } from './update-preflight-fixture.mts';
import { agentsNoteAt, claudeServedAt, readAgents, teamAgents } from '../scripts/install/agents-read.mts';
import { claudeServed } from '../stack/hooks/layout-variables.mts';
import { BROKEN_LOCAL, UNREAD_TEAM, YOURS_UNKNOWN, layTeam, localText, teamText } from './agents-mine-fixture.mts';

// `preflight({ variables, told })` lays a stamped project - `variables` the ALFRED_CODE_AGENTS value or null, `told` the
// stamp's told-tracked entries - runs --snapshot with no stack env, and returns stdout.
function preflight({ variables, told }: { variables: string | null; told: string[] }): string
{
    const stamp = `sha: aaa111\nversion: 0.2.60\n${told.length ? `told-tracked: ${told.join(',')}\n` : ''}`;
    const s = scaffold({ settings: { env: {} }, stamp });
    if (variables !== null)
    {
        fs.mkdirSync(path.join(s.install, '.alfred'), { recursive: true });
        fs.writeFileSync(path.join(s.install, '.alfred', '.variables'), `ALFRED_CODE_AGENTS=${variables}\n`);
    }
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(s.install, 'no-account') };
    for (const k of Object.keys(env)) if (k.startsWith('ALFRED_CODE_')) delete env[k];
    return run(['--snapshot', s.snap, '--root', s.install, '--fixture', s.fixtureFile], env).out;
}

const ROWS: [string | null, string[], RegExp][] = [
    [null,     [],               /^agents: absent, not asked$/m],
    [null,     ['agents-asked'], /^agents: absent, asked$/m],
    ['',       [],               /^agents: absent, not asked$/m],
    ['cursor', [],               /^agents: cursor \(saved\)$/m],
    ['cursor', ['agents-asked'], /^agents: cursor \(saved\)$/m],
    ['claude,cursor', [],        /^agents: claude,cursor \(saved\)$/m],
    ['vscode', [],               /^agents: invalid, not asked\n!! ALFRED_CODE_AGENTS is 'vscode'/m],
    ['vscode', ['agents-asked'], /^agents: invalid, asked\n!! ALFRED_CODE_AGENTS is 'vscode'/m],
    ['Cursor', ['x-other'],      /^agents: invalid, not asked\n!! ALFRED_CODE_AGENTS is 'Cursor'/m],
];
test('preflight: the agents line in every state', () =>
{
    for (const [variables, told, want] of ROWS) assert.match(preflight({ variables, told }), want, JSON.stringify([variables, told]));
});

test('preflight: the agents line sits before env-keys, once', () =>
{
    const out = preflight({ variables: 'cursor', told: [] });
    assert.strictEqual(out.split('\n').filter((l) => l.startsWith('agents:')).length, 1, out);
    assert.ok(out.indexOf('\nenv-keys: ') > -1, 'the env-keys line is there, so the order below compares two real positions');
    assert.ok(out.indexOf('\nagents: ') < out.indexOf('\nenv-keys: '), out);
});

// A workspace child reads the root's value through the chain, and the account's settings.json env too - the installer's own read
// (install/agents-read.mts), so the preflight never asks a project the installer would serve from an inherited value.
function inherited({ at, value }: { at: 'root' | 'account'; value: string }): string
{
    const s = scaffold({ settings: { env: {} } });
    const root = path.dirname(s.install);
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'sha: aaa111\nversion: 0.2.60\n');
    execFileSync('git', ['init', '-q', s.install]);
    putWorkspace(root, { children: ['project'] });
    putWorkspace(s.install, { parent: '..' });
    const account = path.join(root, 'acct');
    if (at === 'root')
    {
        fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
        fs.writeFileSync(path.join(root, '.alfred', '.variables'), `ALFRED_CODE_AGENTS=${value}\n`);
    }
    else
    {
        fs.mkdirSync(account, { recursive: true });
        fs.writeFileSync(path.join(account, 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_AGENTS: value } }));
    }
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: account, ALFRED_CODE_WORKSPACE: '1' };
    for (const k of Object.keys(env)) if (k.startsWith('ALFRED_CODE_') && k !== 'ALFRED_CODE_WORKSPACE') delete env[k];
    return run(['--snapshot', s.snap, '--root', s.install, '--fixture', s.fixtureFile], env).out;
}
test('preflight: a workspace child reads the root\'s value, and the account settings value, as the installer does', () =>
{
    assert.match(inherited({ at: 'root', value: 'cursor' }), /^agents: cursor \(saved\)$/m);
    assert.match(inherited({ at: 'root', value: 'vscode' }), /^agents: invalid, not asked\n!! ALFRED_CODE_AGENTS is 'vscode'/m);
    assert.match(inherited({ at: 'account', value: 'cursor' }), /^agents: cursor \(saved\)$/m);
});

// A joined child whose workspace root holds the team's value - what `teamAgents` reads for a developer there.
function joined(): { root: string; child: string; acct: string }
{
    const s = scaffold({ settings: { env: {} } });
    const root = path.dirname(s.install);
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'sha: aaa111\nversion: 0.2.60\n');
    execFileSync('git', ['init', '-q', s.install]);
    putWorkspace(root, { children: ['project'] });
    putWorkspace(s.install, { parent: '..' });
    fs.writeFileSync(path.join(root, '.alfred', 'variables.json'), JSON.stringify({ Agents: ['claude'] }));
    // An empty account folder: the read must not reach the machine's own settings.json.
    const acct = path.join(root, 'acct');
    fs.mkdirSync(acct, { recursive: true });
    return { root, child: s.install, acct };
}
const putLocal = (child: string, env: Record<string, string>): void =>
{
    fs.mkdirSync(path.join(child, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(child, '.claude', 'settings.local.json'), JSON.stringify({ env }));
};

test('teamAgents: a joined child reads the root\'s team value, not its own settings.local.json', () =>
{
    const { child, acct } = joined();
    putLocal(child, { ALFRED_CODE_AGENTS: 'cursor' });
    const t = teamAgents(child, { dataRoot: '.alfred', configDir: acct });
    assert.deepStrictEqual([t.value, t.from], ['claude', '..']);
    assert.strictEqual(readAgents(child, { dataRoot: '.alfred', configDir: acct }).value, 'cursor');
});

test('teamAgents: a developer\'s ALFRED_CODE_WORKSPACE=0 stops the member walk, as the full read does (Finding 15)', () =>
{
    const { child, acct } = joined();
    const o = { dataRoot: '.alfred', configDir: acct };
    putLocal(child, { ALFRED_CODE_WORKSPACE: '0' });
    const t = teamAgents(child, o);
    assert.deepStrictEqual([t.value, t.saved], ['claude,cursor', false]);
    assert.strictEqual(readAgents(child, o).saved, false);
    // the same switch in the account file alone
    putLocal(child, {});
    assert.deepStrictEqual([teamAgents(child, o).value, teamAgents(child, o).from], ['claude', '..']);
    fs.writeFileSync(path.join(acct, 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_WORKSPACE: '0' } }));
    assert.strictEqual(teamAgents(child, o).saved, false);
    assert.strictEqual(readAgents(child, o).saved, false);
});

// The name line's `update=agents-only` gate reads as the installer does: an exported value with nothing saved leaves the ask.
test('preflight: an exported ALFRED_CODE_AGENTS=cursor with nothing saved leaves the name ask (update=ask, not agents-only)', () =>
{
    const s = scaffold({ settings: { env: {} }, stamp: 'sha: aaa111\nversion: 0.2.60\n' });
    fs.writeFileSync(path.join(s.install, 'CLAUDE.md'), '# team\n');
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(s.install, 'no-account'), ALFRED_CODE_AGENTS: 'cursor' };
    for (const out of [run(['--snapshot', s.snap, '--root', s.install, '--fixture', s.fixtureFile], env).out, run(['--offers', '--root', s.install], env).out])
        assert.doesNotMatch(out, /update=agents-only/, out);
});

test('claudeServedAt: the saved value decides, an exported one does not, and a read that throws serves Claude Code', () =>
{
    const s = scaffold({ settings: { env: {} }, stamp: 'sha: aaa111\nversion: 0.2.60\n' });
    const account = path.join(s.install, 'no-account');
    const before = process.env.ALFRED_CODE_AGENTS;
    process.env.ALFRED_CODE_AGENTS = 'cursor';
    try
    {
        assert.strictEqual(claudeServedAt(s.install, { configDir: account }), true, 'an exported value is no saved choice');
        fs.mkdirSync(path.join(s.install, '.alfred'), { recursive: true });
        fs.writeFileSync(path.join(s.install, '.alfred', '.variables'), 'ALFRED_CODE_AGENTS=cursor\n');
        assert.strictEqual(claudeServedAt(s.install, { configDir: account }), false);
        assert.strictEqual(claudeServedAt(undefined as unknown as string), true, 'a throwing read serves Claude Code');
    }
    finally { if (before === undefined) delete process.env.ALFRED_CODE_AGENTS; else process.env.ALFRED_CODE_AGENTS = before; }
});

// With CLAUDE_CONFIG_DIR and HOME unset the account folder is the installer's own rule (stamp-install.mts accountDir): USERPROFILE.
// HOME is unset so `os.homedir()` (the passwd entry on macOS and Linux, USERPROFILE on Windows) differs from the rule on every OS: with HOME set it already read HOME on POSIX and the case passed before the fix.
test('preflight: with CLAUDE_CONFIG_DIR and HOME unset the agents read takes USERPROFILE\'s .claude', () =>
{
    const s = scaffold({ settings: { env: {} } });
    const profile = path.join(path.dirname(s.install), 'profile');
    fs.mkdirSync(path.join(profile, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(profile, '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_AGENTS: 'cursor' } }));
    const env: NodeJS.ProcessEnv = { ...process.env, USERPROFILE: profile };
    delete env.CLAUDE_CONFIG_DIR;
    delete env.HOME;
    for (const k of Object.keys(env)) if (k.startsWith('ALFRED_CODE_')) delete env[k];
    assert.match(run(['--snapshot', s.snap, '--root', s.install, '--fixture', s.fixtureFile], env).out, /^agents: cursor \(saved\)$/m);
});

// The agents readers other than the preflight (status, variables.js agents, the hud, the marketplace gate, the library check, the mode hook) pass the
// account folder as CLAUDE_CONFIG_DIR or nothing. With nothing they read the installer's own rule (stamp-install.mts accountDir): HOME, else USERPROFILE -
// the one settings.json the preflight reads. HOME is unset in the first case and apart from USERPROFILE in the second, so `os.homedir()` (the passwd entry,
// or USERPROFILE on Windows) is another folder than the rule on every OS.
test('agents readers: with no configDir they read the account folder the preflight reads (HOME, else USERPROFILE)', () =>
{
    const s = scaffold({ settings: { env: {} }, stamp: 'sha: aaa111\nversion: 0.2.60\n' });
    const base = path.dirname(s.install);
    const write = (dir: string, value: string): void =>
    {
        fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_AGENTS: value } }));
    };
    const home = path.join(base, 'acct-home');
    const profile = path.join(base, 'acct-profile');
    write(home, 'cursor');
    write(profile, 'claude');
    const keep = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
    const set = (name: keyof typeof keep, value: string | undefined): void => { if (value === undefined) delete process.env[name]; else process.env[name] = value; };
    try
    {
        delete process.env.CLAUDE_CONFIG_DIR;
        const reads = (): { value: string; served: boolean; hookServed: boolean; note: string } =>
            ({ value: readAgents(s.install, {}).value, served: claudeServedAt(s.install), hookServed: claudeServed(s.install), note: agentsNoteAt(s.install) });
        // HOME set: it wins over USERPROFILE
        set('HOME', home); set('USERPROFILE', profile);
        assert.deepStrictEqual(reads(), { value: 'cursor', served: false, hookServed: false, note: '' }, 'HOME and USERPROFILE apart: HOME');
        // HOME unset: USERPROFILE
        set('HOME', undefined); set('USERPROFILE', home);
        assert.deepStrictEqual(reads(), { value: 'cursor', served: false, hookServed: false, note: '' }, 'HOME unset: USERPROFILE');
        // a named configDir still wins
        assert.strictEqual(readAgents(s.install, { configDir: path.join(profile, '.claude') }).value, 'claude');
    }
    finally { for (const name of Object.keys(keep) as (keyof typeof keep)[]) set(name, keep[name]); }
});

// The preflight's agents lines over a team project: the team file and the developer's own settings.local.json as file texts.
function teamPreflight(o: Parameters<typeof layTeam>[1] & { told?: string[] }): string[]
{
    const stamp = `sha: aaa111\nversion: 0.2.60\n${o.told ? `told-tracked: ${o.told.join(',')}\n` : ''}`;
    const s = scaffold({ settings: { env: {} }, stamp });
    layTeam(s.install, o);
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(s.install, 'no-account') };
    for (const k of Object.keys(env)) if (k.startsWith('ALFRED_CODE_')) delete env[k];
    const out = run(['--snapshot', s.snap, '--root', s.install, '--fixture', s.fixtureFile], env).out;
    return out.split('\n').filter((l) => l.startsWith('agents:') || l.startsWith('!! ALFRED_CODE_AGENTS'));
}

test('preflight: the agents line adds yours in a team project (D12)', () =>
{
    const local = localText('cursor');
    assert.deepStrictEqual(teamPreflight({ team: teamText('claude', 'cursor'), local }), ['agents: claude,cursor (saved; yours cursor)']);
    assert.deepStrictEqual(teamPreflight({ team: teamText(), local }), ['agents: absent, not asked (yours cursor)']);
    assert.deepStrictEqual(teamPreflight({ team: teamText(), local, told: ['agents-asked'] }), ['agents: absent, asked (yours cursor)']);
    const bad = teamPreflight({ team: teamText('claude'), local: localText('Cursor') });
    assert.strictEqual(bad[0], 'agents: claude (saved; yours invalid)');
    assert.match(bad[1] as string, /^!! ALFRED_CODE_AGENTS is 'Cursor'/);
});

test('preflight: a project-scope answer in settings.local.json outside a team project is not yours', () =>
{
    assert.deepStrictEqual(teamPreflight({ team: teamText('claude'), local: localText('cursor'), tracked: false }), ['agents: cursor (saved)']);
});

test('preflight: a team file that gives no value is unknown, never absent', () =>
{
    for (const [text, why] of UNREAD_TEAM)
    {
        const unread = `^agents: unknown - variables\\.json cannot be read \\(${why}\\)`;
        const alone = teamPreflight({ team: text });
        assert.match(alone[0] as string, new RegExp(`${unread}$`), text);
        assert.strictEqual(alone.length, 1, text);
        assert.match(teamPreflight({ team: text, tracked: false })[0] as string, new RegExp(`${unread}$`), text);
        assert.match(teamPreflight({ team: text, local: localText('cursor') })[0] as string, new RegExp(`${unread} \\(yours cursor\\)$`), text);
    }
});

test('preflight: an unreadable settings.local.json in a team project is not no value of yours', () =>
{
    assert.deepStrictEqual(teamPreflight({ team: teamText('claude'), local: BROKEN_LOCAL }), [`agents: claude (saved; yours ${YOURS_UNKNOWN})`]);
    assert.deepStrictEqual(teamPreflight({ team: teamText(), local: BROKEN_LOCAL }), [`agents: absent, not asked (yours ${YOURS_UNKNOWN})`]);
});
