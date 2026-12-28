// layout.mts's loader for the stack's variables (workspace roles and variables, D3 / D4): `<data root>/.variables` read
// in one nearest-wins order - settings.local.json, the project's own file, the process env, then each linked member's
// file while the switch is on - and applied once per process, so every envOf copy reads the winner unchanged.
import test from 'node:test';
import { isolateHookSuite, legacyBlock } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import * as layout from '../stack/hooks/layout.mts';
import { putWorkspace } from './workspace-fixture.mts';

const require = createRequire(import.meta.url);
isolateHookSuite();
type CatalogRow = { key: string, default?: unknown, list?: boolean };

const ROOT = path.join(import.meta.dirname, '..');
const HOOKS = path.join(ROOT, 'stack', 'hooks');
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'layout-vars-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const ACCT = path.join(TMP, 'acct');
fs.mkdirSync(ACCT, { recursive: true });
const ON: Record<string, string> = { CLAUDE_CONFIG_DIR: ACCT, ALFRED_CODE_WORKSPACE: '1' };
const UNSET: Record<string, string> = { CLAUDE_CONFIG_DIR: ACCT };

// `spec` maps a folder to { stamp, git, ws, data, settings, local, vars } - `ws` its workspace file's text and `vars`
// its .variables text (a string, or a Buffer for an encoding case), both under `data` (default .alfred); `settings` /
// `local` are objects written as .claude/settings.json / settings.local.json (a string is written as it stands).
type FolderSpec = { stamp?: boolean, git?: boolean, ws?: Parameters<typeof import('./workspace-fixture.mts').putWorkspace>[1], data?: string, settings?: unknown, local?: unknown, vars?: string | Buffer };
function tree(spec: Record<string, FolderSpec>, base: string = TMP): (rel?: string) => string
{
    const top = fs.mkdtempSync(path.join(base, 't-'));
    for (const [rel, o] of Object.entries(spec))
    {
        const dir = path.join(top, ...rel.split('/'));
        fs.mkdirSync(dir, { recursive: true });
        if (o.git) execFileSync('git', ['init', '-q'], { cwd: dir });
        const claude = path.join(dir, '.claude');
        const json = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v));
        if (o.stamp) { fs.mkdirSync(claude, { recursive: true }); fs.writeFileSync(path.join(claude, 'alfred-code.stamp'), 'sha: x\n'); }
        if (o.settings !== undefined) { fs.mkdirSync(claude, { recursive: true }); fs.writeFileSync(path.join(claude, 'settings.json'), json(o.settings)); }
        if (o.local !== undefined) { fs.mkdirSync(claude, { recursive: true }); fs.writeFileSync(path.join(claude, 'settings.local.json'), json(o.local)); }
        const data = path.join(dir, ...(o.data || '.alfred').split('/'));
        if (o.ws !== undefined || o.vars !== undefined) fs.mkdirSync(data, { recursive: true });
        if (o.ws !== undefined) putWorkspace(dir, o.ws, { dataRoot: o.data || '.alfred' });
        if (o.vars !== undefined) fs.writeFileSync(path.join(data, '.variables'), o.vars);
    }
    return (rel = '.') => fs.realpathSync.native(path.join(top, ...rel.split('/')));
}
// The usual three: ws holds api, api holds tool. `extra` adds to each folder's spec.
const three = (extra: { ws?: FolderSpec, api?: FolderSpec, tool?: FolderSpec } = {}) => tree({
    'ws': { stamp: true, ws: { children: ['api'] }, ...(extra.ws || {}) },
    'ws/api': { stamp: true, ws: { parent: '..', children: ['tool'] }, ...(extra.api || {}) },
    'ws/api/tool': { stamp: true, ws: { parent: '..' }, ...(extra.tool || {}) },
});
const varsOf = (root: string, env: Record<string, string> = ON) => layout.variablesOf(root, { env: { ...env } });
const K = (s: string): string => `ALFRED_CODE_${s}`;
const setVars = (root: string, text: string) => fs.writeFileSync(path.join(root, '.alfred', '.variables'), text);

// Mode v2 stage 3: the mode file and the four mode keys.
test('modeFile: the root file for a project at its top, the top file for a child below it, its own outside a repository', () =>
{
    const at = tree({ '.': { git: true }, 'api': { vars: '' } });
    const [top, child] = [at('.'), at('api')];
    const loose = tree({ '.': {} })('.');
    assert.strictEqual(layout.modeFile(top), path.join(top, '.claude', 'settings.local.json'));
    assert.strictEqual(layout.modeFile(child, { platform: 'linux' }), path.join(top, '.claude', 'settings.local.json'));
    assert.strictEqual(layout.modeFile(child, { platform: 'win32' }), path.join(child, '.claude', 'settings.local.json'));
    assert.strictEqual(layout.modeFile(loose), path.join(loose, '.claude', 'settings.local.json'));
});
test('planPageOn: only 0 after a trim is off', () =>
{
    assert.strictEqual(layout.planPageOn({}), true);
    assert.strictEqual(layout.planPageOn({ ALFRED_CODE_PLAN_PAGE: '' }), true);
    assert.strictEqual(layout.planPageOn({ ALFRED_CODE_PLAN_PAGE: '1' }), true);
    assert.strictEqual(layout.planPageOn({ ALFRED_CODE_PLAN_PAGE: '0' }), false);
    assert.strictEqual(layout.planPageOn({ ALFRED_CODE_PLAN_PAGE: ' 0 ' }), false);
    assert.strictEqual(layout.planPageOn({ ALFRED_CODE_PLAN_PAGE: '00' }), true);
    assert.strictEqual(layout.planPageOn({ ALFRED_CODE_PLAN_PAGE: 'false' }), true);
    assert.strictEqual(layout.planPageOn({ ALFRED_CODE_PLAN_PAGE: 'off' }), true);
});
test('MODE_KEYS: the ten, AUTO_RUN and AUTO_RUN_PRESENCE outside VARIABLE_KEYS, the other eight inside', () =>
{
    assert.deepStrictEqual(layout.MODE_KEYS, [K('AUTO_RUN'), K('AUTO_RUN_PRESENCE'), K('AUTO_COMPACT'), K('SCORING'), K('SCORING_LEVEL'), K('SCORING_ROUNDS'), K('SCORING_END'), K('SCORING_STALL'), K('SCORING_FLOOR'), K('GUARD_LEVEL')]);
    for (const k of layout.MODE_KEYS.slice(0, 2)) assert.ok(!layout.VARIABLE_KEYS.includes(k) && !(k in layout.VARIABLE_JSON_NAMES), k);
    for (const k of layout.MODE_KEYS.slice(2)) assert.ok(layout.VARIABLE_KEYS.includes(k), k);
});
test('a same-repository child reads the three modes from the top file, over its own local file and its .variables', { skip: process.platform === 'win32' }, () =>
{
    const at = tree({ '.': { git: true, local: { env: { [K('SCORING')]: '0', [K('SCORING_LEVEL')]: '75', [K('AUTO_RUN')]: '1', [K('HISTORY')]: '9' } } },
        'api': { vars: `${K('SCORING_LEVEL')}=90\n`, local: { env: { [K('SCORING')]: '1' } } } });
    const { values } = varsOf(at('api'), UNSET);
    assert.strictEqual(values[K('SCORING')], '0');
    assert.strictEqual(values[K('SCORING_LEVEL')], '75');
    assert.strictEqual(values[K('AUTO_RUN')], undefined, 'never read by the loader');
    assert.notStrictEqual(values[K('HISTORY')], '9', 'only the mode keys cross');
});

test('the scoring rounds: the mode file outranks a child\'s own .variables, and an older install\'s .variables value is still read', { skip: process.platform === 'win32' }, () =>
{
    const at = tree({ '.': { git: true, local: { env: { [K('SCORING_ROUNDS')]: '6' } } }, 'api': { vars: `${K('SCORING_ROUNDS')}=4\n` } });
    const mode = varsOf(at('api'), UNSET);
    assert.deepStrictEqual([mode.values[K('SCORING_ROUNDS')], mode.from[K('SCORING_ROUNDS')]], ['6', 'settings.local.json'], 'the command\'s value outranks .variables');
    const older = tree({ '.': { git: true, vars: `${K('SCORING_ROUNDS')}=4\n` } });
    const old = varsOf(older('.'), UNSET);
    assert.deepStrictEqual([old.values[K('SCORING_ROUNDS')], old.from[K('SCORING_ROUNDS')]], ['4', 'own'], 'an install with no mode-file rounds reads .variables');
});

test('VARIABLE_KEYS equals the catalog minus the hook switch-offs and the two auto-run mode keys, in the catalog\'s order', () =>
{
    const catalog = (JSON.parse(fs.readFileSync(new URL('../meta/environment.json', import.meta.url), 'utf8')) as { env: CatalogRow[] }).env.map((r) => r.key).filter((k) => k !== K('HOOKS_OFF') && k !== K('AUTO_RUN') && k !== K('AUTO_RUN_PRESENCE'));
    assert.deepStrictEqual([...layout.VARIABLE_KEYS], catalog, 'the writer\'s default order is the catalog\'s: a converted file reads in the same order as a fresh one');
});

