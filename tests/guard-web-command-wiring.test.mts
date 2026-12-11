// The web-command guard's wiring: the manifest rows, the four PROTECTIVE places, the shell dispatcher, the copy route and the hook count.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';
import { DISPATCH, DOWNLOAD_RUN, HOOKS, decisionOf, project, runHook, shellCall } from './guard-web-command-fixture.mts';

const ROOT = path.join(import.meta.dirname, '..');
const GUARD = 'guard-web-command';
const SCREEN_MATCHER = 'mcp__.*__(app_.*|write_clipboard|type|key|hold_key|open_application|request_access|computer_batch)';
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), 'utf8');
const { PROTECTIVE: PRELUDE_PROTECTIVE } = await import('../stack/hooks/hook-prelude.mts');
const shell = await import('../stack/hooks/shell-guards-command.mts');
const { HOOK_MODULES } = await import('../scripts/install/alfred-code-command.mts');
const settingsTable = await import('../scripts/install/settings-hook-table.mts');

interface Row { file: string; matcher: string; event: string; note: string }
const manifest = JSON.parse(read('meta/stack-manifest.json')) as { hooks: Row[] };

test('the manifest rows', () =>
{
    const rows = manifest.hooks.filter((row) => row.file === `${GUARD}.js`);
    assert.deepStrictEqual(rows.map((row) => row.matcher), ['@PostToolUse:WebFetch|WebSearch|mcp__.*', 'Bash|PowerShell|Monitor', SCREEN_MATCHER], 'the record, shell and screen rows; no clipboard row of its own: it moved into the secret masker (the spec\'s over-30-ms branch)');
    for (const row of rows)
    {
        assert.strictEqual(row.event, '', row.matcher);
        assert.ok(row.note.length > 20 && !row.note.includes('\n'), `${row.matcher}: a one-line note`);
    }
});

test('the screen row fails closed on both routes, the record row stays fail-open', () =>
{
    const { onFailureFor, hookEntry } = settingsTable;
    assert.strictEqual(onFailureFor(`${GUARD}.js`, 'PreToolUse'), 'block');
    assert.strictEqual(onFailureFor(`${GUARD}.js`, 'PostToolUse'), undefined, 'a crash of the record row loses one record');
    assert.strictEqual(hookEntry('node x', 10, `${GUARD}.js`, 'PreToolUse').onFailure, 'block', 'the copy route');
    assert.strictEqual(hookEntry('node x', 10, `${GUARD}.js`, 'PostToolUse').onFailure, undefined);
    const plugin = JSON.parse(read('.claude-plugin/plugin.json')) as { hooks: Record<string, { matcher?: string; hooks: { args?: string[]; onFailure?: string }[] }[]> };
    const generated = Object.entries(plugin.hooks).flatMap(([event, groups]) => groups.flatMap((group) => group.hooks
        .filter((hook) => (hook.args ?? []).some((arg) => arg.endsWith(`${GUARD}.js`))).map((hook) => `${event} ${group.matcher} ${hook.onFailure ?? 'open'}`)));
    assert.deepStrictEqual(generated.sort(), [`PostToolUse WebFetch|WebSearch|mcp__.* open`, `PreToolUse ${SCREEN_MATCHER} block`].sort(), 'the plugin route');
});

test("the clipboard row rides the secret masker's PostToolUse process", () =>
{
    const masker = read('stack/hooks/guard-secret-value-command.mts');
    assert.match(masker, /try \{ \(require\(pathMod\.join\(import\.meta\.dirname, 'guard-web-command-command\.mts'\)\) as typeof import\('\.\/guard-web-command-command\.mts'\)\)\.clipboardFromMasker\(payload as never\); \} catch/, 'a require inside a try');
    assert.match(manifest.hooks.find((row) => row.file === 'guard-secret-value.js' && row.matcher === '@PostToolUse:Bash')?.note ?? '', /clipboard row rides this process/);
});

test('the four PROTECTIVE places agree', () =>
{
    const fallback = /catch \{ return \[([^\]]*)\]; \}/.exec(read('stack/hooks/guard-config-protection-command.mts'))?.[1] ?? '';
    assert.ok(fallback.includes(`'${GUARD}'`), 'the config guard names it in its fallback list');
    assert.ok(PRELUDE_PROTECTIVE.has(GUARD) && shell.PROTECTIVE.has(GUARD), 'the prelude and the dispatcher hold it');
    assert.deepStrictEqual([...shell.PROTECTIVE].sort(), shell.GUARDS.filter((name: string) => PRELUDE_PROTECTIVE.has(name)).sort());
    for (const file of ['stack/hooks/hook-prelude.mts', '.claude/rules/repo-hooks.md']) assert.doesNotMatch(read(file), /three protective/i, file);
});

test('the dispatcher join', () =>
{
    assert.strictEqual(shell.GUARDS.indexOf(GUARD), shell.GUARDS.indexOf('guard-secret-value') + 1);
    assert.ok(shell.RUN_ORDER.indexOf(GUARD) < 4, 'it runs among the first four, with the protective guards');
    const dir = project();
    const seat = runHook(DISPATCH, shellCall(DOWNLOAD_RUN, dir, { agent_id: 'a1' }), dir);
    assert.strictEqual(decisionOf(seat), 'deny', 'a seat is denied');
    const ledger = path.join(dir, '.alfred', 'statistics', 'hook-blocks', 's1.jsonl');
    const rows = fs.readFileSync(ledger, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { hook?: string; mode?: string });
    assert.deepStrictEqual(rows.filter((row) => !row.mode).map((row) => row.hook), [`${GUARD}.js`], 'the deny ends the run: its row alone');
});

test('HOOK_MODULES and lint carry every sibling', () =>
{
    const siblings = fs.readdirSync(HOOKS).filter((name) => name.startsWith(`${GUARD}-`) && name.endsWith('.mts'));
    assert.ok(siblings.length >= 8, siblings.join(', '));
    for (const name of siblings) assert.ok(HOOK_MODULES.includes(name), `HOOK_MODULES lacks ${name}`);
    const engines = read('scripts/lint-skills.mts');
    for (const name of siblings) assert.ok(engines.includes(`'${name}'`), `lint's engine list lacks ${name}`);
});

test('a copy-route install refuses a critical command', POSIX_ONLY, () =>
{
    const { result } = seedRun('install', `hook ${GUARD}\n`, {
        env: { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false', ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false', ALFRED_CODE_MCPS_VIA_PLUGIN: 'false' },
        inspect: (repo) =>
        {
            const hooks = path.join(repo, '.claude', 'hooks');
            const siblings = fs.readdirSync(HOOKS).filter((name) => name.startsWith(`${GUARD}-`) && name.endsWith('.mts'));
            const ran = runHook(path.join(hooks, 'shell-guards.js'), shellCall(DOWNLOAD_RUN, repo), repo);
            return { missing: [`${GUARD}.js`, ...siblings].filter((name) => !fs.existsSync(path.join(hooks, name))), decision: decisionOf(ran) };
        },
    });
    assert.deepStrictEqual(result.missing, [], 'the entry and every sibling are copied');
    assert.strictEqual(result.decision, 'ask');
});

test('the hook count', () =>
{
    assert.strictEqual(new Set(manifest.hooks.map((row) => row.file)).size, 21);
    assert.match(read('AGENTS.md'), /`stack\/hooks\/` - twenty-one hooks/);
});
