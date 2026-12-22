// `status-tables --areas general`: the eight-row table of `/alfred-code:status` step 2 and the lines pasted under it. The row rules run
// on plain values (no fake); the full call runs on a throwaway project with a stub Runner for the plugin CLI and the three children.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseSelection, renderAreas } from '../scripts/status-tables-command.mts';
import { generalLines, generalRows } from '../scripts/status-tables-general-rows.mts';
import type { GeneralInput, PlansRead, WorkspaceRead } from '../scripts/status-tables-general-types.mts';
import type { Runner } from '../scripts/variables-env.mts';
import { agentsRow } from '../scripts/status-tables-general.mts';
import type { Ctx } from '../scripts/status-tables-context.mts';
import { BROKEN_LOCAL, UNREAD_TEAM, YOURS_UNKNOWN, layTeam, localText, teamText } from './agents-mine-fixture.mts';

const REPO = path.join(import.meta.dirname, '..');
const STAMP = 'source: https://example.test/repo\nsha: 0123456789abcdef0123456789abcdef01234567\nversion: 3.25.0\nscope: project\ninitialised: 2026-09-24T10:00:00Z\n';
const WS_OFF: WorkspaceRead = { state: 'ok', lines: ['role: workspace off', 'check: never'], own: 0, ignored: 0, gone: 0 };
const PLANS_NONE: PlansRead = { state: 'ok', list: ['plan-status: list ok', 'no plan'], problems: [] };
const input = (over: Partial<GeneralInput> = {}): GeneralInput => ({
    stamp: STAMP, plugin: { state: 'listed', version: '3.25.0', market: 'envoydev', scope: 'project', enabled: true }, env: {}, workspace: WS_OFF, plans: PLANS_NONE, ...over,
});
const rowsOf = (over: Partial<GeneralInput> = {}): Record<string, string> => Object.fromEntries(generalRows(input(over)).map(([item, value]) => [item as string, value as string]));
const ws = (role: string, extra: string[] = [], counts: Partial<Extract<WorkspaceRead, { state: 'ok' }>> = {}): WorkspaceRead => ({ state: 'ok', lines: [`role: ${role}`, ...extra], own: 0, ignored: 0, gone: 0, ...counts });

test('general: the eight rows in their fixed order', () =>
{
    assert.deepStrictEqual(generalRows(input()).map((r) => r[0]), ['stack version (stamp)', 'running plugin', 'scope', 'data root', 'docs root', 'initialised', 'workspace', 'plans']);
    const rows = rowsOf();
    assert.strictEqual(rows['stack version (stamp)'], '3.25.0 @ 0123456');
    assert.strictEqual(rows['running plugin'], '3.25.0 - `alfred-code@envoydev`, enabled at project scope');
    assert.deepStrictEqual([rows.scope, rows['data root'], rows['docs root'], rows.initialised], ['project', '.alfred', '.alfred/docs', '2026-09-24']);
});

test('general: no stamp', () =>
{
    const rows = rowsOf({ stamp: null });
    assert.strictEqual(rows['stack version (stamp)'], 'no stamp - source never resolved at install time');
    assert.strictEqual(rows.scope, 'project');
    assert.strictEqual(rows.initialised, 'pending (run /alfred-code:init)');
});

test('general: a stamp with scope: user, and a stamp with no scope line', () =>
{
    assert.strictEqual(rowsOf({ stamp: `${STAMP}`.replace('scope: project', 'scope: user') }).scope, 'user');
    assert.strictEqual(rowsOf({ stamp: STAMP.replace('scope: project\n', '') }).scope, 'project');
});

test('general: a leftover data path and docs path show the folder they name, marked', () =>
{
    const rows = rowsOf({ env: { ALFRED_CODE_DATA_PATH: 'old-data', ALFRED_CODE_DOCS_PATH: 'old-docs' } });
    assert.strictEqual(rows['data root'], 'old-data (leftover - /alfred-code:update moves it into .alfred and removes the key)');
    assert.strictEqual(rows['docs root'], 'old-docs (leftover - /alfred-code:update moves the docs and removes it)');
    assert.strictEqual(rowsOf({ env: { ALFRED_CODE_DATA_PATH: '' } })['data root'], '.alfred', 'an empty value is no leftover');
});

