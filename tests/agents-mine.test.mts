// --agents-mine: the D3 checks, the served value and the one team-project test (scripts/install/agents-mine.mts).
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { agentsBothLines, parseAgents } from '../stack/hooks/layout-variables.mts';
import type { AgentsRead } from '../stack/hooks/layout-variables.mts';
import type { AgentsChoice } from '../scripts/install/agents-step.mts';
import { AGENTS_MINE_REMOVE, AGENTS_MINE_TEAM, agentsShown, bitsDiffer, ignoreExit, mineRefusal, servedAgents, teamState, teamTracked } from '../scripts/install/agents-mine.mts';
import { BROKEN_LOCAL, UNREAD_TEAM, YOURS_UNKNOWN, layTeam, localText, teamText } from './agents-mine-fixture.mts';

const temp = (t: test.TestContext): string =>
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-mine-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    return root;
};

test('mineRefusal: the D3 order and lines', () =>
{
    assert.strictEqual(mineRefusal({ team: 'untracked', ignored: 0, unusable: '' }), "!! agents: variables.json is not the team's here - pass --agents");
    // git could not say for ls-files, while check-ignore answered 0: refused, never written
    assert.strictEqual(mineRefusal({ team: 'unknown', ignored: 0, unusable: '' }), "!! agents: git could not say whether variables.json is the team's here - your own choice is not written");
    assert.strictEqual(mineRefusal({ team: 'tracked', ignored: 1, unusable: '' }), '!! agents: git does not ignore .claude/settings.local.json here - your own choice is not written; add it to .gitignore');
    for (const ignored of [128, null]) assert.strictEqual(mineRefusal({ team: 'tracked', ignored, unusable: '' }), '!! agents: git could not say whether .claude/settings.local.json is ignored - your own choice is not written');
    assert.strictEqual(mineRefusal({ team: 'tracked', ignored: 0, unusable: 'not valid JSON' }), '!! agents: .claude/settings.local.json is not valid JSON - your own choice is not written');
    assert.strictEqual(mineRefusal({ team: 'tracked', ignored: 0, unusable: '' }), '');
    assert.match(mineRefusal({ team: 'untracked', ignored: 1, unusable: 'not writable' }), /variables\.json is not the team's/);
    assert.match(mineRefusal({ team: 'tracked', ignored: 1, unusable: 'not writable' }), /does not ignore/);
});
const choiceOf = (value: string, source: AgentsChoice['source']): AgentsChoice => { const r = parseAgents(value); return { value: r.value, claude: r.claude, cursor: r.cursor, source, dropped: false }; };
const fullOf = (value: string | undefined, from: string): AgentsRead => ({ ...parseAgents(value), from });
test('bitsDiffer: an absent team key is no pick for the Cursor pass, a pick of claude for the native pass (Finding 13)', () =>
{
    const team: AgentsChoice = { ...parseAgents(undefined), source: 'default - both', dropped: false };
    const mine = (value: string): AgentsChoice => choiceOf(value, 'yours');
    assert.deepStrictEqual(bitsDiffer(team, mine('cursor')), { claude: true, cursor: true });
    assert.deepStrictEqual(bitsDiffer(team, mine('claude,cursor')), { claude: false, cursor: true });
    assert.deepStrictEqual(bitsDiffer(team, mine('claude')), { claude: false, cursor: true });
    assert.deepStrictEqual(bitsDiffer(team, team), { claude: false, cursor: false });
    const saved: AgentsChoice = choiceOf('claude,cursor', 'saved');
    assert.deepStrictEqual(bitsDiffer(saved, mine('claude,cursor')), { claude: false, cursor: false }); // a team pick: the bits decide
});
test('servedAgents: mine, remove, a held value, the run\'s --agents, then the full read', () =>
{
    const choice = choiceOf('claude', 'saved');
    const held = fullOf('cursor', 'settings.local.json');
    assert.deepStrictEqual(servedAgents({ mine: 'claude,cursor', full: held, choice }), choiceOf('claude,cursor', 'yours'));
    assert.deepStrictEqual(servedAgents({ mine: AGENTS_MINE_REMOVE, full: held, choice }), choice);
    assert.deepStrictEqual(servedAgents({ mine: null, full: held, choice }), choiceOf('cursor', 'yours'));
    const flag = choiceOf('cursor', '--agents');
    assert.deepStrictEqual(servedAgents({ mine: null, full: fullOf('claude', 'own'), choice: flag }), flag);
    assert.deepStrictEqual(servedAgents({ mine: null, full: fullOf('claude', 'own'), choice }), choiceOf('claude', 'saved'));
    assert.deepStrictEqual(servedAgents({ mine: null, full: fullOf(undefined, ''), choice }), choiceOf('claude,cursor', 'default - both'));
    // A held value of the wrong shape is nobody's choice.
    assert.deepStrictEqual(servedAgents({ mine: null, full: fullOf('Cursor', 'settings.local.json'), choice }), choiceOf('claude,cursor', 'saved'));
    assert.deepStrictEqual([AGENTS_MINE_REMOVE, AGENTS_MINE_TEAM], ['remove', 'team']);
});
test('teamState and teamTracked: one test for both sides - only a tracked answer is a team project', (t) =>
{
    const root = temp(t);
    fs.mkdirSync(path.join(root, '.alfred'));
    fs.writeFileSync(path.join(root, '.alfred', 'variables.json'), '{}\n');
    for (const s of ['tracked', 'untracked', 'unknown'] as const) assert.strictEqual(teamState(root, '.alfred', () => s), s);
    assert.strictEqual(teamState(root, '.alfred', (f) => (f.endsWith('.variables') ? 'tracked' : 'untracked')), 'tracked'); // one tracked candidate wins
    assert.strictEqual(teamState(root, '.alfred', (f) => (f.endsWith('.variables') ? 'unknown' : 'untracked')), 'unknown');
    // A git that does not answer is asked once: the next candidate would cost another timeout.
    let asked = 0;
    assert.strictEqual(teamState(root, '.alfred', () => { asked++; return 'unknown'; }), 'unknown');
    assert.strictEqual(asked, 1);
    assert.strictEqual(teamTracked(root, '.alfred', () => 'tracked'), true);
    for (const s of ['untracked', 'unknown'] as const) assert.strictEqual(teamTracked(root, '.alfred', () => s), false);
});
test('ignoreExit: a check-ignore that times out is null - git could not say', () =>
{
    let seen: { timeout?: number; windowsHide?: boolean; cwd?: unknown } = {};
    const spawn = ((_bin: string, _argv: readonly string[], opts: typeof seen) =>
    {
        seen = opts;
        return { status: null, signal: 'SIGTERM', stdout: '', stderr: '', error: Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }) };
    }) as unknown as Parameters<typeof ignoreExit>[1];
    assert.strictEqual(ignoreExit('/x', spawn), null);
    assert.deepStrictEqual([seen.timeout, seen.windowsHide, seen.cwd], [5000, true, '/x']);
    assert.match(mineRefusal({ team: 'tracked', ignored: ignoreExit('/x', spawn), unusable: '' }), /git could not say whether \.claude\/settings\.local\.json is ignored/);
});
test('ignoreExit: git\'s own answer - ignored 0, not ignored 1', (t) =>
{
    const root = temp(t);
    // This machine's global git config may ignore the file already, so the case reads an empty one.
    // The empty global config names an empty excludes file, or git would still read its default one under HOME.
    const before = process.env.GIT_CONFIG_GLOBAL;
    fs.writeFileSync(path.join(root, 'excludes'), '');
    fs.writeFileSync(path.join(root, 'gitconfig'), `[core]\n\texcludesFile = ${path.join(root, 'excludes').replaceAll('\\', '/')}\n`);
    process.env.GIT_CONFIG_GLOBAL = path.join(root, 'gitconfig');
    t.after(() => { if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = before; });
    execFileSync('git', ['init', '-q', root]);
    fs.writeFileSync(path.join(root, '.git', 'info', 'exclude'), '');
    assert.strictEqual(ignoreExit(root), 1);
    fs.writeFileSync(path.join(root, '.git', 'info', 'exclude'), '.claude/settings.local.json\n');
    assert.strictEqual(ignoreExit(root), 0);
});

