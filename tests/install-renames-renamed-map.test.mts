// install-renames suite, part 'renamed-map' - the setup the parts share is in install-renames-fixture.mts.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { loadManifest } from '../scripts/install/manifest.mts';
import * as selection from '../scripts/install/selection.mts';
import { ROOT, RENAMED, skill, V21 } from './install-renames-fixture.mts';

// ---------- the table ----------

test('the renamed map: every old name is retired, every new name ships, and no name is both', () =>
{
    const m = loadManifest(ROOT);
    const skills = new Set(m.catalogs.skills.map((e) => e.split('|').pop()));
    const agents = new Set(m.agents.map((f) => f.replace(/\.md$/, '')));
    // 80: the three quality loops became loop-quality, one row each.
    assert.strictEqual(Object.keys(RENAMED.skills).length, 80,'the 23 project-* skills, the three 2.1.0 renames, the 2.1.6 AGENTS.md one, the 2.1.7 usage-report one, the 36 alfred- prefixes 2.2.0 dropped (one of them the skill-writing habit, which left the stack on 2026-10-22), the two awareness captures (2026-10-13), the code-quality loop, the three awareness captures capture-awareness merged (2026-10-16) the project code-style capture (2026-10-21) and the code explainer that explains any topic now (2026-10-22), less the two into capture-first-look, which left the stack (2026-10-25), the two mode skills task-auto and habits-output-scorer became (2026-10-27), and the three quality captures capture-quality merged plus the coverage loop, now loop-test-coverage-quality (2026-10-29), and the code-style and architecture captures capture-awareness merged (2026-10-29), and 3.11.0\'s scoring rename');
    assert.strictEqual(Object.keys(RENAMED.agents).length, 5, 'the two failure diagnosers, then their alfred- prefix (2.2.0), and 3.11.0\'s scoring rename');
    assert.strictEqual(RENAMED.skills['mode-output-scorer'], 'mode-output-scoring');    // legacy
    assert.strictEqual(RENAMED.skills['habits-output-scorer'], 'mode-output-scoring', 're-pointed: one hop');
    assert.strictEqual(RENAMED.agents['output-scorer'], 'output-scoring');    // legacy
    for (const [from, to] of Object.entries(RENAMED.skills))
    {
        assert.ok(m.retired.skills.includes(from), `${from} is retired, so its copy is pruned`);
        assert.ok(skills.has(to) && !skills.has(from), `${from} -> ${to}: the new name ships, the old does not`);
    }
    for (const [from, to] of Object.entries(RENAMED.agents))
    {
        assert.ok(m.retired.agents.includes(`${from}.md`), `${from} is retired`);
        assert.ok(agents.has(to) && !agents.has(from), `${from} -> ${to}`);
    }
    // M2: a new name is never retired - every run would prune the copy it just carried across.
    for (const to of Object.values(RENAMED.skills)) assert.ok(!m.retired.skills.includes(to), `${to} is a rename target and retired too`);
    for (const to of Object.values(RENAMED.agents)) assert.ok(!m.retired.agents.includes(`${to}.md`), `${to} is a rename target and retired too`);
});
test('2.1.0 renames: each old skill maps to its new name, is retired, and plugin-authoring is retired and no longer ships', () =>
{
    const m = loadManifest(ROOT);
    const skills = new Set(m.catalogs.skills.map((e) => e.split('|').pop()));
    for (const [from, to] of Object.entries(V21))
    {
        assert.strictEqual(RENAMED.skills[from], to, `renamed.skills ${from}`);
        assert.ok(m.retired.skills.includes(from), `${from} is retired`);
        assert.ok(skills.has(to) && !skills.has(from), `${to} ships, ${from} does not`);
        assert.ok(fs.existsSync(path.join(ROOT, 'stack', 'skills', to, 'SKILL.md')) && !fs.existsSync(path.join(ROOT, 'stack', 'skills', from)), `${to} is on disk under its new name only`);
    }
    assert.ok(m.retired.skills.includes('plugin-authoring') && !skills.has('plugin-authoring'), 'plugin-authoring is retired and not in the catalog');
    assert.ok(!fs.existsSync(path.join(ROOT, 'stack', 'skills', 'plugin-authoring')), 'plugin-authoring is not under stack/skills');
    assert.deepStrictEqual(selection.renamePicked({ skills: ['create-ticket@alfred-code', 'explain-code-tutor', 'alfred-capture-claude-md@alfred-code'], agents: [] }, { renamed: RENAMED, log: () => {}, said: new Set<string>() }),
        { skills: ['habits-create-ticket@alfred-code', 'habits-explain-topic', 'habits-adjust-agents-md@alfred-code'], agents: [] }, 'a pick keeps its home and takes the new name');
});
// The instruction file is AGENTS.md now: the 2.1.6 skill name maps to it, is retired and is gone from disk, and the
// pick, a deny and an override written under the old name are carried over.
test('AGENTS.md rename: alfred-habits-adjust-claude-md maps to habits-adjust-agents-md, retired, and a pick carries over', () =>
{
    const m = loadManifest(ROOT);
    assert.strictEqual(RENAMED.skills['alfred-habits-adjust-claude-md'], 'habits-adjust-agents-md');
    assert.ok(m.retired.skills.includes('alfred-habits-adjust-claude-md'));
    assert.ok(!fs.existsSync(path.join(ROOT, 'stack', 'skills', 'alfred-habits-adjust-claude-md')));
    assert.ok(fs.existsSync(path.join(ROOT, 'stack', 'skills', 'habits-adjust-agents-md', 'SKILL.md')));
    assert.deepStrictEqual(selection.renamePicked({ skills: ['alfred-habits-adjust-claude-md@alfred-code'], agents: [] }, { renamed: RENAMED, log: () => {}, said: new Set<string>() }),
        { skills: ['habits-adjust-agents-md@alfred-code'], agents: [] });
});
// ---------- the read-side helpers ----------