test('general: initialised pending, and no initialised line', () =>
{
    assert.strictEqual(rowsOf({ stamp: STAMP.replace(/initialised: .*/, 'initialised: pending') }).initialised, 'pending (run /alfred-code:init)');
    assert.strictEqual(rowsOf({ stamp: STAMP.replace(/initialised: .*\n/, '') }).initialised, 'pending (run /alfred-code:init)');
});

test('general: the plugin row without a CLI, unlisted, or disabled', () =>
{
    assert.strictEqual(rowsOf({ plugin: { state: 'no-cli' } })['running plugin'], 'claude CLI unavailable');
    assert.strictEqual(rowsOf({ plugin: { state: 'not-listed' } })['running plugin'], 'alfred-code is not in the plugin list');
    assert.strictEqual(rowsOf({ plugin: { state: 'listed', version: '3.24.0', market: 'envoydev', scope: 'user', enabled: false } })['running plugin'], '3.24.0 - `alfred-code@envoydev`, disabled at user scope');
});

test('general: the workspace row for each role', () =>
{
    const row = (workspace: WorkspaceRead): string => rowsOf({ workspace }).workspace as string;
    assert.strictEqual(row(ws('child of .. (ws)', ['check: clean 2026-10-25'], { own: 3, ignored: 1 })), 'child of .. (ws) - own 3, ignored 1 - load check clean 2026-10-25');
    assert.strictEqual(row(ws('child of ..', [], { own: 0, ignored: 0 })), 'child of .. - own 0, ignored 0 - load check never');
    assert.strictEqual(row(ws('child of .. (ws)', ['check: stale 2026-10-26'], { own: 2, ignored: 0, gone: 1 })), 'child of .. (ws), 1 gone - own 2, ignored 0 - load check stale 2026-10-26');
    assert.strictEqual(row(ws('root of 2 children', [], { gone: 0 })), 'root of 2 children');
    assert.strictEqual(row(ws('root of 3 children', [], { gone: 2 })), 'root of 3 children, 2 gone');
    assert.strictEqual(row(ws('root, no child yet')), 'root, no child yet');
    assert.strictEqual(row(ws('standalone')), 'standalone');
    assert.strictEqual(row(ws('standalone (no role recorded)')), 'standalone (no role recorded)');
    assert.strictEqual(row(ws('workspace off')), 'workspace off');
    assert.strictEqual(row({ state: 'unavailable', why: 'failed - no record' }), 'unavailable - failed - no record');
});

test('general: the plans row for none, one, several and flat', () =>
{
    const row = (list: string[]): string => rowsOf({ plans: { state: 'ok', list: ['plan-status: list ok', ...list], problems: [] } }).plans as string;
    const one = 'p1 - approved 2026-10-01 - 1 of 4 done - next task 2 (docs/plans/p1)';
    assert.strictEqual(row(['no plan']), 'no plan');
    assert.strictEqual(row([one]), one);
    assert.strictEqual(row([one, 'p2 - not approved - 0 of 2 done - next task 1 (docs/plans/p2)']), '2 plans');
    assert.strictEqual(row([one, 'p2 - not synced (docs/plans/p2)', 'flat: 1']), '2 plans, 1 flat');
    assert.strictEqual(row(['flat: 2']), '0 plans, 2 flat');
    assert.strictEqual(rowsOf({ plans: { state: 'no-engine' } }).plans, 'engine not installed - /alfred-code:update copies it');
    assert.strictEqual(rowsOf({ plans: { state: 'unavailable', why: 'timed out' } }).plans, 'unavailable - timed out');
});

