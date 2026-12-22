// --agents-mine: the D3 checks, the served value and the one team-project test (scripts/install/agents-mine.mts).
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { parseAgents } from '../stack/hooks/layout-variables.mts';
import type { AgentsRead } from '../stack/hooks/layout-variables.mts';
import type { AgentsChoice } from '../scripts/install/agents-step.mts';
import { AGENTS_MINE_REMOVE, AGENTS_MINE_TEAM, ignoreExit, mineRefusal, servedAgents, teamState, teamTracked } from '../scripts/install/agents-mine.mts';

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
    assert.strictEqual(teamState(root, '.alfred', (f) => (f.endsWith('.variables') ? 'tracked' : 'unknown')), 'tracked'); // one tracked candidate wins
    assert.strictEqual(teamState(root, '.alfred', (f) => (f.endsWith('.variables') ? 'unknown' : 'untracked')), 'unknown');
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
