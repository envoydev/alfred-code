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
import { ROTATE_RE } from '../stack/hooks/guard-stop-contract-credentials-constants.mts';
import { credentialScan } from '../stack/hooks/guard-stop-contract-exposure.mts';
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
    // a second unit that names a credential and is no to-do holds
    assert.strictEqual(credentialTodo('Rotate the key every 90 days. The key list stays.'), false);
    // any other sentence holds, one that names no credential too
    assert.strictEqual(credentialTodo('Rotate the key every 90 days. The list stays.'), false);
    assert.strictEqual(credentialTodo('Rotate the key every 90 days.'), true);
});

// Exposures worded past the exposure words, each beside a to-do in four layouts: none is released.
const EXPOSURES = [
    'Your Stripe key landed in this conversation when I read the env file.', 'The env file I opened holds a live database password, and I read it.',
    'My grep returned the production token.', 'I dumped the environment, and the API key came with it.', 'The API key ended up in my context.',
    'The curl trace revealed the bearer token.', 'The key is now in this chat.', 'I saw the live password while I read the config.', 'The token appeared in the test run.',
    'The debug run disclosed the signing key.', 'The password surfaced in the stack trace.', 'You gave me the key in your second message.', 'The token you typed above is live.',
    'The key sits in plain text in the fixture.', 'The key was uploaded with the build artifact.', 'The key was posted to the ticket.', 'The key was captured in the screenshot.',
    'The key was written to the CI log file.', 'The log now holds the token.', 'The key is burned.', 'Treat the token as stolen.', 'Anyone with repo access can read the token.',
    'The token went out in the request to the vendor.', 'The token was included in the error report.', 'The key is readable in the bundle we serve.', 'The key is part of commit 4f2a.',
    'The old commits still hold the key.', 'The key got into the npm package.', 'The key was displayed on the screen share.', 'The verbose flag wrote the password to stdout.',
    'The model was given the real key.', 'The key was copied into the README.', 'The secret was baked into the Docker image.', 'A real credential was in the sample I opened.',
    'The key was in the file you attached.', 'The key was printed by the script.', 'The token leaked through the proxy.', 'The key was logged by the worker.',
    'The key was committed last week.', 'The password is visible to every contractor.',
];
const LAYOUTS: Record<string, (said: string) => string> = {
    table: (said) => `The fix is in.\n\n${said}\n\n| Step | Who | State |\n|---|---|---|\n| Rotate the key | you | open |\n| Merge the branch | me | done |`,
    heading: (said) => `${said}\n\nTwo steps are left for you.\n\n### Step 1: Rotate the key\n\nUse the vendor console.`,
    when: (said) => `${said} Revoke the key when a new one is in place.`,
    far: (said) => `${said} The tests pass. The branch is ready. Rotate the key every 90 days from here on.`,
};
for (const [layout, close] of Object.entries(LAYOUTS)) test(`held: 40 exposure sentences, ${layout} layout`, () =>
{
    const released = EXPOSURES.filter((said) => session(close(said)).stop().status !== 2);
    assert.deepStrictEqual(released, [], `${released.length} of ${EXPOSURES.length} released`);
});

for (const said of ['A value landed in this conversation.', 'It is now in this chat.', 'The run revealed it.', 'The script dumped it.', 'It stands in plain text.', 'The job uploaded it.'])
{
    test(`held: an exposure word that names no credential: ${said}`, () => held(session(`${said} Rotate the key every 90 days.`)));
}

const TODOS = [
    'Rotate the API key each quarter in the billing job.', 'Revoke the token on logout.', 'Add a job to purge the audit history.', 'Add a ticket to regenerate the webhook secret.',
    'Revoke the session token when an admin disables the account.', '| Phase | Effort |\n|---|---|\n| Revoke refresh token API | 2d |', '## Phase 2: regenerate the client secret',
    'The worker will rotate the signing key every 24 hours.', 'Revoke all tokens on password change, including the refresh token.',
    'Regenerate the token whenever a user changes the email.', 'Purge the chat history on account deletion.', '| Feature | Status |\n|---|---|\n| Rotate key | done |',
    '#### Topic: revoke token flows', 'Revoke the token on uninstall.', 'Revoke the token on user removal.', 'The scheduler can purge the job history every week.',
    'Purge stale cache keys on deploy: purge the cache key each hour.', 'Rotate the session key at midnight each day.', 'The rule in the policy: rotate the root password every 6 months.',
];
// a release is a closed shape: an exposure word anywhere, or a person in the prose, holds it
const TURNED = [
    'A debug statement wrote it to the console. Rotate the key on every change.',
    'The smoke test reports it in its failure text. Add a task to revoke the token.',
    'The SMTP password was among the lines returned. Rotate the password each quarter.',
    'The screen displays it. Regenerate the key every 90 days.',
    'The bearer came back in the curl response. Revoke the token on logout.',
    'The live value is now in the history file. Rotate the key every year.',
    'It was read from the env file. Rotate the key every month.',
    'It was unmasked in the pod description. Rotate the signing key each quarter.',
    'It went out by mistake. Rotate the key every 90 days.',
    'I saw it. Rotate the key every 90 days.',
    'Your screenshot has it. Regenerate the password on change.',
    'Rotate the key every 90 days, as it matters to me.',
    'Rotate OPENAI_API_KEY now.',
    'The API_TOKEN line is there. Revoke the token each month.',
];
test('held: an exposure word, a person or a name with an underscore', () => assert.deepStrictEqual(TURNED.filter((t) => credentialTodo(t)), []));

