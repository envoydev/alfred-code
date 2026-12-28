// The four walks that show the agents choice, each through its real script: `variables.js agents`, the update preflight, status and validate.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { scaffold } from './update-preflight-fixture.mts';
import { putWorkspace } from './workspace-fixture.mts';
import { BROKEN_LOCAL, YOURS_UNKNOWN, layTeam, localText, teamText } from './agents-mine-fixture.mts';

const ROOT = path.join(import.meta.dirname, '..');
const script = (name: string): string => path.join(ROOT, 'scripts', name);

interface Laid { root: string; snap: string; fixtureFile: string }
interface Lay { team: string; local?: string; tracked?: boolean; shared?: string }

function lay(o: Lay): Laid
{
    const s = scaffold({ stamp: 'sha: aaa111\nversion: 0.2.60\n' });
    layTeam(s.install, o);
    if (o.shared !== undefined) fs.writeFileSync(path.join(s.install, '.claude', 'settings.json'), o.shared);
    return { root: s.install, snap: s.snap, fixtureFile: s.fixtureFile };
}

// No stack env and an empty account folder; `bin` goes before PATH.
function envOf(at: Laid, bin?: string): NodeJS.ProcessEnv
{
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(at.root, 'no-account') };
    for (const key of Object.keys(env)) if (key.startsWith('ALFRED_CODE_')) delete env[key];
    if (bin) env.PATH = `${bin}${path.delimiter}${env.PATH}`;
    return env;
}
const call = (at: Laid, args: string[], bin?: string): string => execFileSync(process.execPath, args, { encoding: 'utf8', env: envOf(at, bin), cwd: at.root, stdio: ['ignore', 'pipe', 'pipe'] });

const AGENTS_LINES = /^(agents:|team:|variables: \S+ cannot be read|!! ALFRED_CODE_AGENTS)/;
const picked = (out: string): string[] => out.split('\n').filter((line) => AGENTS_LINES.test(line));

const variablesAgents = (at: Laid, bin?: string): string[] => call(at, [script('variables.js'), 'agents', '--root', at.root], bin).trimEnd().split('\n');
const preflight = (at: Laid, bin?: string): string[] => picked(call(at, [script('update-preflight.js'), '--snapshot', at.snap, '--root', at.root, '--fixture', at.fixtureFile], bin));
const status = (at: Laid, bin?: string): string[] => picked(call(at, [script('status-tables.js'), '--root', at.root, '--areas', 'general'], bin));
const validate = (at: Laid, bin?: string): string => call(at, [script('variables.js'), 'env', '--root', at.root, '--catalog', path.join(ROOT, 'meta', 'environment.json'),
    '--migrations', path.join(ROOT, 'meta', 'migrations.json'), '--for', 'validate'], bin);

// The agents lines of all four, `variables.js agents` without its two fact lines.
const all = (at: Laid): Record<'agents' | 'preflight' | 'status' | 'validate', string[]> =>
    ({ agents: picked(variablesAgents(at).join('\n')), preflight: preflight(at), status: status(at), validate: picked(validate(at)) });
const teamFile = (at: Laid): string => variablesAgents(at).at(-1) as string;

const YOURS = 'agents: cursor (yours, .claude/settings.local.json)';
const TEAM = 'team: claude (.alfred/variables.json)';
const BROKEN = '{ not json';
const WHY_BROKEN = 'not valid JSON, line \\d+, column \\d+';
const HOOKS_BAD = (env: Record<string, string>): string => JSON.stringify({ env, hooks: { Stop: 'x' } });

test('1: a developer value is read whatever the shape of the hooks block beside it', () =>
{
    const held = all(lay({ team: teamText('claude'), local: HOOKS_BAD({ ALFRED_CODE_AGENTS: 'cursor' }) }));
    assert.deepStrictEqual(held, { agents: [YOURS, TEAM], preflight: ['agents: claude (saved; yours cursor)'], status: [YOURS, TEAM], validate: [YOURS, TEAM] });
    const none = all(lay({ team: teamText('claude'), local: HOOKS_BAD({}) }));
    assert.deepStrictEqual(none, { agents: ['agents: claude (saved)'], preflight: ['agents: claude (saved)'], status: ['agents: claude (saved)'], validate: [] });
});

