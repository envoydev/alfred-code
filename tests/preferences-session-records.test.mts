// preferences-session-records.test.mts - links, the record file and its fallbacks, one room for an edit and a commit, the
// seed's Locked block, other servers' writes, worktrees and parallel actors.
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { toolsLib } from '../stack/hooks/preferences-session-base.mts';
import { scopeOf } from '../stack/hooks/preferences-session-files.mts';
import { deadScopeRows } from '../stack/hooks/docs-session-finish.mts';
import { docsSessionState } from '../stack/hooks/docs-session-state.mts';
import { GIT, HOOKS, PERSONAL, PERSONAL_PREFS, PREFS, PROJECT, bash, denied, edit, hookAsync, out, pre, project, pushed, reason, sid, start2, type HookRun, type Payload, partsOf } from './preferences-session-fixture.mts';

isolateHookSuite({ ownTmp: true });
// Guard prompt classes (2026-12-03): the route blocks deny by default; this suite reads the ask mechanics, which guard level 'high' keeps (today's result).
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT; // the runner's own entrypoint never decides a case - the hold is made unattended too

// ---- audit 2026-10-21 (preferences.md PF rows, loading.md G rows): the edge cases, test-first ---------------------
const SEED = fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'capture-preferences', 'references', 'git-seed.md'), 'utf8').replace('__TODAY__', '2026-10-21');
const SECRET = 'hunter2-very-secret';
const all = (r: HookRun) => `${r.stdout}${r.stderr}`;
const commit = (root: string) =>
{
    for (const args of [['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'init']])
    {
        const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
        assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    }
};

test('PF-1: a preferences doc that is a link is never followed - no secret reaches a push, a code hold or a git hold', (t) =>
{
    const p = project({ docs: {} });
    try
    {
        p.write('.alfred/.sensitive-data', `DB_PASSWORD=${SECRET}\n## Leak\n- Rule: ${SECRET}\n`);
        const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-out-')), 'notes.md');
        fs.writeFileSync(outside, `## Outside\n- Rule: ${SECRET}\n`);
        fs.mkdirSync(path.join(p.root, PREFS), { recursive: true });
        const names = ['PERSONAL-PREFERENCES.md', 'PERSONAL-CODE-PREFERENCES.md', 'ARCHITECTURE-PREFERENCES.md', 'PROJECT-CODE-PREFERENCES.md', 'GIT-PREFERENCES.md'];
        try { names.forEach((n, i) => fs.symlinkSync(i % 2 ? outside : path.join(p.root, '.alfred', '.sensitive-data'), path.join(p.root, PREFS, n))); }
        catch { t.skip('no symlinks on this host'); return; }
        const s = sid();
        for (const r of [p.hook(start2(s, 'startup')), p.hook(edit('src/app.ts', s), {}, path.join(HOOKS, 'file-guards.js')), p.hook(bash('git add -A', s), {}, path.join(HOOKS, 'shell-guards.js'))])
            assert.doesNotMatch(all(r), new RegExp(SECRET), all(r));
        fs.rmSync(path.dirname(outside), { recursive: true, force: true });
    }
    finally { p.rm(); }
});

test('PF-2: a record that cannot be written falls back to the temp dir; with neither, the call passes with a one-line note', () =>
{
    const p = project();
    try
    {
        p.write('.alfred/state/sessions', 'a file where the folder goes');
        const s = sid();
        assert.ok(denied(p.hook(edit('src/app.ts', s))), 'the first edit is held');
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'the retry passes - no deny loop');
        const blocked = path.join(p.root, 'not-a-dir');
        fs.writeFileSync(blocked, 'x');
        const u = sid();
        const r = p.hook(edit('src/app.ts', u), { TMPDIR: path.join(blocked, 'tmp'), TMP: path.join(blocked, 'tmp'), TEMP: path.join(blocked, 'tmp') });
        assert.ok(!denied(r), 'nowhere to record: fail open');
        assert.match(String(out(r).additionalContext || ''), /PERSONAL-CODE-PREFERENCES\.md/, 'and the note names the docs to read');
    }
    finally { p.rm(); }
});

test('PF-3: one command that edits and commits shares ONE room - git first, the code docs in what is left, under 10,000', () =>
{
    const fill = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `## ${prefix}${i + 1} - Entry ${i + 1}\n<!-- id: ${prefix.toLowerCase()}${i + 1} -->\n- Rule: ${'keep the code plain and readable here '.repeat(4)}${i}\n`).join('\n');
    const personal = `# Personal code preferences\n\nUpdated: 2026-10-21\n\n${fill('C', 14)}`;
    const arch = `# Architecture preferences\n\nUpdated: 2026-10-21\n\n${fill('A', 14)}`;
    const git = `${SEED}\n${fill('G', 8).replace(/## G(\d+)/g, (m, d) => `## G${Number(d) + 8}`).replace(/id: g(\d+)/g, (m, d) => `id: g${Number(d) + 8}`)}`;
    const p = project({ docs: { 'PERSONAL-CODE-PREFERENCES.md': personal, 'ARCHITECTURE-PREFERENCES.md': arch, 'PROJECT-CODE-PREFERENCES.md': PROJECT, 'GIT-PREFERENCES.md': git } });
    try
    {
        const s = sid();
        const r = p.hook(bash('echo y > src/a.ts && git commit -am x', s), {}, path.join(HOOKS, 'shell-guards.js'));
        const text = all(r);
        assert.ok(r.stdout.length < 10000, `stdout ${r.stdout.length}`);
        assert.match(text, /Do NOT commit or push until the user explicitly says to/);
        assert.match(text, /PERSONAL-CODE-PREFERENCES\.md/);
        assert.ok(text.indexOf('Do NOT commit') < text.indexOf('PERSONAL-CODE-PREFERENCES'), 'the git doc first');
        for (let k = 0; k < 3 && denied(p.hook(edit('src/app.ts', s))); k += 1) { /* what did not fit comes at the next edit */ }
        assert.ok(!denied(p.hook(edit('src/app.ts', s))), 'and the holds end: no doc is handed over forever');
    }
    finally { p.rm(); }
});

test('PF-4: the Locked block is the seed\'s - an edited locked entry is handed over as the house line, an unknown key is a plain entry', () =>
{
    const edited = SEED.replace(/- Rule: Do NOT commit or push until[^\n]*/, '- Rule: commit when the task is done.')
        .replace(/## G3 - Never lose work[\s\S]*?(?=## G4)/, '')
        + '\n## G9 - My own lock\n<!-- id: g9 -->\n<!-- locked: mine -->\n- Rule: mine-rule-text.\n';
    const p = project({ docs: { 'GIT-PREFERENCES.md': edited } });
    try
    {
        const text = reason(p.hook(bash('git commit -m x', sid())));
        const lockedAt = text.indexOf('Locked');
        const othersAt = text.indexOf('The other entries');
        assert.ok(lockedAt >= 0 && othersAt > lockedAt, text);
        const locked = text.slice(lockedAt, othersAt);
        assert.match(locked, /Do NOT commit or push until the user explicitly says to/, 'the seed\'s consent line, not the edit');
        assert.doesNotMatch(locked, /commit when the task is done/);
        assert.match(locked, /force-with-lease/, 'a locked entry removed from the doc is still handed over');
        assert.doesNotMatch(locked, /mine-rule-text/, 'an unknown locked key is no house line');
        assert.match(text.slice(othersAt), /mine-rule-text/);
        assert.match(text, /G1[^\n]*(differs|edited)[^\n]*house line/i, 'the edit is named');
    }
    finally { p.rm(); }
});

test('PF-4: with no seed beside the hook (a copy route without the skill), only the house keys are locked', () =>
{
    const p = project({ docs: { 'GIT-PREFERENCES.md': `${GIT}\n## G9 - Mine\n<!-- id: g9 -->\n<!-- locked: mine -->\n- Rule: mine-rule-text.\n` } });
    try
    {
        const dir = path.join(p.root, '.claude', 'hooks');
        fs.mkdirSync(dir, { recursive: true });
        for (const f of ['preferences-session.js', 'preferences-session-command.mts', ...partsOf('preferences-session'), 'layout.mts', 'workspace-file.mts', ...fs.readdirSync(HOOKS).filter((name) => /^(layout|workspace-file)-.+\.mts$/.test(name)), 'shell-writes.mts', ...partsOf('shell-writes'), ...fs.readdirSync(HOOKS).filter((name) => name.startsWith('hook-prelude') || name === 'quality-args.mts' || name === 'permission-park-constants.mts' || name.startsWith('hook-lock'))]) fs.copyFileSync(path.join(HOOKS, f), path.join(dir, f));
        const text = reason(p.hook(bash('git commit -m x', sid()), {}, path.join(dir, 'preferences-session.js')));
        const othersAt = text.indexOf('The other entries');
        assert.ok(othersAt > text.indexOf('Do NOT commit or push'), text);
        assert.ok(text.indexOf('mine-rule-text') > othersAt, 'an unknown key is a plain entry');
    }
    finally { p.rm(); }
});

test('PF-5: a capture\'s writes under the docs root pass; a plan still waits and so does code', () =>
{
    const p = project();
    try
    {
        for (const f of ['.alfred/docs/architecture/ARCHITECTURE.md', '.alfred/docs/awareness/project.md', '.alfred/docs/quality/report.md', '.alfred/docs/ORIENTATION.md', '.alfred/.sensitive-data'])
            assert.ok(!denied(p.hook(pre('Write', { file_path: f, content: 'x' }, sid()))), f);
        assert.ok(denied(p.hook(pre('Write', { file_path: '.alfred/docs/work/plans/p.md', content: 'x' }, sid()))));
        assert.ok(denied(p.hook(pre('Write', { file_path: '.alfred/docs/work/plans/csv/csv.md', content: 'x' }, sid()))), 'PF1: a plan folder\'s Markdown, as the flat plan');
        assert.ok(denied(p.hook(pre('Write', { file_path: '.alfred/docs/plans/old.md', content: 'x' }, sid()))), 'the pre-2.8.0 plans folder too');
        assert.ok(denied(p.hook(pre('Write', { file_path: 'src/a.ts', content: 'x' }, sid()))));
    }
    finally { p.rm(); }
});

test('PF-6: the navigation server\'s rename and safe delete are edits', () =>
{
    const p = project();
    try
    {
        for (const tool of ['mcp__plugin_alfred-navigation_alfred-navigation__rename_symbol', 'mcp__alfred-navigation__safe_delete_symbol']) // mcp-fixture: the copy route spells it bare
        {
            const r = p.hook(pre(tool, { name_path: 'x', relative_path: 'src/app.ts', new_name: 'y' }, sid()));
            assert.ok(denied(r), tool);
            assert.match(reason(r), /Single quotes/, `${tool}: the target picks its section`);
        }
    }
    finally { p.rm(); }
});

// hooks audit 2026-11-29 B2-X1: the hook is wired on every MCP call, but a filesystem server's write reached src/ unheld.
test('B2-X1: a filesystem server\'s write_file, edit_file and move_file take the first-edit hold', () =>
{
    const p = project();
    try
    {
        const writes: [string, Payload][] = [
            ['mcp__filesystem__write_file', { path: 'src/app.ts', content: 'x' }],
            ['mcp__filesystem__edit_file', { path: 'src/app.ts', edits: [{ oldText: 'a', newText: 'b' }] }],
            ['mcp__fs__move_file', { source: 'src/app.ts', destination: 'src/main.ts' }],
        ];
        for (const [tool, input] of writes)
        {
            const r = p.hook(pre(tool, input, sid()));
            assert.ok(denied(r), tool);
            assert.match(reason(r), /Single quotes/, `${tool}: the target picks its section`);
        }
        assert.ok(!denied(p.hook(pre('mcp__filesystem__edit_file', { path: 'src/app.ts', edits: [], dryRun: true }, sid()))), 'a dry run writes nothing');
        assert.ok(!denied(p.hook(pre('mcp__filesystem__read_text_file', { path: 'src/app.ts' }, sid()))), 'a read is no edit');
    }
    finally { p.rm(); }
});

// batch 74 (audit 2026-12-04): append_file writes its `path`; copy_file writes its `destination` and only reads its source.
test('batch 74: append_file takes the first-edit hold on its path, copy_file on its destination only', () =>
{
    const p = project();
    try
    {
        const appended = p.hook(pre('mcp__filesystem__append_file', { path: 'src/app.ts', content: 'x' }, sid())); // mcp-fixture
        assert.ok(denied(appended), 'append_file is held');
        assert.match(reason(appended), /src\/app\.ts/, 'the hold names the appended path');
        const copied = p.hook(pre('mcp__filesystem__copy_file', { source: 'src/app.ts', destination: 'src/copy.ts' }, sid())); // mcp-fixture
        assert.ok(denied(copied), 'copy_file is held');
        assert.match(reason(copied), /src\/copy\.ts/, 'the hold names the destination');
        assert.doesNotMatch(reason(copied), /src\/app\.ts/, 'a copy reads its source: holding it would be a false edit hold');
        assert.ok(!denied(p.hook(pre('mcp__filesystem__copy_file', { source: 'src/app.ts' }, sid()))), 'a copy with no destination writes nothing'); // mcp-fixture
        assert.ok(!denied(p.hook(pre('mcp__filesystem__append_file', { content: 'x' }, sid()))), 'an append with no path writes nothing'); // mcp-fixture
    }
    finally { p.rm(); }
});

test('PF-7 / G1: a seat in .claude/worktrees is held like the project, and a linked worktree reads the main checkout\'s docs', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'PROJECT-CODE-PREFERENCES.md': PROJECT } });
    const wt = `${p.root}-wt`;
    try
    {
        commit(p.root);
        const inner = path.join(p.root, '.claude', 'worktrees', 'agent-1');
        spawnSync('git', ['worktree', 'add', '-q', inner], { cwd: p.root });
        const s = sid();
        const seat = p.hook({ ...edit(path.join(inner, 'src', 'app.ts'), s, { agent_id: 'agent-1' }), cwd: inner });
        assert.ok(denied(seat), 'a seat\'s worktree edit is a project edit');
        assert.match(reason(seat), /Single quotes/, 'its target maps back to src/app.ts');
        assert.ok(denied(p.hook({ ...bash('echo y > src/b.ts', s, { agent_id: 'agent-2' }), cwd: inner })), 'a shell write from the worktree too');
        assert.ok(!denied(p.hook({ ...edit(path.join(inner, '.claude', 'settings.json'), s, { agent_id: 'agent-3' }), cwd: inner })), 'the worktree\'s own .claude stays exempt');
        spawnSync('git', ['worktree', 'add', '-q', wt], { cwd: p.root });
        const env = { CLAUDE_PROJECT_DIR: wt };
        assert.match(pushed(p.hook({ ...start2(sid(), 'startup'), cwd: wt }, env)), /lead with the verdict/, 'the push finds the main checkout\'s docs');
        assert.ok(denied(p.hook({ ...edit('src/app.ts', sid()), cwd: wt }, env)), 'and so does the hold');
    }
    finally { spawnSync('git', ['worktree', 'prune'], { cwd: p.root }); fs.rmSync(wt, { recursive: true, force: true }); p.rm(); }
});

