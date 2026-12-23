// The review's rows on the stop contract, each through the real hook: what is in doubt is held, and an ask in doubt goes
// to the user. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { hookCpuMs } from './cpu-fixture.mts';
import { HOOK, TMP, decision, live, project, q, rowsOf, send, toolResult, toolUse, typedAgo, typedRow, type Project, type Row } from './auto-run-asks-fixture.mts';
import { marker, openRun, transcript as fixtureTranscript } from './auto-run-fixture.mts';

const require = createRequire(import.meta.url);
const prelude = require('../stack/hooks/hook-prelude.mts') as { parkedFile: (input: Row, env: NodeJS.ProcessEnv) => string };

const EDIT: Row[] = [{ type: 'assistant', entrypoint: 'cli', message: { id: 'm-edit', role: 'assistant', content: [{ type: 'tool_use', id: 't-edit', name: 'Edit', input: { file_path: 'a.ts', old_string: 'a', new_string: 'b' } }] } }, toolResult('t-edit')];
const READ: Row[] = [toolUse('t-read'), toolResult('t-read')];
const asked = (words: string, rows: Row[] = []): string => typedAgo([typedRow(words), ...rows]);

interface Run { p: Project; sid: string; status: number | null; stderr: string; cpu: number }
let n = 0;
interface Options { t?: string; open?: boolean; auto?: boolean; extra?: Row; parked?: string[] }
function stop(reply: string, o: Options = {}): Run
{
    const sid = `rv-${++n}`;
    const p = o.auto === false ? project() : live(sid);
    if (o.open) openRun(p, sid);
    if (o.parked)
    {
        const file = prelude.parkedFile({ session_id: sid, cwd: p.root }, { CLAUDE_PROJECT_DIR: p.root });
        fs.mkdirSync(new URL('.', `file://${file}`), { recursive: true });
        fs.writeFileSync(file, o.parked.map((act) => JSON.stringify({ ts: new Date().toISOString(), run: `session:${sid}`, guard: 'guard-x', cls: 'routine', tool: 'Bash', act, reason: 'x', tool_use_id: '', agent: '' })).join('\n') + '\n');
        fs.writeFileSync(`${file}.push`, '');
    }
    const t = o.t ?? asked('Run the import', READ);
    let r!: SpawnSyncReturns<string>;
    const cpu = hookCpuMs(() =>
    {
        r = spawnSync(process.execPath, [HOOK], { encoding: 'utf8', timeout: 10000, input: JSON.stringify({ hook_event_name: 'Stop', session_id: sid, cwd: p.root, transcript_path: t, last_assistant_message: reply, ...o.extra }),
            env: { ...process.env, ALFRED_CODE_HOOK_LOG_DIR: p.logDir, CLAUDE_PROJECT_DIR: p.root } });
    });
    return { p, sid, status: r.status, stderr: r.stderr, cpu };
}
const held = (x: Run): void => assert.strictEqual(x.status, 2, `held: ${x.stderr}`);
const passes = (x: Run): void => assert.strictEqual(x.status, 0, x.stderr);
const stands = (x: Run): boolean => fs.existsSync(marker(x.p, x.sid));

// I1: a close short of its total closes the run only where 'Left for you' names something for the user.
const short = (left: string): string => `Progress: 3 of 5\nDone: the loader.\nLeft for you: ${left}`;
for (const left of ['none', '(none)', '`none`', "'none'", '"none"', '- none', '\u2013 none', '*none*', '[none]', 'n/a', 'no items', 'no action needed', 'no action', '0', 'all clear', 'all done', 'nothing yet',
    'I do steps 4 and 5 next', 'next step: I run the tests', 'steps 4 and 5 are still mine to do'])
{
    test(`I1 3 of 5 with '${left}' keeps the run open`, () =>
    {
        const x = stop(short(left), { open: true, t: asked('Run the import', EDIT) });
        held(x);
        assert.ok(stands(x), 'the marker stands');
    });
}
test('I1 3 of 5 with an act for the user closes the run', () => passes(stop(short('steps 4 and 5 need the test account'), { open: true, t: asked('Run the import', EDIT) })));

