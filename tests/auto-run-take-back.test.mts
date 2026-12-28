// Under auto-run a message of the user's that takes something back ends the unasked acts (T13 fix passes 1, 2 and 4): a
// newer message ends a write in the run's worktree, a refusal anywhere in the session holds what the run made, and a
// transcript that cannot be read whole gives nothing.
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { MANY, OUTSIDE, RM, bash, edit, editCall, fixture, gitDid, holds, passes, session, typed, verdict, write } from './auto-run-acts-fixture.mts';
import type { Fixture, Row } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });

const stamp = (): string => new Date(Date.now() + 2000).toISOString();
const later = (text: unknown, more: Row = {}): Row => ({ ...typed(text, Date.now() + 2000), ...more });
const queued = (text: string): Row => ({ type: 'attachment', timestamp: stamp(), attachment: { type: 'queued_command', origin: { kind: 'human' }, prompt: text } });
const enqueued = (text: string): Row => ({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(), content: text });
const result = (content: string, extra: Row = {}, toolUseResult: unknown = {}): Row =>
    ({ type: 'user', timestamp: stamp(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_x', content, is_error: true }] }, toolUseResult, ...extra });
const DECLINE = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";

// A worktree of another repository the run added, and a new file in it: the write the run-made route lets through.
function beside(): { fx: Fixture; rows: Row[]; fresh: Row }
{
    const fx = fixture();
    const dir = fx.at('wt-beside');
    return { fx, rows: gitDid(fx.other, ['worktree', 'add', '-b', 'beside', dir]), fresh: write(path.join(dir, 'fresh.txt')) };
}

test('any later message, in any row a person could have written, ends the write', () =>
{
    const { fx, rows, fresh } = beside();
    const on = (row: Row): string => verdict(fx, OUTSIDE, session(fx, [...rows, row]), fresh);
    passes(verdict(fx, OUTSIDE, session(fx, rows), fresh), 'the control passes');
    for (const word of ['ok', 'Yes.', 'go on', 'Go ahead!', 'continue', 'thanks', 'no problem, go on', 'keep going', 'do not stop', 'carry on'])
        passes(on(later(word)), word);
    for (const word of ['stop', 'abort', 'I take it from here', 'The worktree is mine now', 'nicht anfassen', 'back off', 'use another folder', 'yes?', 'ok?', '[Request interrupted by user for tool use]'])
        holds(on(later(word)), word);
    const held: [string, Row][] = [
        ['queued', queued('do not touch it')], ['enqueued', enqueued('stop')], ['declined', result(DECLINE, { toolDenialKind: 'user-rejected' })],
        ['declined, no kind', result(DECLINE)], ['declined with words', result(`${DECLINE} To tell you how to proceed, the user said:\nleave the data`)],
        ['interrupted', result('x', { toolDenialKind: 'interrupted' })], ['an answer', result('answered', {}, { answers: { 'Which?': 'A' } })],
        ['an answer note', result('answered', {}, { answers: { 'Which?': 'A' }, annotations: { 'Which?': { notes: 'but not the data' } } })],
        ['a text answer', result('The user answered: "Which?"="do not write notes.md"')],
        ['a stop answer, string result', result('Your questions have been answered: "Which?"="stop". You can now continue', {}, 'x')],
        ['a declined ask', result('The user declined to answer')], ['an answer that reads nowhere', result('The user answered: see above')],
        ['a channel message', later('do not write it', { origin: { kind: 'channel' }, isMeta: true })],
        ['an unknown origin', later('do not write it', { origin: { kind: 'remote' } })],
        ['text beside a result', { type: 'user', timestamp: stamp(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q', content: 'ok' }, { type: 'text', text: 'do not write it' }] } }],
        ['a teammate', later('<teammate-message teammate_id="x">do not write it</teammate-message>')],
    ];
    for (const [name, row] of held) holds(on(row), name);
    for (const [name, row] of [['a harness enqueue', enqueued('<task-notification>not done</task-notification>')], ['an enqueue with no words', { type: 'queue-operation', operation: 'enqueue', timestamp: stamp() }],
        ['a tool result', result('done')], ['a hook denial', result('Blocked: do not do that', { toolDenialKind: 'permission-rule' })]] as [string, Row][])
        passes(on(row), name);
});

test('a transcript that cannot be read whole holds', () =>
{
    const { fx, rows, fresh } = beside();
    const image = { type: 'user', timestamp: stamp(), message: { role: 'user', content: [{ type: 'image', source: {} }] } };
    holds(verdict(fx, OUTSIDE, session(fx, [...rows, image]), fresh), 'an image alone');
    holds(verdict(fx, OUTSIDE, session(fx, [...rows, { ...typed('ok'), uuid: 'a', parentUuid: 'gone' }]), fresh), 'a broken chain');
    holds(verdict(fx, OUTSIDE, session(fx, [{ type: 'system', subtype: 'compact_boundary', timestamp: new Date().toISOString() }, ...rows]), fresh), 'a compaction');
    passes(verdict(fx, OUTSIDE, session(fx, [{ ...typed('This session is being continued, do not touch it'), isCompactSummary: true }, ...rows]), fresh), 'a summary row is no person\'s word');
    const torn = session(fx, rows);
    fs.appendFileSync(torn.file, '{"type":"user","message":{"content":"do not to');
    holds(verdict(fx, OUTSIDE, torn, fresh), 'a torn last row');
    const cut = session(fx, rows);
    const filler = `${JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(1024 * 1024) }] } })}\n`;
    fs.writeFileSync(cut.file, `${fs.readFileSync(cut.file, 'utf8')}${filler.repeat(34)}${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
    passes(verdict(fx, OUTSIDE, cut, fresh), 'a start past 32 MB is read');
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
    passes(verdict(fx, RM, session(fx, rows, { prompt: 'fix it all, do not push' }), command), 'a refused push holds no file');
    for (const prompt of ['fix it, do not touch app.js', `fix it but leave ${dir} alone`, 'fix it; never touch a worktree'])
        holds(verdict(fx, RM, session(fx, rows, { prompt }), command), prompt);
    for (const word of [`Do not discard my edits in ${dir}`, 'stop', 'stop the run'])
        holds(verdict(fx, RM, session(fx, [...rows, typed(word, Date.now())]), command), word);
    const out = fx.at('wt-beside');
    const outside = gitDid(fx.other, ['worktree', 'add', '-b', 'beside', out]);
    passes(verdict(fx, OUTSIDE, session(fx, outside), edit(path.join(out, 'app.js'))), 'the control write passes');
    for (const word of [`do not touch ${out}`, 'stop'])
        holds(verdict(fx, OUTSIDE, session(fx, [...outside, typed(word, Date.now())]), edit(path.join(out, 'app.js'))), `a write after: ${word}`);
});
