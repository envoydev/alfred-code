// quality-hand-off.test.mts - each command line and each closing block the quality skills print or tell the person to type, driven
// through the argument reader, quality-run.js and the Stop hook. Text that moved from an older skill can name words these refuse.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { runHook } from '../scripts/hook-inprocess.mts';
import { realLong } from '../scripts/test-paths.mts';
import { readArgs, type Place, type Skill } from '../stack/hooks/quality-args.mts';
isolateHookSuite({ ownTmp: true });

const STACK = path.join(import.meta.dirname, '..', 'stack');
const SCRIPT = path.join(STACK, 'hooks', 'quality-run.js');
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'quality-hand-off-')));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
process.env.CLAUDE_CONFIG_DIR = path.join(TMP, 'acct');
const read = (rel: string): string => fs.readFileSync(path.join(STACK, 'skills', ...rel.split('/')), 'utf8');
let seq = 0;
const project = (): string => { const dir = path.join(TMP, `p-${seq++}`); fs.mkdirSync(path.join(dir, '.claude'), { recursive: true }); fs.mkdirSync(path.join(dir, 'src')); fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: 3.29.0\n'); return dir; };
const script = (cwd: string, sid: string, ...args: string[]) =>
{
    const file = path.join(TMP, 'acct', 'projects', 'p', `${sid}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{}\n');
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_SESSION_ID: sid } });
    return { code: r.status, out: r.stdout.trim().split('\n'), err: r.stderr.trim() };
};
// The Stop hook over a turn in which the person picked `label` and the model closed with `text`.
const closed = (label: string, text: string): number | null =>
{
    const rows = [{ type: 'user', message: { role: 'user', content: 'continue' } },
        { type: 'assistant', message: { id: 'a', content: [{ type: 'tool_use', id: 'q', name: 'AskUserQuestion', input: { questions: [{ question: 'Next?', options: [{ label }, { label: 'Continue here' }] }] } }] } },
        { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q', content: `Your questions have been answered: "Next?"="${label}"` }] } },
        { type: 'assistant', message: { id: 'b', content: [{ type: 'text', text }] } }];
    const file = path.join(TMP, `t-${seq++}.jsonl`);
    fs.writeFileSync(file, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
    return runHook('guard-stop-contract.js', { session_id: `s${seq}`, hook_event_name: 'Stop', last_assistant_message: text, transcript_path: file }, { env: { ...process.env, CLAUDE_PROJECT_DIR: TMP, ALFRED_CODE_HOOK_LOG_DIR: path.join(TMP, 'log') } }).status;
};
const BLOCK = /^In <the folder this session started in>, type `\/clear`, then send:\n\n```text\n<the printed command>\n```$/m;

const HANDS: Array<[string, Skill, string, string, string]> = [
    ['loop-quality/references/loop-mechanics.md', 'loop', 'code commit after each type', 'Resume in a fresh session', '/loop-quality resume commit after each type'],
    ['loop-quality/references/stage-close.md', 'loop', 'code staged src', 'Continue in a fresh session', '/loop-quality resume'],
    ['capture-quality/SKILL.md', 'capture', 'code, tests', 'Resume in a fresh session', '/capture-quality resume'],
];
for (const [file, skill, raw, label, want] of HANDS)
    test(`the hand-off of ${file}: the Stop hook passes the block, and its command goes on with the run`, () =>
    {
        const [block] = BLOCK.exec(read(file)) ?? assert.fail('no block of the agreed shape');
        const dir = project();
        const id = String(script(dir, 'one', 'plan', '--skill', skill, '--', raw).out.find((l) => l.startsWith('run: '))).slice(5);
        assert.strictEqual(script(dir, 'two', 'resume', '--skill', skill, '--', 'resume').code, 2, 'refused before the release');
        const command = String(script(dir, 'one', 'release', id).out.at(-1));
        assert.strictEqual(command, want);
        const close = (text: string): string => text.replace('<the folder this session started in>', dir).replace('<the printed command>', command);
        assert.strictEqual(closed(label, close(block)), 0);
        assert.strictEqual(closed(label, close(block.replace(/```(?:text)?\n?/g, ''))), 2, 'the same words with no fence are held');
        const next = script(dir, 'two', 'resume', '--skill', skill, '--', command.slice(`/${skill}-quality `.length));
        assert.strictEqual(next.code, 0, next.err);
        assert.strictEqual(next.out.some((l) => / \| staged(?: |$)/.test(l)), raw.includes('staged'));
    });

