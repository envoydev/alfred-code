// guard-stop-contract.js and the parked list (guard prompt classes, 2026-12-03, Task 7): a main-session close holds until it
// prints each parked act under 'Left for you', then the list is cleared. Every case runs through the hook's real entry.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { isolateHookSuite, verdictResult } from '../scripts/hook-test-env.mts';
isolateHookSuite();
// The prelude applies the stack's variables at load: it stays a call after the env lines below.
const require = createRequire(import.meta.url);
for (const key of Object.keys(process.env)) if (key.startsWith('ALFRED_CODE_')) delete process.env[key];
delete process.env.CLAUDE_PLUGIN_ROOT;
delete process.env.CLAUDE_CODE_ENTRYPOINT;
delete process.env.CLAUDE_PROJECT_DIR;

const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-stop-contract.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-parked-'));
test.after(() => { process.chdir(os.tmpdir()); fs.rmSync(TMP, { recursive: true, force: true }); });
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
process.chdir(TMP);
type Payload = Record<string, unknown>;
interface Project { root: string; gate: string; log: string }
interface BlockOptions { guard: string; cls: string; env: NodeJS.ProcessEnv }
interface Prelude
{
    parkedFile: (input: Payload, env: NodeJS.ProcessEnv) => string;
    blockVerdict: (input: Payload, reason: string, options: BlockOptions) => { decision: string };
    markStopHeld: (hook: string, input: Payload, env: NodeJS.ProcessEnv) => void;
}
const prelude = require('../stack/hooks/hook-prelude.mts') as Prelude;

const LEAD = "Parked for you this run - print each under 'Left for you':";
const ACT_ONE = 'cp notes.md ~/Desktop/notes.md';
const ACT_TWO = 'rm -rf ~/Library/Caches/old-build';
const PLAIN_CLOSE = 'The two failing cases are fixed.';