test('2: outside a team project a value from settings.local.json keeps its line, and the unread file follows', () =>
{
    const at = lay({ team: BROKEN, local: localText('cursor'), tracked: false });
    const got = all(at);
    for (const [name, lines] of Object.entries(got))
    {
        assert.strictEqual(lines.length, 2, name);
        assert.strictEqual(lines[0], 'agents: cursor (saved)', name);
        assert.match(lines[1] as string, new RegExp(`^variables: variables\\.json cannot be read \\(${WHY_BROKEN}\\)$`), name);
    }
    assert.strictEqual(teamFile(at), 'team-file: no');
    const bad = all(lay({ team: BROKEN, local: localText('Cursor'), tracked: false }));
    assert.match(bad.agents[0] as string, /^agents: invalid - /);
    assert.match(bad.preflight[0] as string, /^agents: invalid, not asked$/);
    for (const [name, lines] of Object.entries(bad)) assert.match(lines.at(-1) as string, /^variables: variables\.json cannot be read /, name);
});

test('4, 5: the preflight says invalid over a malformed team value and names the file of each bad value', () =>
{
    const said = "!! ALFRED_CODE_AGENTS is 'Claude' - it takes claude, cursor or claude,cursor";
    assert.deepStrictEqual(preflight(lay({ team: teamText('Claude') })), ['agents: invalid, not asked', `${said} (in .alfred/variables.json)`]);
    assert.deepStrictEqual(preflight(lay({ team: teamText('Claude'), local: localText('cursor') })),
        ['agents: invalid, not asked (yours cursor)', `${said} (in .alfred/variables.json)`]);
    const mine = preflight(lay({ team: teamText('claude'), local: localText('Cursor') }));
    assert.strictEqual(mine[0], 'agents: claude (saved; yours invalid)');
    assert.match(mine[1] as string, /\(in \.claude\/settings\.local\.json\)$/);
    assert.match(preflight(lay({ team: teamText(), shared: localText('Cursor') }))[1] as string, /\(in \.claude\/settings\.json\)$/);
});

const badAccount = (o: Parameters<typeof lay>[0]): Laid =>
{
    const at = lay(o);
    fs.mkdirSync(path.join(at.root, 'no-account'), { recursive: true });
    fs.writeFileSync(path.join(at.root, 'no-account', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_AGENTS: 'Cursor' } }));
    return at;
};

test('variables.js agents names the file of an invalid value, own or account', () =>
{
    const said = "!! ALFRED_CODE_AGENTS is 'Cursor' - it takes claude, cursor or claude,cursor";
    assert.ok(variablesAgents(lay({ team: teamText('claude'), local: localText('Cursor') })).includes(`${said} (in .claude/settings.local.json)`));
    assert.ok(variablesAgents(badAccount({ team: teamText() })).includes(`${said} (in the account settings.json)`));
});

test('the preflight asks nothing about the team over an invalid account value and no team key', () =>
{
    assert.strictEqual(preflight(badAccount({ team: teamText() }))[0], 'agents: invalid, account');
    // Outside a team project the answer writes the project's own key, which outranks the account: asked as before.
    assert.strictEqual(preflight(badAccount({ team: teamText(), tracked: false }))[0], 'agents: invalid, not asked');
});

