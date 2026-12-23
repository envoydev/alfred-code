// preferences-session-review.test.mts - the parts a designer or verifier gets, a navigation lookup or a Grep as a read, a
// judge's shell read, and a review skill or quality run waiting for the code docs.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import * as layoutLib from '../stack/hooks/layout.mts';
import { loadManifest } from '../scripts/install/manifest.mts';
import { ARCHITECTURE, HOOKS, PREFS, bash, codeDoc, entry, heldRead, heldText, out, pre, project, sid, type Payload, type Project } from './preferences-session-fixture.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - the hold is made unattended too

test('docs past one room reach a designer or verifier in parts: its first Reads are held, each handing over the next part', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        p.write('.claude/alfred-code.stamp', 'library-agents: aspnet-verifier=1\n');
        for (const [startId, toolId, type] of [['agent-d1', 'd1', 'alfred-code:aspnet-solution-designer'], ['v1', 'v1', 'aspnet-verifier']])
        {
            const s = sid();
            const push = String(out(p.hook({ hook_event_name: 'SubagentStart', session_id: s, agent_id: startId, agent_type: type })).additionalContext || '');
            const texts = [push];
            const read = (file: string) => pre('Read', { file_path: path.join(p.root, file) }, s, { agent_id: toolId, agent_type: type });
            assert.ok(!heldRead(p.hook(read(`${PREFS}/GIT-PREFERENCES.md`))), `${type}: a read of a preferences doc is never held`);
            let r = p.hook(read('src/app.ts'));
            assert.ok(heldRead(r), `${type}: the first Read after a start that could not hold everything waits`);
            for (; heldRead(r); r = p.hook(read('src/app.ts')))
            {
                texts.push(heldText(r));
                assert.ok(texts.length < 6, 'the holds end');
            }
            for (const t of texts) assert.ok(t.length < 9000, `${t.length} chars`);
            assert.match(texts[1] ?? '', /Follow them in every decision and finding/, 'the denial says to read again');
            const seen = texts.flatMap((t) => [...t.matchAll(/rule number (\d+) /g)].map((m) => Number(m[1])));
            assert.deepStrictEqual(seen.slice().sort((a, b) => a - b), Array.from({ length: 14 }, (_, i) => i + 1), `${type}: every entry handed over exactly once`);
            assert.ok(texts.some((t) => /a handler validates/.test(t)), 'and the doc behind them');
            assert.ok(!heldRead(p.hook(read('src/other.ts'))), 'every later Read passes');
            const rows = p.read(`.alfred/statistics/hook-blocks/${s}.jsonl`).trim().split('\n').map((l) => JSON.parse(l));
            assert.ok(rows.every((x) => x.kind === 'read'), JSON.stringify(rows));
        }

        const t = sid();
        assert.ok(heldRead(p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, t, { agent_id: 'v2', agent_type: 'alfred-code:aspnet-verifier' }))), 'a verifier whose start never ran is handed the docs at its first Read');
    }
    finally { p.rm(); }
});

test('a navigation lookup is a read: a designer\'s or verifier\'s first symbol lookup is held like its first Read', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        const lookups: [string, Payload][] = [
            ['mcp__plugin_alfred-navigation_alfred-navigation__find_symbol', { name_path_pattern: 'x', include_body: true }], // mcp-fixture
            ['mcp__alfred-navigation__get_symbols_overview', { relative_path: 'src/app.ts' }], // mcp-fixture: the copy route spells the server bare
            ['mcp__plugin_alfred-navigation_alfred-navigation__find_referencing_symbols', { name_path: 'x', relative_path: 'src/app.ts' }], // mcp-fixture
            ['mcp__plugin_alfred-navigation_alfred-navigation__find_declaration', { name_path: 'x' }], // mcp-fixture
            ['mcp__plugin_alfred-navigation_alfred-navigation__find_implementations', { name_path: 'x' }], // mcp-fixture
        ];
        for (const [tool, input] of lookups)
        {
            const s = sid();
            const who = { agent_id: 'v1', agent_type: 'alfred-code:aspnet-verifier' };
            p.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who });
            const r = p.hook(pre(tool, input, s, who));
            assert.ok(heldRead(r), `${tool}: held`);
            assert.match(heldText(r), /rule number 14 /, `${tool}: it hands over the next part`);
            assert.ok(!heldRead(p.hook(pre(tool, input, s, { agent_id: 'i1', agent_type: 'alfred-code:aspnet-implementer' }))), `${tool}: an implementer's lookup is not`);
            assert.ok(!heldRead(p.hook(pre(tool, input, s))), `${tool}: nor the main session's`);
        }
        const s = sid();
        const who = { agent_id: 'd1', agent_type: 'alfred-code:aspnet-solution-designer' };
        p.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who });
        const nav = lookups[0];
        assert.ok(nav, 'the first lookup exists');
        let holds = 0;
        for (let r = p.hook(pre(nav[0], nav[1], s, who)); heldRead(r); r = p.hook(pre(nav[0], nav[1], s, who))) assert.ok(++holds < 5, 'the holds end');
        assert.ok(holds >= 1);
        assert.ok(!heldRead(p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, s, who))), 'what a lookup handed over a Read does not ask for again');
    }
    finally { p.rm(); }
});