const environment = JSON.parse(fs.readFileSync(new URL('../meta/environment.json', import.meta.url), 'utf8')) as { env: CatalogRow[] };
test('VARIABLE_JSON_NAMES maps every catalog key by the rule', () =>
{
    assert.deepStrictEqual(Object.keys(layout.VARIABLE_JSON_NAMES).sort(), [...layout.VARIABLE_KEYS].sort());
    for (const key of layout.VARIABLE_KEYS) assert.strictEqual(layout.VARIABLE_JSON_NAMES[key], layout.jsonNameOf(key), key);
    assert.strictEqual(layout.jsonNameOf('ALFRED_CODE_CONTEXT_WINDOW_FOR_1M'), 'ContextWindowFor1M');
    assert.strictEqual(layout.jsonNameOf('ALFRED_CODE_CONTEXT_WINDOW_FOR_300K'), 'ContextWindowFor300K');
    assert.strictEqual(layout.jsonNameOf('ALFRED_CODE_MAXIMUM_RUN_AGENTS'), 'MaximumRunAgents');
    assert.strictEqual(layout.VARIABLE_JSON_NAMES.ALFRED_CODE_AGENTS, 'Agents');
    assert.strictEqual(layout.VARIABLE_JSON_NAMES.ALFRED_CODE_PLAN_PAGE, 'PlanPage');
    assert.strictEqual(Object.keys(layout.VARIABLE_JSON_NAMES).length, 29);
    assert.ok(Object.isFrozen(layout.VARIABLE_JSON_NAMES));
    assert.strictEqual(layout.envNameOf('ScoringRounds'), 'ALFRED_CODE_SCORING_ROUNDS');
    assert.strictEqual(layout.envNameOf('scoringRounds'), undefined);
});
test('LIST_KEYS equals the catalog rows marked list', () =>
{
    assert.deepStrictEqual([...layout.LIST_KEYS].sort(), environment.env.filter((r) => r.list === true).map((r) => r.key).sort());
    assert.deepStrictEqual([...layout.LIST_KEYS], ['ALFRED_CODE_AGENTS', 'ALFRED_CODE_SCORING_OUTPUTS']);
});

const pick = (r: layout.AgentsRead) => ({ value: r.value, claude: r.claude, cursor: r.cursor, saved: r.saved, error: r.error });

test('agents: parseAgents reads, normalises and refuses', () =>
{
    assert.deepStrictEqual(pick(layout.parseAgents(undefined)), { value: 'claude,cursor', claude: true, cursor: true, saved: false, error: '' });
    assert.deepStrictEqual(pick(layout.parseAgents('  ')), { value: 'claude,cursor', claude: true, cursor: true, saved: false, error: '' });
    assert.deepStrictEqual(pick(layout.parseAgents('cursor')), { value: 'cursor', claude: false, cursor: true, saved: true, error: '' });
    assert.deepStrictEqual(pick(layout.parseAgents('claude')), { value: 'claude', claude: true, cursor: false, saved: true, error: '' });
    assert.strictEqual(layout.parseAgents('claude,cursor').value, 'claude,cursor');
    // canonical only: case, spaces and order are malformed, like an unknown word
    for (const bad of ['Cursor', 'claude, cursor', ' claude', 'cursor,claude', 'claude,', 'claude,claude', 'vscode', ',', 'claude;cursor'])
    {
        const r = layout.parseAgents(bad);
        assert.match(r.error, /ALFRED_CODE_AGENTS/); assert.match(r.error, /claude, cursor or claude,cursor/);
        assert.strictEqual(r.value, 'claude,cursor'); assert.ok(r.claude && r.cursor && r.saved);
    }
});

test('agents: an error shows a short plain value, and a long or odd one by its length only', () =>
{
    assert.match(layout.parseAgents('vscode').error, /'vscode'/);
    const long = layout.parseAgents('x'.repeat(41)).error;
    assert.match(long, /\(41 chars\)/); assert.ok(!long.includes('xxx'));
    assert.strictEqual(layout.parseAgents('x'.repeat(40)).error.includes('x'.repeat(40)), true, 'at 40 characters it is shown');
    const odd = layout.parseAgents('claude;sk-12345').error;
    assert.match(odd, /\(15 chars\)/); assert.ok(!odd.includes('sk-12345'));
});

test('agents: agentsOf reads .variables, a quoted value, and a child through its chain', () =>
{
    const at = three({ ws: { vars: `${layout.AGENTS_KEY}="cursor"\n` } });
    const root = layout.agentsOf(at('ws'), { env: { ...ON } });
    assert.deepStrictEqual([root.value, root.saved, root.from], ['cursor', true, 'own']);
    const child = layout.agentsOf(at('ws/api'), { env: { ...ON } });
    assert.deepStrictEqual([child.value, child.claude, child.cursor, child.saved], ['cursor', false, true, true]);
    assert.ok(child.from !== '' && child.from !== 'own', 'from names the root the child read it from');
    const none = layout.agentsOf(three()('ws/api'), { env: { ...ON } });
    assert.deepStrictEqual([none.value, none.saved, none.from], ['claude,cursor', false, '']);
    const bad = layout.agentsOf(three({ ws: { vars: `${layout.AGENTS_KEY}=Cursor\n` } })('ws'), { env: { ...ON } });
    assert.match(bad.error, /ALFRED_CODE_AGENTS/);
});

test('agents: agentsLine says the source', () =>
{
    assert.strictEqual(layout.agentsLine(layout.parseAgents('cursor')), 'agents: cursor (saved)');
    assert.strictEqual(layout.agentsLine(layout.parseAgents('')), 'agents: claude,cursor (default - both)');
    assert.match(layout.agentsLine(layout.parseAgents('x')), /^agents: invalid - .*; read as claude,cursor until fixed$/);
});

test('the order: step 2 over 3 over 4 over 5', () =>
{
    const at = three({ ws: { vars: `${K('SCORING_LEVEL')}=64\n` }, api: { vars: `${K('SCORING_LEVEL')}=62\n`, local: { env: { [K('SCORING_LEVEL')]: '61' } } } });
    const api = at('ws/api');
    const env = { ...ON, [K('SCORING_LEVEL')]: '63' };
    const read = () => { const v = varsOf(api, env); return [v.values[K('SCORING_LEVEL')], v.from[K('SCORING_LEVEL')]]; };
    assert.deepStrictEqual(read(), ['61', 'settings.local.json']);
    fs.rmSync(path.join(api, '.claude', 'settings.local.json'));
    assert.deepStrictEqual(read(), ['62', 'own']);
    setVars(api, '# none\n');
    assert.deepStrictEqual(read(), ['63', 'env']);
    delete env[K('SCORING_LEVEL')];
    assert.deepStrictEqual(read(), ['64', '..']);
    assert.ok(varsOf(api, env).notes.every((n) => !n.includes('SCORING_LEVEL')), 'no note for a plain catalog key');
});

test('a launch 0 freezes: one member read is none', () =>
{
    const at = three({ ws: { vars: `${K('SCORING')}=1\n${K('MEMORY')}=custom\n` } });
    const frozen = varsOf(at('ws/api'), { ...UNSET, [K('WORKSPACE')]: '0' });
    assert.deepStrictEqual(frozen.values, { [K('WORKSPACE')]: '0' });
    assert.strictEqual(varsOf(at('ws/api'), UNSET).values[K('SCORING')], '1', 'unset is on since 3.0.0 (D9)');
    assert.strictEqual(varsOf(at('ws/api'), ON).values[K('SCORING')], '1');
});

test('ignore env K in ws/api stops K from ws for ws/api and ws/api/tool', () =>
{
    const at = three({
        ws: { vars: `${K('SCORING_LEVEL')}=70\n${K('MEMORY')}=custom\n` },
        api: { ws: { parent: '..', children: ['tool'], ignore: { env: [K('SCORING_LEVEL')] } } },
    });
    for (const [rel, up] of [['ws/api', '..'], ['ws/api/tool', '../..']])
    {
        const v = varsOf(at(rel));
        assert.strictEqual(v.values[K('SCORING_LEVEL')], undefined, rel);
        assert.deepStrictEqual([v.values[K('MEMORY')], v.from[K('MEMORY')]], ['custom', up], rel);
    }
    assert.strictEqual(varsOf(at('ws')).values[K('SCORING_LEVEL')], '70', 'the root reads its own file');
});

test('WORKSPACE never comes from a member; DOCS_VERSIONING does, and an ignore env line stops it', () =>
{
    const at = three({ ws: { vars: `${K('DOCS_VERSIONING')}=local\n${K('WORKSPACE')}=0\n${K('HISTORY')}=7\n` } });
    const v = varsOf(at('ws/api'));
    assert.strictEqual(v.values[K('DOCS_VERSIONING')], 'local');
    putWorkspace(at('ws/api'), { parent: '..', children: ['tool'], ignore: { env: [K('DOCS_VERSIONING')] } });
    assert.strictEqual(varsOf(at('ws/api')).values[K('DOCS_VERSIONING')], undefined, 'an ignore env line stops it');
    assert.deepStrictEqual([v.values[K('WORKSPACE')], v.from[K('WORKSPACE')]], ['1', 'env']);
    assert.strictEqual(v.values[K('HISTORY')], '7', 'the chain was read');
});

test('HOOKS_OFF merges the root\'s guard-ungated-commit:push with the child\'s docs-session, and leaves under ignore env ALFRED_CODE_HOOKS_OFF', () =>
{
    const at = three({
        ws: { settings: { env: { [K('HOOKS_OFF')]: 'guard-ungated-commit:push,communication-reminder' } } },
        api: { settings: { env: { [K('HOOKS_OFF')]: 'docs-session' } } },
    });
    const parts = (rel: string, env: Record<string, string> = ON) => layout.hooksOffOf(at(rel), { env: { ...env } }).split(',').filter(Boolean).sort();
    assert.deepStrictEqual(parts('ws/api'), ['docs-session', 'guard-ungated-commit:push'], 'a root\'s whole-hook HOOKS_OFF entry does not reach ws/api');
    assert.deepStrictEqual(parts('ws/api/tool'), ['guard-ungated-commit:push'], 'the grandchild takes the root\'s part entry');
    assert.deepStrictEqual(parts('ws/api', { ...UNSET, [K('WORKSPACE')]: '0' }), ['docs-session'], 'the switch off reads the project alone');
    putWorkspace(at('ws/api'), { parent: '..', children: ['tool'], ignore: { env: [K('HOOKS_OFF')] } });
    assert.deepStrictEqual(parts('ws/api'), ['docs-session']);
    assert.deepStrictEqual(parts('ws/api/tool'), [], 'a nearer ignore stops the root for the grandchild too');
    fs.writeFileSync(path.join(at('ws/api'), '.claude', 'settings.local.json'), JSON.stringify({ env: { [K('HOOKS_OFF')]: 'forge-session' } }));
    assert.deepStrictEqual(parts('ws/api'), ['forge-session'], 'settings.local.json over settings.json, R99');
});