test('renameLines: an old skill or seat line reads under its new name, one line per rename per run', () =>
{
    const logs: string[] = [];
    const said = new Set<string>();
    const opts = { renamed: RENAMED, log: (m: string) => logs.push(m), said };
    const out = selection.renameLines(['skill project-solve-task', 'agent ci-failure-diagnoser', 'rule markdown-docs', 'skill my-own-skill', 'hook none'], opts);
    assert.deepStrictEqual(out, ['skill task-solve', 'agent issue-diagnoser-ci', 'rule markdown-docs', 'skill my-own-skill', 'hook none']);
    selection.renameLines(['skill project-solve-task'], opts);
    assert.deepStrictEqual(logs, [
        'renamed: skill project-solve-task -> task-solve',
        'renamed: agent ci-failure-diagnoser -> issue-diagnoser-ci',
    ], 'the second sighting of a rename says nothing');
    // A rule line reads only by the table's own `rules` part (2.1.6: baseline-git -> alfred-git, alfred-preferences since 2026-10-21), a hook never
    // is renamed, and an MCP line only by its own `mcps` part (the 2.0.0 role names) - never under a skill's.
    assert.deepStrictEqual(selection.renameLines(['rule baseline-git', 'rule baseline-project-run-book', 'hook baseline-git'], opts), ['rule alfred-preferences', 'rule baseline-project-run-book', 'hook baseline-git']);
    assert.deepStrictEqual(selection.renameLines(['rule project-solve-task', 'mcp project-solve-task'], opts), ['rule project-solve-task', 'mcp project-solve-task']);
    assert.deepStrictEqual(selection.renameLines(['mcp serena', 'skill serena'], opts), ['mcp alfred-navigation', 'skill serena']);
});
test('renamedTo with an owed map records and does not log', () =>
{
    const logs: string[] = [];
    const said = new Set<string>();
    const owed = new Map<string, string>();
    const log = (m: string): void => { logs.push(m); };
    const to = selection.renamedTo({ renamed: RENAMED, kind: 'skill', name: 'project-solve-task', log, said, owed });
    assert.strictEqual(to, 'task-solve');
    assert.deepStrictEqual(logs, [], 'nothing is logged at once');
    assert.deepStrictEqual([...owed], [['skill project-solve-task', 'task-solve']]);
    assert.strictEqual(said.size, 0, 'said is the flush\'s to read, so it is not touched');
    assert.strictEqual(selection.renamedTo({ renamed: RENAMED, kind: 'skill', name: 'my-own-skill', log, said, owed }), 'my-own-skill');
    assert.strictEqual(owed.size, 1, 'a name no release renamed is owed nothing');
});
test('renamePicked: a stamp pick keeps its home and takes the new name; no picks stays null', () =>
{
    const opts = { renamed: RENAMED, log: () => {}, said: new Set<string>() };
    assert.strictEqual(selection.renamePicked(null, opts), null, 'a stamp that never recorded picks is not one that recorded none');
    assert.deepStrictEqual(selection.renamePicked({ skills: ['project-verify-code@my-home', 'project-stack-usage-analyzer', 'csharp'], agents: ['runtime-failure-diagnoser@alfred-code'] }, opts),
        { skills: ['task-verify-code@my-home', 'capture-usage-report', 'csharp'], agents: ['issue-diagnoser-runtime@alfred-code'] });
    assert.deepStrictEqual(selection.renamePicked({ skills: ['capture-agent-awareness', 'csharp', 'capture-project-awareness', 'capture-related-projects'], agents: [] }, opts),
        { skills: ['capture-awareness', 'csharp'], agents: [] }, 'a merge makes the old picks one, at the first one\'s place');
});
test('renameDeny: a stack seat deny reads under the new seat; a foreign one is not touched', () =>
{
    const settings = { env: { MY_OWN_KEY: '1' }, permissions: { deny: [
        'Agent(alfred-code:ci-failure-diagnoser)', 'Agent(alfred-code:runtime-failure-diagnoser)',
        'Agent(someone-else:ci-failure-diagnoser)', 'Bash(rm -rf:*)',
    ] } };
    const before = JSON.stringify(settings);
    const out = selection.renameDeny(settings, { renamed: RENAMED, log: () => {}, said: new Set<string>() });
    assert.deepStrictEqual(out.permissions?.deny, [
        'Agent(alfred-code:issue-diagnoser-ci)', 'Agent(alfred-code:issue-diagnoser-runtime)',
        'Agent(someone-else:ci-failure-diagnoser)', 'Bash(rm -rf:*)',
    ]);
    assert.strictEqual(JSON.stringify(settings), before, 'the read is a view - the file is re-spelled by the writer');
    assert.deepStrictEqual(selection.renameDeny({}, { renamed: RENAMED }), {}, 'no deny list is nothing to rename');
});
// ---------- the old names stay in their homes ----------