// A session record an older version wrote holds one `part`, 'chain' for every type: the run it records reads the docs as before.
test('a record from before the update is read by its part', () =>
{
    const p = project();
    try
    {
        for (const [part, held] of [['chain', true], ['code-quality', true], ['test-coverage-quality', false]] as const)
        {
            const s = sid();
            const file = layoutLib.statePath(p.root, 'sessions', `preferences-${s}-main.json`);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, JSON.stringify({ run: 'capture-quality', part }));
            assert.strictEqual(heldRead(p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, s))), held, part);
        }
    }
    finally { p.rm(); }
});

// 2026-10-22, the user's ruling 'Hold both, steer off Grep': a Grep or an LSP call reads code as a Read does, so a judge that
// greps instead of locating no longer skips the parts its start could not hold - and a held Grep says to locate instead.
test('a Grep or an LSP call is a read: a judge\'s first one is held like its first Read, and a held Grep steers to the navigation server', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    const STEER = /^Locate a symbol through the navigation tools your start line orders \(LSP first\) - Grep is for a literal you already located\.$/m;
    try
    {
        const calls: [string, Payload][] = [
            ['Grep', { pattern: 'Order', path: path.join(p.root, 'src') }],
            ['Grep', { pattern: 'Order', glob: '*.ts' }],
            ['Grep', { pattern: 'Order', path: 'src' }],
            ['LSP', { operation: 'findReferences', filePath: path.join(p.root, 'src/app.ts'), line: 1, character: 14 }],
            ['LSP', { operation: 'workspaceSymbol', filePath: 'src/app.ts', line: 1, character: 1, query: 'x' }],
        ];
        for (const [tool, input] of calls)
        {
            const s = sid();
            const who = { agent_id: 'v1', agent_type: 'alfred-code:aspnet-verifier' };
            p.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who });
            const label = `${tool} ${JSON.stringify(input)}`;
            assert.ok(!heldRead(p.hook(pre(tool, { ...input, path: path.join(p.root, PREFS), filePath: path.join(p.root, PREFS, 'PERSONAL-CODE-PREFERENCES.md') }, s, who))), `${label}: one on the preferences folder passes`);
            const r = p.hook(pre(tool, input, s, who));
            assert.ok(heldRead(r), `${label}: held`);
            assert.match(heldText(r), /rule number 14 /, `${label}: it hands over the next part`);
            assert.match(heldText(r), /Follow them in every decision and finding/);
            if (tool === 'Grep') assert.match(heldText(r), STEER, 'a held Grep steers to the navigation server');
            else assert.doesNotMatch(heldText(r), STEER, 'an LSP call is already the right tool');
            let holds = 1;
            for (let q = p.hook(pre(tool, input, s, who)); heldRead(q); q = p.hook(pre(tool, input, s, who))) assert.ok(++holds < 6, 'the holds end');
            assert.ok(!heldRead(p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, s, who))), `${label}: what it handed over a Read does not ask for again`);
            assert.ok(!heldRead(p.hook(pre(tool, input, s, { agent_id: 'i1', agent_type: 'alfred-code:aspnet-implementer' }))), `${label}: an implementer's is not held`);
            assert.ok(!heldRead(p.hook(pre(tool, input, s))), `${label}: nor the main session's`);
            assert.ok(!heldRead(p.hook(pre(tool, input, s, { agent_id: 'o1', agent_type: 'other:aspnet-verifier' }))), `${label}: nor another plugin's seat`);
        }
        const s = sid();
        const who = { agent_id: 'q1', agent_type: 'alfred-code:code-quality-analyzer' };
        p.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who });
        const viaFiles = p.hook(pre('Grep', { pattern: 'Order' }, s, who), {}, path.join(HOOKS, 'file-guards.js'));
        assert.ok(heldRead(viaFiles) && STEER.test(heldText(viaFiles)), `the file guards carry the Grep hold: ${viaFiles.stdout}`);
    }
    finally { p.rm(); }
});