// I2: a fence is the close only as the last block, untagged, and not quoted, shown or deferred.
const FENCE = '```\nDone: the loader.\nLeft for you: none\n```';
for (const [name, reply] of [
    ['deferred', `At the end of the run I will print this:\n${FENCE}`], ['an example', `The close looks like this once stage 4 is done:\n${FENCE}`], ['a shown file', `The skill file shows this:\n${FENCE}`],
    ['an old log', `I read the old log:\n${FENCE}`], ['a format', `Here is the format of a report.\n${FENCE}`], ['followed by text', `The loader is in.\n${FENCE}\nNext I fix the parser.`],
    ['tagged', 'I changed the test fixture:\n```diff\nDone: x\nLeft for you: none\n```'], ['unclosed', 'The loader is in.\n```\nDone: the loader.\nLeft for you: none'],
] as const)
{
    test(`I2 a fence that is ${name} closes no run`, () =>
    {
        const x = stop(reply, { open: true, t: asked('Run the import', EDIT) });
        held(x);
        assert.ok(stands(x), 'the marker stands');
    });
}
test('I2 a fence that is the close closes the run', () => passes(stop(`The loader is in.\n${FENCE}`, { open: true, t: asked('Run the import', EDIT) })));

// I3: a question releases no open run.
for (const words of ['Fix the export, ok?', 'When the tests pass, run the import and go on', 'What I need: a CSV export of the report', 'Where the date is missing, write a dash', 'Is it done? Then go on.',
    'How about you fix the export', 'Which means: go on with stage 3', 'Why does it fail, and fix it?', 'Please look at the export. Why does it fail?', 'Build the importer.\n> File exists. Overwrite?',
    'Fix this error:\n```\nError: file exists. Overwrite?\n```'])
{
    test(`I3 '${words}' is a request: held`, () =>
    {
        const x = stop('I read the loader and the parser.', { open: true, t: asked(words, READ) });
        held(x);
        assert.ok(stands(x));
    });
}
for (const words of ['So why does the export fail?', 'Can we move the report to a folder?', 'Is it done? Why did the parser change?'])
{
    // turned round by the branch review's G2: the run is still open, so the answer is held once
    test(`I3 '${words}' is answered and held once`, () =>
    {
        const x = stop('I read the loader and the parser.', { open: true, t: asked(words, READ) });
        held(x);
        assert.ok(stands(x));
    });
}
test('I3 auto-run off: a request worded as a question is held as before', () =>
    held(stop('Which format do you want, CSV or JSON?', { auto: false, t: asked('Fix the export, ok?', READ) })));

// I4: the wish to be asked.
const FORMAT = q('Which format?', ['CSV (Recommended)', 'JSON']);
function ask(words: string): unknown
{
    const sid = `rv-${++n}`;
    return decision(send(live(sid), sid, [FORMAT], asked(words)));
}
for (const words of ['Plan the export. Do not guess - ask me questions', "Don't assume anything: ask me questions", 'Plan it - ask questions first', 'If something is not clear ask me questions',
    'Can you ask me questions first?', 'List the options and let me answer'])
{
    test(`I4 '${words}' is a wish: the ask is shown`, () => assert.strictEqual(ask(words), undefined));
}
for (const words of ['Let me answer the mail first, go on', 'You ask me too many questions, go on', 'ask me fewer questions', 'We need question types in the form', 'Why do you ask me questions?',
    '<pasted_content id="a">\nask me questions\n</pasted_content id="a">\nRun it', '> ask me questions\nRun it', 'Fix the "ask me questions" button'])
{
    test(`I4 '${words}' is no wish: the ask is answered`, () => assert.strictEqual(ask(words), 'allow'));
}

// I5: a 'Left for you' section that asks, or names the run's own next step, is judged.
for (const left of [' none. Shall I start the import?', '\n- Which format do you want, CSV or JSON?', '\n1. pick the format: CSV or JSON?', '\n- next step: I run the tests and fix the loader'])
{
    test(`I5 'Left for you:${left.replace(/\n/g, ' ')}' is held`, () => held(stop(`Done: the import is ready.\nLeft for you:${left}`, { t: asked('Run the import', EDIT) })));
}

// I6: a path names only the act that runs it, and a 'none' value names nothing.
const IMPORT = 'node tools/import.js --apply';
for (const [act, left] of [['git commit -m "fix: dates" -- src/export.ts', '\n- src/export.ts: pick the date format'], ['rm -rf build/cache', '\n- build/cache is 2 GB; check the disk'],
    ['git push origin feature/dates', '\n- review the branch feature/dates'], [IMPORT, ' none (tools/import.js is fixed)'], ['git push origin main', ' none (git push origin main is done)']] as const)
{
    test(`I6 '${left.trim()}' lists no '${act}'`, () =>
    {
        const x = stop(`Done: x\nLeft for you:${left}`, { parked: [act] });
        held(x);
        assert.ok(x.stderr.includes(act), x.stderr);
    });
}
for (const act of ['./tools/import.sh --apply', 'python tools/import.py --apply', 'bash tools/import.sh'])
{
    test(`I6 the path lists '${act}'`, () => passes(stop(`Done: x\nLeft for you: run ${act.match(/\S*tools\/\S+/)![0]}`, { parked: [act] })));
}