// No surface may name an old identifier: a cite resolves to nothing, a preload loads nothing, and a
// dispatch of an old seat finds no agent. The old names are allowed only where they are the record
// of the rename - the manifest's retired lists, renamed map and renamedTopics, this migration test, the history
// docs, the byte-for-byte shipped texts the rule-rename prune is tested on (scripts/fixtures/retired-rules.js),
// a code line marked `// legacy`, and the update's upgrade table (setup-plugin/references/update-history.md since audit 2026-10-20 C15), each row of which must be the map's own pair. The names come
// from the map, so this scan cannot drift from it; the manifest itself is the positive control.
test('no surface names an old skill or seat outside the rename\'s own homes', () =>
{
    const pairs = { ...RENAMED.skills, ...RENAMED.agents };
    const old = new RegExp(`(?<![A-Za-z0-9_-])(${Object.keys(pairs).join('|')})(?![A-Za-z0-9_-])`, 'g');
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-manifest.json'), 'utf8')) as { renamed: unknown; retired: unknown; renamedTopics?: Record<string, string> };
    const TOPICS = manifest.renamedTopics || {};
    assert.ok(old.test(JSON.stringify(manifest.renamed)) && old.test(JSON.stringify(manifest.retired)), 'positive control: the scan sees the map and the retired lists');
    old.lastIndex = 0;
    const SKIP_DIRS = new Set(['.git', 'node_modules', '.claude', '.serena', '.superpowers', '.memory-mcp', '.playwright', '.idea']);
    const hits: string[] = [];
    const tableRows: string[] = [];
    const scanFile = (full: string) =>
    {
        const rel = path.relative(ROOT, full).split(path.sep).join('/');
        if (/^docs\/[^/]*-evidence\.md$/.test(rel) || rel === 'docs/ecc-comparison-2026-09-20.md' || /^tests\/install-renames-[a-z-]+\.(?:test\.)?mts$/.test(rel) || rel === 'scripts/fixtures/retired-rules.js') return;
        // the user's hand-kept diagram of the scorer's plan, drawn before the stack-modes rename: a record of its time
        if (rel === 'docs/habits-scorer-flow.html') return;
        // recorded transcripts are what a session wrote at the time, and the conformance readers match the name they hold
        // (the stack-modes spec of 2026-10-27, AC10) - only that one old name, nowhere else; the review_load matcher in
        // meta/conformance.json also keeps the capture names merged into capture-quality, which old transcripts hold (2026-10-29)
        const recorded = /^scripts\/fixtures\/conformance\//.test(rel) || rel === 'tests/conformance.test.mts' || rel === 'meta/conformance.json';
        const buf = fs.readFileSync(full);
        if (buf.includes(0)) return;
        let text = buf.toString('utf8');
        if (rel === 'meta/stack-manifest.json') { const m = JSON.parse(text) as Record<string, unknown>; delete m.retired; delete m.renamed; delete m.renamedTopics; text = JSON.stringify(m, null, 2); }
        text.split('\n').forEach((line, i) =>
        {
            const found = line.match(old);
            if (!found) return;
            if (recorded && found.every((n) => ['habits-output-scorer', 'mode-output-scorer', 'output-scorer'].includes(n) || (rel === 'meta/conformance.json' && ['capture-quality', 'loop-quality'].includes(pairs[n] ?? '')))) return;
            // the skew window (the capture-awareness merge, spec 2.3): a code line that must still spell an old name - a
            // retired text kept byte for byte, an older copy a reader still meets - says so with a `// legacy` comment
            if (/\.(js|mts)$/.test(rel) && /\/\/ legacy\b/.test(line)) return;
            // R126: a renamed skill that became a part of a merged one is sent to its topic form (`/capture-quality code-quality`);
            // the bare form is no longer the map's own pair for it
            const row = /^\| (?:seat )?`\/?([a-z0-9-]+)` \| (?:seat )?`\/?([a-z0-9-]+)(?: ([a-z0-9-]+))?` \|$/.exec(line);
            const [, oldName = '', newName, topic] = row ?? [];
            if (rel === 'setup-plugin/references/update-history.md' && row && pairs[oldName] === newName && (topic || null) === (TOPICS[oldName] || null)) { tableRows.push(oldName); return; }
            hits.push(`${rel}:${i + 1}: ${found.join(', ')}`);
        });
    };
    const walk = (dir: string): void =>
    {
        for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        {
            if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name)); }
            else scanFile(path.join(dir, e.name));
        }
    };
    // M4: in a git work tree of its own, the TRACKED files - an untracked or ignored file is no
    // surface the repo ships. An export (no work tree, or one whose top is elsewhere) walks the disk.
    let tracked = null;
    try
    {
        const git = (...a: string[]) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 });
        if (fs.realpathSync(git('rev-parse', '--show-toplevel').trim()) === fs.realpathSync(ROOT)) tracked = git('ls-files', '-z').split('\0').filter(Boolean);
    }
    catch { tracked = null; }
    if (tracked) for (const rel of tracked) { const full = path.join(ROOT, rel); if (fs.existsSync(full) && fs.statSync(full).isFile()) scanFile(full); }
    else walk(ROOT);
    assert.deepStrictEqual(hits, [], 'an old name is back outside its homes');
    assert.deepStrictEqual(tableRows.sort(), Object.keys(pairs).sort(), 'update-history.md\'s upgrade table names every rename, each as the map\'s own pair');
});