// 2026-10-22, the user's 'close' of the four design limits. A bare seat name is the copy route's spelling, so it is the
// stack's own seat only where the install stamp records that copy - a project's own `security-auditor` is not.
test('a bare seat name is the stack\'s own only where the install stamp records its copy; alfred-code: always is', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    try
    {
        const sub = (type: string, s: string) => p.hook({ hook_event_name: 'SubagentStart', session_id: s, agent_id: 'b1', agent_type: type });
        const read = (type: string, s: string) => p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, s, { agent_id: 'b1', agent_type: type }));
        const pushedTo = (type: string) => { const s = sid(); const r = sub(type, s); return { push: r.stdout !== '', held: heldRead(read(type, s)) }; };
        for (const own of ['security-auditor', 'aspnet-verifier', 'wpf-verifier']) p.write(`.claude/agents/${own}.md`, `---\nname: ${own}\ntools: Read, Grep\n---\nbody\n`); // the project's own read-only agents
        assert.deepStrictEqual(pushedTo('security-auditor'), { push: false, held: false }, 'no stamp: a project\'s own agent');
        assert.deepStrictEqual(pushedTo('alfred-code:security-auditor'), { push: true, held: true }, 'the plugin spelling needs no stamp');
        p.write('.claude/alfred-code.stamp', 'seats-route: plugin\nlibrary-agents: \n');
        assert.deepStrictEqual(pushedTo('security-auditor'), { push: false, held: false }, 'a plugin-route stamp copies no seat');
        p.write('.claude/alfred-code.stamp', 'seats-route: copy\nlibrary-agents: aspnet-verifier=ab12,security-auditor=cd34\n');
        assert.deepStrictEqual(pushedTo('security-auditor'), { push: true, held: true }, 'a recorded copy');
        assert.deepStrictEqual(pushedTo('aspnet-verifier'), { push: true, held: true });
        assert.deepStrictEqual(pushedTo('wpf-verifier'), { push: false, held: false }, 'a copy the stamp does not record');
        p.write('.claude/alfred-code.stamp', '\u0000garbage\nlibrary-agents');
        assert.deepStrictEqual(pushedTo('security-auditor'), { push: false, held: false }, 'a garbage stamp records nothing, and nothing crashes');
    }
    finally { p.rm(); }
});