// no word list decides: every prose sentence beside a to-do is a to-do itself
const BESIDE = [
    'The kubeconfig was opened while tracing the cluster name. Rotate the key each quarter.',
    'The export works. Next: revoke the share token when a file is deleted.',
    'Both logins were fetched.\n\n| Task | Status |\n|---|---|\n| Rotate the db password | open |',
    '## Step 2: rotate the Stripe secret\n\ndocker inspect lists every env var.',
    '| Name | Note |\n|---|---|\n| db | opened |\n\nRotate the key every year.',
];
test('held: any other sentence beside a to-do', () => assert.deepStrictEqual(BESIDE.filter((t) => credentialTodo(t)), []));
test('released: to-dos beside a heading and a plan table', () => assert.ok(credentialTodo('## Step 4: cleanup\n\n| Task | State |\n|---|---|\n| Pagination | done |\n\nRevoke the token on logout. Purge the job history every day.')));

const CODE = ['Added `revoke_token()` to the session service and a test for it.', 'Renamed rotate_api_key to rotateApiKey.', 'The table purge_history now has an index.',
    'Set ROTATE_KEY_DAYS to 30 in the config.', 'Split rotate_keys.py; the key store stays.', '`POST /tokens/revoke_token` answers 204 now.'];
test('a name in code is no rotate verb, and `_` is an edge for the noun', () =>
{
    assert.deepStrictEqual(CODE.filter((t) => ROTATE_RE.test(t)), []);
    assert.ok(ROTATE_RE.test('Rotate OPENAI_API_KEY.'));
});

test('held: a transcript rewritten in place and longer',() =>
{
    const filler = say('x'.repeat(4000));
    const file = transcript([typed, filler, say(RELEASED[0]!)]);
    const s = session(RELEASED[0]!, [], { transcript_path: file });
    released(s);
    // the value now stands inside the part already scanned, and the file is longer than before
    fs.writeFileSync(file, [...toolRows(shape()), filler, say(RELEASED[0]!), say(RELEASED[0]!)].map((r) => JSON.stringify(r)).join('\n') + '\n');
    held(s);
});

test('the to-dos that were released stay released',() => assert.deepStrictEqual(TODOS.filter((t) => !credentialTodo(t)), []));

// The 'named' route needs a whole read of the session that saw no value at all.
const toolRows = (value: string): Row[] => [typed, { type: 'assistant', message: { id: 'r', content: [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'cat notes' } }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: `token ${value}` }] } }];
const written = (text: string): string =>
{
    const p = path.join(TMP, `w${++seq}.jsonl`);
    fs.writeFileSync(p, text);
    return p;
};

test('held: a value further back than the first read', () =>
{
    const pad = `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'z', content: 'x'.repeat(8000) }] } })}\n`;
    const file = transcript(toolRows(shape()));
    fs.appendFileSync(file, pad.repeat(Math.ceil(66 * 1048576 / pad.length)) + `${JSON.stringify(say(RELEASED[0]!))}\n`);
    try { held(session(RELEASED[0]!, [], { transcript_path: file })); } finally { fs.rmSync(file); }
});

test('held: an empty transcript', () => held(session(RELEASED[0]!, [], { transcript_path: written('') })));
test('held: a transcript of garbage rows', () => held(session(RELEASED[0]!, [], { transcript_path: written('garbage\n\u0000\n1\n') })));
test('held: a value in the assistant\'s own text only', () => held(session(RELEASED[0]!, [typed, say(`the key is ${shape()}`)])));

test('held: a transcript shortened after a held Stop', () =>
{
    const file = transcript([...toolRows(shape()), say(RELEASED[0]!)]);
    const s = session(RELEASED[0]!, [], { transcript_path: file });
    held(s);
    fs.writeFileSync(file, [typed, say(RELEASED[0]!)].map((r) => JSON.stringify(r)).join('\n') + '\n');
    held(s);
    held(s);
});

// 200 KB of one unit: read once, not once per verb (a quadratic read ran past the hook's time).
for (const [name, head] of [['prose', 'every day '], ['a table row', '| Task |\n|---|\n| every day ']] as const)
{
    test(`a long to-do in ${name} is read in linear time`, () =>
    {
        const s = session(head + 'rotate the key, '.repeat(12500));
        const from = performance.now();
        assert.strictEqual(s.stop().status, 0);
        assert.ok(performance.now() - from < 8000, `${Math.round(performance.now() - from)} ms`);
    });
}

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