test('agentsBothLines: yours, then the team\'s - saved, absent, a member, invalid', () =>
{
    const mine = fullOf('cursor', 'settings.local.json');
    assert.deepStrictEqual(agentsBothLines(mine, fullOf('claude,cursor', 'own')),
        ['agents: cursor (yours, .claude/settings.local.json)', 'team: claude,cursor (.alfred/variables.json)']);
    assert.strictEqual(agentsBothLines(mine, parseAgents(undefined))[1], 'team: absent - read as claude,cursor');
    assert.strictEqual(agentsBothLines(mine, fullOf('claude', '..'))[1], 'team: claude (..)');
    assert.strictEqual(agentsBothLines(mine, fullOf('claude', 'env'))[1], 'team: claude (.claude/settings.json)');
    assert.strictEqual(agentsBothLines(mine, fullOf('claude', 'own'), { ownFile: 'data/.variables' })[1], 'team: claude (data/.variables)');
    assert.match(agentsBothLines(mine, fullOf('Claude', 'own'))[1] as string, /^team: invalid - /);
    assert.match(agentsBothLines(fullOf('Cursor', 'settings.local.json'), fullOf('claude', 'own'))[0] as string, /^agents: invalid - /);
});

test('agentsShown: a value of the developer\'s own only in a team project - never the project\'s own answer', (t) =>
{
    const o = { dataRoot: '.alfred', configDir: path.join(temp(t), 'acct') };
    const shown = (lay: { local?: string; tracked?: boolean }) =>
    {
        const root = temp(t);
        layTeam(root, { team: teamText('claude'), ...lay });
        return agentsShown(root, o);
    };
    const held = shown({ local: localText('cursor') });
    assert.deepStrictEqual([held.mine?.value, held.team?.value], ['cursor', 'claude']);
    const own = shown({ local: localText('cursor'), tracked: false });
    assert.deepStrictEqual([own.mine, own.team], [null, null]);
    assert.strictEqual(shown({ local: localText('  ') }).mine, null);
    assert.strictEqual(shown({}).mine, null);
    assert.strictEqual(shown({ local: BROKEN_LOCAL }).mine, null);
});