// I7: a row that is no object is passed over, and the close is still held.
test('I7 a null row leaves the close held', () =>
{
    const t = asked('Run the import', EDIT);
    fs.appendFileSync(t, 'null\n');
    const x = stop('The import is done. The next step is the parser.', { open: true, t });
    held(x);
    assert.ok(!/TypeError/.test(x.stderr), x.stderr);
});

// I8: hostile input is read in linear time.
const K = 200 * 1024;
const hostile: Array<[string, () => Run]> = [
    ['blank lines under Left for you', () => stop(`Done: x\nLeft for you:${'\n'.repeat(K)}end`, { open: true })],
    ['curly quotes typed', () => stop('I read it.', { open: true, t: asked('\u201c'.repeat(K / 4), READ) })],
    ['question marks typed', () => stop('I read it.', { open: true, t: asked(`is ${'?'.repeat(K)}x`, READ) })],
    ['spaces after stop', () => stop('I read it.', { open: true, t: asked(`stop${' '.repeat(K)}x`, READ) })],
    ['one long command word', () => stop('The import is done. The push waits for your OK.', { t: asked('go', EDIT), extra: { background_tasks: [{ id: 'b', type: 'shell', status: 'running', command: `echo ${'a'.repeat(K)}` }] } })],
    ['one long parked path', () => stop(`Done: x\nLeft for you: ${'.'.repeat(K)}x`, { parked: [IMPORT] })],
];
for (const [name, call] of hostile)
{
    test(`I8 200 KB of ${name} is read in linear time`, () =>
    {
        const x = call();
        assert.ok(x.status === 0 || x.status === 2, x.stderr);
        // CPU of the six at a load of 60 (2026-12-23): 130 to 160 ms, about 290 for the blank lines (491 once) and 355 for the
        // parked path. The faulty form costs more than 10 s: with OWN_SCRIPT_RE's look-behind taken out, the hook was killed at
        // the spawn's limit on the command word, which it now reads in 155 ms.
        assert.ok(x.cpu < 2000, `${Math.round(x.cpu)} ms of CPU`);
    });
}

// M1: a stop of all the work.
for (const [words, stops] of [['stop all agents', true], ['I read it. Stop all the work', true], ['can you stop right now', true], ['ok can you stop', true], ['Why does the scheduler stop all runs at midnight?', false],
    ['Add a button to stop all tasks', false], ['should the run stop all tasks?', false], ['stop all agents?', false], ['I want to stop all tasks at exit', false]] as const)
{
    test(`M1 '${words}' ${stops ? 'ends' : 'keeps'} the run`, () =>
    {
        const x = stop('Stage 2 of 4 is done; stage 3 starts next.', { open: true, t: fixtureTranscript(TMP, [{ type: 'user', entrypoint: 'cli', timestamp: new Date(Date.now() + 2000).toISOString(), message: { role: 'user', content: words } }]) });
        assert.strictEqual(stands(x), !stops, x.stderr);
    });
}

// M3: a tool result that shows the interrupt text is no interrupt.
test('M3 the interrupt words in a tool result leave the run held', () =>
{
    const result: Row = { type: 'user', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't-read', content: '[Request interrupted by user]' }] } };
    held(stop('I read the file.', { open: true, t: asked('Run the import', [toolUse('t-read'), result]) }));
});

// M4: a hold's feedback row does not end the wish.
test('M4 the wish stands past a Stop hook feedback row', () =>
{
    const sid = `rv-${++n}`;
    const t = asked('Plan the export and ask me questions', [{ type: 'user', message: { role: 'user', content: 'Stop hook feedback:\nThis turn ends on a question' } }]);
    assert.strictEqual(decision(send(live(sid), sid, [FORMAT], t)), undefined);
});

// M5: the attended hold says what the user gives.
test('M5 the attended done-close hold says their own OK', () =>
{
    const x = stop('The fix is done and committed, not pushed yet.', { auto: false, t: asked('Fix it', EDIT) });
    held(x);
    assert.ok(x.stderr.includes('their own OK'), x.stderr);
    assert.deepStrictEqual(rowsOf(x.p, x.sid).filter((row) => row.kind === 'auto-interrupted'), []);
});
