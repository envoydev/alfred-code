// preferences-session-entry.test.mts - the first call under a child: the path line, the tool order and the personal push,
// with their size bounds.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import path from 'node:path';
import { putWorkspace } from './workspace-fixture.mts';
import * as preferencesHook from '../stack/hooks/preferences-session-command.mts';
import { API_LINE, PREFS, ctxOf, denied, edit, joined, pathSecond, pre, reason, sid, start, type Payload } from './preferences-session-fixture.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - the hold is made unattended too

// ---- workspace stage 6, Task 4: the entry push - a member's own tool order and personal doc, once per actor -----------
const TOOLS_DOC = (order: string) => `# Tools preferences\n\nUpdated: 2026-10-24\n\n## T1 - Code navigation\n<!-- id: t1 -->\n- Job: navigation\n- Order: ${order}\n`;
const PERSONAL_DOC = (tag: string, pad = 0) => `# Personal preferences\n\nUpdated: 2026-10-21\n\n## P1 - Short answers\n<!-- id: p1 -->\n- Rule: ${tag} lead with the verdict.${pad ? `\n- Note: ${'w '.repeat(Math.ceil(pad / 2)).slice(0, pad - 1)}w` : ''}\n`;
const ORDER_LEAD = 'Tool order - ';
const PERSONAL_LEAD = 'The user\'s personal preferences - ';
const timesOf = (text: string, s: string) => text.split(s).length - 1;
// The root holds both docs; `api` its own unless a value is null (then the root's copy applies as an ancestor's).
function entryTree({ apiTools = 'LSP > Grep', apiPersonal = PERSONAL_DOC('API'), apiCode = null }: { apiTools?: string | null; apiPersonal?: string | null; apiCode?: string | null } = {})
{
    const p = joined({ tools: true });
    p.write(path.join(PREFS, 'TOOLS-PREFERENCES.md'), TOOLS_DOC('Grep > LSP'));
    p.write(path.join(PREFS, 'PERSONAL-PREFERENCES.md'), PERSONAL_DOC('ROOT'));
    if (apiTools) p.write(path.join('api', PREFS, 'TOOLS-PREFERENCES.md'), TOOLS_DOC(apiTools));
    if (apiPersonal) p.write(path.join('api', PREFS, 'PERSONAL-PREFERENCES.md'), apiPersonal);
    if (apiCode) p.write(path.join('api', PREFS, 'PROJECT-CODE-PREFERENCES.md'), apiCode);
    return p;
}
const readIn = (file: string, s?: string | null, extra?: Payload) => pre('Read', { file_path: file }, s, extra);
const seatIn = (id: string, type = 'dotnet-implementer') => ({ agent_id: id, agent_type: type });

test('entry: a first Read under the child is answered with the path line and the child\'s tool order, once', () =>
{
    const p = entryTree();
    try
    {
        const s = sid();
        const first = ctxOf(p.hook(readIn('api/src/x.ts', s)));
        assert.ok(first.startsWith(`${API_LINE}\n${ORDER_LEAD}`), first);
        assert.match(first, /LSP > Grep/);
        assert.doesNotMatch(first, /Grep > LSP/);
        assert.strictEqual(p.hook(readIn('api/src/x.ts', s)).stdout, '', 'once');
    }
    finally { p.rm(); }
});

test('entry: the tool order is sent only when the child\'s own doc differs from the start project\'s', () =>
{
    const p = entryTree({ apiTools: 'Grep > LSP' });
    try
    {
        const text = ctxOf(p.hook(readIn('api/src/x.ts', sid())));
        assert.ok(!text.includes(ORDER_LEAD), text);
        assert.ok(text.includes(PERSONAL_LEAD), text);
    }
    finally { p.rm(); }
});

test('entry: the personal preferences go to the main session only, and only when the child\'s own doc differs and is not empty', () =>
{
    const p = entryTree();
    try
    {
        const main = ctxOf(p.hook(readIn('api/src/x.ts', sid())));
        assert.ok(main.includes(PERSONAL_LEAD) && main.includes('API lead with the verdict'), main);
        const seat = ctxOf(p.hook(readIn('api/src/x.ts', sid(), seatIn('agent-s1'))));
        assert.ok(seat.includes(ORDER_LEAD) && !seat.includes(PERSONAL_LEAD), seat);
    }
    finally { p.rm(); }
    for (const apiPersonal of [PERSONAL_DOC('ROOT'), '# Personal preferences\n\nUpdated: 2026-10-21\n'])
    {
        const q = entryTree({ apiPersonal });
        try { assert.ok(!ctxOf(q.hook(readIn('api/src/x.ts', sid()))).includes(PERSONAL_LEAD)); }
        finally { q.rm(); }
    }
});