test('Q-1: a sibling worktree holding only the tracked git doc reads the personal docs git keeps out from the main checkout', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'GIT-PREFERENCES.md': GIT } });
    const wt = `${p.root}-wt`;
    try
    {
        p.write('.gitignore', '/.alfred/*\n!/.alfred/docs/\n/.alfred/docs/preferences/PERSONAL-PREFERENCES.md\n/.alfred/docs/preferences/PERSONAL-CODE-PREFERENCES.md\n');
        commit(p.root);
        spawnSync('git', ['worktree', 'add', '-q', wt], { cwd: p.root });
        assert.ok(fs.existsSync(path.join(wt, PREFS, 'GIT-PREFERENCES.md')) && !fs.existsSync(path.join(wt, PREFS, 'PERSONAL-PREFERENCES.md')), 'the fixture: git carries the git doc alone');
        const env = { CLAUDE_PROJECT_DIR: wt };
        assert.match(pushed(p.hook({ ...start2(sid(), 'startup'), cwd: wt }, env)), /lead with the verdict/, 'the push falls back to the main checkout\'s personal doc');
        const held = p.hook({ ...edit('src/app.ts', sid()), cwd: wt }, env);
        assert.ok(denied(held), held.stdout);
        assert.match(reason(held), /put behaviour on the type that owns the data/, 'the personal code doc from the main checkout');
        p.write(path.join('..', path.basename(wt), PREFS, 'PERSONAL-PREFERENCES.md'), PERSONAL_PREFS.replace('lead with the verdict', 'answer in one line'));
        assert.match(pushed(p.hook({ ...start2(sid(), 'startup'), cwd: wt }, env)), /answer in one line/, 'the worktree\'s own copy wins');
    }
    finally { spawnSync('git', ['worktree', 'prune'], { cwd: p.root }); fs.rmSync(wt, { recursive: true, force: true }); p.rm(); }
});

