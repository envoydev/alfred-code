// The data-class guard as its own process while the user is away: a query gets one other way, and everything else, each data file
// included, is the ask or block it was.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { spawnCommand } from '../scripts/install/runtime.mts';
import { realLong } from '../scripts/test-paths.mts';

isolateHookSuite({ ownTmp: true });
const POSIX = { skip: process.platform === 'win32' && 'POSIX paths' };
const AWAY = { ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_RUN_PRESENCE: 'away' };
const HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-data-class.js');

const outer = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'away-data-')));
const P = path.join(outer, 'proj');
const put = (name: string, text: string): string => { const file = path.join(P, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const git = (...args: string[]): void => { spawnCommand('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd: P, encoding: 'utf8' }); };
const rows = `${'{"a": 1}\n'.repeat(25_000)}`;
const people = Array.from({ length: 30 }, (_v, i) => `person${i}@madeup-corp.com`).join('\n');
put('.claude/alfred-code.stamp', 'installed');
put('.claude/settings.local.json', JSON.stringify({ env: AWAY }));
// Untracked and over the dump size, so each is asked about today; the addresses stand past the head the guard reads.
put('data/clean.jsonl', rows);
put('data/people.jsonl', `${rows}${people}`);
put('data/dump.sql', 'select 1;\n');
put('data/x.dump.sql', people);
put('data/contract.docx', 'docx');
put('src/pricing.js', 'export function applyDiscount(price) { return price; }\n');
git('init', '-q');
git('add', 'src');
git('commit', '-qm', 'first');
const scratch = path.join(outer, 'scratch');
fs.mkdirSync(scratch);
const transcript = path.join(outer, 't.jsonl');
fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() - 11 * 60_000).toISOString(), message: { role: 'user', content: 'carry on' } })}\n`);
after(() => fs.rmSync(outer, { recursive: true, force: true }));

let session = 0;
function call(tool: string, input: Record<string, unknown>, env: Record<string, string> = AWAY)
{
    const id = `data-${++session}`;
    const base: NodeJS.ProcessEnv = { ...process.env, CLAUDE_PROJECT_DIR: P, ...env };
    delete base.CLAUDE_CODE_ENTRYPOINT;
    const r = spawnSync(process.execPath, [HOOK], { cwd: P, env: base, encoding: 'utf8',
        input: JSON.stringify({ session_id: id, cwd: P, transcript_path: transcript, scratchpad_dir: scratch, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, tool_use_id: `u${session}` }) });
    const done = path.join(P, '.alfred', 'state', 'sessions', `AWAY-DONE-${id}.jsonl`);
    return { status: r.status, out: `${r.stdout}${r.stderr}`, done: fs.existsSync(done) };
}
const readOf = (name: string, more: Record<string, unknown> = {}) => ({ file_path: path.join(P, name), ...more });

// The count of personal data knows four shapes, so it cannot say that a file holds none: a list of names and phone numbers and
// a dump with a key in it count 0. So no data file passes.
test('a data file, a clean one too, and a business document wait as before', POSIX, () =>
{
    put('data/names.csv', Array.from({ length: 500 }, (_v, i) => `Person Number${i},+1 555 ${String(i).padStart(4, '0')},${'Long Street '.repeat(20)}`).join('\n'));
    put('data/key.dump.sql', `insert into config values ('api_key', 'sk-ant-${'A1b2'.repeat(8)}');\n`);
    for (const name of ['data/clean.jsonl', 'data/dump.sql', 'data/names.csv', 'data/key.dump.sql', 'data/people.jsonl', 'data/x.dump.sql', 'data/contract.docx'])
    {
        const got = call('Read', readOf(name));
        assert.ok(got.out && !got.done && !/not done this way/.test(got.out), `${name}: ${got.out}`);
    }
});

test('a query that names the project\'s code gets a way, twice alike', POSIX, () =>
{
    for (let i = 0; i < 2; i += 1)
    {
        const got = call('WebSearch', { query: 'how to test applyDiscount rounding' });
        assert.match(got.out, /not done this way while the user is away.*'applyDiscount'/s);
    }
});

test('a present user and a mode off get today\'s answer', POSIX, () =>
{
    const settings = path.join(P, '.claude', 'settings.local.json');
    for (const env of [{ ALFRED_CODE_AUTO_RUN: '0' }, { ...AWAY, ALFRED_CODE_AUTO_RUN_PRESENCE: 'present' }])
    {
        fs.writeFileSync(settings, JSON.stringify({ env }));
        const got = call('Read', readOf('data/clean.jsonl'), env);
        assert.ok(got.out && !got.done, JSON.stringify(env));
    }
    fs.writeFileSync(settings, JSON.stringify({ env: AWAY }));
});