// `variables.js agents`, as a walk runs it: no stack env, an empty account folder.
const shownBy = (root: string, o: { account?: string; path?: string } = {}): string =>
{
    const acct = path.join(root, 'acct');
    if (o.account) { fs.mkdirSync(acct, { recursive: true }); fs.writeFileSync(path.join(acct, 'settings.json'), localText(o.account)); }
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: acct };
    for (const key of Object.keys(env)) if (key.startsWith('ALFRED_CODE_')) delete env[key];
    if (o.path) env.PATH = `${o.path}${path.delimiter}${env.PATH}`;
    return execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'variables.js'), 'agents', '--root', root], { encoding: 'utf8', env });
};
const laid = (t: test.TestContext, lay: Parameters<typeof layTeam>[1]): string => { const root = temp(t); layTeam(root, lay); return root; };
const lines = (...all: string[]): string => `${all.join('\n')}\n`;
const YOURS = 'agents: cursor (yours, .claude/settings.local.json)';
const TEAM = 'team: claude (.alfred/variables.json)';

test('variables.js agents: both values, then the team-file line', (t) =>
{
    assert.strictEqual(shownBy(laid(t, { team: teamText('claude'), local: localText('cursor') })), lines(YOURS, TEAM, 'cursor-folder: no', 'team-file: yes - key set'));
    assert.strictEqual(shownBy(laid(t, { team: teamText() })), lines('agents: claude,cursor (default - both)', 'cursor-folder: no', 'team-file: yes - key absent'));
    assert.strictEqual(shownBy(laid(t, { team: teamText() }), { account: 'cursor' }), lines('agents: cursor (saved)', 'cursor-folder: no', 'team-file: yes - key absent'));
    assert.strictEqual(shownBy(laid(t, { team: teamText('claude'), local: localText('cursor'), tracked: false })),
        lines('agents: cursor (saved)', 'cursor-folder: no', 'team-file: no'));
});

test('variables.js agents: a git that exits 128 for ls-files is no team project', { skip: process.platform === 'win32' }, (t) =>
{
    const root = laid(t, { team: teamText('claude'), local: localText('cursor') });
    const stubs = temp(t);
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    fs.writeFileSync(path.join(stubs, 'git'), `#!/bin/sh\ncase "$*" in *ls-files*) exit 128;; esac\nexec ${real} "$@"\n`, { mode: 0o755 });
    assert.strictEqual(shownBy(root, { path: stubs }), lines('agents: cursor (saved)', 'cursor-folder: no', 'team-file: no'));
});

test('variables.js agents: a team file that gives no value is unknown, never absent or the default', (t) =>
{
    for (const [text, why] of UNREAD_TEAM)
    {
        const unread = `unknown - variables\\.json cannot be read \\(${why}\\)`;
        assert.match(shownBy(laid(t, { team: text })), new RegExp(`^agents: ${unread}\ncursor-folder: no\nteam-file: yes - key unknown\n$`), text);
        assert.match(shownBy(laid(t, { team: text, tracked: false })), new RegExp(`^agents: ${unread}\ncursor-folder: no\nteam-file: no\n$`), text);
        assert.match(shownBy(laid(t, { team: text, local: localText('cursor') })),
            new RegExp(`^agents: cursor \\(yours, \\.claude/settings\\.local\\.json\\)\nteam: ${unread}\ncursor-folder: no\nteam-file: yes - key unknown\n$`), text);
    }
});

test('variables.js agents: an unreadable settings.local.json in a team project is not no value of yours', (t) =>
{
    assert.strictEqual(shownBy(laid(t, { team: teamText('claude'), local: BROKEN_LOCAL })), lines(`agents: ${YOURS_UNKNOWN}`, TEAM, 'cursor-folder: no', 'team-file: yes - key set'));
    assert.strictEqual(shownBy(laid(t, { team: teamText('claude'), local: BROKEN_LOCAL, tracked: false })), lines('agents: claude (saved)', 'cursor-folder: no', 'team-file: no'));
});
