// What happens to a call when its hook meets a Node under the floor, as when 'nvm use' in another terminal moves the
// Node under an open session. A PreToolUse hook that exits 1 blocks only where its row says `onFailure: "block"`, and a
// PostToolUse hook that fails leaves the output as printed. The version is faked by a preload, and the rows run again on
// a real Node 18 and 20 where nvm holds one, each started by its path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.join(import.meta.dirname, '..');
const HOOKS = path.join(REPO, 'stack', 'hooks');
const MASKER = path.join(HOOKS, 'guard-secret-value.js');
const TMP = mkdtempSync(path.join(os.tmpdir(), 'floor-blocks-'));
test.after(() => rmSync(TMP, { recursive: true, force: true }));

const PRELOAD = path.join(TMP, 'old-node.cjs');
writeFileSync(PRELOAD, "Object.defineProperty(process, 'versions', { value: { ...process.versions, node: '20.19.0' } });\n");

const NVM = path.join(os.homedir(), '.nvm', 'versions', 'node');
const byPath = (major: number): string | null =>
{
    const found = existsSync(NVM) ? readdirSync(NVM).filter((name) => name.startsWith(`v${major}.`)) : [];
    const bin = found.length ? path.join(NVM, found.sort().at(-1) as string, 'bin', 'node') : '';
    return bin && existsSync(bin) ? bin : null;
};
interface Old { label: string; bin: string; args: string[]; version: string; skip: string | false }
const OLD_NODES: Old[] = [
    { label: 'a faked 20.19.0', bin: process.execPath, args: ['--require', PRELOAD], version: '20.19.0', skip: false },
    ...[18, 20].map((major) =>
    {
        const bin = byPath(major);
        const version = bin ? (spawnSync(bin, ['-p', 'process.versions.node'], { encoding: 'utf8' }).stdout ?? '').trim() : '';
        return { label: `a real Node ${major}`, bin: bin ?? '', args: [], version, skip: bin ? false as const : `nvm holds no Node ${major} here` };
    }),
];

const run = (old: Old, entry: string, input: string, extra: string[] = []) => spawnSync(old.bin, [...old.args, entry, ...extra], { input, encoding: 'utf8', env: { ...process.env, HOME: TMP, USERPROFILE: TMP, CLAUDE_CONFIG_DIR: TMP, CLAUDE_PROJECT_DIR: TMP } });
const SECRET = 'Kv9' + 'mQ2xR7'.repeat(2);
const post = (event = 'PostToolUse') => JSON.stringify({ hook_event_name: event, tool_name: 'Bash', tool_input: { command: 'cat x' }, tool_response: { stdout: `DB_PASSWORD=${SECRET}\n`, stderr: SECRET, interrupted: false, isImage: false, noOutputExpected: false } });
const withheld = (version: string) => new RegExp(`^The command ran\\. Check the files it changed before you run it again\\. output withheld: the hook needs Node 22\\.18 or newer \\(23\\.6 or newer in the 23 line\\) to mask it, and this is Node ${version.replaceAll('.', '\\.')} at .+\\. In your own terminal, run nvm use 26 or install Node 26\\.$`);