test('entry: a child with no tool-order or personal doc of its own sends nothing', () =>
{
    const p = entryTree({ apiTools: null, apiPersonal: null });
    try
    {
        const s = sid();
        assert.strictEqual(p.hook(readIn('api/src/x.ts', s)).stdout, '');
        const held = reason(p.hook(edit('api/src/x.ts', s)));
        assert.match(held, /API-CODE/);
        assert.ok(!held.includes(ORDER_LEAD) && !held.includes(PERSONAL_LEAD), held);
        assert.ok(!held.includes(p.root), 'the root\'s doc is named under no absolute path');
    }
    finally { p.rm(); }
});

test('entry: a child whose off-list names preferences-session:tools gets no tool order - its own or the session\'s', () =>
{
    for (const own of [true, false])
    {
        const p = entryTree();
        try
        {
            if (own) p.write('api/.claude/settings.json', JSON.stringify({ env: { ALFRED_CODE_HOOKS_OFF: 'preferences-session:tools' } }));
            const text = ctxOf(p.hook(readIn('api/src/x.ts', sid()), own ? {} : { ALFRED_CODE_HOOKS_OFF: 'preferences-session:tools' }));
            assert.ok(!text.includes(ORDER_LEAD), `own ${own}: ${text}`);
            assert.ok(text.includes(PERSONAL_LEAD), `own ${own}: the personal preferences still go`);
        }
        finally { p.rm(); }
    }
});

test('entry: a guide seat\'s first call under the child gets no tool order; a seat gets no personal preferences', () =>
{
    const p = entryTree();
    try
    {
        assert.strictEqual(p.hook(readIn('api/src/x.ts', sid(), seatIn('agent-g1', 'claude-code-guide'))).stdout, '');
        assert.ok(!ctxOf(p.hook(readIn('api/src/x.ts', sid(), seatIn('agent-s2')))).includes(PERSONAL_LEAD));
    }
    finally { p.rm(); }
});

test('entry: a held first call carries the push in its denial; a compact start sends it again', () =>
{
    const p = entryTree();
    try
    {
        const s = sid();
        const held = p.hook(edit('api/src/x.ts', s));
        assert.ok(denied(held));
        assert.ok(pathSecond(reason(held)));
        assert.strictEqual(timesOf(reason(held), API_LINE), 1);
        assert.ok(reason(held).includes('API-CODE') && reason(held).includes(ORDER_LEAD) && reason(held).includes(PERSONAL_LEAD), reason(held));
        assert.strictEqual(p.hook(readIn('api/src/x.ts', s)).stdout, '');
        p.hook(start(s, 'compact'));
        assert.ok(ctxOf(p.hook(readIn('api/src/x.ts', s))).includes(ORDER_LEAD), 'sent again after a compaction');
    }
    finally { p.rm(); }
});

test('entry: a child whose order and preferences equal the start\'s sends nothing and writes no reply', () =>
{
    const p = entryTree({ apiTools: 'Grep > LSP', apiPersonal: PERSONAL_DOC('ROOT') });
    try { assert.strictEqual(p.hook(readIn('api/src/x.ts', sid())).stdout, ''); }
    finally { p.rm(); }
});

