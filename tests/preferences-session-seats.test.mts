// preferences-session-seats.test.mts - the comment strip of the push, the actor records on a compaction, git writes on any
// transport, whole and ranged reads, and the code docs a designer, a verifier and a judge are handed.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import path from 'node:path';
import { ARCHITECTURE, GIT, PERSONAL, PERSONAL_PREFS, PREFS, bash, codeDoc, ctxOf, denied, edit, entry, heldRead, heldText, out, pre, project, pushed, reason, record, seatStart, sid, start2, type Payload, type ToolPayload } from './preferences-session-fixture.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - the hold is made unattended too

interface DocCase { doc: string; has?: RegExp[]; not?: RegExp[]; long?: boolean; empty?: boolean }
test('PF-11 / G14: the push strips block and inline comments, keeps fenced text, pushes prose with no entry, refuses binary, cuts a long line', () =>
{
    const cases: DocCase[] = [
        { doc: '# Personal preferences\n\nUpdated: 2026-10-21\n\n<!--\nhidden-example\n-->\n## P1 - Short\n- Rule: be short. <!-- inline-note -->\n', has: [/be short\./], not: [/hidden-example/, /inline-note/, /<!--/] },
        { doc: '# Personal preferences\n\nUpdated: 2026-10-21\n\n## P1 - Shape\n- Rule: like this:\n\n```\n<!-- id: kept-in-fence -->\n## not-an-entry\n```\n', has: [/kept-in-fence/, /## not-an-entry/] },
        { doc: '# Personal preferences\n\nUpdated: 2026-10-21\n\nAlways answer in Ukrainian.\n', has: [/Always answer in Ukrainian/] },
        { doc: `# Personal preferences\n\n## P1 - x\n- Rule: ${'word '.repeat(1200)}\n`, has: [/word word/], long: true },
        { doc: '# Personal preferences\n\n## P1 - x\n- Rule: a\u0000b\n', empty: true },
    ];
    for (const c of cases)
    {
        const p = project({ docs: { 'PERSONAL-PREFERENCES.md': c.doc } });
        try
        {
            const text = pushed(p.hook(start2(sid(), 'startup')));
            if (c.empty) { assert.strictEqual(text, '', 'a binary doc pushes nothing'); continue; }
            for (const re of c.has ?? []) assert.match(text, re, JSON.stringify(c.doc.slice(0, 80)));
            for (const re of c.not || []) assert.doesNotMatch(text, re);
            if (c.long) assert.ok(text.length > 2500 && text.length < 4000, `long line pushed ${text.length}`);
        }
        finally { p.rm(); }
    }
});

test('PF-12 / G3 (A4): a compaction keeps the main record and a seat\'s own, a clear drops only the actor\'s own, and the seat\'s start adds a note', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL } });
    try
    {
        const s = sid();
        p.hook(edit('src/app.ts', s));
        p.hook(edit('src/app.ts', s, { agent_id: 'agent-1' }));
        p.hook(start2(s, 'resume'));
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'resume keeps the record');
        const seatStart = p.hook(start2(s, 'compact', { agent_id: 'agent-1', agent_type: 'alfred-code:web-angular-implementer' }));
        assert.ok(!/lead with the verdict/.test(seatStart.stdout), 'the personal doc is the main session\'s');
        assert.match(seatStart.stdout, /A compaction dropped the text of the preference docs this session read: PERSONAL-CODE-PREFERENCES\.md\./, 'the note names what the seat read');
        assert.ok(p.exists(record(s, '1')), 'the seat\'s record stays (A4); the hook drops the agent- prefix from its file name');
        assert.ok(p.exists(record(s, 'main')), 'the main record stays');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'so main is not handed the docs again');
        assert.ok(!denied(p.hook(edit('src/app.ts', s, { agent_id: 'agent-1' }))), 'nor the seat');
        p.hook(start2(s, 'clear', { agent_id: 'agent-1', agent_type: 'alfred-code:web-angular-implementer' }));
        assert.ok(!p.exists(record(s, '1')), 'a seat\'s clear start drops its record');
        assert.ok(denied(p.hook(edit('src/app.ts', s, { agent_id: 'agent-1' }))), 'the seat is held again');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'main\'s record is the main session\'s');
        p.hook(start2(s, 'clear'));
        assert.ok(denied(p.hook(edit('src/app.ts', s))), '/clear dropped the docs: held again');
    }
    finally { p.rm(); }
});