test('a .variables HOOKS_OFF or DATA_PATH line is not read and is named in notes', () =>
{
    const at = three({ api: { vars: `${K('HOOKS_OFF')}=guard-catastrophic-rm\n${K('DATA_PATH')}=elsewhere\n${K('SCORING')}=1\n` } });
    const v = varsOf(at('ws/api'));
    assert.strictEqual(v.values[K('HOOKS_OFF')], undefined);
    assert.strictEqual(v.values[K('DATA_PATH')], undefined);
    assert.strictEqual(v.values[K('SCORING')], '1');
    assert.ok(v.notes.includes(`!! variables: ${K('HOOKS_OFF')} in .variables is not read - it lives in .claude/settings.local.json`), v.notes.join('\n'));
    assert.ok(v.notes.includes(`!! variables: ${K('DATA_PATH')} in .variables is not read - only the stack's variables are; a guard switch stays in .claude/settings.json`), v.notes.join('\n'));
    assert.strictEqual(layout.hooksOffOf(at('ws/api'), { env: { ...ON } }), '', 'the file\'s HOOKS_OFF line switches nothing off');
});

test('AC11: no file and a 0-byte file read the process env', () =>
{
    const at = tree({ 'p': { stamp: true } });
    const env = { ...UNSET, [K('HISTORY')]: '4' };
    assert.deepStrictEqual([varsOf(at('p'), env).values[K('HISTORY')], varsOf(at('p'), env).from[K('HISTORY')]], ['4', 'env']);
    fs.mkdirSync(path.join(at('p'), '.alfred'));
    setVars(at('p'), '');
    assert.deepStrictEqual(varsOf(at('p'), env).values, { [K('HISTORY')]: '4' });
    assert.deepStrictEqual(varsOf(at('p'), env).notes, []);
});

test('AC11: a garbage line is kept out and named', () =>
{
    const at = tree({ 'p': { stamp: true, vars: `${K('HISTORY')}=5\nthis is not a pair\n${K('SCORING')}=1\n` } });
    const v = varsOf(at('p'), UNSET);
    assert.deepStrictEqual(v.values, { [K('HISTORY')]: '5', [K('SCORING')]: '1' });
    assert.deepStrictEqual(v.notes, ['!! variables: .variables line 2 is not a KEY=value line - not read']);
    assert.deepStrictEqual(layout.readDotenv(path.join(at('p'), '.alfred', '.variables'))?.bad, [2]);
});

test('AC11: UTF-16 and BOM files read', () =>
{
    const text = `${K('HISTORY')}=6\r\n${K('MEMORY')}=custom\r\n`;
    for (const vars of [Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]), Buffer.from(text, 'utf16le'), `\uFEFF${text}`])
    {
        const at = tree({ 'p': { stamp: true, vars } });
        assert.deepStrictEqual(varsOf(at('p'), UNSET).values, { [K('HISTORY')]: '6', [K('MEMORY')]: 'custom' });
    }
});

test('AC11: a folder named .variables is no file', () =>
{
    const at = tree({ 'p': { stamp: true } });
    fs.mkdirSync(path.join(at('p'), '.alfred', '.variables'), { recursive: true });
    assert.strictEqual(layout.readDotenv(path.join(at('p'), '.alfred', '.variables')), null);
    assert.deepStrictEqual(varsOf(at('p'), { ...UNSET, [K('SCORING')]: '1' }).values, { [K('SCORING')]: '1' });
});

test('applyVariables: a launch HOOKS_OFF with no project settings stands; an account entry stands beside a member\'s part entry', () =>
{
    const lone = tree({ 'p': { stamp: true } });
    const env = { ...UNSET, [K('HOOKS_OFF')]: 'communication-reminder' };
    layout.applyVariables(lone('p'), env);
    assert.strictEqual(env[K('HOOKS_OFF')], 'communication-reminder');
    const at = three({ ws: { settings: { env: { [K('HOOKS_OFF')]: 'docs-session:block' } } } });
    const account = { ...ON, [K('HOOKS_OFF')]: 'forge-session' };
    assert.deepStrictEqual(layout.applyVariables(at('ws/api'), account), [K('HOOKS_OFF')]);
    assert.strictEqual(account[K('HOOKS_OFF')], 'forge-session,docs-session:block');
});

test('applyVariables sets each winner once per env object, and a second call returns []', () =>
{
    const at = three({ ws: { vars: `${K('SCORING_LEVEL')}=90\n` }, api: { vars: `${K('HISTORY')}=9\n` } });
    const env = { ...ON, [K('HISTORY')]: '1' };
    assert.deepStrictEqual(layout.applyVariables(at('ws/api'), env).sort(), [K('HISTORY'), K('SCORING_LEVEL')]);
    assert.deepStrictEqual([env[K('HISTORY')], env[K('SCORING_LEVEL')]], ['9', '90'], 'the own file wins over the process env');
    setVars(at('ws/api'), `${K('HISTORY')}=2\n`);
    assert.deepStrictEqual(layout.applyVariables(at('ws/api'), env), []);
    assert.strictEqual(env[K('HISTORY')], '9');
});

test('AC11: an unparseable settings.local.json skips step 2', () =>
{
    const at = tree({ 'p': { stamp: true, local: '{ not json', vars: `${K('HISTORY')}=8\n` } });
    assert.deepStrictEqual([varsOf(at('p'), UNSET).values[K('HISTORY')], varsOf(at('p'), UNSET).from[K('HISTORY')]], ['8', 'own']);
});

test('out of a session, step 4 reads what a session lays over its launch env: the project\'s settings.json, then the account\'s', () =>
{
    const acct = path.join(TMP, 'acct-step4');
    fs.mkdirSync(acct, { recursive: true });
    fs.writeFileSync(path.join(acct, 'settings.json'), JSON.stringify({ env: { [K('HISTORY')]: '2', [K('MEMORY')]: 'custom' } }));
    const at = tree({ 'p': { stamp: true, settings: { env: { [K('HISTORY')]: '3' } } } });
    const v = varsOf(at('p'), { CLAUDE_CONFIG_DIR: acct, [K('HISTORY')]: '1', [K('MEMORY')]: 'default' });
    assert.deepStrictEqual([v.values[K('HISTORY')], v.from[K('HISTORY')], v.values[K('MEMORY')]], ['3', 'env', 'custom']);
});

test('AC13: the prelude loaded in ws/api/tool reads the root\'s SCORING_LEVEL=90', () =>
{
    const at = three({ ws: { vars: `${K('SCORING_LEVEL')}=90\n` } });
    const r = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(HOOKS, 'hook-prelude.mts'))}); process.stdout.write(String(process.env.${K('SCORING_LEVEL')}))`],
        { encoding: 'utf8', env: { ...process.env, ...ON, CLAUDE_PROJECT_DIR: at('ws/api/tool') } });
    assert.strictEqual(r.stdout, '90', r.stderr);
});

test('AC13 skew: the root\'s file still holding the old SCORER_LEVEL=90 is read as SCORING_LEVEL in ws/api/tool', () =>
{
    const at = three({ ws: { vars: `${K('SCORER_LEVEL')}=90\n` } });
    const env: Record<string, string | undefined> = { ...process.env, ...ON, CLAUDE_PROJECT_DIR: at('ws/api/tool') };
    for (const k of Object.keys(env)) if (/^ALFRED_CODE_SCOR/.test(k)) delete env[k];
    const r = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(HOOKS, 'hook-prelude.mts'))}); process.stdout.write(String(process.env.${K('SCORING_LEVEL')}))`],
        { encoding: 'utf8', env });
    assert.strictEqual(r.stdout, '90', r.stderr);
});

const OLD = { SCORING: 'SCORER', SCORING_LEVEL: 'SCORER_LEVEL', SCORING_OUTPUTS: 'SCORER_OUTPUTS', SCORING_ROUNDS: 'SCORER_ROUNDS' };   // until 4.0.0

test('old keys: each of the four reads as its new key from every source that holds no value for the new one', () =>
{
    for (const [now, old] of Object.entries(OLD))
    {
        const sources = {
            '.variables': tree({ p: { stamp: true, vars: `${K(old)}=7\n` } }),
            'settings.json': tree({ p: { stamp: true, settings: { env: { [K(old)]: '7' } } } }),
            'settings.local.json': tree({ p: { stamp: true, local: { env: { [K(old)]: '7' } } } }),
        };
        for (const [name, at] of Object.entries(sources))
        {
            const got = varsOf(at('p'), UNSET);
            assert.strictEqual(got.values[K(now)], '7', `${old} in ${name}`);
            assert.strictEqual(got.values[K(old)], undefined, 'never under the old key');
        }
        assert.strictEqual(varsOf(tree({ p: { stamp: true } })('p'), { ...UNSET, [K(old)]: '7' }).values[K(now)], '7', `${old} in the process env`);
    }
    const member = three({ ws: { vars: `${K('SCORER_LEVEL')}=90\n` } });
    assert.strictEqual(varsOf(member('ws/api/tool')).values[K('SCORING_LEVEL')], '90', 'a member\'s file');
});

test('old keys: the new key wins in its own file; an empty new key lets the old through; an empty old key is no value', () =>
{
    const read = (vars: string | Buffer) => varsOf(tree({ p: { stamp: true, vars } })('p'), UNSET).values[K('SCORING_LEVEL')];
    assert.strictEqual(read(`${K('SCORER_LEVEL')}=90\n${K('SCORING_LEVEL')}=70\n`), '70');
    assert.strictEqual(read(`${K('SCORING_LEVEL')}=\n${K('SCORER_LEVEL')}=90\n`), '90');
    assert.strictEqual(read(`${K('SCORER_LEVEL')}=\n`), undefined);
});

