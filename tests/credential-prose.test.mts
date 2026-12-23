// A credential to-do in prose (a product task or a rule, no exposure near) is logged once and the Stop goes on; every
// other mention holds as before. Synthetic data only; a credential shape is built at run time.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { autoStamp } from './auto-run-fixture.mts';
import { credentialTodo } from '../stack/hooks/guard-stop-contract-credentials.mts';
import { credentialScan } from '../stack/hooks/guard-stop-contract-steps-3.mts';
isolateHookSuite({ ownTmp: true });

const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-stop-contract.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cred-prose-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(TMP, 'acct-'));
const PROJECT = process.env.CLAUDE_PROJECT_DIR = fs.mkdtempSync(path.join(TMP, 'root-'));

type Row = Record<string, unknown>;
let seq = 0;
const typed: Row = { type: 'user', message: { role: 'user', content: 'List the features.' } };
const say = (text: string): Row => ({ type: 'assistant', message: { id: `a${++seq}`, content: [{ type: 'text', text }] } });
const transcript = (rows: Row[]): string =>
{
    const p = path.join(TMP, `t${++seq}.jsonl`);
    fs.writeFileSync(p, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    return p;
};

function session(text: string, rows: Row[] = [typed], extra: Row = {}, env: NodeJS.ProcessEnv = {})
{
    const sid = `cred-${++seq}`;
    const logs = fs.mkdtempSync(path.join(TMP, 'log-'));
    const file = typeof extra.transcript_path === 'string' ? extra.transcript_path : transcript([...rows, say(text)]);
    const stop = () => spawnSync(process.execPath, [HOOK], { encoding: 'utf8', env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: logs, ...env },
        input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: PROJECT, last_assistant_message: text, transcript_path: file }) });
    const ledger = (): Row[] =>
    {
        const f = path.join(PROJECT, '.alfred', 'statistics', 'hook-blocks', `${sid}.jsonl`);
        return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Row).filter((r) => r.kind === 'rotate-ask') : [];
    };
    return { sid, stop, ledger };
}
const released = (s: ReturnType<typeof session>) =>
{
    const first = s.stop();
    assert.strictEqual(first.status, 0, first.stderr);
    assert.strictEqual(s.ledger().length, 1);
    assert.match(String(s.ledger()[0]!.reason), /a to-do in prose, no value seen/);
    assert.strictEqual(s.stop().status, 0);
    assert.strictEqual(s.ledger().length, 1, 'a second Stop writes none');
};
const held = (s: ReturnType<typeof session>) =>
{
    const r = s.stop();
    assert.strictEqual(r.status, 2, r.stderr);
    assert.match(r.stderr, /rotat/i);
};

const RELEASED = [
    'Later: revoke the session token when a member leaves the team.',
    'Revoke the refresh token on logout.',
    'The rule: rotate the signing key every 90 days.',
    'Next to do: rotate the signing token each quarter in the billing job.',
    'Later: purge the export history each month.',
    'Next: rotate the public key of the webhook each year.',
    'Add a task to rotate the webhook secret.',
    '| Task | State |\n|---|---|\n| Session token revoke (needs a store key) | open |',
    '## Step 4: rotate the webhook secret',
];
for (const text of RELEASED) test(`released: ${JSON.stringify(text)}`, () => released(session(text)));

const WORDS = ['printed', 'pasted', 'exposed', 'leak', 'leaks', 'leaked', 'shown', 'logged', 'committed', 'published', 'sent', 'shared', 'visible', 'compromised', 'pushed',
    'checked in', 'hard-coded', 'echoed', 'flagged', 'public', 'in the chat', 'in a transcript', 'in the build logs', 'in the output', 'in the git history', 'in the commit history'];
const HELD = [
    'Rotate the API key.',
    'Later: rotate the key.',
    'Rotate the key when you can.',
    'Rotate the key if a teammate saw it.',
    'Rotate the deploy key now, then every 90 days.',
    '| Key | Note |\n|---|---|\n| Deploy | rotate the key |',
    'Revoke the session token when a member leaves. Rotate the API key.',
    'The key was printed in the log. Rotate the key every 90 days.',
    'Rotate the token you pasted every 90 days.',
    'The token leaked into the chat; revoke the token when a member leaves.',
    'The deploy key was committed with the sample file. Rotate the key every 90 days.',
    'The key was pushed with the sample. Rotate the key every 90 days.',
    'The key was checked in with the sample. Rotate the key every 90 days.',
    'The key is hard-coded in the sample. Rotate the key every 90 days.',
    'The script echoed the password. Regenerate the password every 90 days.',
    'The token stands in the output. Revoke the token every 90 days.',
    'The token is in the git history. Revoke the token every 90 days.',
    'The repository is public now. Rotate the key every 90 days.',
    'Rotate the key every 90 days.\nThe key was leaked.',
    ...WORDS.map((w) => `The key was ${w}. Rotate the key every 90 days.`),
];
for (const text of HELD) test(`held: ${JSON.stringify(text)}`, () => held(session(text)));

test('a match across two sentences is not released', () =>
{
    assert.strictEqual(credentialTodo('We rotate. The key is made every 90 days.'), false);
    assert.strictEqual(credentialTodo('Rotate the key every 90 days. The key list stays.'), true);
});

const shape = () => ['ghp_', 'a1B2c3D4e5F6g7H8i9J0', 'k1L2m3N4o5P6q7R8'].join('');
test('a released close beside a shape in a tool result is held by the shape route', () =>
{
    const rows: Row[] = [typed, { type: 'assistant', message: { id: 'r', content: [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'cat notes' } }] } },
        { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: `token ${shape()}` }] } }];
    held(session(RELEASED[0]!, rows));
});

test('a released close with a transcript no one may read is held', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () =>
{
    const file = transcript([typed, say(RELEASED[0]!)]);
    fs.chmodSync(file, 0o000);
    try { held(session(RELEASED[0]!, [], { transcript_path: file })); } finally { fs.chmodSync(file, 0o600); }
});

test('a released close with a missing transcript: exit 0 and one unattended row', () =>
{
    // under a live auto-run stamp, where no typed row says that a person is there
    const s = session(RELEASED[0]!, [], { transcript_path: path.join(TMP, 'none.jsonl') });
    const gate = path.join(PROJECT, '.alfred', 'state', 'approvals', 'APPROVAL');
    fs.mkdirSync(path.dirname(gate), { recursive: true });
    autoStamp({ gate }, s.sid);
    try { assert.strictEqual(s.stop().status, 0); } finally { fs.rmSync(gate); }
    assert.strictEqual(s.ledger().length, 1);
    assert.strictEqual(s.ledger()[0]!.mode, 'unattended');
});

test('a released close with nobody at the terminal: exit 0 and one row', () =>
{
    const s = session(RELEASED[0]!, [typed], {}, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' });
    assert.strictEqual(s.stop().status, 0);
    assert.strictEqual(s.ledger().length, 1);
});

test('credentialScan on a missing file reads nothing', () =>
{
    const ctx = { SCAN: null, payload: { transcript_path: path.join(TMP, 'none.jsonl') } } as unknown as Parameters<typeof credentialScan>[0];
    assert.strictEqual(credentialScan(ctx).read, false);
});