// A4 (session audit 2026-11-27): the git and code docs are handed over once per session. A compact start keeps their marks,
// names the docs read, and still pushes the personal doc; a /clear starts the hold again.
test('A4: after a compact start a git write and a code edit draw no second hold, the note names both docs and the personal push stays', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'GIT-PREFERENCES.md': GIT } });
    try
    {
        const s = sid();
        assert.ok(denied(p.hook(bash('git commit -m x', s))), 'the first git write is held with the git doc');
        assert.ok(denied(p.hook(edit('src/app.ts', s))), 'the first code edit is held with the code doc');
        const compact = ctxOf(p.hook(start2(s, 'compact')));
        assert.match(compact, /lead with the verdict, at most two bullets/, 'the personal push stays');
        assert.match(compact, /A compaction dropped the text of the preference docs this session read: PERSONAL-CODE-PREFERENCES\.md, GIT-PREFERENCES\.md\./);
        assert.ok(!denied(p.hook(bash('git commit -m x', s))), 'no second git hold');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'no second code hold');
        p.hook(start2(s, 'clear'));
        assert.ok(denied(p.hook(bash('git commit -m x', s))), 'a clear start holds the git write again');
    }
    finally { p.rm(); }
});

test('PF-13: a release and a worktree branch are git writes', () =>
{
    const p = project();
    try
    {
        for (const cmd of ['gh release create v1.0.0 --notes x', 'gh release delete v1 -y', 'gh release edit v1 --draft=false', 'git worktree add -b feat ../wt', 'git worktree add -B feat ../wt'])
            assert.ok(denied(p.hook(bash(cmd, sid()))), cmd);
        for (const cmd of ['gh release view v1', 'gh release list', 'git worktree list'])
            assert.ok(!denied(p.hook(bash(cmd, sid()))), cmd);
    }
    finally { p.rm(); }
});

test('a forge write on any transport is a git write: other CLIs and MCP servers, by concept', () =>
{
    const p = project();
    const mcpCall = (tool: string, input: Payload, s: string) => ({ ...bash('true', s), tool_name: tool, tool_input: input });
    try
    {
        for (const cmd of ['glab mr create --fill', 'glab mr merge 4', 'tea releases create --tag v1', 'az repos pr update --id 3 --status completed'])
            assert.ok(denied(p.hook(bash(cmd, sid()))), cmd);
        for (const [tool, input] of [['mcp__gitlab__create_merge_request', { title: 't' }], ['mcp__ado__repo_pull_request_write', { action: 'update', autoComplete: true }], ['mcp__github__push_files', { branch: 'main', files: [] }], ['mcp__gitlab__create_release', { tag_name: 'v1' }]] satisfies [string, Payload][])
            assert.ok(denied(p.hook(mcpCall(tool, input, sid()))), tool);
        for (const [tool, input] of [['mcp__gitlab__get_merge_request', { merge_request_iid: 4 }], ['mcp__github__pull_request_read', { method: 'get_diff' }], ['mcp__fs__read_text_file', { path: 'a' }], ['mcp__github__add_issue_comment', { body: 'x' }]] satisfies [string, Payload][])
            assert.ok(!denied(p.hook(mcpCall(tool, input, sid()))), tool);
        for (const cmd of ['glab mr view 4', 'glab ci status --live', 'echo glab mr merge 4'])
            assert.ok(!denied(p.hook(bash(cmd, sid()))), cmd);
    }
    finally { p.rm(); }
});