test('general: the pasted lines are the workspace\'s own, the plan list, then each check problem', () =>
{
    const lines = ['role: child of ..', 'own: -', 'docs: .., ../shared', 'memory: -', 'secrets: KEY own', 'models: seat x = opus (.)', '  !! agents.json (.): skipped', 'links: 2 whole',
        '  !! link .claude/skills/a: stale', 'held for members: skill a', 'mcp srv: registered for api only', '!! workspace: a problem', 'check: never', 'rules: one', 'from-root: -'];
    const got = generalLines(input({ workspace: ws('child of ..', lines.slice(1)), plans: { state: 'ok', list: ['plan-status: list ok', 'p1 - x (d)'], problems: ['!! p1: bad'] } }));
    assert.deepStrictEqual(got, ['docs: .., ../shared', 'memory: -', 'secrets: KEY own', 'models: seat x = opus (.)', '  !! agents.json (.): skipped', 'links: 2 whole', '  !! link .claude/skills/a: stale',
        'held for members: skill a', 'mcp srv: registered for api only', '!! workspace: a problem', 'plan-status: list ok', 'p1 - x (d)', '!! p1: bad']);
    assert.deepStrictEqual(generalLines(input({ workspace: { state: 'unavailable', why: 'x' }, plans: { state: 'no-engine' } })), []);
});

test('general: --areas takes general beside the digits, anywhere in the list', () =>
{
    assert.deepStrictEqual(parseSelection('general'), { general: true, areas: [] });
    assert.deepStrictEqual(parseSelection('3,general,1'), { general: true, areas: [3, 1] });
    assert.deepStrictEqual(parseSelection('1,8'), { general: false, areas: [1, 8] });
    for (const bad of ['', ',', 'general,', 'general,9', 'generals', 'all', undefined]) assert.strictEqual(parseSelection(bad), null, `${bad}`);
});

// A throwaway project with an install stamp, and a Runner that answers the plugin CLI and the three children the general area reads.
// The account folder inside the throwaway project: the agents line reads its settings.json, never the developer's real ~/.claude/settings.json.
const acct = (p: { root: string }): NodeJS.ProcessEnv => ({ CLAUDE_CONFIG_DIR: path.join(p.root, 'acct') });
function project(opts: { engine?: boolean; stamp?: string | null } = {}): { root: string; run: Runner; calls: string[] }
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'status-general-'));
    process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, '.claude', 'hooks'), { recursive: true });
    if (opts.stamp !== null) fs.writeFileSync(path.join(root, '.claude', 'alfred-code.stamp'), opts.stamp ?? STAMP);
    if (opts.engine !== false) fs.writeFileSync(path.join(root, '.claude', 'hooks', 'plan-status.js'), '');
    const calls: string[] = [];
    const run: Runner = (argv) =>
    {
        const call = argv.map((a) => path.basename(a)).join(' ');
        calls.push(call);
        if (call === 'claude plugin list --json') return { status: 0, stdout: JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.25.0', scope: 'project', enabled: true }]), stderr: '' };
        if (call.startsWith('workspace.js status')) return { status: 0, stdout: 'role: child of .. (ws)\nown: skill a, skill b\nignored: rule x\ndocs: ../docs\ncheck: clean 2026-10-25\n', stderr: '' };
        if (call.startsWith('workspace.js children')) return { status: 0, stdout: 'child: api\tok\nchild: web\tgone\n', stderr: '' };
        if (call === 'plan-status.js list') return { status: 0, stdout: 'plan-status: list ok\np1 - not approved - 0 of 1 done - next task 1 (docs/p1)\n', stderr: '' };
        if (call === 'plan-status.js check --all') return { status: 3, stdout: '!! p1: status.json unreadable\n', stderr: 'plan-status: check found 1 problem\n' };
        return { status: 1, stdout: '', stderr: `no stub for ${call}` };
    };
    return { root, run, calls };
}

test('general: one call prints the table first, with no banner, then the lines under it', () =>
{
    const p = project();
    const out = renderAreas({ root: p.root, pluginRoot: REPO, areas: [], general: true, run: p.run, env: { CLAUDE_CONFIG_DIR: path.join(p.root, 'acct') } });
    assert.strictEqual(out, [
        '| item | value |', '|---|---|', '| stack version (stamp) | 3.25.0 @ 0123456 |', '| running plugin | 3.25.0 - `alfred-code@envoydev`, enabled at project scope |', '| scope | project |',
        '| data root | .alfred |', '| docs root | .alfred/docs |', '| initialised | 2026-09-24 |', '| workspace | child of .. (ws), 1 gone - own 2, ignored 1 - load check clean 2026-10-25 |',
        '| plans | p1 - not approved - 0 of 1 done - next task 1 (docs/p1) |', '', 'agents: claude,cursor (default - both)', 'docs: ../docs', 'plan-status: list ok', 'p1 - not approved - 0 of 1 done - next task 1 (docs/p1)', '!! p1: status.json unreadable',
    ].join('\n'));
    assert.strictEqual(p.calls.filter((c) => c.startsWith('workspace.js status')).length, 1, 'the workspace status child ran once');
});