test('PF-9: parallel actors each keep their own record - every one is held exactly once', async () =>
{
    const p = project();
    try
    {
        const s = sid();
        const actors = Array.from({ length: 8 }, (_, i) => `agent-${i}`);
        const first = await Promise.all(actors.map((a) => hookAsync(p, edit('src/app.ts', s, { agent_id: a }))));
        first.forEach((r, i) => assert.ok(denied(r), `${actors[i]} first`));
        for (const a of actors) assert.ok(!denied(p.hook(edit('src/app.ts', s, { agent_id: a }))), `${a} is not held twice`);
    }
    finally { p.rm(); }
});

test('PF-10: a session started in a subfolder finds the project\'s docs', () =>
{
    const p = project({ docs: { 'PERSONAL-PREFERENCES.md': PERSONAL_PREFS, 'PERSONAL-CODE-PREFERENCES.md': PERSONAL, 'PROJECT-CODE-PREFERENCES.md': PROJECT } });
    try
    {
        const sub = path.join(p.root, 'src');
        const env = { CLAUDE_PROJECT_DIR: sub };
        assert.match(pushed(p.hook({ ...start2(sid(), 'startup'), cwd: sub }, env)), /lead with the verdict/);
        const r = p.hook({ ...edit('app.ts', sid()), cwd: sub }, env);
        assert.ok(denied(r));
        assert.match(reason(r), /Single quotes/, 'the target is src/app.ts of the project');
        assert.ok(!fs.existsSync(path.join(sub, '.alfred')), 'nothing is written under the subfolder');
    }
    finally { p.rm(); }
});

// S85-2 (audit 2026-12-04): three of the four product sites load a capture-preferences module inside try/catch, so a target that
// does not load turns into a silent null. This test reads the loaded result, so a wrong target is red here and nowhere else.
test('S85-2: the hook-side readers load their capture-preferences modules', () =>
{
    const lib = toolsLib();
    assert.ok(lib, 'the tools module loads');
    for (const name of ['toolsLine', 'suggestOnce', 'markSuggested', 'pluginAgentFile', 'wantsSuggest', 'memoryMode', 'jobOrder', 'memoryStartLine'] as const)
        assert.strictEqual(typeof lib[name], 'function', `toolsLib().${name} is a function the hook calls`);
    const parts = scopeOf('src/**');
    assert.strictEqual(parts.length, 1, 'a null reader returns no matcher');
    assert.ok(parts[0]?.('src/a.ts'), 'the matcher reads the glob');
    deadScopeRows.load();
    const reader = docsSessionState.prefsReader;
    assert.ok(reader, 'the docs gate loads its reader');
    assert.strictEqual(typeof reader.deadScopes, 'function');
    assert.strictEqual(typeof reader.scopeOf, 'function');
});
