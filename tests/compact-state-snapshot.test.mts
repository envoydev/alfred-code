// compact-state suite, part 'snapshot' - the setup the parts share is in compact-state-fixture.mts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { planFolder } from './plan-folder-fixture.mts';
import { WINDOW_ACCOUNT, project, userRow, usageRow, startText, reply, point, type Row, type HookResult, type Project } from './compact-state-fixture.mts';

const toolUse = (name: string, input: Row) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name, input }] } });
test('compact-state: PreCompact writes the live plan, the flow stamps with ages and the files this session wrote', () =>
{
    const p = project();
    p.stamp('APPROVAL', 30);
    p.stamp('COMMIT-GATE', 2);
    // what the pre-2.8.0 flow/ held beside the receipts: the monitor's state is no stamp - its 2.1.5 turn log and context
    // marker neither - nor is the turn check's old edit list, or its Stop marker
    for (const f of ['monitor-sess.json', 'monitor-sess.jsonl', 'monitor-sess.context', 'turn-edits-sess', 'turn-check-sess']) p.stamp(f, 1, p.flow);
    p.wrote('main.session', ['scripts/a.js', 'stack/hooks/b.js']);
    p.wrote('agent-x', ['stack/hooks/b.js', 'docs/c.md']);
    const tp = p.transcript([
        toolUse('Read', { file_path: '/r/docs/superpowers/plans/2026-01-01-old.md' }),
        toolUse('Edit', { file_path: '/r/.alfred/docs/superpowers/plans/2026-09-20-live.md', old_string: 'a', new_string: 'b' }),
        toolUse('Bash', { command: 'git status' }),
    ]);
    const r = p.run({ hook_event_name: 'PreCompact', trigger: 'auto', custom_instructions: null, transcript_path: tp });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, '', 'PreCompact printed something');
    const text = fs.readFileSync(p.state, 'utf8');
    assert.match(text, new RegExp(`^session: ${p.sid}$`, 'm'));
    assert.match(text, /^trigger: auto$/m);
    assert.match(text, /^live plan: \/r\/\.alfred\/docs\/superpowers\/plans\/2026-09-20-live\.md$/m);
    assert.match(text, /^ {2}APPROVAL - 30 min old$/m);
    assert.match(text, /^ {2}COMMIT-GATE - 2 min old$/m);
    assert.doesNotMatch(text, /monitor-sess/);
    assert.doesNotMatch(text, /turn-edits-/);
    assert.match(text, /^files written this session \(3\):$/m);
    for (const f of ['scripts/a.js', 'stack/hooks/b.js', 'docs/c.md']) assert.match(text, new RegExp(`^ {2}${f.replace(/\./g, '\\.')}$`, 'm'));
});
test('compact-state: with no plan in the transcript the newest plan under the docs root is taken, else none', () =>
{
    const p = project();
    const plans = path.join(p.root, '.alfred', 'docs', 'plans');
    fs.mkdirSync(plans, { recursive: true });
    fs.writeFileSync(path.join(plans, 'a.md'), 'a');
    fs.writeFileSync(path.join(plans, 'b.md'), 'b');
    const old = new Date(Date.now() - 3600000);
    fs.utimesSync(path.join(plans, 'a.md'), old, old);
    p.run({ hook_event_name: 'PreCompact', trigger: 'manual', transcript_path: p.transcript([toolUse('Bash', { command: 'ls' })]) });
    assert.match(fs.readFileSync(p.state, 'utf8'), /^live plan: \.alfred\/docs\/plans\/b\.md \(newest under the docs root\)$/m);

    // An install whose update has not moved the plans yet still reads them from the former superpowers/plans/.
    const former = project();
    const legacy = path.join(former.root, '.alfred', 'docs', 'superpowers', 'plans');
    fs.mkdirSync(legacy, { recursive: true });
    fs.writeFileSync(path.join(legacy, 'c.md'), 'c');
    former.run({ hook_event_name: 'PreCompact', trigger: 'manual', transcript_path: former.transcript([toolUse('Bash', { command: 'ls' })]) });
    assert.match(fs.readFileSync(former.state, 'utf8'), /^live plan: \.alfred\/docs\/superpowers\/plans\/c\.md \(newest under the docs root\)$/m);

    // 2.8.0: plans live under work/plans/, read before the legacy plans/ an update has not moved yet.
    const work = project();
    for (const [sub, f] of ([[['work', 'plans'], 'd.md'], [['plans'], 'e.md']] as [string[], string][])) {
        fs.mkdirSync(path.join(work.root, '.alfred', 'docs', ...sub), { recursive: true });
        fs.writeFileSync(path.join(work.root, '.alfred', 'docs', ...sub, f), f);
    }
    work.run({ hook_event_name: 'PreCompact', trigger: 'manual', transcript_path: work.transcript([toolUse('Bash', { command: 'ls' })]) });
    assert.match(fs.readFileSync(work.state, 'utf8'), /^live plan: \.alfred\/docs\/work\/plans\/d\.md \(newest under the docs root\)$/m);

    // PF1: a plan call names the live plan by its folder; with none in the transcript a folder plan newer than every flat
    // file is the newest, an older one leaves the flat pick
    const call = project();
    planFolder(call.root, 'csv');
    call.run({ hook_event_name: 'PreCompact', trigger: 'manual', transcript_path: call.transcript([toolUse('Bash', { command: 'node .claude/hooks/plan-status.js start --plan csv --task 1' })]) });
    assert.match(fs.readFileSync(call.state, 'utf8'), /^live plan: \.alfred\/docs\/work\/plans\/csv\/$/m);
    const newer = project();
    const flat = path.join(newer.root, '.alfred', 'docs', 'work', 'plans', 'old.md');
    fs.mkdirSync(path.dirname(flat), { recursive: true });
    fs.writeFileSync(flat, 'old');
    const hour = new Date(Date.now() - 3600000);
    fs.utimesSync(flat, hour, hour);
    planFolder(newer.root, 'csv');
    newer.run({ hook_event_name: 'PreCompact', trigger: 'manual', transcript_path: newer.transcript([toolUse('Bash', { command: 'ls' })]) });
    assert.match(fs.readFileSync(newer.state, 'utf8'), /^live plan: \.alfred\/docs\/work\/plans\/csv\/ \(newest under the docs root\)$/m);
    const older = project();
    const folder = planFolder(older.root, 'csv');
    for (const f of [folder.md, path.join(folder.dir, 'status.json')]) fs.utimesSync(f, hour, hour);
    fs.writeFileSync(path.join(older.root, '.alfred', 'docs', 'work', 'plans', 'new.md'), 'new');
    older.run({ hook_event_name: 'PreCompact', trigger: 'manual', transcript_path: older.transcript([toolUse('Bash', { command: 'ls' })]) });
    assert.match(fs.readFileSync(older.state, 'utf8'), /^live plan: \.alfred\/docs\/work\/plans\/new\.md \(newest under the docs root\)$/m);

    const none = project();
    none.run({ hook_event_name: 'PreCompact', trigger: 'manual' });
    const text = fs.readFileSync(none.state, 'utf8');
    assert.match(text, /^live plan: none found$/m);
    assert.match(text, /^flow stamps: none$/m);
    assert.match(text, /^files written this session \(0\)/m);
});
test('compact-state: the file list is capped at 50 with the rest counted', () =>
{
    const p = project();
    p.wrote('main.session', Array.from({ length: 51 }, (_, i) => `f${i}.js`));
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto' });
    const text = fs.readFileSync(p.state, 'utf8');
    assert.match(text, /^files written this session \(51\):$/m);
    assert.match(text, /^ {2}\.\.\. and 1 more$/m);
    assert.doesNotMatch(text, /^ {2}f50\.js$/m);
});
test('compact-state: garbage stdin, a garbage transcript and a garbage attribution file never block', () =>
{
    const p = project();
    assert.strictEqual(p.run('{nope').status, 0);
    fs.writeFileSync(path.join(p.root, 'bad.jsonl'), '{not json\n[1, 2\n');
    fs.mkdirSync(p.flow, { recursive: true });
    p.wrote('main.session', ['ok.js']);
    fs.writeFileSync(path.join(p.tmpdir, `docs-session-${p.sid}--broken.json`), '{nope');
    const r = p.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: path.join(p.root, 'bad.jsonl') });
    assert.strictEqual(r.status, 0);
    const text = fs.readFileSync(p.state, 'utf8');
    assert.match(text, /^live plan: none found$/m);
    assert.match(text, /^files written this session \(1\):\n {2}ok\.js$/m, 'the readable actor was lost with the broken one');
});
test('compact-state: the compact injection points at the snapshot of THIS session only', () =>
{
    const p = project();
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto' });
    const ctx = (r: HookResult) => JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
    const mine = ctx(p.run({ hook_event_name: 'SessionStart', source: 'compact' }));
    assert.match(mine, /AUTO-COMPACTED/, 'the fresh-session ask is gone');
    assert.match(mine, /\.alfred\/state\/sessions\/COMPACT-STATE/);
    const other = ctx(p.run({ hook_event_name: 'SessionStart', source: 'compact', session_id: 'someone-else' }));
    assert.doesNotMatch(other, /COMPACT-STATE/, 'another session was pointed at this snapshot');
});
test('compact-state: with every fresh-session offer off, the compact start still points at the snapshot - and says nothing else', () =>
{
    const p = project();
    const off = { ALFRED_CODE_CONTEXT_WINDOW_FOR_200K: '0', ALFRED_CODE_CONTEXT_WINDOW_FOR_1M: '0', ALFRED_CODE_CONTEXT_WINDOW_FOR_300K: '0', ALFRED_CODE_CONTEXT_WINDOW_DEFAULT: '0' };
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto' }, off);
    const r = p.run({ hook_event_name: 'SessionStart', source: 'compact' }, off);
    const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
    assert.match(text, /COMPACT-STATE/);
    assert.doesNotMatch(text, /AUTO-COMPACTED/);
    // and with no snapshot, nothing at all, as before
    const q = project();
    assert.strictEqual(q.run({ hook_event_name: 'SessionStart', source: 'compact' }, off).stdout, '');
});
test('compact-state: ALFRED_CODE_HOOKS_OFF naming the hook writes nothing', () =>
{
    const p = project();
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto' }, { ALFRED_CODE_HOOKS_OFF: 'guard-fresh-session-start' });
    assert.ok(!fs.existsSync(p.state));
});
test('compact-state: a slash flow is named with its body path, and the compact start says to read it again (5e550102)', () =>
{
    const p = project();
    const skill = path.join(p.root, '.claude', 'skills', 'task-solve');
    fs.mkdirSync(skill, { recursive: true });
    fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: task-solve\n---\nbody\n');
    const tp = p.transcript([userRow('<command-name>/task-solve</command-name>'), usageRow('a1', { cache_read_input_tokens: 900 })]);
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: tp });
    const text = fs.readFileSync(p.state, 'utf8');
    assert.match(text, /^active flow: \/task-solve \(slash command - its body is not re-attached after a compaction\)$/m);
    assert.match(text, /^flow body: .*\/\.claude\/skills\/task-solve\/SKILL\.md$/m);
    const start = startText(p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp }));
    assert.match(start, /\/task-solve, typed as a slash command, so its body was NOT carried through the compaction - Read .*SKILL\.md again/);
    // a Skill-tool run's body IS re-attached by the harness - named, never re-read
    const q = project();
    const tq = q.transcript([userRow('go'), toolUse('Skill', { skill: 'task-solve' })]);
    q.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: tq });
    assert.match(fs.readFileSync(q.state, 'utf8'), /^active flow: \/task-solve \(Skill call/m);
    assert.doesNotMatch(startText(q.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tq })), /typed as a slash command/);
    // a marker quoted in a tool result is no run
    const r = project();
    const tr = r.transcript([{ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: '<command-name>/task-solve</command-name>' }] } }]);
    r.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: tr });
    assert.match(fs.readFileSync(r.state, 'utf8'), /^active flow: none found$/m);
});
// Card item 5 (A5, a field session): /alfred-code:validate had closed and two other tasks ran before the compaction, yet the state
// named it open and the compact start told the session to re-read validate.md. The one flow-end rule closes it.
test('compact-state: a slash flow closed before the compaction is not named open; one answered mid-run still is (A5)', () =>
{
    const p = project();
    const tp = p.transcript([userRow('<command-name>/task-solve</command-name>'), usageRow('a1', { cache_read_input_tokens: 900 }, 'Result: done. Progress: 2 of 2. Leftovers: none.'),
        userRow('explain the band'), usageRow('a2', { cache_read_input_tokens: 950 }, 'The band lists the rules a session loaded.')]);
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: tp });
    assert.match(fs.readFileSync(p.state, 'utf8'), /^active flow: none found$/m);
    assert.doesNotMatch(startText(p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp })), /typed as a slash command/);
    const q = project();
    const tq = q.transcript([userRow('<command-name>/task-solve</command-name>'), usageRow('b1', { cache_read_input_tokens: 900 }, 'Approve the plan?'), userRow('yes')]);
    q.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: tq });
    assert.match(fs.readFileSync(q.state, 'utf8'), /^active flow: \/task-solve \(slash command/m, 'a reply to the run\'s question stays inside it');
});
test('compact-state: a Windows plan path - backslashes, as Claude Code writes file_path there - is the live plan (gate, Windows leg)', () =>
{
    const p = project();
    const tp = p.transcript([toolUse('Edit', { file_path: 'C:\\r\\.alfred\\docs\\plans\\2026-10-11-live.md', old_string: 'a', new_string: 'b' })]);
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: tp });
    assert.match(fs.readFileSync(p.state, 'utf8'), /^live plan: C:\\r\\\.alfred\\docs\\plans\\2026-10-11-live\.md$/m);
});
// Audit 2026-12-25 B11-7: the path was cut at its last space or quote, so a resume was sent to a file that is not there.
test('compact-state: a plan path with a space or an apostrophe is named whole', () =>
{
    const live = (name: string, input: Row) =>
    {
        const p = project();
        p.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: p.transcript([toolUse(name, input)]) });
        return /^live plan: (.*)$/m.exec(fs.readFileSync(p.state, 'utf8'))?.[1];
    };
    for (const file of ['/r/My Project/.alfred/docs/plans/csv export.md', '/r/o\'neil/plans/csv.md', 'C:\\r\\My Project\\plans\\csv.md']) assert.strictEqual(live('Edit', { file_path: file }), file);
    assert.strictEqual(live('Bash', { command: 'cat "/r/My Project/plans/csv.md" | head' }), '/r/My Project/plans/csv.md');
    assert.strictEqual(live('Bash', { command: 'cat docs/plans/a.md && cat docs/plans/b.md' }), 'docs/plans/b.md');
    assert.strictEqual(live('Bash', { command: 'git commit -m "add docs/plans/a.md"' }), 'docs/plans/a.md');
});
test('compact-state: compact-points.json is read from state/sessions/, else from the legacy flow/ (2.8.0)', async () =>
{
    const p = project();
    const fresh = await import('../stack/hooks/fresh-session.mts');
    const tp = p.transcript([usageRow('f', { cache_creation_input_tokens: 90000 }), usageRow('a', { cache_read_input_tokens: 100000 })]);
    const point = (dir: string, tokens: number) =>
    {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'compact-points.json'), JSON.stringify([{ at: new Date().toISOString(), model: 'claude-opus-5-5', tokens }]));
    };
    const saved = { ...process.env };
    try
    {
        process.env.CLAUDE_PROJECT_DIR = p.root;
        process.env.CLAUDE_CONFIG_DIR = WINDOW_ACCOUNT;
        for (const k of ['ALFRED_CODE_CONTEXT_WINDOW_FOR_1M', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW', 'CLAUDE_CODE_AUTOCOMPACT_WINDOW']) delete process.env[k];
        point(p.flow, 300000);
        fresh.use({ transcript_path: tp, cwd: p.root });
        assert.strictEqual(fresh.ctxThreshold(), 270000, 'only the legacy record: read, 90% of its point');
        point(p.sessions, 200000);
        fresh.use({ transcript_path: tp, cwd: p.root });
        assert.strictEqual(fresh.ctxThreshold(), 180000, 'the new one wins');
    }
    finally { process.env = saved; }
});
test('compact-state: the snapshot lands in state/sessions/ and lists the stamps of state/approvals/ and the legacy flow/ (2.8.0)', () =>
{
    const p = project();
    p.stamp('APPROVAL', 5);
    p.stamp('COMMIT-GATE', 7, p.flow);
    fs.writeFileSync(path.join(p.flow, 'untracked-at-start-abc1234'), 'x\n');
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: p.transcript([]) });
    const text = fs.readFileSync(p.state, 'utf8');
    assert.match(text, /^flow stamps:\n  APPROVAL - 5 min old\n  COMMIT-GATE - 7 min old$/m, 'a receipt in either home, nothing else');
    assert.ok(!fs.existsSync(path.join(p.flow, 'COMPACT-STATE')), 'nothing written to the legacy flow/');
    const start = p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: p.transcript([]) });
    assert.match(start.stdout, /saved what this session had open at \.alfred\/state\/sessions\/COMPACT-STATE/);
});
test('compact-state: a plan\'s stamp is listed as <plan id>/APPROVAL, an empty plan folder not at all (per-plan approvals)', () =>
{
    const p = project();
    p.stamp('APPROVAL', 4, path.join(p.approvals, 'cart'));
    fs.mkdirSync(path.join(p.approvals, 'empty'), { recursive: true });
    p.stamp('COMMIT-GATE', 6);
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: p.transcript([]) });
    const text = fs.readFileSync(p.state, 'utf8');
    assert.match(text, /^flow stamps:\n  cart\/APPROVAL - 4 min old\n  COMMIT-GATE - 6 min old$/m);
});
// ---- loading audit 2026-10-21: G2 nested flows, G9 Skill-route bodies, G10 one snapshot per session, G3 a seat's own
// compaction, PF-23 the personal doc's answer language ----------------------------------------------------------------
const skillFile = (p: Project, name: string, chars: number = 100) =>
{
    const dir = path.join(p.root, '.claude', 'skills', name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\n---\n${'x'.repeat(chars)}\n`);
};
test('G2: a slash flow that calls another flow through the Skill tool keeps both, and the compact start re-reads the slash one', () =>
{
    const p = project();
    skillFile(p, 'task-solve');
    skillFile(p, 'task-implement');
    const tp = p.transcript([userRow('<command-name>/task-solve</command-name>'), toolUse('Skill', { skill: 'task-implement' }), usageRow('a1', { cache_read_input_tokens: 900 })]);
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: tp });
    const state = fs.readFileSync(p.state, 'utf8');
    assert.match(state, /^open flows:$/m);
    assert.match(state, /^ {2}\/task-solve - slash command - body .*task-solve\/SKILL\.md - re-read$/m);
    assert.match(state, /^ {2}\/task-implement - Skill call - body .*task-implement\/SKILL\.md \(\d+ chars, 0 Skill calls after it\)$/m, 'a short newest Skill run is not marked re-read');
    const start = startText(p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp }));
    assert.match(start, /\/task-solve, typed as a slash command, so its body was NOT carried through the compaction - Read .*task-solve\/SKILL\.md again/);
    assert.doesNotMatch(start, /Read .*task-implement\/SKILL\.md/, 'a short newest Skill body comes back whole');
});
test('G9: a Skill-route body past the 5,000-token re-attach, or one pushed out by later Skill calls, is re-read', () =>
{
    const p = project();
    skillFile(p, 'task-implement', 19000);
    const tp = p.transcript([userRow('go'), toolUse('Skill', { skill: 'task-implement' })]);
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: tp });
    assert.match(startText(p.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tp })), /\/task-implement, a Skill call whose body .*Read .*task-implement\/SKILL\.md again/);
    const q = project();
    skillFile(q, 'task-implement');
    const later = Array.from({ length: 5 }, (_, i) => toolUse('Skill', { skill: `habits-${i}` }));
    const tq = q.transcript([userRow('go'), toolUse('Skill', { skill: 'task-implement' }), ...later]);
    q.run({ hook_event_name: 'PreCompact', trigger: 'auto', transcript_path: tq });
    assert.match(startText(q.run({ hook_event_name: 'SessionStart', source: 'compact', transcript_path: tq })), /Read .*task-implement\/SKILL\.md again/);
});
test('G10: each session keeps its own snapshot - another session\'s PreCompact never takes this one\'s pointer', () =>
{
    const p = project();
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto' });
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto', session_id: 'parallel-session' });
    assert.match(startText(p.run({ hook_event_name: 'SessionStart', source: 'compact' })), /COMPACT-STATE/);
    assert.match(startText(p.run({ hook_event_name: 'SessionStart', source: 'compact', session_id: 'parallel-session' })), /COMPACT-STATE-parallel-session/);
});
test('G3: a seat\'s own compaction start says nothing, arms no hold and records no model', () =>
{
    const p = project();
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto' });
    const r = p.run({ hook_event_name: 'SessionStart', source: 'compact', agent_id: 'agent-3', agent_type: 'alfred-code:web-angular-implementer', model: 'claude-haiku-5-5' });
    assert.strictEqual(r.stdout, '', r.stdout);
    assert.deepStrictEqual(fs.readdirSync(p.tmpdir).filter((f) => f.startsWith('guard-fresh-compact-')), []);
});
test('PF-23: after a compaction the answer language follows the personal preferences doc too', () =>
{
    const p = project();
    p.run({ hook_event_name: 'PreCompact', trigger: 'auto' });
    assert.match(startText(p.run({ hook_event_name: 'SessionStart', source: 'compact' })), /unless a loaded skill or the personal preferences doc \(PERSONAL-PREFERENCES\.md\) sets the answer language/);
});