test('general: it prints before the numbered areas, whatever its place in the list', () =>
{
    const p = project();
    const out = renderAreas({ root: p.root, pluginRoot: REPO, areas: [6], general: true, run: p.run, env: acct(p) });
    assert.ok(out.startsWith('| item | value |'), out);
    assert.ok(out.includes('\n\n[area 6 - environment]\n\n'), out);
});

test('general: a project with no plan engine, and one with no stamp', () =>
{
    const p = project({ engine: false, stamp: null });
    const out = renderAreas({ root: p.root, pluginRoot: REPO, areas: [], general: true, run: p.run, env: acct(p) });
    assert.ok(out.includes('| plans | engine not installed - /alfred-code:update copies it |'), out);
    assert.ok(out.includes('| stack version (stamp) | no stamp - source never resolved at install time |'), out);
    assert.ok(!p.calls.some((c) => c.startsWith('plan-status.js')), 'no engine, no call');
});

test('general: a failed workspace child and a missing CLI keep the other rows', () =>
{
    const p = project();
    const run: Runner = (argv, o) => (argv[0] === 'claude' ? { status: 1, stdout: '', stderr: 'claude: command not found' } : argv.some((a) => a.endsWith('workspace.js')) ? { status: 1, stdout: '', stderr: 'workspace: no record\nmore' } : p.run(argv, o));
    const out = renderAreas({ root: p.root, pluginRoot: REPO, areas: [], general: true, run, env: acct(p) });
    assert.ok(out.includes('| running plugin | claude CLI unavailable |'), out);
    assert.ok(out.includes('| workspace | unavailable - failed - workspace: no record |'), out);
    assert.ok(out.includes('| plans | p1 - not approved'), out);
});

test('general fix 1: only a 40-hex commit is cut to 7; a tag sha prints whole', () =>
{
    const row = (sha: string, version = '3.25.10'): string => rowsOf({ stamp: `sha: ${sha}\nversion: ${version}\n` })['stack version (stamp)'] as string;
    assert.strictEqual(row('v3.25.10'), '3.25.10 @ v3.25.10');
    assert.strictEqual(row('0123456789ABCDEF0123456789abcdef01234567'), '3.25.10 @ 0123456');
    assert.strictEqual(row('0123456789abcdef'), '3.25.10 @ 0123456789abcdef', 'a short hex is not a full commit');
});

test('general fix 2: a check --all that fails with no problem line makes the plans row unavailable', () =>
{
    const p = project();
    const run: Runner = (argv, o) => (argv.some((a) => a.endsWith('plan-status.js')) && argv.includes('--all') ? { status: 1, stdout: '', stderr: 'plan-status: broke\nmore' } : p.run(argv, o));
    const out = renderAreas({ root: p.root, pluginRoot: REPO, areas: [], general: true, run, env: acct(p) });
    assert.ok(out.includes('| plans | unavailable - failed - plan-status: broke |'), out);
    const silent: Runner = (argv, o) => (argv.some((a) => a.endsWith('plan-status.js')) && argv.includes('--all') ? { status: 2, stdout: '', stderr: '' } : p.run(argv, o));
    assert.ok(renderAreas({ root: p.root, pluginRoot: REPO, areas: [], general: true, run: silent, env: acct(p) }).includes('| plans | unavailable - failed - exit 2 |'));
    assert.ok(renderAreas({ root: p.root, pluginRoot: REPO, areas: [], general: true, run: p.run, env: acct(p) }).includes('| plans | p1 - not approved'), 'exit 3 with a problem line still reads');
});