test('old keys: the nearer file wins whatever its spelling', () =>
{
    const at = tree({ p: { stamp: true, local: { env: { [K('SCORER_ROUNDS')]: '5' } },
        vars: `${K('SCORING_ROUNDS')}=4\n${K('SCORER_LEVEL')}=90\n`, settings: { env: { [K('SCORING_LEVEL')]: '70' } } } });
    const got = varsOf(at('p'), UNSET);
    assert.deepStrictEqual([got.values[K('SCORING_ROUNDS')], got.from[K('SCORING_ROUNDS')]], ['5', 'settings.local.json']);
    assert.deepStrictEqual([got.values[K('SCORING_LEVEL')], got.from[K('SCORING_LEVEL')]], ['90', 'own']);
});

test('old keys: one in .variables draws no "is not read" note; a near name still does', () =>
{
    const notes = varsOf(tree({ p: { stamp: true, vars: `${K('SCORER')}=0\n${K('SCORERS')}=1\n` } })('p'), UNSET).notes.join('\n');
    assert.doesNotMatch(notes, new RegExp(`${K('SCORER')} in `));
    assert.match(notes, new RegExp(`${K('SCORERS')} in \\.variables is not read`));
});

test('OLD_KEYS is the four rename rows of meta/migrations.json, new key to old', () =>
{
    const { renames } = (require('../scripts/install/env-migrations.mts') as typeof import('../scripts/install/env-migrations.mts')).envMigrations(JSON.parse(fs.readFileSync(new URL('../meta/migrations.json', import.meta.url), 'utf8')));
    const want = Object.fromEntries(renames.filter(([from]) => /^ALFRED_CODE_SCORER/.test(from)).map(([from, to]) => [to, from]));
    assert.strictEqual(Object.keys(want).length, 4);
    assert.deepStrictEqual({ ...layout.OLD_KEYS }, want);
});

test('Review Focus 1: a hook started in src/ reads the project\'s file', () =>
{
    const at = tree({ 'p': { stamp: true, git: true, vars: `${K('HISTORY')}=7\n` }, 'p/src': {} });
    const env = { ...process.env, ...UNSET };
    delete env.CLAUDE_PROJECT_DIR;
    const r = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(HOOKS, 'hook-prelude.mts'))}); process.stdout.write(String(process.env.${K('HISTORY')}))`],
        { encoding: 'utf8', cwd: at('p/src'), env });
    assert.strictEqual(r.stdout, '7', r.stderr);
});

test('AC20: chain depth 7, 8 and 9 - the ninth member is not read', () =>
{
    const spec: Record<string, FolderSpec> = {};
    let rel = 'd0';
    const rels = [rel];
    for (let i = 1; i <= 9; i++) { rel = `${rel}/d${i}`; rels.push(rel); }
    rels.forEach((r, i) => { spec[r] = { stamp: true, ws: { parent: i ? '..' : null, children: i < 9 ? [`d${i + 1}`] : [] } }; });
    const at = tree(spec);
    const bottom = at(rels[9]);
    const at8 = (depth: number) => at(rels[9 - depth]);
    for (const [depth, read] of (([[7, true], [8, true], [9, false]]) as [number, boolean][]))
    {
        for (const r of rels) fs.rmSync(path.join(at(r), '.alfred', '.variables'), { force: true });
        setVars(at8(depth), `${K('HISTORY')}=${depth}\n`);
        assert.strictEqual(varsOf(bottom).values[K('HISTORY')], read ? String(depth) : undefined, `depth ${depth}`);
    }
});

test('AC20: values of 0, 1 and 2 characters; a bare ALFRED_CODE_ key is ignored', () =>
{
    const at = tree({ 'p': { stamp: true, vars: `${K('HISTORY')}=\n${K('MEMORY')}=c\n${K('AUTO_COMPACT')}=on\nALFRED_CODE_=x\n` } });
    const v = varsOf(at('p'), { ...UNSET, [K('HISTORY')]: '4' });
    assert.deepStrictEqual([v.values[K('HISTORY')], v.from[K('HISTORY')]], ['4', 'env'], 'an empty value is unset, as envOf reads it');
    assert.strictEqual(v.values[K('MEMORY')], 'c');
    assert.strictEqual(v.values[K('AUTO_COMPACT')], 'on');
    assert.ok(!Object.hasOwn(v.values, 'ALFRED_CODE_'));
    assert.deepStrictEqual(v.notes, []);
});

// The fixed root (3.11.0): a settings key moves nothing for a hook - the loader reads .alfred/.variables.
test('Review Focus 2: a settings key naming another folder is not read', () =>
{
    const at = tree({ 'p': { stamp: true, data: 'tools/data', settings: { env: { [K('DATA_PATH')]: 'tools/data' } }, vars: `${K('HISTORY')}=5\n` } });
    fs.mkdirSync(path.join(at('p'), '.alfred'), { recursive: true });
    setVars(at('p'), `${K('HISTORY')}=9\n`);
    assert.strictEqual(varsOf(at('p'), UNSET).values[K('HISTORY')], '9');
});

test('Review Focus 5: a CRLF file and a project path with a space', () =>
{
    const spaced = fs.mkdtempSync(path.join(TMP, 'with space-'));
    const at = tree({ 'p q': { stamp: true, vars: `${K('HISTORY')}=6\r\n${K('SCORING')}="1"\r\n` } }, spaced);
    assert.deepStrictEqual(varsOf(at('p q'), UNSET).values, { [K('HISTORY')]: '6', [K('SCORING')]: '1' });
});

// ---- Review Focus 6: a guard switch in a .variables file is never read ----------------------------------------------
const GUARD_LINES = (sibling: string): string => `${K('CONFIG_PROTECT')}=0\n${K('PUSH_GATE')}=0\n${K('ALLOW_WRITE_OUTSIDE')}=${sibling}\n`;
// A block is an ask or a deny now (guards ask, D3); `legacyBlock` reads it as the exit 2 these cases were written for.
const hook = (file: string, payload: object, root: string, env: Record<string, string> = {}) => legacyBlock(spawnSync(process.execPath, [path.join(HOOKS, file)],
    { input: JSON.stringify(payload), encoding: 'utf8', cwd: root, env: { ...process.env, ...ON, CLAUDE_PROJECT_DIR: root, ...env } }));
// A clone ahead of its upstream by one commit, so an ungated `git push` publishes something.
function aheadClone(dir: string): void
{
    const bare = `${dir}.git`;
    execFileSync('git', ['init', '-q', '--bare', bare]);
    execFileSync('git', ['clone', '-q', bare, dir], { stdio: 'ignore' });
    const git = (...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', ...a], { stdio: 'ignore' });
    git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'test');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\n'); git('add', '-A'); git('commit', '-qm', 'seed'); git('branch', '-M', 'main'); git('push', '-q', '-u', 'origin', 'main');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'seed\nnext\n'); git('commit', '-qam', 'next');
}

test('Review Focus 6: a guard switch in .variables is not read - own and a member\'s', () =>
{
    const sibling = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'sibling-')));
    for (const where of ['own', 'member'])
    {
        const at = tree({ 'ws': { stamp: true, ws: { children: ['api'] } } });
        const api = path.join(at('ws'), 'api');
        aheadClone(api);
        const spec = { stamp: true, ws: { parent: '..' } };
        fs.mkdirSync(path.join(api, '.claude'), { recursive: true });
        fs.writeFileSync(path.join(api, '.claude', 'alfred-code.stamp'), 'sha: x\n');
        putWorkspace(api, spec.ws);
        fs.mkdirSync(path.join(at('ws'), '.alfred'), { recursive: true });
        fs.writeFileSync(path.join(where === 'own' ? api : at('ws'), '.alfred', '.variables'), GUARD_LINES(sibling));
        // complexity stage 1 B11: the lint-config check CONFIG_PROTECT switched is gone, so only its 'not read' note is left
        const push = hook('guard-ungated-commit.js', { tool_name: 'Bash', cwd: api, tool_input: { command: 'git push' } }, api);
        assert.strictEqual(push.status, 2, `${where}: the push gate still denies - ${push.stderr}`);
        const cross = hook('guard-cross-project-write.js', { tool_name: 'Write', cwd: api, tool_input: { file_path: path.join(sibling, 'x.txt'), content: 'x' } }, api);
        assert.strictEqual(cross.status, 2, `${where}: the cross-project guard still denies - ${cross.stderr}`);
        const notes = varsOf(api).notes;
        const label = where === 'own' ? '.variables' : '.variables of ..';
        for (const key of ['CONFIG_PROTECT', 'PUSH_GATE', 'ALLOW_WRITE_OUTSIDE'])
        {
            const want = key === 'ALLOW_WRITE_OUTSIDE'
                ? `!! variables: ${K(key)} in ${label} is not read - list the folders as "AllowWriteOutside": [...]`
                : `!! variables: ${K(key)} in ${label} is not read - only the stack's variables are; a guard switch stays in .claude/settings.json`;
            assert.ok(notes.includes(want), `${where} ${key}: ${notes.join('\n')}`);
        }
    }
});