test('H-Q1: only a whole read marks a doc - a ranged Read, head, grep -c, a name in an echo and a docs.js toc do not', () =>
{
    const p = project({ docs: { 'GIT-PREFERENCES.md': GIT } });
    try
    {
        const doc = `${PREFS}/GIT-PREFERENCES.md`;
        for (const peek of [pre('Read', { file_path: doc, limit: 3 }, null), pre('Read', { file_path: doc, offset: 5 }, null), bash(`head -n 2 ${doc}`, null), bash(`grep -c Rule ${doc}`, null),
            bash('echo GIT-PREFERENCES.md && cat README.md', null), bash('node .claude/hooks/docs.js show GIT-PREFERENCES', null), bash(`cat ${doc} | head -3`, null)])
        {
            const s = sid();
            p.hook({ ...peek, session_id: s });
            assert.ok(denied(p.hook(bash('git commit -m x', s))), JSON.stringify(peek.tool_input));
        }
        for (const whole of [pre('Read', { file_path: doc }, null), pre('Read', { file_path: doc, offset: 1, limit: 2000 }, null), bash(`cat ${doc}`, null), bash(`cd ${PREFS} && cat GIT-PREFERENCES.md`, null)])
        {
            const s = sid();
            p.hook({ ...whole, session_id: s });
            assert.ok(!denied(p.hook(bash('git commit -m x', s))), JSON.stringify(whole.tool_input));
        }
    }
    finally { p.rm(); }
});

// Usage audit 2026-11-03 U18: `sed -n 32,112p` and `238,294p` of two project-doc sections marked nothing, and a 21.4k plan
// Write was held to hand them over again. The PROJECT fixture's spans: Project type 5-7, TypeScript 9-12, C# 14-17.
test('U18: a sed, head or tail range covering a section marks it; a partial, piped or redirected range does not; the Read route is unchanged', () =>
{
    const p = project();
    try
    {
        const doc = `${PREFS}/PROJECT-CODE-PREFERENCES.md`;
        const others = (s: string) => { for (const f of ['PERSONAL-CODE-PREFERENCES.md', 'ARCHITECTURE-PREFERENCES.md']) p.hook(pre('Read', { file_path: `${PREFS}/${f}` }, s)); };
        const after = (peeks: ToolPayload[]) => { const s = sid(); others(s); for (const peek of peeks) p.hook({ ...peek, session_id: s }); return p.hook(edit('src/app.ts', s)); };
        // covering: the two sections an src/*.ts edit needs (the cover-less Project type and the TypeScript section)
        for (const covering of [[bash(`sed -n 5,12p ${doc}`)], [bash(`sed -n 5,7p ${doc}; sed -n '9,12p' ${doc}`)], [bash(`sed -n -e 5,7p -e 9,12p ${doc}`)],
            [bash(`sed -n '5,7p;9,12p' ${doc} 2>/dev/null`)], [bash(`head -n 12 ${doc}`)], [bash(`head -12 ${doc}`)], [bash(`sed -n '5,$p' ${doc}`)],
            [bash(`cd ${PREFS} && sed -n 5,12p PROJECT-CODE-PREFERENCES.md`)], [bash(`sed -n 5,12p ${doc}`), bash(`tail -n 4 ${doc}`)]])
            assert.ok(!denied(after(covering)), JSON.stringify(covering.map((c) => c.tool_input.command)));
        // partial: one line short of the TypeScript section, or printed where the model does not read it
        for (const partial of [bash(`sed -n 5,11p ${doc}`), bash(`head -n 11 ${doc}`), bash(`sed -n 5,12p ${doc} | grep quotes`), bash(`sed -n 5,12p ${doc} > /tmp/u18-out.txt`),
            bash(`sed 5,12p ${doc}`), bash(`sed -n '5,12p;s/a/b/p' ${doc}`), bash(`sed -n -i 5,12p ${doc}`), bash(`head -c 400 ${doc}`), bash(`cat ${doc} | sed -n 5,12p`)])
        {
            const held = reason(after([partial]));
            assert.match(held, /Single quotes, two-space indent/, String(partial.tool_input.command));
        }
        // tail counts from the end: the last 9 lines are 9-17, the TypeScript and C# sections - Project type is still owed
        const tail = reason(after([bash(`tail -n 9 ${doc}`)]));
        assert.doesNotMatch(tail, /Single quotes/, 'tail -n 9 covers TypeScript');
        assert.match(tail, /An Angular front end/, '... and not Project type');
        assert.ok(!denied(after([bash(`tail -n +5 ${doc}`)])), 'tail -n +5 prints lines 5 to the end');
        // a range reaching every line marks the whole doc: the git hold reads the git doc as read
        const g = sid();
        p.hook(bash(`sed -n '1,$p' ${PREFS}/GIT-PREFERENCES.md`, g));
        assert.ok(!denied(p.hook(bash('git commit -m x', g))), 'the whole git doc printed');
        const g2 = sid();
        p.hook(bash(`head -n 8 ${PREFS}/GIT-PREFERENCES.md`, g2));
        assert.ok(denied(p.hook(bash('git commit -m x', g2))), 'only its first section printed');
        // the Read route is unchanged: a ranged Read marks no section
        assert.match(reason(after([pre('Read', { file_path: doc, offset: 5, limit: 8 }, null)])), /Single quotes/, 'a ranged Read still marks nothing');
    }
    finally { p.rm(); }
});