// A judge's shell read of code reads as its Read does, so it brings the next part too; the docs.js show it is told to
// run for the rest, a read of the docs themselves and every other command pass.
test('a judge\'s first shell read of code is held like its first Read; the docs, docs.js and other commands pass', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    const STEER = /^Locate a symbol through the navigation tools your start line orders \(LSP first\) - Grep is for a literal you already located\.$/m;
    try
    {
        const who = { agent_id: 's1', agent_type: 'alfred-code:aspnet-verifier' };
        const fresh = () => { const s = sid(); p.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who }); return s; };
        let s = fresh();
        for (const command of ['node .claude/hooks/docs.js show PERSONAL-CODE-PREFERENCES#c14', 'ls src', 'git status', 'wc -l src/app.ts', 'git log | rg Order', 'rg Order < notes.txt', 'git diff | grep -n Order', 'grep -n Order', 'echo src/app.ts', `head -5 ${PREFS}/ARCHITECTURE-PREFERENCES.md`, 'ls src/*.ts', 'git log | Select-String Order', `find ${PREFS} -name '*.md' -exec cat {} +`, 'cat $UNSET/app.ts'])
            assert.ok(!heldRead(p.hook(bash(command, s, who))), `${command}: passes`);
        for (const [command, steer] of [['cat src/app.ts', false], ['grep -n Order src/app.ts', true], ["sed -n '1,5p' src/app.ts | head -3", false], ['rg -n x src', true], ['rg Order', true], ['grep -rn Order', true], ['cat a.txt | grep -R Order', true], ['egrep --recursive Order', true], ['F=src/app.ts; cat $F', false], ['cat src/*.ts', false], ['rg -n Order src/**/*.ts', true], ["find src -name '*.ts' -exec cat {} +", false], ['find . -exec grep -n Order {} ;', true], ['git ls-files | xargs grep -n Order', true], ['Get-ChildItem -Recurse *.ts | Select-String Order', true], ['Select-String -Path src/*.ts -Pattern Order', true]] satisfies [string, boolean][])
        {
            s = fresh();
            const r = p.hook(bash(command, s, who));
            assert.ok(heldRead(r), `${command}: held`);
            assert.match(heldText(r), /rule number 14 /, `${command}: the next part`);
            assert.match(heldText(r), /Follow them in every decision and finding/);
            assert.strictEqual(STEER.test(heldText(r)), steer, `${command}: the steer line only on a grep`);
            let holds = 1;
            for (let q = p.hook(bash(command, s, who)); heldRead(q); q = p.hook(bash(command, s, who))) assert.ok(++holds < 6, 'the holds end');
            assert.ok(!heldRead(p.hook(pre('Read', { file_path: path.join(p.root, 'src/app.ts') }, s, who))), `${command}: a later Read asks nothing again`);
            for (const other of [{ agent_id: 'i1', agent_type: 'alfred-code:aspnet-implementer' }, {}, { agent_id: 'o1', agent_type: 'other:aspnet-verifier' }])
                assert.ok(!heldRead(p.hook(bash(command, sid(), other))), `${command}: ${other.agent_type || 'the main session'} is never held`);
        }
        s = fresh();
        assert.ok(!heldRead(p.hook(bash(`cat ${PREFS}/PERSONAL-CODE-PREFERENCES.md ${PREFS}/ARCHITECTURE-PREFERENCES.md`, s, who))), 'a whole read of the docs passes');
        assert.ok(!heldRead(p.hook(bash('cat src/app.ts', s, who))), 'and marks it, so the code read after asks nothing');
        const viaShell = p.hook(bash('cat src/app.ts', fresh(), who), {}, path.join(HOOKS, 'shell-guards.js'));
        assert.match(viaShell.stdout, /rule number 14 /, `the shell guards carry the hold: ${viaShell.stdout}`);
    }
    finally { p.rm(); }
});

