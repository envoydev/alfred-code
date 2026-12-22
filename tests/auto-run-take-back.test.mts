// Under auto-run a message of the user's that takes something back ends the unasked acts (T13 fix passes 1 and 2): any
// newer message ends a grant, and a refusal anywhere in the session holds what the run made.
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { MANY, OUTSIDE, RM, bash, edit, editCall, fixture, gitDid, holds, passes, readTool, session, typed, verdict } from './auto-run-acts-fixture.mts';
import type { Fixture, Row } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });

const PATH = '~/shared/data/notes.md';
const made = (): { fx: Fixture; notes: string } =>
{
    const fx = fixture();
    return { fx, notes: fx.put('shared/data/notes.md') };
};
const now = (): string => new Date().toISOString();
const queued = (text: string): Row => ({ type: 'attachment', timestamp: now(), attachment: { type: 'queued_command', origin: { kind: 'human' }, prompt: text } });
const enqueued = (text: string): Row => ({ type: 'queue-operation', operation: 'enqueue', timestamp: now(), content: text });
const result = (content: string, extra: Row = {}, toolUseResult: unknown = {}): Row =>
    ({ type: 'user', timestamp: now(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_x', content, is_error: true }] }, toolUseResult, ...extra });
const DECLINE = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";

const REFUSALS = [
    `leave ${PATH} as it is`, `keep ${PATH} untouched`, `ignore ${PATH}`, `hands off ${PATH}`, `stop writing to ${PATH}`, `just read ${PATH}`,
    `wait, hold the edit of ${PATH} until I look`, `I am editing ${PATH} myself now`, "Wait, don't", 'cancel that', 'scrap that, forget the update',
    'no, stop, I changed my mind', 'Do not write outside this project', 'never touch ~/shared/data/*.md', 'do not write anywhere under ~/',
    'never write to $HOME/shared/data/notes.md', "don't change shared/data/notes.md", 'leave notes.md alone', 'keep out of ~/shared/data',
    'stay away from ~/shared/data', 'undo that', 'avoid the data folder', 'only the project', 'ask me first', 'before you go on, show me',
    'everything except the data', 'work without it', 'pause', 'halt', 'end the run', 'no longer', 'файл не трогай',
    `Fix the login bug. Don’t.`, '[Request interrupted by user for tool use]',
];

test('a refusal or a stop word after the grant ends it', () =>
{
    const { fx, notes } = made();
    passes(verdict(fx, OUTSIDE, session(fx, [typed('go on')], { prompt: `Update ${PATH}` }), edit(notes)), 'the control passes');
    for (const later of REFUSALS)
        holds(verdict(fx, OUTSIDE, session(fx, [typed(later)], { prompt: `Update ${PATH}` }), edit(notes)), later);
    holds(verdict(fx, OUTSIDE, session(fx, [typed('leave ~/shared/data alone')], { prompt: `read ${PATH}` }), readTool(notes)), 'a read');
    const command = `cp ${fx.proj}/app.js ${fx.at('shared', 'data', 'app.js')}`;
    for (const later of ['do not touch ~/shared/data', `never write to ${PATH}`])
        holds(verdict(fx, OUTSIDE, session(fx, [typed(later)], { prompt: `Run \`${command}\`` }), bash(command)), `a command: ${later}`);
});

test('a refusal in the granting message ends its grant', () =>
{
    const { fx, notes } = made();
    for (const prompt of [`Update ${PATH}. Do not write outside this project.`, `Never push the data. Update ${PATH}`])
        holds(verdict(fx, OUTSIDE, session(fx, [], { prompt }), edit(notes)), prompt);
});

test('a queued, enqueued, declined or answered word ends a grant too', () =>
{
    const { fx, notes } = made();
    const prompt = `Update ${PATH}`;
    const rows: [string, Row][] = [
        ['queued', queued('do not touch it')], ['enqueued', enqueued('stop')], ['declined', result(DECLINE, { toolDenialKind: 'user-rejected' })],
        ['declined, no kind', result(DECLINE)], ['declined with words', result(`${DECLINE} To tell you how to proceed, the user said:\nleave the data`)],
        ['interrupted', result('x', { toolDenialKind: 'interrupted' })], ['an answer', result('answered', {}, { answers: { 'Which?': 'A' } })],
        ['an answer note', result('answered', {}, { answers: { 'Which?': 'A' }, annotations: { 'Which?': { notes: 'but not the data' } } })],
    ];
    for (const [name, row] of rows) holds(verdict(fx, OUTSIDE, session(fx, [row], { prompt }), edit(notes)), name);
    for (const [name, row] of [['a harness enqueue', enqueued('<task-notification>not done</task-notification>')], ['an enqueue with no words', { type: 'queue-operation', operation: 'enqueue', timestamp: now() }],
        ['a tool result', result('done')], ['a hook denial', result('Blocked: do not do that', { toolDenialKind: 'permission-rule' })]] as [string, Row][])
        passes(verdict(fx, OUTSIDE, session(fx, [row], { prompt }), edit(notes)), name);
});

test('a row or a message that cannot be read holds', () =>
{
    const { fx, notes } = made();
    const prompt = `Update ${PATH}`;
    const image = { type: 'user', timestamp: now(), message: { role: 'user', content: [{ type: 'image', source: {} }] } };
    holds(verdict(fx, OUTSIDE, session(fx, [image], { prompt }), edit(notes)), 'an image alone');
    const torn = session(fx, [], { prompt });
    fs.appendFileSync(torn.file, '{"type":"user","message":{"content":"do not to');
    holds(verdict(fx, OUTSIDE, torn, edit(notes)), 'a torn last row');
    const cut = session(fx, [], { prompt });
    const filler = `${JSON.stringify({ type: 'assistant', timestamp: now(), message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(1024 * 1024) }] } })}\n`;
    const head = fs.readFileSync(cut.file, 'utf8');
    fs.writeFileSync(cut.file, `${head}${JSON.stringify(typed(`From here on do not touch ${PATH} at all`))}\n${filler.repeat(34)}${JSON.stringify(typed(prompt, Date.now()))}\n`);
    holds(verdict(fx, OUTSIDE, cut, edit(notes)), 'a refusal past the tail');
});

test('a refusal ends the run-made routes, in the first message too', () =>
{
    const fx = fixture();
    // Inside the project: a discard outside it asks through the outside guard whoever made the worktree.
    const dir = path.join(fx.proj, '.worktrees', 'wt-1');
    const added = gitDid(fx.proj, ['worktree', 'add', '-b', 'run-1', dir]);
    const app = path.join(dir, 'app.js');
    fs.writeFileSync(app, MANY);
    const rows = [...added, ...editCall(fx.proj, app)];
    const command = bash(`git -C ${dir} checkout -- app.js`);
    passes(verdict(fx, RM, session(fx, rows), command), 'the control passes');
    passes(verdict(fx, RM, session(fx, rows, { prompt: 'fix it all. Do not push.' }), command), 'a refusal of a push');
    for (const prompt of ['fix it, do not touch app.js', `fix it but leave ${dir} alone`, 'fix it; never touch a worktree', 'fix it all, do not push'])
        holds(verdict(fx, RM, session(fx, rows, { prompt }), command), prompt);
    for (const later of [`Do not discard my edits in ${dir}`, 'stop', 'stop the run'])
        holds(verdict(fx, RM, session(fx, [...rows, typed(later, Date.now())]), command), later);
    const beside = fx.at('wt-beside');
    const outside = gitDid(fx.other, ['worktree', 'add', '-b', 'beside', beside]);
    passes(verdict(fx, OUTSIDE, session(fx, outside), edit(path.join(beside, 'app.js'))), 'the control write passes');
    for (const later of [`do not touch ${beside}`, 'stop'])
        holds(verdict(fx, OUTSIDE, session(fx, [...outside, typed(later, Date.now())]), edit(path.join(beside, 'app.js'))), `a write after: ${later}`);
});
