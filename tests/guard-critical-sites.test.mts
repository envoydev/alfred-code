// `critical` is the security class (the user's ruling, 2026-12-21): a secret, a discard of work, a push, money or a guard
// switched off. This file pins every `'critical'` literal per file and the one site that is routine: the member-memory write.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { HOOK_DIRS, blockText, isolateHookSuite, legacyBlock, verdictOf } from '../scripts/hook-test-env.mts';
import { putWorkspace } from './workspace-fixture.mts';

isolateHookSuite({ ownTmp: true });
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case

type Payload = Record<string, unknown>;

const ROOT = path.join(import.meta.dirname, '..');
const HOOKS = path.join(ROOT, 'stack', 'hooks');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-critical-'));
test.after(() => { fs.rmSync(TMP, { recursive: true, force: true }); });
const SPAWN_TIMEOUT_MS = 30000;
const MINUTE_MS = 60 * 1000;

// A new entry, or a higher count, needs a row in the plan's table of critical sites and a kind of the user's ruling 3 (a
// secret, a discard of work, a push, money, a guard switched off, an rm check). Else the block carries class `routine`.
const CRITICAL_SITES: Record<string, number> = {
    'stack/hooks/away-acts-constants.mts': 4,   // the class a passed act's ledger row carries, by its kind; no site of its own
    'stack/hooks/file-guards-command.mts': 1,
    'stack/hooks/file-guards.js': 1,
    'stack/hooks/guard-catastrophic-rm-command.mts': 2,
    'stack/hooks/guard-catastrophic-rm.js': 1,
    'stack/hooks/guard-config-protection-command.mts': 5,
    'stack/hooks/guard-cross-project-write-command.mts': 4,   // the fourth: a find that follows links and writes, a discard past the workspace
    'stack/hooks/guard-cross-project-write-plugin.mts': 4,
    'stack/hooks/guard-cross-project-write-reads.mts': 1,   // the away judge reads the class of the block it may answer; no site of its own
    'stack/hooks/guard-data-class-command.mts': 3,   // the third: the judge reads the mode of the same block, so that its text fits; no site of its own
    'stack/hooks/guard-protected-force-push-command.mts': 1,
    'stack/hooks/guard-protected-force-push.js': 1,
    'stack/hooks/guard-secret-value-command.mts': 1,
    'stack/hooks/guard-secret-value.js': 2,   // the second: the same secret ask, for a run that rejects after it read the call
    'stack/hooks/guard-ungated-commit-publish.mts': 2,
    'stack/hooks/guard-web-command-command.mts': 3,
    'stack/hooks/guard-web-command-screen.mts': 8,
    'stack/hooks/guard-web-command-types.mts': 3,
    'stack/hooks/guard-web-command.js': 1,
    'stack/hooks/hook-prelude-host.mts': 1,
    'stack/hooks/shell-guards-merge.mts': 1,
    'stack/hooks/shell-guards-runner-constants.mts': 1,   // the classes a block on a runner line keeps; no site of its own
    'stack/hooks/shell-guards-runner-line.mts': 1,   // a runner line the secret guard gave no answer on
    'stack/hooks/shell-guards.js': 1,
};

function criticalLiterals(): Record<string, number>
{
    const found: Record<string, number> = {};
    for (const dir of HOOK_DIRS)
    {
        for (const name of fs.readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' }))
        {
            if (!/\.(?:mts|js)$/.test(name) || name.includes('.test.')) continue;
            const count = fs.readFileSync(path.join(ROOT, dir, name), 'utf8').split("'critical'").length - 1;
            if (count) found[`${dir}/${name.split(path.sep).join('/')}`] = count;
        }
    }
    return found;
}

test('every critical literal is a classified security site', () =>
{
    assert.deepStrictEqual(criticalLiterals(), CRITICAL_SITES);
});

// A workspace with a member `api` below its root, and an account dir of its own.
function memWs()
{
    // .native: Windows CI's temp is an 8.3 name (RUNNER~1); the memory folder is named from the long one.
    const top = fs.realpathSync.native(fs.mkdtempSync(path.join(TMP, 'xp-mem-')));
    const at = (rel: string) => path.join(top, ...rel.split('/'));
    const put = (rel: string, text: string) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
    put('ws/.claude/alfred-code.stamp', 'sha: x\n'); putWorkspace(at('ws'), { children: ['api'] });
    put('ws/api/.claude/alfred-code.stamp', 'sha: x\n'); putWorkspace(at('ws/api'), { parent: '..' });
    for (const d of ['ws', 'ws/api']) spawnSync('git', ['init', '-q'], { cwd: at(d) });
    const home = at('home');
    const acct = path.join(home, '.claude');
    fs.mkdirSync(acct, { recursive: true });
    const mem = (rel: string) => path.join(acct, 'projects', at(rel).normalize('NFC').replace(/[^A-Za-z0-9]/g, '-'), 'memory');
    // A Write of `file` from the member `ws/api`, as the hook answers it.
    const write = (file: string, payload: Payload = {}): SpawnSyncReturns<string> =>
    {
        const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_PROJECT_DIR: at('ws/api'), CLAUDE_CONFIG_DIR: acct, HOME: home, USERPROFILE: home, ALFRED_CODE_ALLOW_WRITE_OUTSIDE: '' };
        delete env.CLAUDE_CODE_PROJECT_DIR_NAME;
        delete env.ALFRED_CODE_WORKSPACE;
        const input = JSON.stringify({ hook_event_name: 'PreToolUse', cwd: at('ws/api'), tool_name: 'Write', tool_input: { file_path: file, content: 'x' }, ...payload });
        const result = spawnSync(process.execPath, [path.join(HOOKS, 'guard-cross-project-write.js')], { cwd: at('ws/api'), input, encoding: 'utf8', env, timeout: SPAWN_TIMEOUT_MS });
        assert.ok(!result.error && !result.signal, `the guard did not finish: ${result.error?.message ?? result.signal}`);
        return result;
    };
    return { at, put, mem, write, rm: () => fs.rmSync(top, { recursive: true, force: true }) };
}