for (const old of OLD_NODES)
{
    test(`${old.label}: the masker answers a PostToolUse call with the withheld text, never the output`, { skip: old.skip }, () =>
    {
        for (const event of ['PostToolUse', 'postToolUse'])
        {
            const r = run(old, MASKER, post(event));
            assert.equal(r.status, 0, r.stderr);
            assert.ok(!r.stdout.includes(SECRET) && !r.stderr.includes(SECRET), 'the printed credential goes nowhere');
            const answer = JSON.parse(r.stdout).hookSpecificOutput;
            assert.equal(answer.hookEventName, 'PostToolUse');
            const { stdout, ...rest } = answer.updatedToolOutput;
            assert.match(stdout, withheld(old.version));
            assert.deepEqual(rest, { stderr: '', interrupted: false, isImage: false, noOutputExpected: false });
        }
    });

    test(`${old.label}: a background call keeps its task id, and no other string or object of the response`, { skip: old.skip }, () =>
    {
        const answered = (extra: object) =>
        {
            const r = run(old, MASKER, JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_response: { stdout: '', stderr: '', interrupted: false, ...extra } }));
            assert.equal(r.status, 0, r.stderr);
            assert.ok(!r.stdout.includes(SECRET), 'the made-up value goes nowhere');
            const { stdout, ...rest } = JSON.parse(r.stdout).hookSpecificOutput.updatedToolOutput;
            return rest;
        };
        const kept = { stderr: '', interrupted: false, isImage: false };
        const id = 'bash_1-a'.repeat(8);
        assert.deepEqual(answered({ backgroundTaskId: id, backgroundedByUser: true, persistedOutputSize: 12, preview: SECRET, rawOutputPath: `/x/${SECRET}`, structuredContent: [SECRET], meta: { line: SECRET } }),
            { ...kept, backgroundTaskId: id, backgroundedByUser: true, persistedOutputSize: 12 });
        for (const backgroundTaskId of [`${id}x`, `${SECRET} b`, '', { id: SECRET }, [id]])
        {
            assert.deepEqual(answered({ backgroundTaskId }), kept, JSON.stringify(backgroundTaskId));
        }
    });

    test(`${old.label}: a payload nobody can read is withheld too`, { skip: old.skip }, () =>
    {
        for (const input of ['', '{"hook_event_name":"PostToolUse","tool_resp', 'null', '[]', '{}'])
        {
            const r = run(old, MASKER, input);
            assert.equal(r.status, 0, `${input}: ${r.stderr}`);
            assert.match(JSON.parse(r.stdout).hookSpecificOutput.updatedToolOutput.stdout, withheld(old.version), input);
        }
    });

    test(`${old.label}: every other masker call fails with the floor line, so PreToolUse stays blocked`, { skip: old.skip }, () =>
    {
        const rows: [string, string[]][] = [[post('PreToolUse'), []], [post('PostToolUseFailure'), []], [post('SessionStart'), []], ['', ['--presence', 'x']]];
        for (const [input, extra] of rows)
        {
            const r = run(old, MASKER, input, extra);
            assert.deepEqual([r.status, r.stdout], [1, ''], `${input.slice(0, 40)} ${extra.join(' ')}`);
            assert.match(r.stderr, /needs Node 22\.18 or newer/);
        }
    });
}

// The two guards with no `onFailure` let a call through on an old Node where no other blocking hook matched it.
interface Row { type: string; args?: string[]; timeout?: number; onFailure?: string }
const PLUGIN = JSON.parse(readFileSync(path.join(REPO, '.claude-plugin', 'plugin.json'), 'utf8')) as { hooks: Record<string, { matcher?: string; hooks: Row[] }[]> };
const matching = (tool: string): { file: string; row: Row }[] => (PLUGIN.hooks.PreToolUse ?? [])
    .filter((group) => !group.matcher || new RegExp(`^(?:${group.matcher})$`).test(tool))
    .flatMap((group) => group.hooks.map((row) => ({ file: path.basename(row.args?.at(-1) ?? ''), row })));

const DOCS_QUERY = 'mcp__context7__query-docs'; // mcp-fixture: a user's own server, registered under its bare name

test('every tool the data-class and the dispatch guard match meets a blocking hook, so an old Node blocks the call', () =>
{
    for (const tool of ['WebSearch', 'WebFetch', DOCS_QUERY, 'Task', 'Agent', 'SendMessage'])
    {
        const rows = matching(tool);
        assert.ok(rows.some(({ file }) => file === 'guard-data-class.js' || file === 'guard-unapproved-dispatch.js'), `${tool}: the guard matches it`);
        assert.ok(rows.some(({ row }) => row.onFailure === 'block'), `${tool}: no hook blocks on failure`);
    }
});

test('the two guards block on failure with 30 s, and fail on an old Node', () =>
{
    for (const name of ['guard-data-class.js', 'guard-unapproved-dispatch.js'])
    {
        const rows = (PLUGIN.hooks.PreToolUse ?? []).flatMap((group) => group.hooks).filter((row) => row.args?.at(-1)?.endsWith(name));
        assert.ok(rows.length > 0, name);
        for (const row of rows) assert.deepEqual([row.onFailure, row.timeout], ['block', 30], name);
        assert.equal(run(OLD_NODES[0] as Old, path.join(HOOKS, name), '{"hook_event_name":"PreToolUse"}').status, 1, name);
    }
});

test('the query row of a documentation server is also held by the commit gate row, which fails on an old Node', () =>
{
    const gate = matching(DOCS_QUERY).find(({ file }) => file === 'guard-ungated-commit.js');
    assert.equal(gate?.row.onFailure, 'block');
    const r = run(OLD_NODES[0] as Old, path.join(HOOKS, 'guard-ungated-commit.js'), JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: DOCS_QUERY }));
    assert.equal(r.status, 1);
});

// The masker's extra block must parse on a Node far older than the floor; no old parser ships here, so the syntax that
// came after Node 10 is named.
test('the masker entry holds no syntax newer than Node 10', () =>
{
    const code = readFileSync(MASKER, 'utf8').split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n');
    assert.doesNotMatch(code, /\?\.|\?\?|\|\|=|&&=|\b\d+_\d+\b|\b\d+n\b|^await /m);
});
