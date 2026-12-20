// update-preflight-agents.test.mts - the `agents:` line of --snapshot in every state (T12 of agent-targets).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { putWorkspace } from './workspace-fixture.mts';
import { run, scaffold } from './update-preflight-fixture.mts';
import { claudeServedAt } from '../scripts/install/agents-read.mts';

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
    ['vscode', [],               /^agents: absent, not asked\n!! ALFRED_CODE_AGENTS is 'vscode'/m],
    ['vscode', ['agents-asked'], /^agents: absent, asked\n!! ALFRED_CODE_AGENTS is 'vscode'/m],
    ['Cursor', ['x-other'],      /^agents: absent, not asked\n!! ALFRED_CODE_AGENTS is 'Cursor'/m],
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
    assert.match(inherited({ at: 'root', value: 'vscode' }), /^agents: absent, not asked\n!! ALFRED_CODE_AGENTS is 'vscode'/m);
    assert.match(inherited({ at: 'account', value: 'cursor' }), /^agents: cursor \(saved\)$/m);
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

// With CLAUDE_CONFIG_DIR unset the account folder is the installer's own rule (stamp-install.mts accountDir): HOME, else USERPROFILE.
test('preflight: with CLAUDE_CONFIG_DIR unset the agents read takes HOME\'s .claude', () =>
{
    const s = scaffold({ settings: { env: {} } });
    const home = path.join(path.dirname(s.install), 'home');
    const other = path.join(path.dirname(s.install), 'profile');
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(other, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_AGENTS: 'cursor' } }));
    fs.writeFileSync(path.join(other, '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_AGENTS: 'claude' } }));
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: other };
    delete env.CLAUDE_CONFIG_DIR;
    for (const k of Object.keys(env)) if (k.startsWith('ALFRED_CODE_')) delete env[k];
    assert.match(run(['--snapshot', s.snap, '--root', s.install, '--fixture', s.fixtureFile], env).out, /^agents: cursor \(saved\)$/m);
});