const FILES = ['capture-quality', 'loop-quality'].flatMap((name) => fs.readdirSync(path.join(STACK, 'skills', name), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.md') && !f.endsWith('evidence.md')).map((f) => `${name}/${f.split(path.sep).join('/')}`));
const HERE: Place = { kind: 'root', root: '/w', self: '', fold: (s) => s, projects: ['app', 'backend'].map((p) => ({ path: p, included: true, ok: true })), target: (_project, word) => (word.startsWith('src') ? 'ok' : 'absent') };
const FILL: Array<[RegExp, string]> = [[/<types?>/g, 'code'], [/<projects?>/g, 'app'], [/ \[projects\] \[target\] \[commit \.\.\.\]/, ' app src commit'], [/ \[projects\] \[target\]/, ' app src'], [/\[types\]/, 'code'], [/<target>|\[TARGET\]/g, 'src']];
test('each command a text of the two skills names is read by the one reader', () =>
{
    const seen = FILES.flatMap((file) => [...read(file).matchAll(/`\/(capture|loop)-quality ?([^`]*)`/g)].map((m) => ({ file, skill: m[1] as Skill, raw: String(m[2]) })));
    assert.ok(seen.length >= 10, String(seen.length));
    for (const { file, skill, raw } of seen)
    {
        const words = FILL.reduce((text, [from, to]) => text.replace(from, to), raw);
        // Two projects are typed at a root alone.
        for (const place of /app, backend/.test(words) ? [HERE] : [HERE, { ...HERE, kind: 'lone' as const, self: 'app', projects: [] }])
        {
            const got = readArgs(skill, words, place);
            assert.ok(got.ok || (place.kind === 'root' && /^a target needs one project/.test(got.line)), `${file}: /${skill}-quality ${raw} -> ${words}: ${got.ok ? '' : got.line}`);
        }
    }
});
// A run without its file: the note reads as the texts name it, the list behind it is whole, and the next call the texts' loop makes stops nothing.
// A folder that lists and takes no write: one that cannot be listed counts as held, and no run starts there.
test('a run whose file cannot be written goes on over the printed units, and ends at a compaction', { skip: process.platform === 'win32' }, (t) =>
{
    for (const [skill, file] of [['loop', 'loop-quality/references/workspace-run.md'], ['capture', 'capture-quality/SKILL.md']] as const)
    {
        const dir = project();
        const place = path.join(dir, '.alfred', 'state', 'quality-runs');
        fs.mkdirSync(place, { recursive: true });
        fs.chmodSync(place, 0o555);
        t.after(() => fs.chmodSync(place, 0o755));
        const planned = script(dir, 'one', 'plan', '--skill', skill, '--', 'code, tests');
        const id = String(planned.out.find((l) => l.startsWith('run: '))).slice(5);
        assert.deepStrictEqual([planned.code, planned.out.filter((l) => l.startsWith('unit: ')).length], [0, 2]);
        assert.ok(planned.out.some((l) => l.startsWith('note: the run file ')) && read(file).includes('that names the run file'), file);
        for (const call of [['next', id], ['set', id, '1', 'done', '--note', 'x']])
        {
            const r = script(dir, 'one', ...call);
            assert.deepStrictEqual([r.code, r.out.length, r.out[0]?.startsWith('note: the run file ')], [0, 1, true], call[0]);
        }
        const own = script(dir, 'one', 'resume', '--skill', skill, '--own');
        assert.strictEqual(own.code, 2);
        assert.match(own.err, /say what is done and what is left/);
    }
});
test('each call of quality-run.js a text of the two skills names is one the script takes', () =>
{
    const dir = project();
    // An answer goes to a unit that takes it; the mode stands, since `--opened` needs one.
    const plan = (call: string): string =>
    {
        const id = String(script(dir, 'one', 'plan', '--skill', /--answer (?:full|report)/.test(call) ? 'capture' : 'loop', '--', call.includes('<reuse') ? 'architecture INLINE' : /--answer|--first/.test(call) ? 'tests INLINE' : 'code INLINE').out.find((l) => l.startsWith('run: '))).slice(5);
        return id;
    };
    const calls = new Set(FILES.flatMap((file) => [...read(file).matchAll(/(?:quality-run\.js |`)((?:plan|next|set|unit|resume|release) [^`\n]*)/g)].map((m) => String(m[1]).replace(/\s+#.*$/, '').trim())).filter((call) => /<run id>|--skill|^unit /.test(call)));
    assert.ok(calls.size >= 12, [...calls].join('\n'));
    for (const call of calls)
    {
        const id = plan(call);
        if (call.startsWith('resume')) script(dir, 'one', 'plan', '--skill', call.includes('capture') ? 'capture' : 'loop', '--', 'code');
        // A verdict is of a unit that started, and a loop's unit is done only with one.
        if (/--verdict|<done\||<n> done/.test(call) && !call.includes('--first'))
        {
            script(dir, 'one', 'set', id, '1', '--round', '1');
            if (!call.includes('--verdict')) script(dir, 'one', 'set', id, '1', '--verdict', 'SATISFIED');
        }
        const words = call.replace('<the words>', call.startsWith('resume') ? 'resume' : 'code').replace('<run id>', id).replace('<n>', '1').replace('<k>', '1').replace('<sha>', 'abcdef1')
            .replace('<done|blocked|skipped>', 'done').replace('<SATISFIED|PLATEAU|CAPPED>', 'SATISFIED').replace(/<DELEGATED\|INLINE>|<yes\|no>/, (m) => (m.includes('yes') ? 'yes' : 'INLINE')).replace('<type>', 'code').replace('<project>', '.').replace('<1-100>', '80').replace(/<reuse\|recompute>/, 'reuse').replace(/<run\|unmeasured>/, 'run');
        const args = [...words.matchAll(/'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? '');
        const r = script(dir, 'one', ...args);
        assert.strictEqual(r.code, 0, `${call}: ${r.err}`);
    }
});