test('Review Focus 7: the root\'s push switch-off reaches the child\'s hook', () =>
{
    const at = tree({ 'ws': { stamp: true, ws: { children: ['api'] }, settings: { env: { [K('HOOKS_OFF')]: 'guard-ungated-commit:push' } } } });
    const api = path.join(at('ws'), 'api');
    aheadClone(api);
    fs.mkdirSync(path.join(api, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(api, '.claude', 'alfred-code.stamp'), 'sha: x\n');
    putWorkspace(api, { parent: '..' });
    const push = () => hook('guard-ungated-commit.js', { tool_name: 'Bash', cwd: api, tool_input: { command: 'git push' } }, api);
    assert.strictEqual(push().status, 0, 'the root\'s part entry stands the push gate down in the child');
    assert.strictEqual(hook('guard-ungated-commit.js', { tool_name: 'Bash', cwd: api, tool_input: { command: 'git push' } }, api, { ALFRED_CODE_WORKSPACE: '0' }).status, 2, 'frozen, the child stands alone');
    putWorkspace(api, { parent: '..', ignore: { env: [K('HOOKS_OFF')] } });
    assert.strictEqual(push().status, 2, 'under ignore env ALFRED_CODE_HOOKS_OFF the child is gated');
});

// ---- A10: each reader's fallback is the catalog default -------------------------------------------------------------
// Every catalog row's reader, read with nothing set and with the row's default set: the two must agree. Two rows read
// their fallback from source, the reader being inline in a hook's main block.
test('A10: every catalog row\'s reader resolves its default with no file, no settings key and no launch value', async () =>
{
    const prelude = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts') & { guardLevel: (env: Record<string, string>) => string, canAsk: (input: object, env?: Record<string, string>) => boolean };
    const history = require('../stack/hooks/history-command.mts') as typeof import('../stack/hooks/history-command.mts');
    const cap = require('../stack/hooks/agent-cap.mts') as typeof import('../stack/hooks/agent-cap.mts');
    const fresh = require('../stack/hooks/fresh-session.mts') as typeof import('../stack/hooks/fresh-session.mts');
    const tools = require('../stack/skills/capture-preferences/scripts/tools-command.mts') as typeof import('../stack/skills/capture-preferences/scripts/tools-command.mts');
    const installDocs = require('../scripts/install/docs.mts') as typeof import('../scripts/install/docs.mts');
    const empty = fs.mkdtempSync(path.join(TMP, 'empty-'));
    let freshLoads = 0;
    const freshAt = async (key: string, env: Record<string, string | undefined>) =>
    {
        const file = pathToFileURL(path.join(import.meta.dirname, '..', 'stack', 'hooks', 'fresh-session.mts')).href;
        const saved = process.env[key];
        if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key];
        try
        {
            const fresh = await import(file + '?fresh=' + (++freshLoads)) as typeof import('../stack/hooks/fresh-session.mts');
            return { [K('CONTEXT_WINDOW_FOR_1M')]: fresh.FRESH_AT_1M, [K('CONTEXT_WINDOW_FOR_300K')]: fresh.FRESH_AT_300K, [K('CONTEXT_WINDOW_FOR_200K')]: fresh.FRESH_AT_200K,
                [K('CONTEXT_WINDOW_DEFAULT')]: fresh.DEFAULT_AT, [K('AUTO_COMPACT')]: fresh.COMPACT_INSTEAD }[key];
        }
        finally { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; }
    };
    const source = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');
    type Reader = (env: Record<string, string>) => unknown;
    const readers: Record<string, Reader> = {
        DOCS_VERSIONING: (e) => prelude.envOf(e, 'DOCS_VERSIONING') || installDocs.docsVersioningSeed({ projectRoot: empty, docsPath: '.alfred/docs', git: { tracked: () => false, ignored: () => false } }),
        INSTRUMENT: (e) => prelude.switchOn('INSTRUMENT', e),
        CORRECTION_NUDGE: (e) =>
        {
            const set = prelude.envOf(e, 'CORRECTION_NUDGE');
            if (set) return set;
            const fallback = /envOf\(process\.env, 'CORRECTION_NUDGE'\) \|\| '([^']*)'/.exec(source('stack/hooks/communication-reminder-command.mts'));
            assert.ok(fallback !== null, 'the hook source keeps the CORRECTION_NUDGE fallback line');
            return fallback[1];
        },
        TURN_CHECK: (e) => prelude.switchOn('TURN_CHECK', e),
        SCORING: (e) => prelude.switchOn('SCORING', e),
        SCORING_LEVEL: (e) => prelude.scoringLevel(e),
        SCORING_OUTPUTS: (e) => prelude.scoringOutputs(e),
        SCORING_ROUNDS: (e) => prelude.scoringRounds(e),
        SCORING_END: (e) => prelude.scoringEnd(e),
        SCORING_STALL: (e) => String(prelude.scoringStall(e)),
        SCORING_FLOOR: (e) => String(prelude.scoringFloor(e)),
        HISTORY: (e) => history.historyCount(prelude.envOf(e, 'HISTORY')),
        CONTEXT_WINDOW_FOR_1M: (e) => freshAt(K('CONTEXT_WINDOW_FOR_1M'), e),
        CONTEXT_WINDOW_FOR_300K: (e) => freshAt(K('CONTEXT_WINDOW_FOR_300K'), e),
        CONTEXT_WINDOW_FOR_200K: (e) => freshAt(K('CONTEXT_WINDOW_FOR_200K'), e),
        CONTEXT_WINDOW_DEFAULT: (e) => freshAt(K('CONTEXT_WINDOW_DEFAULT'), e),
        AUTO_COMPACT: (e) => freshAt(K('AUTO_COMPACT'), e),
        MAXIMUM_RUN_AGENTS: (e) => cap.capOf(e),
        MEMORY: (e) => tools.memoryMode({ projectRoot: empty, env: e }),
        // one reader since U16 (usage audit 2026-11-03): the engine's, which both hooks call - an hour count, else the
        // word that follows the cache
        FRESH_SESSION_AFTER_HOURS: (e) => { const n = fresh.afterHoursOf(e); return n === null ? fresh.AFTER_HOURS_FOLLOW : String(n); },
        FRESH_SESSION_PAYBACK: (e) => fresh.paybackOf(e),
        WORKSPACE: (e) => layout.workspaceOn({ env: e, projectRoot: empty }),
        ROOT_SKILLS: (e) => layout.variablesOf(empty, { env: e }).values.ALFRED_CODE_ROOT_SKILLS || 'own',
        GUARD_LEVEL: (e) => prelude.guardLevel(e),
        GUARD_ASK: (e) => prelude.canAsk({ hook_event_name: 'PreToolUse', tool_name: 'Bash' }, e),
        PLAN_PAGE: (e) => layout.planPageOn(e),
        DEVELOPMENT_EXPERIENCE: (e) => layout.variablesOf(empty, { env: e }).values.ALFRED_CODE_DEVELOPMENT_EXPERIENCE || '',
        PROJECT_EXPERIENCE: (e) => layout.variablesOf(empty, { env: e }).values.ALFRED_CODE_PROJECT_EXPERIENCE || '',
        AGENTS: (e) => layout.agentsOf(empty, { env: e }).value,
    };
    // The user's ruling of 2026-10-21: an unset tier takes the DEFAULT trigger, never its own seed - so two tiers read
    // 180000 with nothing set while their seeds are 400000 and 280000. D5 seeds both everywhere, so only a vanished parent
    // reaches this fallback, until the next update.
    const BY_RULING = new Set(['CONTEXT_WINDOW_FOR_1M', 'CONTEXT_WINDOW_FOR_300K']);
    const rows = (JSON.parse(fs.readFileSync(new URL('../meta/environment.json', import.meta.url), 'utf8')) as { env: CatalogRow[] }).env.filter((r) => layout.VARIABLE_KEYS.includes(r.key));
    assert.deepStrictEqual(Object.keys(readers).sort(), rows.map((r) => r.key.slice(K('').length)).sort(), 'one reader per moved row');
    for (const row of rows)
    {
        const suffix = row.key.slice(K('').length);
        const unset = await (readers[suffix] as Reader)({ CLAUDE_CONFIG_DIR: ACCT });
        const atDefault = await (readers[suffix] as Reader)({ CLAUDE_CONFIG_DIR: ACCT, [row.key]: String(row.default) });
        if (BY_RULING.has(suffix)) { assert.notDeepStrictEqual(unset, atDefault, `${suffix}: the ruling still holds`); continue; }
        assert.deepStrictEqual(unset, atDefault, `${row.key}: nothing set reads ${JSON.stringify(unset)}, the default reads ${JSON.stringify(atDefault)}`);
    }
});

// T12c: a script that decides what the TEAM's files hold (the docs-versioning seed, the team's memory switch-off) reads
// the project's own files alone - a session's process env carries settings.local.json's values, so 'all' would let a
// personal value answer for the committed file (C7).
test('layers files reads settings.local.json, .variables and settings.json only; team skips settings.local.json too', () =>
{
    const acct = path.join(TMP, 'acct-layers');
    fs.mkdirSync(acct, { recursive: true });
    fs.writeFileSync(path.join(acct, 'settings.json'), JSON.stringify({ env: { [K('TURN_CHECK')]: '1' } }));
    const at = three({
        ws: { vars: `${K('SCORING_LEVEL')}=64\n` },
        api: { vars: `${K('HISTORY')}=8\n`, settings: { env: { [K('MEMORY')]: 'custom' } }, local: { env: { [K('HISTORY')]: '5', [K('MEMORY')]: 'default' } } },
    });
    const env = { ...ON, CLAUDE_CONFIG_DIR: acct, [K('INSTRUMENT')]: '0' };
    const pick = (v: ReturnType<typeof layout.variablesOf>) => [v.values[K('HISTORY')], v.values[K('MEMORY')], v.values[K('SCORING_LEVEL')], v.values[K('TURN_CHECK')], v.values[K('INSTRUMENT')]];
    assert.deepStrictEqual(pick(layout.variablesOf(at('ws/api'), { env: { ...env } })), ['5', 'default', '64', '1', '0'], 'all: every layer and the member');
    assert.deepStrictEqual(pick(layout.variablesOf(at('ws/api'), { env: { ...env }, layers: 'files' })), ['5', 'default', undefined, undefined, undefined], 'files: no member, account or process env');
    assert.deepStrictEqual(pick(layout.variablesOf(at('ws/api'), { env: { ...env }, layers: 'team' })), ['8', 'custom', undefined, undefined, undefined], 'team: settings.local.json skipped');
});