const typedRow = (content: unknown, at: number) => ({ type: 'user', entrypoint: 'cli', timestamp: new Date(at).toISOString(), message: { role: 'user', content } });
// A live auto-run stamp for the session in the member's own project, the user's newest typed row a minute old.
function autoRun(w: ReturnType<typeof memWs>): { session_id: string; transcript_path: string }
{
    const sessionId = 's-critical';
    w.put('ws/api/.alfred/state/approvals/APPROVAL', `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${sessionId}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`);
    const at = Date.now() - MINUTE_MS;
    const rows = [
        typedRow('<command-message>alfred-code:mode:auto-run</command-message>\n<command-name>/alfred-code:mode:auto-run</command-name>\n<command-args>on</command-args>', at),
        typedRow([{ type: 'text', text: 'take every recommendation' }], at),
        typedRow([{ type: 'text', text: 'go' }], at),
    ];
    w.put('transcript.jsonl', rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    return { session_id: sessionId, transcript_path: w.at('transcript.jsonl') };
}
const decisionOf = (r: SpawnSyncReturns<string>) => ({ decision: verdictOf(r), text: blockText(r) });

test('a member-memory write parks under auto-run while the user is present', () =>
{
    const w = memWs();
    try
    {
        const session = autoRun(w);
        const { decision, text } = decisionOf(w.write(path.join(w.mem('ws'), 'MEMORY.md'), session));
        assert.strictEqual(decision, 'deny', text);
        assert.ok(text.startsWith('alfred-code guard-cross-project-write: parked for the user - Write of a file targets'), text);
        assert.ok(text.includes(`the memory of ${w.at('ws')} - `), text);
        const parked = fs.readFileSync(w.at(`ws/api/.alfred/state/sessions/PARKED-${session.session_id}.jsonl`), 'utf8').trim().split('\n');
        assert.strictEqual(parked.length, 1);
        const row = JSON.parse(parked[0] ?? '') as { cls: string; guard: string };
        assert.deepStrictEqual({ cls: row.cls, guard: row.guard }, { cls: 'routine', guard: 'guard-cross-project-write' });
    }
    finally { w.rm(); }
});

// What the guard says to a shell command from the member, under auto-run with the user present. `memory` is the root
// member's memory folder, holding one note.
function shellVerdict(command: (memory: string, w: ReturnType<typeof memWs>) => string)
{
    const w = memWs();
    try
    {
        const memory = w.mem('ws');
        fs.mkdirSync(memory, { recursive: true });
        fs.writeFileSync(path.join(memory, 'MEMORY.md'), 'note\n');
        w.put('ws/api/note.md', 'x\n');
        const run = command(memory, w);
        const { decision, text } = decisionOf(w.write('', { tool_name: 'Bash', tool_input: { command: run }, ...autoRun(w) }));
        assert.match(text, /the memory of /, `${run}: ${decision} ${text}`);
        return decision;
    }
    finally { w.rm(); }
}

test('a discard in a member\'s memory still asks under auto-run while the user is present', () =>
{
    const discards: ((memory: string, w: ReturnType<typeof memWs>) => string)[] = [
        (memory) => `rm -rf '${memory}'`,
        (memory) => `rm '${memory}/MEMORY.md'`,
        (memory) => `truncate -s 0 '${memory}/MEMORY.md'`,
        (memory, w) => `mv '${memory}/MEMORY.md' '${w.at('ws/api/taken.md')}'`,
        (memory) => `git -C '${memory}' rm MEMORY.md`,    ];
    for (const command of discards) assert.strictEqual(shellVerdict(command), 'ask', String(command));
});

test('a shell write or copy into a member\'s memory parks', () =>
{
    const writes: ((memory: string, w: ReturnType<typeof memWs>) => string)[] = [
        (memory) => `echo note >> '${memory}/MEMORY.md'`,
        (memory, w) => `cp '${w.at('ws/api/note.md')}' '${memory}/note.md'`,
        (memory) => `touch '${memory}/new.md'`,
    ];
    for (const command of writes) assert.strictEqual(shellVerdict(command), 'deny', String(command));
});

test('an outside-workspace write still asks under auto-run while the user is present', () =>
{
    const w = memWs();
    try
    {
        const session = autoRun(w);
        const { decision, text } = decisionOf(w.write(w.at('sibling/notes.md'), session));
        assert.strictEqual(decision, 'ask', text);
    }
    finally { w.rm(); }
});

test('a seat\'s write into a member\'s memory keeps the seat verdict', () =>
{
    const w = memWs();
    try
    {
        const target = path.join(w.mem('ws'), 'MEMORY.md');
        const plain = legacyBlock(w.write(target, { agent_id: 'a1' }));
        assert.strictEqual(plain.status, 2, plain.stderr);
        assert.match(plain.stderr, /memory of/);
        const { decision, text } = decisionOf(w.write(target, { agent_id: 'a1', ...autoRun(w) }));
        assert.strictEqual(decision, 'deny', text);
        assert.ok(text.startsWith('alfred-code guard-cross-project-write: parked for the user -'), text);
        assert.ok(text.includes('Say in your report: \'Parked for the user:'), text);
    }
    finally { w.rm(); }
});