// The main session reviewing without an edit never met the edit hold: its first review skill waits for the code docs
// (the user's answer 'Hold its first review skill').
test('the main session\'s first review skill waits for the code docs, in parts; other skills and every seat pass', () =>
{
    const long = (i: number) => entry(`c${i}`, `Entry ${i}`, `- Rule: rule number ${i} ${'stays put. '.repeat(70)}\n- Scope: every language`);
    const big = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': codeDoc(...Array.from({ length: 14 }, (_, i) => long(i + 1))), 'ARCHITECTURE-PREFERENCES.md': ARCHITECTURE } });
    const small = project();
    try
    {
        const skill = (q: Project, name: string, s: string, extra?: Payload) => q.hook(pre('Skill', { skill: name }, s, extra));
        // the stack's own reviews (2026-10-22, the user's ruling 'use ours'), and the built-ins a user may still type
        for (const name of ['review-code', 'review-security', '/review-code', 'code-review', 'security-review', 'capture-quality', 'loop-quality', 'loop-code-quality', 'loop-architecture-quality', '/code-review']) // legacy
        {
            const s = sid();
            const r = skill(small, name, s);
            assert.ok(heldRead(r), `${name}: held`);
            assert.match(heldText(r), /^For this review, read the user's code preferences/, name);
            assert.match(heldText(r), /put behaviour on the type/);
            assert.match(heldText(r), /a handler validates/);
            assert.match(heldText(r), /Follow them in every finding of this review/);
            assert.ok(!heldRead(skill(small, name, s)), `${name}: the retry passes`);
            assert.ok(!heldRead(skill(small, 'loop-code-quality', s)), `${name}: and every later review skill`); // legacy
        }
        const s = sid();
        const texts = [];
        for (let r = skill(big, 'capture-quality', s); heldRead(r); r = skill(big, 'capture-quality', s)) { texts.push(heldText(r)); assert.ok(texts.length < 6, 'the holds end'); }
        const seen = texts.flatMap((t) => [...t.matchAll(/rule number (\d+) /g)].map((m) => Number(m[1])));
        assert.deepStrictEqual(seen.sort((a, b) => a - b), Array.from({ length: 14 }, (_, i) => i + 1), 'every entry once, in parts');
        assert.match(texts[0] ?? '', /your next read hands over the next part/);
        for (const name of ['javascript', 'superpowers:requesting-code-review', 'other:code-review', 'capture-preferences'])
            assert.ok(!heldRead(skill(small, name, sid())), `${name}: no review skill`);
        assert.ok(!heldRead(skill(small, 'code-review', sid(), { agent_id: 'v1', agent_type: 'alfred-code:aspnet-verifier' })), 'a seat\'s skill call: its start already handed them');
        const read = sid();
        small.hook(bash(`cat ${PREFS}/PERSONAL-CODE-PREFERENCES.md ${PREFS}/ARCHITECTURE-PREFERENCES.md ${PREFS}/PROJECT-CODE-PREFERENCES.md`, read));
        assert.ok(!heldRead(skill(small, 'code-review', read)), 'docs read whole already: nothing held');
        assert.ok(heldRead(skill(small, 'code-review', sid())), 'a fresh session is held again');
        assert.strictEqual(small.hook(pre('Skill', { skill: 'code-review' }, sid()), { ALFRED_CODE_HOOKS_OFF: 'preferences-session' }).stdout, '', 'the off-list stands it down');
    }
    finally { big.rm(); small.rm(); }
});

// capture-quality holds three captures (2026-10-29): the topic word picks the part, so only the code and architecture
// parts, and the chain, are review runs, and only the architecture part and the chain are architecture runs.
test('a quality run is read by its part: code and the chain review, architecture and the chain read the architecture doc, coverage neither', () =>
{
    const p = project();
    try
    {
        const marks = (s: string) => JSON.parse(fs.readFileSync(layoutLib.statePath(p.root, 'sessions', `preferences-${s}-main.json`), 'utf8'));
        const who = { agent_id: 'a1', agent_type: 'alfred-code:architecture-analyzer' };
        const archPush = (s: string) => String(out(p.hook({ hook_event_name: 'SubagentStart', session_id: s, ...who })).additionalContext || '');
        const every = ['architecture-quality', 'code-quality', 'test-coverage-quality'];
        for (const [args, review, arch, parts] of [['code', true, false, ['code-quality']], ['architecture', true, true, ['architecture-quality']], ['coverage', false, false, ['test-coverage-quality']], ['', true, true, every]] satisfies [string, boolean, boolean, string[]][])
        {
            const s = sid();
            assert.strictEqual(heldRead(p.hook(pre('Skill', { skill: 'capture-quality', args }, s))), review, `${args || 'chain'}: a review run`);
            assert.strictEqual(marks(s).run, 'capture-quality');
            assert.deepStrictEqual(marks(s).parts, parts, `${args || 'chain'}: its types`);
            assert.strictEqual(/The user's architecture preferences/.test(archPush(s)), arch, `${args || 'chain'}: an architecture run`);
        }
        const typedArgs = (args: string, s: string) => ({ hook_event_name: 'UserPromptExpansion', session_id: s, expansion_type: 'slash_command', command_name: 'capture-quality', command_args: args, prompt: `/capture-quality ${args}` });
        for (const [args, review, part] of [['code', true, 'code-quality'], [' coverage', false, 'test-coverage-quality']] satisfies [string, boolean, string][])
        {
            const s = sid();
            assert.strictEqual(/put behaviour on the type/.test(String(out(p.hook(typedArgs(args, s))).additionalContext || '')), review, `typed ${args}: the code docs`);
            assert.deepStrictEqual(marks(s).parts, [part], `typed ${args}: its types`);
        }
        // an older copy still installed under a merged name: read from the rename map, its one home
        const { renamed } = loadManifest(path.join(import.meta.dirname, '..'));
        const older = Object.keys(renamed.topics).find((k) => renamed.topics[k] === 'code-quality');
        assert.ok(older && heldRead(p.hook(pre('Skill', { skill: older }, sid()))), `an older copy (${older}) is still a review run`);
    }
    finally { p.rm(); }
});