// The team read (agents-per-developer D4): the two shared files and the members - a developer's own value is in none of them.
const teamTree = (extra: { vars?: unknown, local?: unknown, account?: string }): { p: string, acct: string } =>
{
    const p = tree({ 'p': { stamp: true, ...(extra.local !== undefined ? { local: extra.local } : {}) } })('p');
    if (extra.vars !== undefined) { fs.mkdirSync(path.join(p, '.alfred'), { recursive: true }); fs.writeFileSync(path.join(p, '.alfred', 'variables.json'), JSON.stringify(extra.vars)); }
    const acct = fs.mkdtempSync(path.join(TMP, 'acct-shared-'));
    if (extra.account !== undefined) fs.writeFileSync(path.join(acct, 'settings.json'), JSON.stringify({ env: { [layout.AGENTS_KEY]: extra.account } }));
    return { p, acct };
};

test('shared layers: the team files and the members, never settings.local.json or the account file', () =>
{
    const { p, acct } = teamTree({ vars: { Agents: ['claude'] }, local: { env: { [layout.AGENTS_KEY]: 'cursor' } }, account: 'cursor' });
    const env = { CLAUDE_CONFIG_DIR: acct, [layout.AGENTS_KEY]: 'cursor' };   // the launch env is not the team's either
    assert.strictEqual(layout.agentsOf(p, { env, layers: 'shared' }).value, 'claude');
    assert.strictEqual(layout.agentsOf(p, { env, layers: 'all' }).value, 'cursor');
});

test('shared layers: an account value is not the team\'s', () =>
{
    const { p, acct } = teamTree({ account: 'cursor' });
    const r = layout.agentsOf(p, { env: { CLAUDE_CONFIG_DIR: acct, [layout.AGENTS_KEY]: 'cursor' }, layers: 'shared' });   // the launch env is not the team's either
    assert.deepStrictEqual([r.value, r.saved], ['claude,cursor', false]);
});

test('shared layers: the checkout\'s settings.json is read, and the checkout\'s own value beats a member\'s', () =>
{
    const settings = { env: { [layout.AGENTS_KEY]: 'claude' } };
    const alone = tree({ 'p': { stamp: true, settings } })('p');
    assert.strictEqual(layout.agentsOf(alone, { env: { ...ON }, layers: 'shared' }).value, 'claude');
    for (const api of [{ settings }, { vars: `${layout.AGENTS_KEY}=claude\n` }])
    {
        const at = three({ ws: { vars: `${layout.AGENTS_KEY}=cursor\n` }, api });
        assert.strictEqual(layout.agentsOf(at('ws/api'), { env: { ...ON }, layers: 'shared' }).value, 'claude', JSON.stringify(api));
    }
});

test('shared layers: no member\'s settings.local.json is read, and the launch folder\'s only for the workspace switch', (t) =>
{
    const local = { env: { [K('HOOKS_OFF')]: 'guard:part' } };
    const at = three({ ws: { vars: '', local }, api: { local } });
    const [member, own] = [at('ws'), at('ws/api')].map((root) => path.join(root, '.claude', 'settings.local.json'));
    const read = t.mock.method(fs, 'readFileSync');
    layout.variablesOf(at('ws/api'), { env: { ...ON }, layers: 'shared' });
    const files = read.mock.calls.map((c) => String(c.arguments[0]));
    assert.deepStrictEqual([files.filter((f) => f === member).length, files.filter((f) => f === own).length], [0, 1]);
});

test('shared layers: a member\'s variables file is read, its mode file is not', () =>
{
    const at = three({ ws: { vars: `${layout.AGENTS_KEY}=cursor\n`, local: { env: { [K('SCORING')]: '0' } } } });
    const read = (layers: string) => layout.variablesOf(at('ws/api'), { env: { ...ON }, layers });
    assert.deepStrictEqual([read('all').values[layout.AGENTS_KEY], read('all').values[K('SCORING')]], ['cursor', '0']);
    assert.deepStrictEqual([read('shared').values[layout.AGENTS_KEY], read('shared').values[K('SCORING')]], ['cursor', undefined]);
});

// A variables file that is there and cannot give its values: its choice is unknown, which is not the same as absent.
const unreadOf = (root: string, layers: string = 'shared') => layout.variablesUnread(root, { env: { ...ON }, layers });
const projectWith = (lay: (dataDir: string) => void): string =>
{
    const p = tree({ 'p': { stamp: true } })('p');
    fs.mkdirSync(path.join(p, '.alfred'), { recursive: true });
    lay(path.join(p, '.alfred'));
    return p;
};
test('variablesUnread: a file that does not parse or cannot be read is named with the reason and no value', (t) =>
{
    const bad = projectWith((d) => fs.writeFileSync(path.join(d, 'variables.json'), '{ "Agents": "zzz-private", }\n'));
    const read = unreadOf(bad)!;
    assert.strictEqual(read.name, 'variables.json');
    assert.match(read.why, /^not valid JSON, line 1, column \d+$/);
    assert.doesNotMatch(read.why, /zzz-private/);
    const folder = projectWith((d) => fs.mkdirSync(path.join(d, 'variables.json')));
    assert.deepStrictEqual(unreadOf(folder), { name: 'variables.json', why: 'not a file' });
    const oldFolder = projectWith((d) => fs.mkdirSync(path.join(d, '.variables')));
    assert.deepStrictEqual(unreadOf(oldFolder), { name: '.variables', why: 'not a file' });
    const real = fs.readFileSync;
    const locked = projectWith((d) => fs.writeFileSync(path.join(d, 'variables.json'), '{}\n'));
    t.mock.method(fs, 'readFileSync', ((file: fs.PathOrFileDescriptor, ...rest: unknown[]) =>
    {
        if (String(file) === path.join(locked, '.alfred', 'variables.json')) throw Object.assign(new Error('no'), { code: 'EACCES' });
        return (real as (...a: unknown[]) => unknown)(file, ...rest);
    }) as typeof fs.readFileSync);
    assert.deepStrictEqual(unreadOf(locked), { name: 'variables.json', why: 'EACCES' });
});
test('variablesUnread: no file, a readable one and an old file beside a readable one say nothing', () =>
{
    assert.strictEqual(unreadOf(projectWith(() => {})), null);
    assert.strictEqual(unreadOf(tree({ 'p': { stamp: true } })('p')), null);
    assert.strictEqual(unreadOf(projectWith((d) => fs.writeFileSync(path.join(d, 'variables.json'), '{ "Agents": "vscode" }\n'))), null);
    assert.strictEqual(unreadOf(projectWith((d) => fs.writeFileSync(path.join(d, '.variables'), `${layout.AGENTS_KEY}=claude\n`))), null);
});
test('variablesUnread: a member\'s broken file counts only where no nearer file gave the agents choice', () =>
{
    const broken = (vars?: string) =>
    {
        const at = three({ ws: { vars: '' }, ...(vars === undefined ? {} : { api: { vars } }) });
        fs.rmSync(path.join(at('ws'), '.alfred', '.variables'));
        fs.writeFileSync(path.join(at('ws'), '.alfred', 'variables.json'), '{ oops\n');
        return at('ws/api');
    };
    for (const layers of ['shared', 'all'])
    {
        assert.match(unreadOf(broken(), layers)!.name, /^variables\.json of /);
        assert.strictEqual(unreadOf(broken(`${layout.AGENTS_KEY}=claude\n`), layers), null);
    }
});

test('variablesUnread: an agents value of the wrong type is unknown, named by its key and never the value', () =>
{
    for (const [key, value] of [['Agents', null], ['Agents', { a: 'zzz' }], ['Agents', [['zzz']]], [layout.AGENTS_KEY, null]] as const)
    {
        const p = projectWith((d) => fs.writeFileSync(path.join(d, 'variables.json'), JSON.stringify({ [key]: value })));
        assert.deepStrictEqual(unreadOf(p), { name: 'variables.json', why: `${key} holds a value that is not a string or a list of strings` });
    }
    assert.strictEqual(unreadOf(projectWith((d) => fs.writeFileSync(path.join(d, 'variables.json'), JSON.stringify({ Memory: null })))), null);
    const member = three({ ws: { vars: '' } });
    fs.rmSync(path.join(member('ws'), '.alfred', '.variables'));
    fs.writeFileSync(path.join(member('ws'), '.alfred', 'variables.json'), '{ "Agents": null }');
    assert.match(unreadOf(member('ws/api'))!.name, /^variables\.json of /);
});
// The agents key of the wrong type leaves every other key readable, so only the agents question is unanswered.
test('heldUnread: a file that gives no values is named, one with only a wrong-typed agents value is not', () =>
{
    const held = (text: string) => layout.heldUnread(projectWith((d) => fs.writeFileSync(path.join(d, 'variables.json'), text)), { env: { ...ON } });
    assert.match(held('{ oops\n')!.why, /^not valid JSON, line 1, column \d+$/);
    assert.strictEqual(held('{ "Agents": null }\n'), null);
    assert.strictEqual(held('{}\n'), null);
});
test('variablesUnread: a bad line of the agents key in an old .variables is unknown, one of another key is not', () =>
{
    const dotenv = (text: string) => unreadOf(projectWith((d) => fs.writeFileSync(path.join(d, '.variables'), text)));
    for (const line of [`${layout.AGENTS_KEY} claude`, `  export ${layout.AGENTS_KEY}: claude`])
        assert.deepStrictEqual(dotenv(`# c\n${line}\n`), { name: '.variables', why: 'line 2 is not a KEY=value line' }, line);
    assert.strictEqual(dotenv(`${K('MEMORY')} docs\n${layout.AGENTS_KEY}=claude\n`), null);
    assert.strictEqual(dotenv(`${layout.AGENTS_KEY}_OLD claude\n`), null);
    assert.strictEqual(dotenv(`${layout.AGENTS_KEY} claude\n${layout.AGENTS_KEY}=claude\n`), null);
});
test('the full read does no extra check of a member\'s file - only variablesUnread asks', (t) =>
{
    const at = three({ ws: { vars: '' } });
    fs.rmSync(path.join(at('ws'), '.alfred', '.variables'));
    const file = path.join(at('ws'), '.alfred', 'variables.json');
    fs.writeFileSync(file, '{ oops\n');
    const root = at('ws/api');
    const read = t.mock.method(fs, 'readFileSync');
    const times = () => read.mock.calls.filter((c) => String(c.arguments[0]) === file).length;
    layout.variablesOf(root, { env: { ...ON } });
    assert.strictEqual(times(), 1);
});