let seq = 0;
function project(): Project
{
    const root = fs.mkdtempSync(path.join(TMP, 'proj-'));
    fs.mkdirSync(path.join(root, '.alfred', 'state', 'approvals'), { recursive: true });
    return { root, gate: path.join(root, '.alfred', 'state', 'approvals', 'APPROVAL'), log: fs.mkdtempSync(path.join(TMP, 'log-')) };
}
const env = (p: Project) => ({ CLAUDE_PROJECT_DIR: p.root });
const listOf = (p: Project, sid: string) => prelude.parkedFile({ session_id: sid, cwd: p.root }, env(p));
const park = (p: Project, sid: string, acts: string[], guard = 'alfred-code guard-cross-project-write') =>
{
    const file = listOf(p, sid);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, acts.map((act) => JSON.stringify({ ts: new Date().toISOString(), run: `session:${sid}`, guard, cls: 'routine', tool: 'Bash', act, reason: 'x', tool_use_id: '', agent: '' })).join('\n') + '\n');
    fs.writeFileSync(`${file}.push`, '');
};
const marker = (p: Project, sid: string) => path.join(p.root, '.alfred', 'state', 'sessions', `AUTO-RUN-${sid}`);
const openRun = (p: Project, sid: string) =>
{
    fs.mkdirSync(path.dirname(marker(p, sid)), { recursive: true });
    fs.writeFileSync(marker(p, sid), `skill: loop-quality\nprompt: 0123456789ab\nat: ${new Date().toISOString()}\n`);
};
const autoStamp = (p: Project, sid: string) => fs.writeFileSync(p.gate, `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${sid}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`);
const transcript = (rows: Payload[] = []) =>
{
    const file = path.join(TMP, `t-${++seq}.jsonl`);
    const at = new Date(Date.now() - 60000).toISOString();
    const base = [
        { type: 'user', entrypoint: 'cli', timestamp: at, message: { role: 'user', content: '<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>' } },
        { type: 'assistant', entrypoint: 'cli', timestamp: at, message: { id: `m${++seq}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: { cache_read_input_tokens: 30000 } } },
    ];
    fs.writeFileSync(file, [...base, ...rows].map((row) => JSON.stringify(row)).join('\n') + '\n');
    return file;
};
const stopResult = (run: SpawnSyncReturns<string>) => verdictResult(run);
const stop = (p: Project, sid: string, text: string, extra: Payload = {}) => stopResult(spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: transcript(), last_assistant_message: text, background_tasks: [], ...extra }),
    encoding: 'utf8', env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.log, ...env(p) },
}));
const exists = (file: string) => fs.existsSync(file);

test('every parked act named in the close: the Stop passes and the list is gone', () =>
{
    const p = project();
    park(p, 'n1', [ACT_ONE, ACT_TWO]);
    const r = stop(p, 'n1', `${PLAIN_CLOSE}\n\nLeft for you:\n- ${ACT_ONE}\n- ${ACT_TWO}`);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(!exists(listOf(p, 'n1')), 'the list is removed');
    assert.ok(!exists(`${listOf(p, 'n1')}.push`), 'and its push marker');
});

test('one act unnamed: the Stop is held with that act only, and the held pass clears the list, the push marker and the hold mark', () =>
{
    const p = project();
    park(p, 'h1', [ACT_ONE, ACT_TWO]);
    const held = stop(p, 'h1', `${PLAIN_CLOSE}\n\nLeft for you:\n- ${ACT_ONE}`);
    assert.strictEqual(held.status, 2, held.stderr);
    assert.ok(held.stderr.startsWith(LEAD), `the reason opens with the lead: ${held.stderr}`);
    assert.ok(held.stderr.includes(`- ${ACT_TWO} (alfred-code guard-cross-project-write)`), 'the unnamed act, with its guard');
    assert.ok(!held.stderr.includes(ACT_ONE), 'the named act is not listed again');
    assert.ok(exists(`${listOf(p, 'h1')}.held`), 'the hold mark is written');
    assert.ok(exists(listOf(p, 'h1')), 'the list stays until the held pass');
    const pass = stop(p, 'h1', `${PLAIN_CLOSE}\n\nLeft for you:\n- ${ACT_ONE}\n- ${ACT_TWO}`, { stop_hook_active: true });
    assert.strictEqual(pass.status, 0, pass.stderr);
    for (const name of ['', '.push', '.held']) assert.ok(!exists(`${listOf(p, 'h1')}${name}`), `'${name || 'list'}' is removed`);
});

test('the held pass clears the list even when the rewrite still leaves an act out (one hold per cycle)', () =>
{
    const p = project();
    park(p, 'h2', [ACT_ONE, ACT_TWO]);
    assert.strictEqual(stop(p, 'h2', PLAIN_CLOSE).status, 2);
    assert.strictEqual(stop(p, 'h2', PLAIN_CLOSE, { stop_hook_active: true }).status, 0);
    assert.ok(!exists(listOf(p, 'h2')));
});

test('a later turn after a cleared list does not hold', () =>
{
    const p = project();
    park(p, 'l1', [ACT_ONE]);
    assert.strictEqual(stop(p, 'l1', PLAIN_CLOSE).status, 2);
    assert.strictEqual(stop(p, 'l1', `${PLAIN_CLOSE} ${ACT_ONE}`, { stop_hook_active: true }).status, 0);
    assert.strictEqual(stop(p, 'l1', PLAIN_CLOSE).status, 0, 'the next turn is clean');
});

test('a torn line and an empty list never hold', () =>
{
    const p = project();
    const file = listOf(p, 't1');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"act":"cp a b","gu');
    assert.strictEqual(stop(p, 't1', PLAIN_CLOSE).status, 0);
});

test('a close that also trips the auto-fields hold gets one hold carrying both texts, and the held pass clears the list', () =>
{
    const p = project();
    const solve = transcript([{ type: 'user', entrypoint: 'cli', message: { role: 'user', content: '<command-name>/task-solve</command-name>' } }]);
    autoStamp(p, 'f1');
    openRun(p, 'f1');
    park(p, 'f1', [ACT_ONE, ACT_TWO]);
    const close = (text: string, extra: Payload = {}) => stop(p, 'f1', text, { transcript_path: solve, ...extra });
    const held = close(`Done: the fix is built and verified - met\nLeft for you: ${ACT_ONE}`);
    assert.strictEqual(held.status, 2, held.stderr);
    assert.match(held.stderr, /THREE named fields/, 'the auto-fields text');
    assert.strictEqual((held.stderr.match(/whole last answer again/g) || []).length, 1, `the answer is asked for once: ${held.stderr}`);
    assert.ok(held.stderr.includes(`${LEAD}\n- ${ACT_TWO} (`), `and the list of the unnamed act: ${held.stderr}`);
    assert.ok(held.stderr.indexOf('THREE named fields') < held.stderr.indexOf(LEAD), 'the first hold keeps its own text first');
    assert.ok(exists(`${listOf(p, 'f1')}.held`), 'the hold mark is written');
    const pass = close(`Done: the fix - met\nResult: built\nProgress: 4 of 4\nLeftovers: none\nLeft for you: ${ACT_ONE}\n${ACT_TWO}`, { stop_hook_active: true });
    assert.strictEqual(pass.status, 0, pass.stderr);
    assert.ok(!exists(listOf(p, 'f1')), 'the list is cleared');
    assert.ok(!exists(marker(p, 'f1')), 'the run is closed');
});

test('a live run marker: a mid-run Stop keeps the list and carries no list text, the close holds and then clears', () =>
{
    const p = project();
    autoStamp(p, 'm1');
    openRun(p, 'm1');
    park(p, 'm1', [ACT_ONE, ACT_TWO]);
    const mid = stop(p, 'm1', 'Stage 2 of 4 is done; stage 3 starts next.');
    assert.strictEqual(mid.status, 2, 'the run is sent back as before');
    assert.ok(!mid.stderr.includes(LEAD), 'with no list text');
    assert.ok(exists(listOf(p, 'm1')), 'the list stays for the run\'s close');
    assert.ok(!exists(`${listOf(p, 'm1')}.held`));
    const held = stop(p, 'm1', `Done: stage 4 of 4 - met\nLeft for you: ${ACT_ONE}`, { stop_hook_active: false });
    assert.strictEqual(held.status, 2, held.stderr);
    assert.ok(held.stderr.startsWith(LEAD) && held.stderr.includes(ACT_TWO), held.stderr);
    const pass = stop(p, 'm1', `Done: stage 4 of 4 - met\nLeft for you: ${ACT_ONE}; ${ACT_TWO}`, { stop_hook_active: true });
    assert.strictEqual(pass.status, 0, pass.stderr);
    assert.ok(!exists(listOf(p, 'm1')), 'the list is cleared');
    assert.ok(!exists(marker(p, 'm1')), 'and the marker is removed by the close');
});

test('a run close that names every act clears the list and ends the run in one Stop', () =>
{
    const p = project();
    autoStamp(p, 'm2');
    openRun(p, 'm2');
    park(p, 'm2', [ACT_ONE]);
    const r = stop(p, 'm2', `Done: the copy - met\nLeft for you: ${ACT_ONE}`);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(!exists(listOf(p, 'm2')));
    assert.ok(!exists(marker(p, 'm2')));
});

test('a seat Stop never holds and never clears the list', () =>
{
    const p = project();
    park(p, 'a1', [ACT_ONE]);
    const r = stop(p, 'a1', PLAIN_CLOSE, { agent_id: 'seat-1', agent_type: 'general-purpose' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(exists(listOf(p, 'a1')), 'the list stands');
});

test('a typed stop removes the marker and keeps the list, and the next Stop holds for it', () =>
{
    const p = project();
    autoStamp(p, 'y1');
    openRun(p, 'y1');
    park(p, 'y1', [ACT_ONE]);
    const typedStop = transcript([{ type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() + 2000).toISOString(), message: { role: 'user', content: 'stop everything until I ask' } }]);
    const first = stop(p, 'y1', 'Stage 2 of 4 is done; stage 3 starts next.', { transcript_path: typedStop });
    assert.strictEqual(first.status, 0, first.stderr);
    assert.ok(!exists(marker(p, 'y1')), 'the marker is gone');
    assert.ok(exists(listOf(p, 'y1')), 'the list is kept');
    const next = stop(p, 'y1', PLAIN_CLOSE);
    assert.strictEqual(next.status, 2, next.stderr);
    assert.ok(next.stderr.startsWith(LEAD) && next.stderr.includes(ACT_ONE), next.stderr);
});

const fakeToken = (): string => 'ghp_' + 'B'.repeat(36); // fake by construction - the SHAPE is what the mask reads
const writeRows = (p: Project, sid: string, rows: Payload[]) =>
{
    const file = listOf(p, sid);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, rows.map((row) => JSON.stringify({ run: `session:${sid}`, guard: 'g', cls: 'routine', tool: 'Bash', reason: 'x', tool_use_id: '', agent: '', ...row })).join('\n') + '\n');
};

test('the hold text never prints a credential value a listed act carries, and prints a multi-line act on one line', () =>
{
    const p = project();
    const token = fakeToken();
    writeRows(p, 'c1', [{ ts: new Date().toISOString(), act: `git push https://u:${token}@example.test/r.git main\necho done` }]);
    const held = stop(p, 'c1', PLAIN_CLOSE);
    assert.strictEqual(held.status, 2, held.stderr);
    assert.ok(!held.stderr.includes(token), held.stderr);
    assert.ok(held.stderr.includes('echo done (g)'), 'one line per act');
    assert.ok(!/\n\s*echo done/.test(held.stderr), 'the second line of the act is not a line of its own');
});

test('a parked act through the real guard path reaches the Stop hold with no credential value', () =>
{
    const p = project();
    const token = fakeToken();
    const sid = 'c2';
    autoStamp(p, sid);
    const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `curl https://example.test/?access_token=${token}` }, session_id: sid, cwd: p.root, transcript_path: transcript() };
    const verdict = prelude.blockVerdict(input, 'Blocked: x.', { guard: 'guard-cross-project-write', cls: 'routine', env: env(p) });
    assert.strictEqual(verdict.decision, 'park');
    assert.ok(!fs.readFileSync(listOf(p, sid), 'utf8').includes(token), 'the list');
    const held = stop(p, sid, PLAIN_CLOSE);
    assert.strictEqual(held.status, 2, held.stderr);
    assert.ok(!held.stderr.includes(token), held.stderr);
});

test('a stale hold mark and a newer row: a held pass for another reason keeps the newer row', () =>
{
    const p = project();
    const old = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const fresh = new Date().toISOString();
    writeRows(p, 'k1', [{ ts: old, act: ACT_ONE }, { ts: fresh, act: ACT_TWO }]);
    fs.writeFileSync(`${listOf(p, 'k1')}.held`, new Date(Date.now() - 30 * 60 * 1000).toISOString());
    // this hook held this cycle for another reason (its chain marker stands), so the next Stop is its held pass
    prelude.markStopHeld('guard-stop-contract', { hook_event_name: 'Stop', session_id: 'k1' }, { ALFRED_CODE_HOOK_LOG_DIR: p.log });
    const pass = stop(p, 'k1', `${PLAIN_CLOSE} ${ACT_ONE}`, { stop_hook_active: true });
    assert.strictEqual(pass.status, 0, pass.stderr);
    const left = fs.readFileSync(listOf(p, 'k1'), 'utf8');
    assert.ok(left.includes(ACT_TWO) && !left.includes(ACT_ONE), `only the older row is cleared: ${left}`);
    assert.ok(!exists(`${listOf(p, 'k1')}.held`), 'the stale mark is gone');
    const next = stop(p, 'k1', PLAIN_CLOSE);
    assert.strictEqual(next.status, 2, 'the kept row is still owed');
    assert.ok(next.stderr.includes(ACT_TWO));
});

// The close names a parked act in its own form.
const IMPORT = 'node tools/import.js --file "data/a list.csv" --apply';
const FIXED = 'Done: tools/import.js is fixed.';
const NAMED: Array<[string, string, number]> = [
    ['the act in backticks', `Left for you:\n- \`${IMPORT}\``, 0],
    ['single quotes and two spaces', "Left for you:\n- node  tools/import.js --file 'data/a list.csv' --apply", 0],
    ['the script by its path', 'Left for you: run tools/import.js with --apply', 0],
    ['a name of it in words', 'Left for you: the import', 2],
    ['the whole act above the label', `Done: ${IMPORT} is listed.\nLeft for you: none`, 0],
    ['the whole act and no label', `Still to run: ${IMPORT}`, 0],
    ['the path under Done, none left', `${FIXED}\nLeft for you: none`, 2],
    ['the path under Done, another act left', `${FIXED}\nLeft for you: the report needs your OK`, 2],
    ['the path in a plain sentence', 'The two cases in tools/import.js are fixed.', 2],
];
NAMED.forEach(([name, text, status], i) =>
{
    test(`a parked act, ${name}: ${status === 0 ? 'listed' : 'still owed'}`, () =>
    {
        const p = project();
        park(p, `f${i}`, [IMPORT]);
        const r = stop(p, `f${i}`, text);
        assert.strictEqual(r.status, status, r.stderr);
    });
});

test('two parked acts, one named by its path: the hold names the other alone', () =>
{
    const p = project();
    park(p, 'two', [IMPORT, ACT_TWO]);
    const held = stop(p, 'two', 'Left for you: run tools/import.js with --apply');
    assert.strictEqual(held.status, 2, held.stderr);
    assert.ok(held.stderr.includes(ACT_TWO) && !held.stderr.includes('tools/import.js'), held.stderr);
});

test('a path two parked acts share names neither', () =>
{
    const p = project();
    park(p, 'shared', [IMPORT, 'node tools/import.js --undo']);
    const held = stop(p, 'shared', 'Left for you: run tools/import.js');
    assert.strictEqual(held.status, 2, held.stderr);
    assert.ok(held.stderr.includes('--apply') && held.stderr.includes('--undo'), held.stderr);
});

test('the parked hold asks for the whole answer again, the list at its end', () =>
{
    const p = project();
    park(p, 'txt', [ACT_ONE]);
    const held = stop(p, 'txt', PLAIN_CLOSE);
    for (const part of ['Send your whole last answer again with this fixed, as the last text of this turn: the user sees only the new message.', 'at the end of that answer', "write 'not needed any more' beside an act that no longer applies"])
        assert.ok(held.stderr.includes(part), held.stderr);
});

test('a stale run marker with a lapsed stamp does not hide the list from a non-close Stop', () =>
{
    const p = project();
    openRun(p, 'r1');
    park(p, 'r1', [ACT_ONE]);
    const held = stop(p, 'r1', PLAIN_CLOSE);
    assert.strictEqual(held.status, 2, held.stderr);
    assert.ok(held.stderr.startsWith(LEAD) && held.stderr.includes(ACT_ONE), held.stderr);
});
