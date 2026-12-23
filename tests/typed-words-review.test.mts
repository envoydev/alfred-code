// The second review of the readers of the user's typed words: the wish to be asked, a typed stop, a typed question and a
// long prompt. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { cpuMs, hookCpuMs } from './cpu-fixture.mts';
import { HOOK, live, typedAgo, typedRow, toolResult, toolUse } from './auto-run-asks-fixture.mts';
import { openRun } from './auto-run-fixture.mts';
import { asksForQuestions, stopsRun } from '../stack/hooks/guard-stop-contract-credentials.mts';
import { QUOTED_RE } from '../stack/hooks/guard-stop-contract-closes.mts';
import { typedQuestion } from '../stack/hooks/guard-stop-contract-runs.mts';
import { typedWords } from '../stack/hooks/guard-stop-contract-patterns.mts';

const rows = (name: string, read: (text: string) => boolean, want: boolean, texts: string[]): void =>
{
    for (const text of texts) test(`${name}: ${JSON.stringify(text)} is ${want}`, () => assert.strictEqual(read(text), want));
};

// The wish: base's reading, less the false rows named one by one.
rows('wish', asksForQuestions, true, ['Let me answer the questions', 'I want you to ask me questions', 'Always ask me questions', 'Make sure to ask me questions', 'Before you start ask me questions',
    'Do not guess - ask me questions', "Don't assume anything: ask me questions", 'Plan it - ask questions first', 'if something is not clear ask me questions', 'You can ask me questions',
    'remember to ask me questions', 'Go on - and ask me your questions']);
rows('wish', asksForQuestions, false, ['Let me answer the mail first, go on', 'You ask me too many questions, go on', 'ask me fewer questions', 'We need question types in the form',
    "don't ask me questions", 'do not ask me any questions', 'no need to ask me questions', 'stop asking questions', 'never ask me questions', 'the user can ask questions in the form',
    'build the ask-questions page', 'fix the "ask me questions" button']);

rows('stop', stopsRun, true, ['Can you stop all agents?', 'I want you to stop all work', 'stop all work, ok?','please can you stop all work now', 'I need you to stop all agents',
    'you should stop all work', 'now stop all tasks', 'Stop all agents. Why do they run?', 'ok, stop all the agents now']);
rows('stop', stopsRun, false, ['How do I stop all agents?', 'add a button to stop all runs', 'The script must stop all tasks on exit', 'add a command to stop all agents', 'do not stop']);

rows('question', typedQuestion, true, ['what', 'what is left', 'Why does it fail', 'how do I run it', 'Was it pushed?', 'Were the tests run?', 'Should we split it?', 'Shall we wait?']);
rows('question', typedQuestion, false, ['What I need: a CSV export of the report', 'When the tests pass, run the import and go on', 'Where the date is missing, write a dash', 'Should we split it? Do it.']);

const WORDS = 'The import reads each row and writes it out. ';
const MIDDLE = (text: string): string => `${WORDS.repeat(600)}\n${text}\n${WORDS.repeat(600)}`;
test('a long prompt: a wish in its middle is read', () => assert.strictEqual(asksForQuestions(MIDDLE('Ask me questions first.')), true));
test('a long prompt: a stop in its middle is read', () => assert.strictEqual(stopsRun(MIDDLE('Stop everything.')), true));
test('a long prompt: a stop inside a long paste is none', () =>
{
    const paste = `<pasted_content id="a">\n${'log line of the build\n'.repeat(1500)}Stop all agents\n${'x y z\n'.repeat(1500)}</pasted_content id="a">`;
    assert.strictEqual(stopsRun(`${WORDS.repeat(300)}\n${paste}\nGo on.`), false);
});

// The hook itself: past its timeout every check is dropped.
for (const [where, reply, prompt] of [['the reply', '`'.repeat(200000), 'Run the import'], ['the prompt', 'I read the file.', '`'.repeat(200000)],
    ['one line of fence marks', '``` '.repeat(50000), 'Run the import'], ['one line of tilde marks', '~~~ '.repeat(50000), 'Run the import']] as const)
{
    test(`200 KB of backticks in ${where}: the Stop still holds the open run, within 3 seconds`, () =>
    {
        const sid = `tw-${where.slice(4).replace(/ /g, '-')}`;
        const p = live(sid);
        openRun(p, sid);
        const t = typedAgo([typedRow(prompt), toolUse('t-read'), toolResult('t-read')]);
        let r!: SpawnSyncReturns<string>;
        const cpu = hookCpuMs(() =>
        {
            r = spawnSync(process.execPath, [HOOK], { encoding: 'utf8', timeout: 10000, input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t, last_assistant_message: reply }),
                env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root } });
        });
        assert.strictEqual(r.status, 2, `${cpu} ms of CPU ${r.stderr.slice(0, 200)}`);
        assert.ok(cpu < 3000, `${cpu} ms of CPU`);
    });
}

test('200 KB of opening quotes is blanked as quoted text in a second', () =>
{
    const cpu = cpuMs(() => { for (const text of ['\u201c'.repeat(200000), '\u2018'.repeat(200000), ' \'a'.repeat(66000)]) text.replace(QUOTED_RE, ' '); });
    assert.ok(cpu < 2000, `${Math.round(cpu)} ms of CPU`);
});
test('a curly span and a quoted phrase are still blanked', () => assert.strictEqual('say \u201cgo\u201d or \'stop it\' now'.replace(QUOTED_RE, '_'), 'say _ or _ now'));

for (const [name, text] of [['backticks', '`'.repeat(200000)], ['tildes', '~'.repeat(200000)], ['fence lines', '```\n'.repeat(50000)], ["'ok, '", 'ok, '.repeat(50000)]] as const)
{
    test(`200 KB of ${name} is read in a second`, () =>
    {
        const cpu = cpuMs(() =>
        {
            typedWords(text);
            stopsRun(text);
            asksForQuestions(text);
            typedQuestion(text);
        });
        assert.ok(cpu < 1000, `${Math.round(cpu)} ms of CPU`);
    });
}