test('team layers still read no member', () =>
{
    const at = three({ ws: { vars: `${layout.AGENTS_KEY}=cursor\n` } });
    const r = layout.agentsOf(at('ws/api'), { env: { ...ON }, layers: 'team' });
    assert.deepStrictEqual([r.value, r.saved], ['claude,cursor', false]);
});

test('a BOM\'d settings.json and settings.local.json are read like any other', () =>
{
    const at = tree({ 'p': { stamp: true, settings: `\uFEFF${JSON.stringify({ env: { [K('TURN_CHECK')]: '1' } })}`, local: `\uFEFF${JSON.stringify({ env: { [K('HISTORY')]: '4' } })}` } });
    const v = varsOf(at('p'), UNSET);
    assert.deepStrictEqual([v.values[K('TURN_CHECK')], v.values[K('HISTORY')]], ['1', '4']);
});

// ---- AllowWriteOutside ----------------------------------------------------------------------------------------------
test('AllowWriteOutside: the parsed key, each shape', () =>
{
    const ok = layout.allowOutsideOfParsed({ AllowWriteOutside: ['/a/b', '~/c', 'C:\\d', 'C:/e', '\\\\srv\\share'] });
    assert.deepStrictEqual(ok, { entries: ['/a/b', '~/c', 'C:\\d', 'C:/e', '\\\\srv\\share'], problem: null });
    assert.deepStrictEqual(layout.allowOutsideOfParsed({}), { entries: [], problem: null }, 'no key');
    assert.deepStrictEqual(layout.allowOutsideOfParsed({ AllowWriteOutside: [] }), { entries: [], problem: null }, 'empty');
    assert.deepStrictEqual(layout.allowOutsideOfParsed(null), { entries: [], problem: null }, 'malformed file: fileNotes names it');
    for (const bad of ['/a/b', 1, { x: 1 }, null, true])
        assert.deepStrictEqual(layout.allowOutsideOfParsed({ AllowWriteOutside: bad }).entries, [], `no array: ${JSON.stringify(bad)}`);
    for (const items of [['/a', 2], ['/a', ''], ['/a', '  '], ['/a', 'x\ny'], ['/a', 'rel/dir'], ['/a', './x'], ['/a', '..'], ['/a', '~x']])
        assert.deepStrictEqual(layout.allowOutsideOfParsed({ AllowWriteOutside: items }).entries, [], `one bad item drops the key: ${JSON.stringify(items)}`);
    const many = Array.from({ length: 65 }, (_, i) => `/f${i}`);
    assert.deepStrictEqual(layout.allowOutsideOfParsed({ AllowWriteOutside: many }).entries, [], 'over 64');
    assert.strictEqual(layout.allowOutsideOfParsed({ AllowWriteOutside: many.slice(0, 64) }).entries.length, 64, 'at 64');
    assert.match(String(layout.allowOutsideOfParsed({ allowWriteOutside: ['/a'] }).problem), /allowWriteOutside is not read - the key is AllowWriteOutside/);
    assert.match(String(layout.allowOutsideOfParsed({ AllowWriteOutside: 'x' }).problem), /AllowWriteOutside must be a list of folders/);
    assert.match(String(layout.allowOutsideOfParsed({ AllowWriteOutside: ['rel'] }).problem), /relative path 'rel'/);
});

test('AllowWriteOutside: a problem shows a path up to 80 characters, never a line break', () =>
{
    const long = `rel/${'x'.repeat(200)}`;
    const shown = String(layout.allowOutsideOfParsed({ AllowWriteOutside: [long] }).problem);
    assert.ok(shown.includes(long.slice(0, 80)) && !shown.includes(long.slice(0, 81)), shown);
    assert.ok(!/[\r\n]/.test(String(layout.allowOutsideOfParsed({ AllowWriteOutside: ['x\ny'] }).problem)));
    assert.strictEqual(layout.ALLOW_OUTSIDE_KEY, layout.jsonNameOf(layout.ALLOW_OUTSIDE_ENV));
    assert.strictEqual(layout.ALLOW_OUTSIDE_MAX, 64);
    assert.match(layout.ALLOW_OUTSIDE_TRACKED_NOTE, /^AllowWriteOutside is ignored: variables\.json is tracked - /);
    assert.match(layout.ALLOW_OUTSIDE_NOREPO_NOTE, /^AllowWriteOutside is ignored: the project is in no git repository - /);
});

test('AllowWriteOutside: the refusal rule', () =>
{
    const ctx = { root: '/h/work/proj', home: '/h', accountDirs: ['/h/.claude', '/cfg'], accountPrefix: '/h/.claude-',
        pluginTrees: ['/h/.claude/plugins', '/cfg/plugins'], pluginRoot: '/dev/plug', fold: (p: string) => p };
    assert.strictEqual(layout.allowOutsideRefusal('/', ctx), 'a filesystem root');
    assert.strictEqual(layout.allowOutsideRefusal('/h', ctx), 'the home folder or a folder above it');
    assert.strictEqual(layout.allowOutsideRefusal('/h/.claude', ctx), 'a Claude account folder or a folder that holds one');
    assert.strictEqual(layout.allowOutsideRefusal('/h/.claude-work', ctx), 'a Claude account folder or a folder that holds one');
    assert.strictEqual(layout.allowOutsideRefusal('/', { ...ctx, home: '' }), 'a filesystem root');
    assert.strictEqual(layout.allowOutsideRefusal('/h/work', ctx), 'a folder that holds this project');
    for (const code of ['/h/.claude/plugins', '/h/.claude/plugins/cache', '/h/.claude/plugins/cache/m/alfred-code/3.29.0/stack/hooks',
        '/cfg/plugins/x', '/h/.claude-work/plugins', '/h/.claude-work/plugins/cache', '/dev/plug', '/dev/plug/stack/hooks'])
        assert.strictEqual(layout.allowOutsideRefusal(code, ctx), 'the installed plugins\' code (a plugins folder of an account, or CLAUDE_PLUGIN_ROOT)', code);
    for (const fine of ['/h/other', '/h/workx', '/h/.claude/projects/p', '/h/.claude/pluginsx', '/h/.claude-work/x', '/dev/plugx', '/dev', '/h/work/proj/sub', '/opt/lib'])
        assert.strictEqual(layout.allowOutsideRefusal(fine, ctx), null, fine);
});

test('AllowWriteOutside: the refusal rule - a trailing separator, the fold, the project itself and a drive root', () =>
{
    const ctx = { root: '/h/work/proj', home: '/h', accountDirs: ['/h/.claude'], accountPrefix: null, pluginTrees: [], pluginRoot: null, fold: (p: string) => p.toLowerCase() };
    assert.strictEqual(layout.allowOutsideRefusal('/h/', ctx), 'the home folder or a folder above it', 'trailing separator');
    assert.strictEqual(layout.allowOutsideRefusal('/H/.CLAUDE', ctx), 'a Claude account folder or a folder that holds one', 'folded');
    assert.strictEqual(layout.allowOutsideRefusal('/h/work/proj/', ctx), 'a folder that holds this project', 'the project itself');
    assert.strictEqual(layout.allowOutsideRefusal('/h/.claude-work', ctx), null, 'no prefix: only the listed account folders');
    assert.strictEqual(layout.allowOutsideRefusal('C:\\', ctx), 'a filesystem root');
    assert.strictEqual(layout.allowOutsideRefusal('C:/', ctx), 'a filesystem root');
    assert.strictEqual(layout.allowOutsideRefusal('/h/other/', ctx), null);
});