test('general fix 3: a failed workspace children call shows in the role row', () =>
{
    const p = project();
    const bad: Runner = (argv, o) => (argv.some((a) => a.endsWith('workspace.js')) && argv.includes('children') ? { status: 1, stdout: '', stderr: 'workspace: no tree\nmore' } : p.run(argv, o));
    const out = renderAreas({ root: p.root, pluginRoot: REPO, areas: [], general: true, run: bad, env: acct(p) });
    assert.ok(out.includes('| workspace | child of .. (ws), gone: unavailable - failed - workspace: no tree - own 2, ignored 1 - load check clean 2026-10-25 |'), out);
    const slow: Runner = (argv, o) => (argv.some((a) => a.endsWith('workspace.js')) && argv.includes('children') ? { status: null, stdout: '', stderr: '' } : p.run(argv, o));
    assert.ok(renderAreas({ root: p.root, pluginRoot: REPO, areas: [], general: true, run: slow, env: acct(p) }).includes('child of .. (ws), gone: unavailable - timed out - own'));
});

test('general: an agents read that throws prints agents: unavailable and one line', () =>
{
    const p = project();
    const boom = { root: p.root, env: { get CLAUDE_CONFIG_DIR(): string { throw new Error('the account folder is unreadable'); } } } as unknown as Ctx;
    assert.strictEqual(agentsRow(boom), 'agents: unavailable - the account folder is unreadable');
    assert.strictEqual(agentsRow({ root: p.root, env: { CLAUDE_CONFIG_DIR: path.join(p.root, 'acct') } } as unknown as Ctx), 'agents: claude,cursor (default - both)', 'a read that works is as before');
});

test('general: the agents line under the table', () =>
{
    const at = (value: string | null): string[] =>
    {
        const p = project();
        if (value !== null)
        {
            fs.mkdirSync(path.join(p.root, '.alfred'), { recursive: true });
            fs.writeFileSync(path.join(p.root, '.alfred', '.variables'), `ALFRED_CODE_AGENTS=${value}\n`);
        }
        return renderAreas({ root: p.root, pluginRoot: REPO, areas: [], general: true, run: p.run, env: acct(p) }).split('\n');
    };
    const first = (lines: string[]): string => lines[lines.indexOf('') + 1] as string;
    assert.strictEqual(first(at(null)), 'agents: claude,cursor (default - both)');
    assert.strictEqual(first(at('cursor')), 'agents: cursor (saved)');
    assert.strictEqual(first(at('claude')), 'agents: claude (saved)');
    assert.strictEqual(first(at('claude,cursor')), 'agents: claude,cursor (saved)');
    assert.strictEqual(first(at('Cursor')), "agents: invalid - ALFRED_CODE_AGENTS is 'Cursor' - it takes claude, cursor or claude,cursor; read as claude,cursor until fixed");
    assert.strictEqual(at('cursor').filter((l) => l.startsWith('agents: ')).length, 1, 'one line, never repeated');
});

// The agents lines under the table of a team project.
function teamRows(o: Parameters<typeof layTeam>[1]): string[]
{
    const p = project();
    layTeam(p.root, o);
    const out = renderAreas({ root: p.root, pluginRoot: REPO, areas: [], general: true, run: p.run, env: acct(p) }).split('\n');
    return out.filter((l) => l.startsWith('agents:') || l.startsWith('team:'));
}

test('general: the agents rows show both values where a developer value exists (D15)', () =>
{
    assert.deepStrictEqual(teamRows({ team: teamText('claude'), local: localText('cursor') }),
        ['agents: cursor (yours, .claude/settings.local.json)', 'team: claude (.alfred/variables.json)']);
    assert.deepStrictEqual(teamRows({ team: teamText('claude'), local: localText('cursor'), tracked: false }), ['agents: cursor (saved)']);
});

test('general: a file that gives no value is unknown in the agents rows, never the default', () =>
{
    for (const [text, why] of UNREAD_TEAM)
    {
        const rows = teamRows({ team: text });
        assert.strictEqual(rows.length, 1, text);
        assert.match(rows[0] as string, new RegExp(`^agents: unknown - variables\\.json cannot be read \\(${why}\\)$`), text);
        assert.match(teamRows({ team: text, local: localText('cursor') })[1] as string, new RegExp(`^team: unknown - variables\\.json cannot be read \\(${why}\\)$`), text);
    }
    assert.deepStrictEqual(teamRows({ team: teamText('claude'), local: BROKEN_LOCAL }), [`agents: ${YOURS_UNKNOWN}`, 'team: claude (.alfred/variables.json)']);
});