test('G6: a second language\'s project section is handed over at its first edit', () =>
{
    const p = project();
    try
    {
        const s = sid();
        assert.ok(denied(p.hook(edit('src/app.ts', s))));
        assert.ok(!denied(p.hook(edit('src/app.ts', s))));
        const cs = p.hook(edit('api/Orders.cs', s));
        assert.ok(denied(cs), 'the C# section was never handed over');
        assert.match(reason(cs), /File-scoped namespaces/);
        assert.doesNotMatch(reason(cs), /put behaviour on the type|Single quotes/, 'what was handed stays handed');
        assert.ok(!denied(p.hook(edit('api/Orders.cs', s))));
        assert.ok(!denied(p.hook(edit('README.md', s))), 'a file no section covers waits for nothing more');
    }
    finally { p.rm(); }
});

test('G5b: the output-scoring seat is handed the code docs at its start, like a designer (AC27)', () =>
{
    const p = project();
    try
    {
        const r = p.hook({ hook_event_name: 'SubagentStart', session_id: sid(), agent_id: 'agent-9', agent_type: 'alfred-code:output-scoring' });
        assert.match(String(out(r).additionalContext || ''), /a handler validates/);
        assert.match(String(out(r).additionalContext || ''), /put behaviour on the type/);
        // C10: a seat of another plugin has no definition here, so it is handed the docs as any seat that may write - but it is no judge: its Reads are never held.
        const foreign = sid();
        assert.match(String(out(p.hook({ hook_event_name: 'SubagentStart', session_id: foreign, agent_id: 'agent-8', agent_type: 'other:output-scoring' })).additionalContext || ''), /a handler validates/, 'it gets the push');
        assert.ok(!heldRead(p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, foreign, { agent_id: '8', agent_type: 'other:output-scoring' }))));
    }
    finally { p.rm(); }
});

test('G5: a solution designer and a verifier are handed the code docs at their start; other seats are not', () =>
{
    const p = project();
    try
    {
        const sub = (type: string) => ({ hook_event_name: 'SubagentStart', session_id: sid(), agent_id: 'agent-9', agent_type: type });
        const r = p.hook(sub('alfred-code:aspnet-solution-designer'));
        assert.strictEqual(out(r).hookEventName, 'SubagentStart', r.stdout);
        const text = String(out(r).additionalContext || '');
        assert.match(text, /put behaviour on the type/);
        assert.match(text, /a handler validates/);
        assert.match(text, /Single quotes|File-scoped namespaces/);
        assert.ok(text.length < 9000, `${text.length}`);
        const v = String(out(p.hook(sub('alfred-code:aspnet-verifier'))).additionalContext || '');
        assert.match(v, /put behaviour on the type/, 'a verifier is handed them too');
        assert.match(v, /a handler validates/);
        p.write('.claude/agents/web-angular-verifier.md', '---\nname: web-angular-verifier\ntools: Read, Grep\n---\nbody\n'); // the project's own read-only agent of that name
        assert.strictEqual(p.hook(sub('web-angular-verifier')).stdout, '', 'bare, with no stamp recording the copy: no seat of the stack\'s');
        p.write('.claude/alfred-code.stamp', 'seats-route: copy\nlibrary-agents: web-angular-verifier=0a1b\n');
        assert.match(String(out(p.hook(sub('web-angular-verifier'))).additionalContext || ''), /a handler validates/, 'bare too, where the stamp records the copy');
        assert.strictEqual(p.hook(sub('Explore')).stdout, '', 'a read-only built-in gets nothing');
        // C10: any other seat that may write - a built-in, a stack implementer, a seat of another plugin - is handed the docs at its start.
        for (const type of ['general-purpose', 'alfred-code:web-angular-implementer', 'agent-sdk-dev:agent-sdk-verifier-py', 'other:code-verifier', 'other:aspnet-solution-designer'])
            assert.match(String(out(p.hook(sub(type))).additionalContext || ''), /put behaviour on the type/, `${type}: a seat that may write is handed them`);
        assert.strictEqual(p.hook(sub('alfred-code:aspnet-solution-designer'), { ALFRED_CODE_HOOKS_OFF: 'preferences-session' }).stdout, '');
    }
    finally { p.rm(); }
});