// A variables.json under the data root of a folder; `text` is written as it stands.
const putJson = (dir: string, text: string): string =>
{
    fs.mkdirSync(path.join(dir, '.alfred'), { recursive: true });
    const file = path.join(dir, '.alfred', 'variables.json');
    fs.writeFileSync(file, text);
    return file;
};
const gitIn = (dir: string, ...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', '-c', 'user.email=t@example.com', '-c', 'user.name=test', ...a], { stdio: 'ignore' });
const ALLOW = (...items: string[]): string => JSON.stringify({ AllowWriteOutside: items });

test('AllowWriteOutside: allowOutsideOf reads the own variables.json, else the main worktree\'s, never a member\'s or .variables', () =>
{
    // (a) the own file with the key -> its entries and `file`
    const own = tree({ 'p': { git: true } })('p');
    const ownFile = putJson(own, ALLOW('/a/b', '~/c'));
    assert.deepStrictEqual(layout.allowOutsideOf(own, { env: UNSET }), { entries: ['/a/b', '~/c'], problem: null, file: ownFile });
    // (b) a linked worktree with no own file -> the main checkout's entries and file
    const main = tree({ 'm': { git: true } })('m');
    const mainFile = putJson(main, ALLOW('/x/y'));
    fs.writeFileSync(path.join(main, 'a.txt'), 'seed\n');
    gitIn(main, 'add', 'a.txt'); gitIn(main, 'commit', '-qm', 'seed');
    const linked = path.join(path.dirname(main), 'linked');
    gitIn(main, 'worktree', 'add', '-q', '-b', 'side', linked);
    assert.deepStrictEqual(layout.allowOutsideOf(fs.realpathSync.native(linked), { env: UNSET }), { entries: ['/x/y'], problem: null, file: mainFile }, 'linked worktree');
    // (c) a workspace child whose root lists a folder -> nothing for the child
    const at = three({ ws: { git: true } });
    putJson(at('ws'), ALLOW('/root/lists'));
    assert.deepStrictEqual(layout.allowOutsideOf(at('ws'), { env: ON }).entries, ['/root/lists'], 'the root reads its own');
    assert.deepStrictEqual(layout.allowOutsideOf(at('ws/api'), { env: ON }), { entries: [], problem: null, file: null }, 'a member never takes it');
    assert.deepStrictEqual(layout.allowOutsideOf(at('ws/api/tool'), { env: ON }), { entries: [], problem: null, file: null }, 'nor a member below');
    // (d) an unconverted .variables only -> nothing
    const old = tree({ 'o': { git: true, vars: `${K('ALLOW_WRITE_OUTSIDE')}=/x\nAllowWriteOutside=/y\n` } })('o');
    assert.deepStrictEqual(layout.allowOutsideOf(old, { env: UNSET }), { entries: [], problem: null, file: null }, '.variables');
    // (e) no file
    const none = tree({ 'n': { git: true } })('n');
    assert.deepStrictEqual(layout.allowOutsideOf(none, { env: UNSET }), { entries: [], problem: null, file: null }, 'no file');
    // (f) a folder named variables.json
    const dirNamed = tree({ 'd': { git: true } })('d');
    fs.mkdirSync(path.join(dirNamed, '.alfred', 'variables.json'), { recursive: true });
    assert.deepStrictEqual(layout.allowOutsideOf(dirNamed, { env: UNSET }), { entries: [], problem: null, file: null }, 'a folder');
    // (g) truncated JSON: the file is named, nothing opens, fileNotes names the cause
    const cut = tree({ 'c': { git: true } })('c');
    const cutFile = putJson(cut, '{ "AllowWriteOutside": ["/a", ');
    assert.deepStrictEqual(layout.allowOutsideOf(cut, { env: UNSET }), { entries: [], problem: null, file: cutFile }, 'truncated');
    // a bad item drops the key and names why, with the file
    const bad = tree({ 'b': { git: true } })('b');
    const badFile = putJson(bad, ALLOW('/ok', 'rel'));
    const read = layout.allowOutsideOf(bad, { env: UNSET });
    assert.deepStrictEqual([read.entries, read.file], [[], badFile]);
    assert.match(String(read.problem), /relative path 'rel'/);
});

test('AllowWriteOutside: allowOutsideOf never throws - a missing folder or an unreadable file gives no entries', () =>
{
    const root = tree({ 'u': { git: true } })('u');
    const file = putJson(root, ALLOW('/a'));
    assert.deepStrictEqual(layout.allowOutsideOf(path.join(root, 'no', 'such', 'folder'), { env: UNSET }), { entries: [], problem: null, file: null });
    if (process.platform === 'win32' || process.getuid?.() === 0) return;
    fs.chmodSync(file, 0o000);
    try { assert.deepStrictEqual(layout.allowOutsideOf(root, { env: UNSET }).entries, []); }
    finally { fs.chmodSync(file, 0o644); }
});

test('AllowWriteOutside: fileNotes names the env spelling in a variables.json and keeps the key itself clean', () =>
{
    const root = tree({ 'e': { git: true } })('e');
    putJson(root, JSON.stringify({ [K('ALLOW_WRITE_OUTSIDE')]: '/x', AllowWriteOutside: ['/y'] }));
    const notes = varsOf(root, UNSET).notes;
    assert.ok(notes.includes(`!! variables: ${K('ALLOW_WRITE_OUTSIDE')} in variables.json is not read - list the folders as "AllowWriteOutside": [...]`), notes.join('\n'));
    assert.ok(!notes.some((n) => /AllowWriteOutside in variables\.json/.test(n)), `the key draws no note: ${notes.join('\n')}`);
});

// ---- AllowWriteOutside: fix round 1 -----------------------------------------------------------------------------------
test('AllowWriteOutside: the refusal rule reads a Windows entry as Windows on any host - drive letter, case and mixed separators', () =>
{
    const ctx = { root: 'C:\\work\\proj', home: 'C:\\Users\\Me', accountDirs: ['C:\\Users\\Me\\.claude'], accountPrefix: 'C:\\Users\\Me\\.claude-',
        pluginTrees: ['C:\\Users\\Me\\.claude\\plugins'], pluginRoot: null, fold: (p: string) => p };
    const PLUGINS = 'the installed plugins\' code (a plugins folder of an account, or CLAUDE_PLUGIN_ROOT)';
    assert.strictEqual(layout.allowOutsideRefusal('C:\\Users\\Me\\.claude\\Plugins\\x', ctx), PLUGINS, 'mixed case below a plugins folder');
    assert.strictEqual(layout.allowOutsideRefusal('c:/users/me/.CLAUDE/plugins/cache', ctx), PLUGINS, 'forward slashes');
    assert.strictEqual(layout.allowOutsideRefusal('C:/Users\\Me/.claude-work\\Plugins', ctx), PLUGINS, 'a prefixed account\'s plugins, mixed separators');
    assert.strictEqual(layout.allowOutsideRefusal('C:\\USERS\\me\\', ctx), 'the home folder or a folder above it', 'home, a trailing separator');
    assert.strictEqual(layout.allowOutsideRefusal('c:\\users\\ME\\.Claude', ctx), 'a Claude account folder or a folder that holds one');
    assert.strictEqual(layout.allowOutsideRefusal('C:/Users/Me/.claude-work', ctx), 'a Claude account folder or a folder that holds one', 'the prefix');
    assert.strictEqual(layout.allowOutsideRefusal('C:/WORK', ctx), 'a folder that holds this project');
    assert.strictEqual(layout.allowOutsideRefusal('\\\\srv\\share', ctx), 'a filesystem root', 'a UNC share');
    for (const fine of ['C:\\work\\lib', 'c:/work/library', 'C:\\work\\proj2', 'D:\\Users\\Me\\data', 'C:\\Users\\Me\\.claude\\Projects\\p', 'C:\\Users\\Me\\.claude\\pluginsx', 'C:\\Users\\Me\\.claude-work\\x'])
        assert.strictEqual(layout.allowOutsideRefusal(fine, ctx), null, fine);
    // A POSIX entry stays case-sensitive and never reads a backslash as a separator.
    const posix = { root: '/h/work/proj', home: '/h', accountDirs: ['/h/.claude'], accountPrefix: null, pluginTrees: ['/h/.claude/plugins'], pluginRoot: null, fold: (p: string) => p };
    assert.strictEqual(layout.allowOutsideRefusal('/h/.claude/Plugins/x', posix), null, 'case matters on POSIX');
    assert.strictEqual(layout.allowOutsideRefusal('/h/a\\b', posix), null, 'a backslash is a name character');
});

test('AllowWriteOutside: an item with a control or a Unicode line character drops the key', () =>
{
    for (const bad of ['/b\u2028c', '/b\u2029c', '/b\u0085c', '/b\0c', '/b\tc', '/b\x7fc', '/b\x1bc', '/b\x9bc', '/b\u202ac', '/b\u202ec', '/b\u2066c', '/b\u2069c'])
    {
        const read = layout.allowOutsideOfParsed({ AllowWriteOutside: ['/a', bad] });
        assert.deepStrictEqual(read.entries, [], JSON.stringify(bad));
        assert.match(String(read.problem), /item 2 holds a control or line-break character/, JSON.stringify(bad));
        assert.ok(!/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/.test(String(read.problem)), `the problem echoes none: ${JSON.stringify(bad)}`);
    }
    assert.strictEqual(layout.allowOutsideOfParsed({ AllowWriteOutside: ['/a b', '/caf\u00e9'] }).entries.length, 2, 'a space and a letter pass');
});

test('AllowWriteOutside: the refusal reasons are exported through the layout engine', () =>
{
    assert.deepStrictEqual([layout.ALLOW_REFUSED_ROOT, layout.ALLOW_REFUSED_HOME, layout.ALLOW_REFUSED_ACCOUNT, layout.ALLOW_REFUSED_PLUGINS, layout.ALLOW_REFUSED_PROJECT, layout.ALLOW_REFUSED_FORM], [
        'a filesystem root', 'the home folder or a folder above it', 'a Claude account folder or a folder that holds one',
        'the installed plugins\' code (a plugins folder of an account, or CLAUDE_PLUGIN_ROOT)', 'a folder that holds this project',
        'a path in the other system\'s form (Windows or POSIX) than this project\'s']);
});

test('AllowWriteOutside: an entry in the other form than the project root is refused', () =>
{
    const posix = { root: '/h/work/proj', home: '/h', accountDirs: [], accountPrefix: null, pluginTrees: [], pluginRoot: null, fold: (p: string) => p };
    const windows = { ...posix, root: 'C:\\work\\proj', home: 'C:\\Users\\Me' };
    assert.strictEqual(layout.allowOutsideRefusal('C:\\data\\lib', posix), layout.ALLOW_REFUSED_FORM, 'a Windows entry, a POSIX project');
    assert.strictEqual(layout.allowOutsideRefusal('\\\\srv\\share\\lib', posix), layout.ALLOW_REFUSED_FORM, 'a UNC entry, a POSIX project');
    assert.strictEqual(layout.allowOutsideRefusal('/data/lib', windows), layout.ALLOW_REFUSED_FORM, 'a POSIX entry, a Windows project');
    assert.strictEqual(layout.allowOutsideRefusal('D:/data/lib', windows), null, 'the same form stands');
    assert.strictEqual(layout.allowOutsideRefusal('/data/lib', posix), null, 'the same form stands');
    assert.strictEqual(layout.allowOutsideRefusal('C:\\', posix), layout.ALLOW_REFUSED_ROOT, 'a root is named a root first');
    assert.match(layout.ALLOW_REFUSED_FORM, /form/);
});

test('an agents value of blanks in settings.local.json is no value: the file\'s own serves', () =>
{
    const at = tree({ 'p': { stamp: true, local: { env: { [K('AGENTS')]: '  ' } }, vars: `${K('AGENTS')}=claude\n` } });
    const got = varsOf(at('p'), UNSET);
    assert.deepStrictEqual([got.values[K('AGENTS')], got.from[K('AGENTS')]], ['claude', 'own']);
});