test('entry: a personal push alone over the room still goes whole, on its own call', () =>
{
    const p = entryTree();
    const long = 'a-member-folder-whose-name-is-long-enough-to-push-the-path-line-past-forty';
    try
    {
        p.write(`${long}/.claude/alfred-code.stamp`, 'sha: x\n');
        p.write(`${long}/src/x.ts`, 'x\n');
        p.write(path.join(long, PREFS, 'PERSONAL-PREFERENCES.md'), PERSONAL_DOC('LONG', 3600));
        putWorkspace(path.join(p.root, long), { parent: '..' });
        putWorkspace(p.root, { children: ['api', 'web', long] });
        const s = sid();
        const first = ctxOf(p.hook(readIn(`${long}/src/x.ts`, s)));
        const second = ctxOf(p.hook(readIn(`${long}/src/x.ts`, s)));
        const personal = [first, second].find((t) => t.includes(PERSONAL_LEAD));
        assert.ok(personal && personal.length > 3600, `${first.length} / ${second.length}`);
        assert.match(personal, /\[\.\.\. cut at \d+ of \d+ chars/, 'the push as personalPush cut it, whole');
    }
    finally { p.rm(); }
});

test('entry: eight calls at once send the tool order once', async () =>
{
    const p = entryTree();
    try
    {
        const s = sid();
        const outs = await Promise.all(Array.from({ length: 8 }, () => p.hookAsync(readIn('api/src/x.ts', s))));
        assert.strictEqual(timesOf(outs.map((r) => r.stdout).join('\n'), ORDER_LEAD), 1);
    }
    finally { p.rm(); }
});

// The boundary rows, sized to the character from two measured runs of the same tree.
const BIG_CODE = (n: number) => `# Project code preferences\n\n## Rules\n<!-- id: rules -->\nAPI-CODE: ${'k '.repeat(Math.ceil(n / 2)).slice(0, n)}\n`;
const sizedPersonal = (base: number, target: number) => PERSONAL_DOC('API', 100 + target - base);
test('entry: hold + push in a denial at 6,999 / 7,000 / 7,001', () =>
{
    // the hold alone (no own docs to push), then the push alone at a known pad, each measured on this tree's shape
    const code = BIG_CODE(3300);
    const bare = entryTree({ apiTools: null, apiPersonal: null, apiCode: code });
    const probe = entryTree({ apiTools: null, apiPersonal: PERSONAL_DOC('API', 100), apiCode: code });
    let hold;
    let push;
    try
    {
        hold = reason(bare.hook(edit('api/src/x.ts', sid()))).length;
        push = ctxOf(probe.hook(readIn('api/src/x.ts', sid()))).length - API_LINE.length - 1;
    }
    finally { bare.rm(); probe.rm(); }
    for (const total of [6999, 7000, 7001])
    {
        const p = entryTree({ apiTools: null, apiPersonal: sizedPersonal(push, total - hold - 2), apiCode: code });
        try
        {
            const s = sid();
            const held = reason(p.hook(edit('api/src/x.ts', s)));
            if (total <= 7000) { assert.strictEqual(held.length, total, `${total}`); assert.ok(held.includes(PERSONAL_LEAD)); continue; }
            assert.strictEqual(held.length, hold, 'the denial ends with the hold\'s text');
            const next = ctxOf(p.hook(readIn('api/src/x.ts', s)));
            assert.ok(next.includes(PERSONAL_LEAD), 'the next call that is not held carries it');
            assert.strictEqual(p.hook(readIn('api/src/x.ts', s)).stdout, '', 'entered only then');
        }
        finally { p.rm(); }
    }
});

test('entry: the first hook\'s push at 3,599 / 3,600 / 3,601', () =>
{
    const only = entryTree({ apiPersonal: null });
    const probe = entryTree({ apiTools: null, apiPersonal: PERSONAL_DOC('API', 100) });
    let order;
    let push;
    try
    {
        order = ctxOf(only.hook(readIn('api/src/x.ts', sid()))).length - API_LINE.length - 1;
        push = ctxOf(probe.hook(readIn('api/src/x.ts', sid()))).length - API_LINE.length - 1;
    }
    finally { only.rm(); probe.rm(); }
    for (const total of [3599, 3600, 3601])
    {
        const p = entryTree({ apiPersonal: sizedPersonal(push, total - API_LINE.length - 1 - order - 2) });
        try
        {
            const s = sid();
            const first = ctxOf(p.hook(readIn('api/src/x.ts', s)));
            if (total <= 3600) { assert.strictEqual(first.length, total, `${total}`); assert.ok(first.includes(PERSONAL_LEAD)); continue; }
            assert.ok(first.includes(ORDER_LEAD) && !first.includes(PERSONAL_LEAD), 'the order alone');
            assert.ok(ctxOf(p.hook(readIn('api/src/x.ts', s))).includes(PERSONAL_LEAD), 'the personal push on the next call');
            assert.strictEqual(p.hook(readIn('api/src/x.ts', s)).stdout, '', 'entered only then');
        }
        finally { p.rm(); }
    }
});

test('withPathLine: the line follows the first sentence, else the first line, else the end of a one-line reason', () => {
    const { withPathLine } = preferencesHook;
    const line = 'Project api - paths below are from api/.';
    assert.strictEqual(withPathLine('Docs not read yet in this session. Before changing src/b.ts, read it.\nMore.', line),
        `Docs not read yet in this session.\n${line}\nBefore changing src/b.ts, read it.\nMore.`);
    assert.strictEqual(withPathLine('Docs not read yet in this session.\nBefore changing src/b.ts.', line),
        `Docs not read yet in this session.\n${line}\nBefore changing src/b.ts.`);
    assert.strictEqual(withPathLine('Before changing src/b.ts, read the preferences:\nRule one.', line),
        `Before changing src/b.ts, read the preferences:\n${line}\nRule one.`, 'no sentence end on line one: after the line');
    assert.strictEqual(withPathLine('Held: one line with no end', line), `Held: one line with no end\n${line}`);
    assert.strictEqual(withPathLine('Held: x.', line), `Held: x.\n${line}`);
    assert.strictEqual(withPathLine('A reason', ''), 'A reason', 'no member, no line');
});