// A git that answers 128 for every ls-files and records each call.
function failingGit(): { bin: string; calls: () => number }
{
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-git-'));
    process.on('exit', () => fs.rmSync(bin, { recursive: true, force: true }));
    const log = path.join(bin, 'calls');
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *ls-files*variables.json|*ls-files*.variables) echo x >> "${log}"; exit 128;; esac\nexec ${real} "$@"\n`, { mode: 0o755 });
    return { bin, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0) };
}

test('6: a git that does not answer costs each display one call for the variables file', { skip: process.platform === 'win32' }, () =>
{
    const at = lay({ team: teamText('claude'), local: localText('cursor') });
    for (const [name, show] of Object.entries({ agents: variablesAgents, status }))
    {
        const git = failingGit();
        show(at, git.bin);
        assert.strictEqual(git.calls(), 1, name);
    }
});

test('7: a developer value of blanks is no value - the team\'s shows', () =>
{
    const at = lay({ team: teamText('claude'), local: localText('  ') });
    assert.deepStrictEqual(all(at), { agents: ['agents: claude (saved)'], preflight: ['agents: claude (saved)'], status: ['agents: claude (saved)'], validate: [] });
});

test('9: a broken file of a workspace member does not make the team-file key unknown', () =>
{
    const at = lay({ team: teamText() });
    const parent = path.dirname(at.root);
    fs.mkdirSync(path.join(parent, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(parent, '.claude', 'alfred-code.stamp'), 'sha: aaa111\nversion: 0.2.60\n');
    putWorkspace(parent, { children: ['project'] });
    putWorkspace(at.root, { parent: '..' });
    fs.writeFileSync(path.join(parent, '.alfred', 'variables.json'), BROKEN);
    const lines = variablesAgents(at);
    assert.match(lines[0] as string, /^agents: unknown - variables\.json of \.\. cannot be read /, lines.join('\n'));
    assert.strictEqual(lines.at(-1), 'team-file: yes - key absent');
});

test('10: a settings.json that does not parse is unknown where the team value could sit in it', () =>
{
    const unread = 'unknown - \\.claude/settings\\.json cannot be read \\(not valid JSON\\)';
    const at = lay({ team: teamText(), shared: BROKEN });
    for (const [name, lines] of Object.entries(all(at))) assert.match(lines.join('\n'), new RegExp(`^agents: ${unread}$`), name);
    assert.strictEqual(teamFile(at), 'team-file: yes - key unknown');
    const held = all(lay({ team: teamText(), shared: BROKEN, local: localText('cursor') }));
    assert.match(held.agents.join('\n'), new RegExp(`^agents: cursor \\(yours, \\.claude/settings\\.local\\.json\\)\nteam: ${unread}$`));
    assert.deepStrictEqual(all(lay({ team: teamText('claude'), shared: BROKEN })).status, ['agents: claude (saved)'], 'the file holds the value: settings.json is not asked');
});

test('1: a settings.local.json that is no object is still unknown', () =>
{
    const at = lay({ team: teamText('claude'), local: BROKEN_LOCAL });
    assert.deepStrictEqual(status(at), [`agents: ${YOURS_UNKNOWN}`, TEAM]);
    assert.deepStrictEqual(status(lay({ team: teamText('claude'), local: '[1]' })),
        ['agents: unknown - .claude/settings.local.json cannot be read (not a settings object)', TEAM]);
});

// Item 3: the row validate offers for a bad value, applied as step 10 applies its `accept` cell.
function accept(at: Laid): string[]
{
    const row = validate(at).split('\n').find((line) => line.includes('ALFRED_CODE_AGENTS') && line.includes('INVALID'));
    assert.ok(row, validate(at));
    const cell = row.split('|').map((c) => c.trim()).find((c) => /^ALFRED_CODE_AGENTS=[a-z,]*( --mine)?$/.test(c));
    assert.ok(cell, row);
    const [pair, mine] = cell.split(' ') as [string, string?];
    const args = mine ? [pair, mine] : [pair];
    call(at, [script('variables.js'), 'set', '--root', at.root, '--scope', 'project', ...args]);
    return args;
}
const held = (at: Laid): string => fs.readFileSync(path.join(at.root, '.alfred', 'variables.json'), 'utf8');
const ignoreLocal = (at: Laid): void => fs.writeFileSync(path.join(at.root, '.git', 'info', 'exclude'), '.claude/settings.local.json\n');

test('3: the accept value of a bad developer value writes their file and leaves the team\'s', () =>
{
    for (const [team, want] of [[teamText('claude'), 'claude'], [teamText(), 'claude,cursor']] as const)
    {
        const at = lay({ team, local: localText('Cursor') });
        ignoreLocal(at);
        assert.deepStrictEqual(accept(at), [`ALFRED_CODE_AGENTS=${want}`, '--mine']);
        assert.strictEqual(held(at), team, 'the team file\'s bytes are the same');
        assert.strictEqual(JSON.parse(fs.readFileSync(path.join(at.root, '.claude', 'settings.local.json'), 'utf8')).env.ALFRED_CODE_AGENTS, want);
        assert.doesNotMatch(validate(at), /Cursor/);
    }
});

test('3: the accept value of a bad team value stays the plain set', () =>
{
    const at = lay({ team: teamText('Claude') });
    assert.deepStrictEqual(accept(at), ['ALFRED_CODE_AGENTS=']);
});