test('the finding seats - the code-quality analyzer, the security auditor, the integration reviewer - are judges too; the other read-only seats are not', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const small = project();
    const big = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        for (const q of [small, big]) q.write('.claude/alfred-code.stamp', 'library-agents: code-quality-analyzer=1,integration-reviewer=2\n');
        const sub = (type: string, s = sid()) => ({ hook_event_name: 'SubagentStart', session_id: s, agent_id: 'agent-f1', agent_type: type });
        for (const type of ['alfred-code:code-quality-analyzer', 'code-quality-analyzer', 'alfred-code:security-auditor', 'alfred-code:integration-reviewer', 'integration-reviewer'])
        {
            assert.match(String(out(small.hook(sub(type))).additionalContext || ''), /a handler validates/, `${type}: handed at its start`);
            const s = sid();
            assert.match(String(out(big.hook(sub(type, s))).additionalContext || ''), /Not pasted yet/, `${type}: the rest named`);
            const r = big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, s, { agent_id: 'f1', agent_type: type }));
            assert.ok(heldRead(r), `${type}: its first Read brings the next part`);
            assert.match(heldText(r), /Follow them in every decision and finding/);
        }
        for (const type of ['alfred-code:code-style-analyzer', 'alfred-code:test-coverage-analyzer', 'alfred-code:issue-diagnoser-ci', 'alfred-code:evidence-gatherer'])
            assert.strictEqual(small.hook(sub(type)).stdout, '', type);
        // Another plugin's seat under one of these names is not the stack's judge (C10: it has no definition here, so it is handed the docs as a seat that may write): its Reads are never held.
        for (const type of ['other:code-quality-analyzer-lite', 'someplugin:security-auditor', 'other:integration-reviewer', 'other:code-quality-analyzer'])
            assert.match(String(out(small.hook(sub(type))).additionalContext || ''), /a handler validates/, type);
        for (const type of ['someplugin:security-auditor', 'other:aspnet-verifier'])
        {
            const s = sid();
            big.hook(sub(type, s));
            assert.ok(!heldRead(big.hook(pre('Read', { file_path: path.join(big.root, 'src/app.ts') }, s, { agent_id: 'f1', agent_type: type }))), `${type}: its Read passes`);
        }
    }
    finally { small.rm(); big.rm(); }
});

test('a designer or verifier whose docs fit one room is never held on a Read; nor is any other actor', () =>
{
    const p = project();
    try
    {
        const s = sid();
        const read = (file: string, extra?: Payload) => pre('Read', { file_path: path.join(p.root, file) }, s, extra);
        for (const [id, type] of [['x1', 'alfred-code:aspnet-solution-designer'], ['x2', 'alfred-code:aspnet-verifier']])
        {
            assert.match(String(out(p.hook({ hook_event_name: 'SubagentStart', session_id: s, agent_id: id, agent_type: type })).additionalContext || ''), /a handler validates/);
            assert.ok(!heldRead(p.hook(read('src/app.ts', { agent_id: id, agent_type: type }))), `${type}: everything came with the start`);
        }
        assert.ok(!heldRead(p.hook(read('src/app.ts'))), 'the main session');
        assert.ok(!heldRead(p.hook(read('src/app.ts', { agent_id: 'x3', agent_type: 'alfred-code:aspnet-implementer' }))), 'an implementer - its edits are held instead');
    }
    finally { p.rm(); }
});
