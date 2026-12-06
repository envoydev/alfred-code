// THE RENAME MIGRATION (Task 22) - the project-* skills and the two failure diagnosers shipped under
// their old names through v1.3.0, and 2.0.0 gives them grouped alfred-* names. An older install
// names them the old way in four places: the stamp's picks, a copy on disk, a seat deny (plus a
// `skillOverrides` key), and a selection line. Each is carried across through the ONE table,
// meta/stack-manifest.json `renamed`, so no pick and no switch-off is lost, and the old copy goes
// with the retired list. This file is one of the homes allowed to spell the old names.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { TestOptions } from 'node:test';

import { loadManifest } from './install/manifest.mts';
import * as library from './install/library.mts';
import * as selectionModule from './install/selection.mts';
import * as settingsModule from './install/settings.mts';
import * as seedSandbox from './seed-sandbox.mts';

// The JavaScript modules whose inferred types do not hold here (a default of `() => {}` reads as the only shape): the members this file uses.
interface RenamedMap
{
    skills: Record<string, string>; agents: Record<string, string>; rules?: Record<string, string>; mcps?: Record<string, string>; hooks?: Record<string, string>;
    topics?: Record<string, string>; parts?: Record<string, string[]>;
}
interface RenameOptions { renamed: RenamedMap; log?: (message: string) => void; said?: Set<string> }
interface Picked { skills: string[]; agents: string[] }
interface RespellOptions
{
    projectRoot: string; renamed: RenamedMap; owned?: (rel: string) => boolean; onWrite?: (rel: string) => void; log: (message: string) => void; note: (message: string) => void;
}
interface Selection
{
    renameLines(lines: string[], options: RenameOptions): string[];
    renamePicked(picked: Picked | null, options: RenameOptions): Picked | null;
    renameDeny(settings: object, options: RenameOptions): { permissions?: { deny: string[] } };
    respellRenamed(options: RespellOptions): number;
    respellOwnPlan(options: { projectRoot: string; renamed: RenamedMap }): { line: number; after: string; names: string[][] }[];
}
interface WriteSettingsOptions
{
    file: string; sharedFile?: string; renamed: RenamedMap; inheritedOverrides?: Record<string, string>; log: (message: string) => void; note: (message: string) => void;
}
interface SettingsApi { writeSettings(options: WriteSettingsOptions): { written: boolean } }
interface SeedRunOptions<Result, Step>
{
    plugins?: string; env?: Record<string, string>; args?: string[] | (string[] | string)[]; failOk?: boolean;
    prepare?: (repo: string) => void; inspect?: (repo: string) => Result; each?: (repo: string, step: number) => Step;
}
interface SeedRunResult<Result, Step> { out: string; outs: string[]; steps: Step[]; result: Result; code: number; err: string }
interface SeedSandbox
{
    seedRun<Result = null, Step = null>(action: string | string[], selection: string, options?: SeedRunOptions<Result, Step>): SeedRunResult<Result, Step>;
    POSIX_ONLY: TestOptions;
}
// A settings file's keys this file reads: the shared one, and the personal one the run writes.
interface SettingsJson { env: Record<string, string>; permissions?: { deny?: string[] }; skillOverrides?: Record<string, string>; hooks?: unknown }
interface LocalSettingsJson { permissions: { deny: string[] }; MY_LOCAL_KEY?: unknown; skillOverrides?: Record<string, string> }
// What `inspect` reads back from a run's project.
interface CopyApi { ruleAt(repo: string, name: string): string }
interface StampApi { installState(projectRoot: string, env?: Record<string, string>): string }
interface Inspected
{
    pickedSkills: string[]; pickedAgents: string[]; librarySkills: string[]; skills: string[]; agents: string[]; settings: SettingsJson; local: LocalSettingsJson;
}

const require = createRequire(import.meta.url);
const { seedRun, POSIX_ONLY } = seedSandbox as SeedSandbox;
const { hashItem } = library;
const { writeSettings } = settingsModule as SettingsApi;
const selection = selectionModule as Selection;

const ROOT = path.join(import.meta.dirname, '..');
const RENAMED = loadManifest(ROOT).renamed;
const COPY_ROUTE = { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false', ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false', ALFRED_CODE_MCPS_VIA_PLUGIN: 'false' };

const write = (repo: string, rel: string, text = 'x\n') =>
{
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
};
const skill = (name: string) => `---\nname: ${name}\ndescription: "Use when testing."\n---\n\nbody\n`;
// One step's output or answer of a seeded run: a failure where the run has no such step.
const outAt = (outs: readonly string[], index: number): string =>
{
    const out = outs[index];
    assert.ok(out !== undefined, `step ${index} printed`);
    return out;
};
// A value the case needs: a failure where it is missing.
const present = <Value,>(value: Value | null | undefined, what: string): Value =>
{
    assert.ok(value !== null && value !== undefined, `${what} is there`);
    return value;
};
const stepAt = <Step,>(steps: readonly Step[], index: number): NonNullable<Step> =>
{
    const step = steps[index];
    assert.ok(step !== undefined && step !== null, `step ${index} answered`);
    return step;
};
const renamedLines = (out: unknown) => String(out).split('\n').filter((l) => /^==> renamed: /.test(l));

// The installed state, read back after a run: the new stamp's picks and library lines, the copies
// on disk, and the settings file.
function inspect(repo: string): Inspected
{
    const claude = path.join(repo, '.claude');
    const read = (rel: string) => { try { return fs.readFileSync(path.join(claude, rel), 'utf8'); } catch { return ''; } };
    const stamp = read('alfred-code.stamp');
    const line = (key: string) => ((new RegExp(`^${key}: (.*)$`, 'm').exec(stamp) || [])[1] || '').split(',').filter(Boolean);
    const list = (dir: string) => { try { return fs.readdirSync(path.join(claude, dir)).sort(); } catch { return []; } };
    let settings = {} as SettingsJson;
    try { settings = JSON.parse(read('settings.json')); } catch { settings = {} as SettingsJson; }
    // Mode v2 stage 2: the stack's rows (the seat denies among them) are written to settings.local.json at every scope.
    let local = {} as LocalSettingsJson;
    try { local = JSON.parse(read('settings.local.json')); } catch { local = {} as LocalSettingsJson; }
    return {
        pickedSkills: line('picked-skills'), pickedAgents: line('picked-agents'),
        librarySkills: line('library-skills').map((e) => e.split('=')[0] ?? ''),
        skills: list('skills'), agents: list('agents'), settings, local,
    };
}

// ---------- the table ----------

test('the renamed map: every old name is retired, every new name ships, and no name is both', () =>
{
    const m = loadManifest(ROOT);
    const skills = new Set(m.catalogs.skills.map((e) => e.split('|').pop()));
    const agents = new Set(m.agents.map((f) => f.replace(/\.md$/, '')));
    assert.strictEqual(Object.keys(RENAMED.skills).length, 78, 'the 23 project-* skills, the three 2.1.0 renames, the 2.1.6 AGENTS.md one, the 2.1.7 usage-report one, the 36 alfred- prefixes 2.2.0 dropped (one of them the skill-writing habit, which left the stack on 2026-10-22), the two awareness captures (2026-10-13), the code-quality loop, the three awareness captures capture-awareness merged (2026-10-16) the project code-style capture (2026-10-21) and the code explainer that explains any topic now (2026-10-22), less the two into capture-first-look, which left the stack (2026-10-25), the two mode skills task-auto and habits-output-scorer became (2026-10-27), and the three quality captures capture-quality merged plus the coverage loop, now loop-test-coverage-quality (2026-10-29), and the code-style and architecture captures capture-awareness merged (2026-10-29), and 3.11.0\'s scoring rename');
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

// 2.1.0: three more skills take habits-* names, and plugin-authoring leaves the shipped catalog
// (it is retired, not renamed - this repo keeps its own copy in .claude/skills). explain-code-tutor maps straight to
// habits-explain-topic since habits-explain-code took that name (2026-10-22): a renamed row names today's skill.
const V21 = { 'alfred-capture-claude-md': 'habits-adjust-agents-md', 'create-ticket': 'habits-create-ticket', 'explain-code-tutor': 'habits-explain-topic' };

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

// ---------- the names the stack wrote into the project's own files (I2, R128) ----------

// The v1.3.0 template's lines that name an old command, verbatim, plus two generated-rule bodies.
const V13_CLAUDE_MD = [
    '   /project-architecture-analyzer, /project-code-style-analyzer, /project-related-context ONLY',
    '   /project-agent-capabilities LAST, so its generated inventory reflects the final install. All but',
    '   /project-architecture-analyzer are slash-only: the user types them - a model Skill call is refused.',
    '   .claude/rules/alfred-agent-awareness.md (user-run /project-agent-capabilities; if',
    '| `.claude/rules/alfred-git.md` | commits, branches, PRs, push discipline - the checkpoint protocol itself is the `project-commit-checkpoint` skill |',
    '| `.claude/rules/alfred-related-context.md` (GENERATED, OPTIONAL - only where the project has sibling repos; user-run /project-related-context with their paths/URLs) | sibling-repo awareness |',
    '',
].join('\n');
const V13_CLAUDE_MD_NOW = [
    '   /capture-awareness architecture, /capture-awareness project-code-style, /capture-awareness ONLY',
    '   /capture-awareness LAST, so its generated inventory reflects the final install. All but',
    '   /capture-awareness architecture are slash-only: the user types them - a model Skill call is refused.',
    '   .claude/rules/alfred-awareness.md (user-run /capture-awareness; if',
    '| `.claude/rules/alfred-preferences.md` | commits, branches, PRs, push discipline - the checkpoint protocol itself is the `habits-commit-checkpoint` skill |',
    '| `.claude/rules/alfred-awareness.md` (GENERATED, OPTIONAL - only where the project has sibling repos; user-run /capture-awareness with their paths/URLs) | sibling-repo awareness |',
    '',
].join('\n');
const CAPABILITIES_RULE = '# Agent capabilities\n\nGenerated by /project-agent-capabilities.\n\n- `ci-failure-diagnoser` - a red CI run; `runtime-failure-diagnoser` - a crash.\n- `alfred-code:project-architecture-quality-loop` loops the capture.\n';
const LONGER = 'Keep alfred-architecture.md, my-project-solve-task-notes, project-solve-task-v2 and xci-failure-diagnoser as they are.\n';

test('respellRenamed (I2): every old name the stack wrote into CLAUDE.md and a generated rule is re-spelled as a whole token, one line per file, and a second run changes nothing', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-docs-'));
    try
    {
        const files = {
            'CLAUDE.md': LONGER,
            '.claude/CLAUDE.md': V13_CLAUDE_MD,
            '.claude/rules/alfred-agent-awareness.md': CAPABILITIES_RULE,
            '.claude/rules/alfred-architecture.md': 'Nothing old here - capture-awareness writes it.\n',
            '.claude/rules/my-own-rule.md': 'My notes on /project-solve-task stay mine.\n',
            '.claude/rules/project-code-style.md': '---\npaths: ["**/*.ts"]\n---\nthe project-code-style-analyzer skill owns this rule\n',
        };
        for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
        const logs: string[] = [];
        const run = () => selection.respellRenamed({ projectRoot: dir, renamed: RENAMED, owned: (rel: string) => rel === '.claude/CLAUDE.md', log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        run();
        const read = (rel: string) => fs.readFileSync(path.join(dir, rel), 'utf8');
        assert.strictEqual(read('.claude/CLAUDE.md'), V13_CLAUDE_MD_NOW, 'the 1.3.0 template text reads under the new names, the merged awareness rules under alfred-awareness.md');
        assert.strictEqual(read('.claude/rules/alfred-agent-awareness.md'),
            '# Agent capabilities\n\nGenerated by /capture-awareness.\n\n- `issue-diagnoser-ci` - a red CI run; `issue-diagnoser-runtime` - a crash.\n- `alfred-code:loop-architecture-quality` loops the capture.\n',
            'a seat name and a plugin-prefixed name are re-spelled too');
        assert.strictEqual(read('CLAUDE.md'), LONGER, 'an old name inside a longer name is never touched');
        assert.strictEqual(read('.claude/rules/my-own-rule.md'), files['.claude/rules/my-own-rule.md'], 'a rule the stack did not generate is not the stack\'s to re-spell');
        assert.strictEqual(read('.claude/rules/alfred-architecture.md'), files['.claude/rules/alfred-architecture.md']);
        assert.match(read('.claude/rules/project-code-style.md'), /the capture-awareness skill owns this rule/, 'the generated code-style rule is the stack\'s too');
        assert.deepStrictEqual(logs, [
            '  renamed: .claude/CLAUDE.md - 11 old skill or seat name(s) re-spelled to the new names',
            '  renamed: .claude/rules/alfred-agent-awareness.md - 4 old skill or seat name(s) re-spelled to the new names',
            '  renamed: .claude/rules/project-code-style.md - 1 old skill or seat name(s) re-spelled to the new names',
        ], 'one line per file that changed, with its count; a file with no hit says nothing');
        const after = Object.keys(files).map(read);
        logs.length = 0;
        run();
        assert.deepStrictEqual(Object.keys(files).map(read), after, 'a second run changes nothing');
        assert.deepStrictEqual(logs, [], 'and says nothing');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The 3.5.0 review, M4 (spec 2026-10-29 section 5 step 7): the retired marker is removed as a superseded rule, so its
// 3.3.0 text is never re-spelled - a respelled description no longer equals what uninstall compares it with.
test('respellRenamed leaves the retired alfred-architecture.md marker as written', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-marker-'));
    try
    {
        const marker = '---\ndescription: Project architecture capture marker - generated by /capture-architecture; edit via a re-run.\n---\n\n' // legacy
            + 'The architecture docs are captured for this project - read them before a structural change.\n';
        write(dir, '.claude/rules/alfred-architecture.md', marker);
        write(dir, '.claude/rules/alfred-related-context.md', 'Re-run /capture-architecture after a move.\n'); // legacy
        const n = selection.respellRenamed({ projectRoot: dir, renamed: loadManifest(ROOT).renamed, log: () => {}, note: (m: string) => assert.fail(m) });
        assert.strictEqual(fs.readFileSync(path.join(dir, '.claude/rules/alfred-architecture.md'), 'utf8'), marker, 'the marker byte for byte');
        assert.match(fs.readFileSync(path.join(dir, '.claude/rules/alfred-related-context.md'), 'utf8'), /Re-run \/capture-awareness\b/, 'another generated rule is still re-spelled');
        assert.strictEqual(n, 1);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// installer:F1 - a root AGENTS.md / CLAUDE.md is the project's own: an old stack name in it is NAMED, never rewritten, and a
// path or a backticked word that merely equals an old name is no hit. The stack's own seed (owned) is still re-spelled.
test('respellRenamed (audit F1): the user\'s own instruction files are never rewritten, only named; an owned seed is', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-own-'));
    try
    {
        const own = 'Run scripts/create-ticket.sh and see docs/explain-code-tutor.md; `serena` fixtures live here.\nUse /project-solve-task to file one.\n';
        for (const rel of ['AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md']) write(dir, rel, own);
        write(dir, '.claude/AGENTS.md', 'Use /project-solve-task.\n');
        const logs: string[] = [];
        const wrote: string[] = [];
        selection.respellRenamed({ projectRoot: dir, renamed: RENAMED, owned: (rel: string) => rel === '.claude/AGENTS.md', onWrite: (rel: string) => wrote.push(rel), log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        const read = (rel: string) => fs.readFileSync(path.join(dir, rel), 'utf8');
        for (const rel of ['AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md']) assert.strictEqual(read(rel), own, `${rel} is the project's`);
        assert.strictEqual(read('.claude/AGENTS.md'), 'Use /task-solve.\n', 'the owned seed follows the rename');
        assert.deepStrictEqual(wrote, ['.claude/AGENTS.md']);
        const named = logs.filter((l) => /!! AGENTS\.md /.test(l));
        assert.strictEqual(named.length, 1, logs.join('\n'));
        assert.match(present(named[0], 'the named line'), /project-solve-task/, 'the slash command is named');
        assert.doesNotMatch(present(named[0], 'the named line'), /create-ticket|explain-code-tutor|serena/, 'a path segment or a backticked word is no hit');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('respellRenamed (I2): the longest old name wins, and a shorter one inside it is never re-spelled on its own', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-docs-'));
    try
    {
        write(dir, 'CLAUDE.md', 'Run /old-loop, then /old-loop-deep.\n');
        const renamed = { skills: { 'old-loop': 'new-loop', 'old-loop-deep': 'new-deep' }, agents: {} };
        selection.respellRenamed({ projectRoot: dir, renamed, owned: () => true, log: () => {}, note: (m: string) => assert.fail(m) });
        assert.strictEqual(fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8'), 'Run /new-loop, then /new-deep.\n');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// A generated rule names the servers the capture saw - their tool spellings (the plugin form, or the bare one a copy-route
// registration answers) and each routing row's server. Until 2.10.1 those followed the MCP renames like a skill name does;
// the stack ships no server since, so none has a successor to follow, and an old name in a project file may be the
// user's own add-back. The rule is left as written - the capture that wrote it rewrites it. The spellings are built,
// never typed: lint 54 and 59 read this file.
const pluginTool = (n: string, t: string) => `mcp__plugin_${n}_${n}__${t}`;
const bareTool = (n: string, t: string) => `mcp_${'_'}${n}__${t}`;
test('respellRenamed: a generated rule\'s old MCP tool spellings and routing keys are left as written - no server ships since 2.10.1', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-docs-'));
    try
    {
        const before = [
            '## MCP routing',
            `- \`serena\` - first call: \`ToolSearch select:${pluginTool('serena', 'find_symbol')},${pluginTool('serena', 'get_symbols_overview')}\``,
            `- \`context7\` - first call: \`ToolSearch select:${pluginTool('context7', 'query-docs')}\``,
            `- \`playwright-firefox\` - registered: \`${bareTool('playwright-firefox', 'browser_snapshot')}\``,
            `- \`memory\` - \`${pluginTool('memory', 'memory_search')}\`, and my own \`serena-notes\` stay`,
            `- \`windows-desktop\` - first call: \`ToolSearch select:${pluginTool('windows-desktop', 'Snapshot')}\`; registered: \`${bareTool('macos-desktop', 'Snapshot')}\``,
            `- browser - \`${bareTool('playwright', 'browser_navigate')}\``,
            '',
        ].join('\n');
        write(dir, '.claude/rules/alfred-agent-awareness.md', before);
        const logs: string[] = [];
        const run = () => selection.respellRenamed({ projectRoot: dir, renamed: RENAMED, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        run();
        assert.strictEqual(fs.readFileSync(path.join(dir, '.claude/rules/alfred-agent-awareness.md'), 'utf8'), before);
        assert.deepStrictEqual(logs, []);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('respellRenamed (I2): no CLAUDE.md and no rules folder is nothing to do', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-docs-'));
    try { assert.strictEqual(selection.respellRenamed({ projectRoot: dir, renamed: RENAMED, log: (m: string) => assert.fail(m), note: (m: string) => assert.fail(m) }), 0); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- the writer ----------

test('settings writer: a renamed seat\'s deny row goes, a skillOverrides key moves to the new name, the user\'s own entries stay', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-settings-'));
    try
    {
        const file = path.join(dir, 'settings.json');
        fs.writeFileSync(file, JSON.stringify({
            env: { MY_OWN_KEY: 'mine' },
            skillOverrides: { 'project-stack-usage-analyzer': 'off', 'my-own-skill': 'name-only' },
            permissions: { deny: [
                'Agent(alfred-code:ci-failure-diagnoser)', 'Agent(alfred-code:runtime-failure-diagnoser)',
                'Agent(someone-else:ci-failure-diagnoser)', 'Bash(rm -rf:*)',
            ] },
        }, null, 2));
        const logs: string[] = [];
        const run = () => writeSettings({ file, renamed: RENAMED, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        run();
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.deepStrictEqual(data.permissions.deny.slice().sort(), ['Agent(someone-else:ci-failure-diagnoser)', 'Bash(rm -rf:*)']);
        assert.deepStrictEqual(data.skillOverrides, { 'capture-usage-report': 'off', 'my-own-skill': 'name-only' });
        assert.strictEqual(data.env.MY_OWN_KEY, 'mine', "the user's own settings key survives");
        assert.ok(logs.some((m) => /agent deny rows removed .*ci-failure-diagnoser, runtime-failure-diagnoser/.test(m)), logs.join('\n'));
        assert.ok(logs.some((m) => /skillOverrides project-stack-usage-analyzer .*capture-usage-report/.test(m)), logs.join('\n'));
        const again = JSON.stringify(data);
        const second = run();
        assert.strictEqual(second.written, false, 'a second run changes nothing');
        assert.strictEqual(fs.readFileSync(file, 'utf8').trim(), JSON.stringify(JSON.parse(again), null, 2));
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('settings writer: a skillOverrides value already set under the new name wins over the old key', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-settings-'));
    try
    {
        const file = path.join(dir, 'settings.json');
        fs.writeFileSync(file, JSON.stringify({ skillOverrides: { 'project-quality-loop': 'off', 'loop-code-quality': 'on' } }));
        writeSettings({ file, renamed: RENAMED, log: () => {}, note: (m: string) => assert.fail(m) });
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).skillOverrides, { 'loop-code-quality': 'on' });
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('settings writer: a personal skillOverrides switch-off in settings.local.json follows the rename there, and nothing moves to the shared file', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-settings-'));
    try
    {
        const file = path.join(dir, 'settings.json');
        const localFile = path.join(dir, 'settings.local.json');
        fs.writeFileSync(file, JSON.stringify({ env: {} }));
        fs.writeFileSync(localFile, JSON.stringify({ skillOverrides: { 'project-quality-loop': 'off', 'my-own-skill': 'off' }, MY_LOCAL_KEY: 1 }));
        const logs: string[] = [];
        // Mode v2 stage 2: the run writes settings.local.json at every scope (writeSettings' `localFile` is gone), and
        // settings.json is the shared file its stale-row pass reads.
        const run = () => writeSettings({ file: localFile, sharedFile: file, renamed: RENAMED, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        run();
        const local = JSON.parse(fs.readFileSync(localFile, 'utf8'));
        assert.deepStrictEqual(local.skillOverrides, { 'my-own-skill': 'off', 'loop-code-quality': 'off' });
        assert.strictEqual(local.MY_LOCAL_KEY, 1, "the user's own local key survives");
        assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).skillOverrides, undefined, 'a personal switch-off stays personal');
        assert.ok(logs.some((m) => /settings\.local\.json: skillOverrides project-quality-loop re-keyed loop-code-quality/.test(m)), logs.join('\n'));
        const before = fs.readFileSync(localFile, 'utf8');
        run();
        assert.strictEqual(fs.readFileSync(localFile, 'utf8'), before, 'a second run changes nothing');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// I1 (fix round 1): a seat the user switched off for themselves - a deny in settings.local.json - went with the
// rename where it sat, never moved into the shared file; now no seat is denied, so the row is taken out there.
const LOCAL_DENY = ['Agent(alfred-code:ci-failure-diagnoser)', 'Agent(alfred-code:runtime-failure-diagnoser)', 'Bash(my-own:*)'];
test('settings writer (I1): a seat deny in settings.local.json is taken out there, and the shared file gains none of it', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-settings-'));
    try
    {
        const file = path.join(dir, 'settings.json');
        const localFile = path.join(dir, 'settings.local.json');
        fs.writeFileSync(file, JSON.stringify({ env: { MY_OWN_KEY: 'mine' } }));
        fs.writeFileSync(localFile, JSON.stringify({ permissions: { deny: LOCAL_DENY }, MY_LOCAL_KEY: 1 }));
        const logs: string[] = [];
        // Mode v2 stage 2: the run writes settings.local.json at every scope; settings.json is the shared file.
        const run = () => writeSettings({ file: localFile, sharedFile: file, renamed: RENAMED, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        run();
        const local = JSON.parse(fs.readFileSync(localFile, 'utf8'));
        assert.deepStrictEqual(local.permissions.deny, ['Bash(my-own:*)'], local.permissions.deny.join('\n'));
        assert.strictEqual(local.MY_LOCAL_KEY, 1);
        const shared = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.ok(!((shared.permissions || {}).deny || []).some((d: string) => /diagnoser/.test(d)), `a personal switch-off moved into the shared file: ${JSON.stringify(shared.permissions)}`);
        assert.strictEqual(shared.env.MY_OWN_KEY, 'mine');
        assert.ok(logs.some((m) => /^ {2}settings\.local\.json: agent deny rows removed .*ci-failure-diagnoser/.test(m)), logs.join('\n'));
        const before = [fs.readFileSync(file, 'utf8'), fs.readFileSync(localFile, 'utf8')];
        run();
        assert.deepStrictEqual([fs.readFileSync(file, 'utf8'), fs.readFileSync(localFile, 'utf8')], before, 'a second run changes nothing');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- end to end, one case per migration shape ----------

// Shape 1: a 1.3.0 install on the plugin route - a stamp whose picks name the old core skills and seat
// plus a library pick, and that library pick's copy on disk.
const V13_LISTING = JSON.stringify(['alfred-code', 'serena', 'context7', 'memory'].map((n) => ({ id: `${n}@envoydev`, version: '1.3.0', scope: 'project', enabled: true })));
function v13Plugin(repo: string)
{
    write(repo, '.claude/rules/alfred-interaction.md');
    write(repo, '.claude/skills/project-stack-usage-analyzer/SKILL.md', skill('project-stack-usage-analyzer'));
    write(repo, '.claude/alfred-code.stamp', [
        'version: 1.3.0', 'sha: 0000000',
        'picked-skills: project-solve-task@alfred-code,project-commit-checkpoint@alfred-code,project-stack-usage-analyzer,markdown-style@alfred-code',
        'picked-agents: ci-failure-diagnoser@alfred-code,security-auditor@alfred-code',
        `library-skills: project-stack-usage-analyzer=${hashItem(path.join(repo, '.claude/skills/project-stack-usage-analyzer'))}`, '',
    ].join('\n'));
    write(repo, '.claude/settings.json', JSON.stringify({ env: { MY_OWN_KEY: 'mine' } }, null, 2));
}

test('seed update --installed-only over a 1.3.0 stamp: every old pick is carried under its new name, the old copy is gone, one line per rename, and a re-run is quiet', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun(['update', 'update'], 'skill markdown-style\n', {
        plugins: V13_LISTING, args: ['--installed-only'], prepare: v13Plugin, each: inspect,
    });
    const first = stepAt(steps, 0);
    const second = stepAt(steps, 1);
    // A skill is a copy since 2.1.0 - its pick has no plugin home.
    assert.ok(first.pickedSkills.includes('task-solve'), first.pickedSkills.join(','));
    assert.ok(first.pickedSkills.includes('habits-commit-checkpoint'), first.pickedSkills.join(','));
    assert.ok(first.pickedSkills.includes('capture-usage-report'), `the library pick is carried: ${first.pickedSkills.join(',')}`);
    assert.ok(first.pickedAgents.includes('issue-diagnoser-ci'), first.pickedAgents.join(','));
    const old = new Set([...Object.keys(RENAMED.skills), ...Object.keys(RENAMED.agents)]);
    const named = (list: string[]) => list.map((e) => e.split('@')[0] ?? '').filter((n) => old.has(n));
    assert.deepStrictEqual(named([...first.pickedSkills, ...first.pickedAgents, ...first.librarySkills]), [], 'the new stamp names no old item');
    assert.ok(first.skills.includes('capture-usage-report'), `the library copy arrives under its new name: ${first.skills.join(' ')}`);
    assert.ok(!first.skills.includes('project-stack-usage-analyzer'), 'the old copy is pruned');
    assert.deepStrictEqual(first.librarySkills.filter((n) => n.startsWith('capture-usage')), ['capture-usage-report']);
    assert.strictEqual(first.settings.env.MY_OWN_KEY, 'mine', "the user's own settings key survives");
    const lines = renamedLines(outAt(outs, 0));
    for (const [kind, from, to] of [['skill', 'project-solve-task', 'task-solve'], ['skill', 'project-commit-checkpoint', 'habits-commit-checkpoint'],
        ['skill', 'project-stack-usage-analyzer', 'capture-usage-report'], ['agent', 'ci-failure-diagnoser', 'issue-diagnoser-ci']])
        assert.strictEqual(lines.filter((l) => l === `==> renamed: ${kind} ${from} -> ${to}`).length, 1, `${from}: exactly one line\n${lines.join('\n')}`);
    assert.strictEqual(lines.length, new Set(lines).size, 'no rename is said twice');
    assert.deepStrictEqual(renamedLines(outAt(outs, 1)), [], 'the re-run has nothing left to rename');
    assert.deepStrictEqual([second.pickedSkills, second.pickedAgents, second.skills, second.agents], [first.pickedSkills, first.pickedAgents, first.skills, first.agents], 'the re-run changes nothing');
});

// Shape 2: a seat the user switched off under its old name stays off under its new name, and a
// skillOverrides switch-off follows its skill.
test('seed update --installed-only: a seat denied under its old name stays off under the new one (not picked, not copied), its row goes, and nothing else of the user\'s moves', POSIX_ONLY, () =>
{
    const listing = JSON.stringify(['alfred-code', 'serena', 'context7', 'memory'].map((n) => ({ id: `${n}@envoydev`, version: '2.0.0', scope: 'project', enabled: true })));
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        write(repo, '.claude/skills/project-stack-usage-analyzer/SKILL.md', skill('project-stack-usage-analyzer'));
        write(repo, '.claude/alfred-code.stamp', 'version: 1.3.0\nsha: 0000000\npicked-skills: markdown-style@alfred-code,project-stack-usage-analyzer\npicked-agents: security-auditor@alfred-code\n');
        write(repo, '.claude/settings.json', JSON.stringify({
            env: { MY_OWN_KEY: 'mine' },
            skillOverrides: { 'project-stack-usage-analyzer': 'off' },
            permissions: { deny: ['Agent(alfred-code:ci-failure-diagnoser)', 'Agent(alfred-code:runtime-failure-diagnoser)', 'Agent(someone-else:ci-failure-diagnoser)', 'Bash(rm -rf:*)'] },
        }, null, 2));
    };
    const { result: r, out } = seedRun('update', 'skill markdown-style\n', { plugins: listing, args: ['--installed-only'], prepare, inspect });
    // Mode v2 stage 2: the run's seat denies land in settings.local.json; the user's own entries stay in settings.json.
    const deny = r.local.permissions.deny;
    assert.deepStrictEqual(deny.filter((d: string) => /^Agent\(/.test(d)), [], `no seat is denied:\n${deny.join('\n')}`);
    const shared = r.settings.permissions?.deny;
    assert.deepStrictEqual(shared, ['Agent(someone-else:ci-failure-diagnoser)', 'Bash(rm -rf:*)'], "the stack's rows leave, the user's own entries stay");
    assert.ok(!r.agents.some((a) => /diagnoser/.test(a)), `the switched off seat is not copied: ${r.agents.join(' ')}`);
    assert.ok(!r.pickedAgents.some((e) => /diagnoser/.test(e)), `a denied seat is no pick: ${r.pickedAgents.join(',')}`);
    assert.deepStrictEqual(r.settings.skillOverrides, { 'capture-usage-report': 'off' }, 'the skill switch-off follows the skill');
    assert.ok(r.skills.includes('capture-usage-report') && !r.skills.includes('project-stack-usage-analyzer'), r.skills.join(' '));
    assert.strictEqual(r.settings.env.MY_OWN_KEY, 'mine');
    assert.ok(renamedLines(out).includes('==> renamed: agent ci-failure-diagnoser -> issue-diagnoser-ci'), out);
});

// I1 / R126 at every scope: a seat the user denied for themselves in settings.local.json stays off
// under its new name, in that file, and a re-run changes nothing.
for (const scope of ['project', 'user', 'local'])
{
    test(`seed update --installed-only --scope ${scope} (I1): a seat denied in settings.local.json stays off (not copied) and its row goes, and a re-run is quiet`, POSIX_ONLY, () =>
    {
        const listing = JSON.stringify(['alfred-code', 'serena', 'context7', 'memory'].map((n) => ({ id: `${n}@envoydev`, version: '2.0.0', scope, enabled: true })));
        const shared = JSON.stringify({ env: { MY_OWN_KEY: 'mine' } }, null, 2);
        const prepare = (repo: string) =>
        {
            write(repo, '.claude/rules/alfred-interaction.md');
            write(repo, '.claude/alfred-code.stamp', 'version: 1.3.0\nsha: 0000000\npicked-skills: markdown-style@alfred-code\npicked-agents: security-auditor@alfred-code\n');
            write(repo, '.claude/settings.json', shared);
            write(repo, '.claude/settings.local.json', JSON.stringify({ permissions: { deny: LOCAL_DENY }, MY_LOCAL_KEY: 1 }, null, 2));
        };
        const each = (repo: string) =>
        {
            const raw = (name: string) => fs.readFileSync(path.join(repo, '.claude', name), 'utf8');
            return { ...inspect(repo), sharedRaw: raw('settings.json'), localRaw: raw('settings.local.json'), local: JSON.parse(raw('settings.local.json')) };
        };
        const { steps, outs } = seedRun(['update', 'update'], 'skill markdown-style\n', { plugins: listing, args: ['--installed-only', '--scope', scope], prepare, each });
        const first = stepAt(steps, 0);
        const second = stepAt(steps, 1);
        const deny = first.local.permissions.deny;
        assert.deepStrictEqual(deny.filter((d: string) => /^Agent\(/.test(d)), [], `${scope}: no seat row is left in settings.local.json: ${deny.join(' | ')}\n${outAt(outs, 0)}`);
        assert.ok(!first.agents.some((a) => /diagnoser/.test(a)), `${scope}: the switched off seat is not copied: ${first.agents.join(' ')}`);
        assert.ok(deny.includes('Bash(my-own:*)') && first.local.MY_LOCAL_KEY === 1, `${scope}: the user's own local entries stay`);
        if (scope === 'local') assert.strictEqual(first.sharedRaw, shared, 'a local-scope run never writes the shared file');
        else assert.ok(!((first.settings.permissions || {}).deny || []).some((d: string) => /diagnoser/.test(d)), `${scope}: a personal switch-off moved into settings.json: ${first.sharedRaw}`);
        assert.strictEqual(first.settings.env.MY_OWN_KEY, 'mine');
        assert.ok(!first.pickedAgents.some((e) => /diagnoser/.test(e)), `${scope}: a denied seat is no pick: ${first.pickedAgents.join(',')}`);
        assert.deepStrictEqual([second.sharedRaw, second.localRaw], [first.sharedRaw, first.localRaw], `${scope}: the re-run changes neither file`);
        assert.deepStrictEqual(renamedLines(outAt(outs, 1)), [], `${scope}: the re-run has nothing left to rename`);
    });
}

// I2 end to end: a 1.3.0 project's seeded CLAUDE.md and a generated rule read under the new names
// after its first 2.0.0 update, and the next update touches neither.
test('seed update --installed-only (I2): a generated rule names the new commands, a CLAUDE.md no ledger vouches for is named and left, and a re-run is quiet', POSIX_ONLY, () =>
{
    const prepare = (repo: string) =>
    {
        v13Plugin(repo);
        write(repo, '.claude/CLAUDE.md', V13_CLAUDE_MD);
        write(repo, '.claude/rules/alfred-agent-awareness.md', CAPABILITIES_RULE);
    };
    const each = (repo: string) => ({ claudeMd: fs.readFileSync(path.join(repo, '.claude', 'CLAUDE.md'), 'utf8'), rule: fs.readFileSync(path.join(repo, '.claude', 'rules', 'alfred-agent-awareness.md'), 'utf8') });
    const { steps, outs } = seedRun(['update', 'update'], 'skill markdown-style\n', { plugins: V13_LISTING, args: ['--installed-only'], prepare, each });
    assert.strictEqual(stepAt(steps, 0).claudeMd, V13_CLAUDE_MD, 'a 1.3.0 stamp has no ledger, so nothing proves the file is the stack\'s: it is left as written');
    assert.match(outAt(outs, 0), /!! \.claude\/CLAUDE\.md is yours and names \d+ old stack name/, outAt(outs, 0));
    assert.match(stepAt(steps, 0).rule, /Generated by \/capture-awareness\./);
    const lines = (out: string) => String(out).split('\n').filter((l) => /^==> {3}renamed: \S+ - \d+ old skill or seat name/.test(l));
    assert.deepStrictEqual(lines(outAt(outs, 0)), [
        '==>   renamed: .claude/rules/alfred-agent-awareness.md - 4 old skill or seat name(s) re-spelled to the new names',
    ], outAt(outs, 0));
    assert.deepStrictEqual(stepAt(steps, 1), stepAt(steps, 0), 'the re-run changes neither file');
    assert.deepStrictEqual(lines(outAt(outs, 1)), [], 'and prints no line');
});

// installer:F1 end to end: an install's seed the ledger still holds at its hash is the stack's - since 2026-10-17 it is
// rewritten from the release's template (no old name left to re-spell), its ledger row following the new bytes so the
// next run still owns it; a seed edited since is the user's: named, left.
test('seed update (audit F1): a ledger-held seed takes the release template and stays owned, a hand-edited one is named and left', POSIX_ONLY, () =>
{
    const stampOf = (repo: string) => path.join(repo, '.claude', 'alfred-code.stamp');
    const seedAt = (repo: string) => path.join(repo, '.claude', 'AGENTS.md');
    const rowOf = (repo: string) => (/^managed-files: (.*)$/m.exec(fs.readFileSync(stampOf(repo), 'utf8')) || [])[1] || '';
    // An older release's seed: old text in the file; the ledger row at that text's hash (held), or left at the seed's (edited).
    const plant = (repo: string, held: boolean) =>
    {
        fs.appendFileSync(seedAt(repo), '\nRun /project-solve-task first.\n');
        if (!held) return;
        const rows = rowOf(repo).split(',').map((r) => (r.startsWith('AGENTS.md=') ? `AGENTS.md=${hashItem(seedAt(repo))}` : r));
        fs.writeFileSync(stampOf(repo), fs.readFileSync(stampOf(repo), 'utf8').replace(/^managed-files: .*$/m, `managed-files: ${rows.join(',')}`));
    };
    const run = (held: boolean) => seedRun(['install', 'update', 'update'], 'skill markdown-style\n', {
        each: (repo: string, i: number) => { if (i === 0) plant(repo, held); return { text: fs.readFileSync(seedAt(repo), 'utf8'), row: rowOf(repo), own: hashItem(seedAt(repo)) }; },
    });
    const held = run(true);
    assert.doesNotMatch(stepAt(held.steps, 1).text, /project-solve-task|Run \/task-solve first/, outAt(held.outs, 1));
    assert.strictEqual(stepAt(held.steps, 1).text.replace(/^# .*\n/, ''), fs.readFileSync(path.join(ROOT, 'stack', 'AGENTS.template.md'), 'utf8').replace(/^# .*\n/, '').split('__PROJECT_NAME__').join('repo'), 'the held seed is the release template');
    assert.ok(stepAt(held.steps, 1).row.includes(`AGENTS.md=${stepAt(held.steps, 1).own}`), 'the ledger row follows the refreshed bytes');
    assert.deepStrictEqual(stepAt(held.steps, 2), stepAt(held.steps, 1), 'a re-run changes nothing');
    const edited = run(false);
    assert.match(stepAt(edited.steps, 1).text, /Run \/project-solve-task first\./, 'an edited seed is the project\'s');
    assert.match(outAt(edited.outs, 1), /!! \.claude\/AGENTS\.md is yours and names 1 old stack name\(s\) \(project-solve-task\)/, outAt(edited.outs, 1));
});

// The instruction file's own move, end to end through update: the unedited seed an earlier release wrote as
// .claude/CLAUDE.md becomes .claude/AGENTS.md, a root AGENTS.md keeps it where it is (moving would split the
// instructions), and a re-run says nothing and changes nothing.
test('seed update --installed-only: an unedited .claude/CLAUDE.md seed moves to .claude/AGENTS.md; with a root AGENTS.md it stays; a re-run is quiet', POSIX_ONLY, () =>
{
    const { agentsMdBody } = require('./install/seeds.mts') as typeof import('./install/seeds.mts');
    const seed = (repo: string): string => present(agentsMdBody({ projectRoot: repo, sourceDir: ROOT }), 'the seed');
    const state = (repo: string) => ({
        claude: fs.existsSync(path.join(repo, '.claude', 'CLAUDE.md')) ? fs.readFileSync(path.join(repo, '.claude', 'CLAUDE.md'), 'utf8') : null,
        agents: fs.existsSync(path.join(repo, '.claude', 'AGENTS.md')) ? fs.readFileSync(path.join(repo, '.claude', 'AGENTS.md'), 'utf8') : null,
        root: fs.existsSync(path.join(repo, 'AGENTS.md')) ? fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8') : null,
    });
    const moved = seedRun(['update', 'update'], 'skill markdown-style\n', {
        plugins: V13_LISTING, args: ['--installed-only'], each: state,
        prepare: (repo: string) => { v13Plugin(repo); write(repo, '.claude/CLAUDE.md', seed(repo)); },
    });
    assert.strictEqual(stepAt(moved.steps, 0).claude, null, outAt(moved.outs, 0));
    assert.ok(stepAt(moved.steps, 0).agents?.startsWith('# '), 'the seed sits under its new name');
    assert.match(outAt(moved.outs, 0), /\.claude\/CLAUDE\.md -> \.claude\/AGENTS\.md: the unedited seed moved/);
    assert.deepStrictEqual(stepAt(moved.steps, 1), stepAt(moved.steps, 0), 'the re-run changes nothing');
    assert.doesNotMatch(outAt(moved.outs, 1), /CLAUDE\.md -> \.claude\/AGENTS\.md/, 'and says nothing');

    const kept = seedRun(['update'], 'skill markdown-style\n', {
        plugins: V13_LISTING, args: ['--installed-only'], each: state,
        prepare: (repo: string) => { v13Plugin(repo); write(repo, '.claude/CLAUDE.md', seed(repo)); write(repo, 'AGENTS.md', '# the project\'s own\n'); },
    });
    assert.ok(stepAt(kept.steps, 0).claude && stepAt(kept.steps, 0).agents === null, outAt(kept.outs, 0));
    assert.strictEqual(stepAt(kept.steps, 0).root, '# the project\'s own\n');
    assert.match(outAt(kept.outs, 0), /root AGENTS\.md holds its instructions/);
});

// --instructions-at, end to end: a root seed is the stack's by the ledger's hash at its own place - refreshed by update,
// moved into .claude/ on the answer with its ledger row following, a re-run quiet - and a root AGENTS.md the project
// wrote moves on the answer but is never read as the seed.
test('seed --instructions-at: a root seed stays owned through a refresh and a move into .claude/, a project\'s own file is moved but never owned, and a re-run is quiet', POSIX_ONLY, () =>
{
    const stampOf = (repo: string) => path.join(repo, '.claude', 'alfred-code.stamp');
    const rowOf = (repo: string) => (/^managed-files: (.*)$/m.exec(fs.readFileSync(stampOf(repo), 'utf8')) || [])[1] || '';
    const read = (repo: string, rel: string) => (fs.existsSync(path.join(repo, rel)) ? fs.readFileSync(path.join(repo, rel), 'utf8') : null);
    const template = fs.readFileSync(path.join(ROOT, 'stack', 'AGENTS.template.md'), 'utf8').split('__PROJECT_NAME__').join('repo');
    const OLD = '\nRun /project-solve-task first.\n';
    const seeded = seedRun(['install', 'update', 'update', 'update'], 'skill markdown-style\n', {
        args: [['--instructions-at', 'root'], [], ['--instructions-at', 'claude'], ['--instructions-at', 'claude']],
        each: (repo: string, i: number) =>
        {
            const state = { root: read(repo, 'AGENTS.md'), claude: read(repo, '.claude/AGENTS.md'), row: rowOf(repo) };
            if (i === 0)
            {
                // An older release's seed text, the ledger row at its hash: still the stack's.
                fs.appendFileSync(path.join(repo, 'AGENTS.md'), OLD);
                const rows = rowOf(repo).split(',').map((r) => (r.startsWith('AGENTS.md=') ? `AGENTS.md=${hashItem(path.join(repo, 'AGENTS.md'))}` : r));
                fs.writeFileSync(stampOf(repo), fs.readFileSync(stampOf(repo), 'utf8').replace(/^managed-files: .*$/m, `managed-files: ${rows.join(',')}`));
            }
            return state;
        },
    });
    const installed = stepAt(seeded.steps, 0);
    const refreshed = stepAt(seeded.steps, 1);
    const moved = stepAt(seeded.steps, 2);
    const again = stepAt(seeded.steps, 3);
    assert.strictEqual(installed.root, template, outAt(seeded.outs, 0));
    assert.strictEqual(installed.claude, null, 'no second copy under .claude/');
    assert.match(outAt(seeded.outs, 0), /seeded to AGENTS\.md at the project root/);
    assert.match(installed.row, /(^|,)AGENTS\.md=[0-9a-f]+/, 'the root seed is in the ledger');
    assert.strictEqual(refreshed.root, template, `the held root seed takes the release template: ${outAt(seeded.outs, 1)}`);
    assert.match(refreshed.row, /(^|,)AGENTS\.md=[0-9a-f]+/, 'and stays owned');
    assert.deepStrictEqual([moved.root, moved.claude], [null, template], outAt(seeded.outs, 2));
    assert.match(outAt(seeded.outs, 2), /AGENTS\.md -> \.claude\/AGENTS\.md: moved on your answer/);
    assert.strictEqual(moved.row, refreshed.row, 'the ledger row follows the file to its new place');
    assert.deepStrictEqual(again, moved, 'a re-run changes nothing');
    assert.doesNotMatch(outAt(seeded.outs, 3), /moved on your answer/, 'and says nothing');

    const own = seedRun(['install', 'update'], 'skill markdown-style\n', {
        args: [[], ['--instructions-at', 'claude']],
        prepare: (repo: string) => write(repo, 'AGENTS.md', `# the project's own${OLD}`),
        each: (repo: string) => ({ root: read(repo, 'AGENTS.md'), claude: read(repo, '.claude/AGENTS.md'), row: rowOf(repo) }),
    });
    assert.strictEqual(stepAt(own.steps, 0).claude, null, 'nothing seeded beside the project\'s file');
    assert.deepStrictEqual([stepAt(own.steps, 1).root, stepAt(own.steps, 1).claude], [null, `# the project's own${OLD}`], outAt(own.outs, 1));
    assert.doesNotMatch(stepAt(own.steps, 1).row, /(^|,)AGENTS\.md=/, 'a moved file of the project\'s is never the seed');
    assert.match(outAt(own.outs, 1), /!! \.claude\/AGENTS\.md is yours and names 1 old stack name/, 'named, never rewritten');
});

// M1: at local scope the shared settings.json is a file the run never writes - an old seat name only
// it holds is no rename this run made, so it gets a note on every run, never a `renamed:` line.
test('seed update --installed-only --scope local (M1): an old seat deny only settings.json holds is noted, never reported as renamed, and the seat stays off (not copied)', POSIX_ONLY, () =>
{
    const listing = JSON.stringify(['alfred-code', 'serena', 'context7', 'memory'].map((n) => ({ id: `${n}@envoydev`, version: '2.0.0', scope: 'local', enabled: true })));
    const shared = JSON.stringify({ permissions: { deny: ['Agent(alfred-code:ci-failure-diagnoser)'] } }, null, 2);
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        write(repo, '.claude/alfred-code.stamp', 'version: 2.0.0\nsha: 0000000\npicked-skills: markdown-style@alfred-code\npicked-agents: security-auditor@alfred-code\n');
        write(repo, '.claude/settings.json', shared);
    };
    const each = (repo: string) => ({
        sharedRaw: fs.readFileSync(path.join(repo, '.claude', 'settings.json'), 'utf8'),
        local: JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.local.json'), 'utf8')),
    });
    const { steps, outs } = seedRun(['update', 'update'], 'skill markdown-style\n', { plugins: listing, args: ['--installed-only', '--scope', 'local'], prepare, each });
    for (const [i, out] of outs.entries())
    {
        assert.deepStrictEqual(renamedLines(out), [], `run ${i + 1}: nothing this run wrote was renamed\n${out}`);
        assert.match(out, /settings\.json still names Agent\(alfred-code:ci-failure-diagnoser\) - read as issue-diagnoser-ci/, `run ${i + 1}`);
        assert.strictEqual(stepAt(steps, i).sharedRaw, shared, 'a local-scope run never writes the shared file');
        assert.deepStrictEqual((stepAt(steps, i).local.permissions.deny || []).filter((d: string) => /^Agent\(/.test(d)), [], `run ${i + 1}: the run writes no seat row: ${JSON.stringify(stepAt(steps, i).local.permissions)}`);
    }
});

// Shape 3: the full copy route - every skill and seat is a project copy under its old name.
test('seed update --installed-only on the copy route: the old copies become new copies and none is left behind', POSIX_ONLY, () =>
{
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        for (const n of ['project-solve-task', 'project-verify-code', 'markdown-style']) write(repo, `.claude/skills/${n}/SKILL.md`, skill(n));
        for (const n of ['ci-failure-diagnoser', 'security-auditor']) write(repo, `.claude/agents/${n}.md`, `---\nname: ${n}\n---\n`);
        write(repo, '.claude/alfred-code.stamp', 'version: 1.3.0\nsha: 0000000\nhooks-route: copy\n');
    };
    const { result: r, out } = seedRun('update', 'skill markdown-style\n', { env: COPY_ROUTE, args: ['--installed-only'], prepare, inspect });
    for (const n of ['task-solve', 'task-verify-code', 'markdown-style']) assert.ok(r.skills.includes(n), `${n} is copied: ${r.skills.join(' ')}`);
    assert.ok(r.agents.includes('issue-diagnoser-ci') && r.agents.includes('security-auditor'), r.agents.join(' '));
    assert.ok(!r.skills.includes('project-solve-task') && !r.skills.includes('project-verify-code'), `an old skill copy survived: ${r.skills.join(' ')}`);
    assert.ok(!r.agents.includes('ci-failure-diagnoser.md'), `an old seat copy survived: ${r.agents.join(' ')}`);
    const names = (list: string[]) => list.map((e) => e.split('@')[0]);
    assert.ok(names(r.pickedSkills).includes('task-solve') && names(r.pickedAgents).includes('issue-diagnoser-ci'), `${r.pickedSkills} | ${r.pickedAgents}`);
    assert.ok(!names(r.pickedSkills).includes('project-solve-task') && !names(r.pickedAgents).includes('ci-failure-diagnoser'), 'the stamp names no old item');
    assert.strictEqual(renamedLines(out).length, 3, renamedLines(out).join('\n'));
});

test('seed update --installed-only over a 2.0.0 copy install: the three renamed skills arrive under their new names, the old copies go, and a re-run changes nothing', POSIX_ONLY, () =>
{
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        for (const n of Object.keys(V21)) write(repo, `.claude/skills/${n}/SKILL.md`, skill(n));
        write(repo, '.claude/alfred-code.stamp', ['version: 2.0.0', 'sha: 0000000', 'hooks-route: copy', `picked-skills: ${Object.keys(V21).join(',')}`, ''].join('\n'));
    };
    const { steps, outs } = seedRun(['update', 'update'], '', { env: COPY_ROUTE, args: ['--installed-only'], prepare, each: inspect });
    const first = stepAt(steps, 0);
    const second = stepAt(steps, 1);
    for (const [from, to] of Object.entries(V21))
    {
        assert.ok(first.skills.includes(to), `${to} is copied: ${first.skills.join(' ')}`);
        assert.ok(!first.skills.includes(from), `${from} is pruned: ${first.skills.join(' ')}`);
        assert.ok(first.pickedSkills.map((e) => e.split('@')[0]).includes(to), `the stamp picks ${to}: ${first.pickedSkills.join(',')}`);
        assert.ok(!first.pickedSkills.map((e) => e.split('@')[0]).includes(from), `the stamp names no ${from}`);
        assert.strictEqual(renamedLines(outAt(outs, 0)).filter((l) => l === `==> renamed: skill ${from} -> ${to}`).length, 1, renamedLines(outAt(outs, 0)).join('\n'));
    }
    assert.deepStrictEqual(renamedLines(outAt(outs, 1)), []);
    assert.deepStrictEqual([second.pickedSkills, second.skills], [first.pickedSkills, first.skills], 'the re-run changes nothing');
});

test('seed update --installed-only: a seat deny and a skillOverrides key under an old 2.1.0 skill name follow it to the new name', POSIX_ONLY, () =>
{
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        write(repo, '.claude/alfred-code.stamp', 'version: 2.0.0\nsha: 0000000\nhooks-route: copy\n');
        write(repo, '.claude/skills/create-ticket/SKILL.md', skill('create-ticket'));
        write(repo, '.claude/settings.json', JSON.stringify({ skillOverrides: { 'explain-code-tutor': 'off' }, env: { MY_OWN_KEY: 'mine' } }, null, 2));
    };
    const { result: r } = seedRun('update', '', { env: COPY_ROUTE, args: ['--installed-only'], prepare, inspect });
    assert.strictEqual((r.settings.skillOverrides || {})['habits-explain-topic'], 'off', JSON.stringify(r.settings.skillOverrides));
    assert.ok(!('explain-code-tutor' in (r.settings.skillOverrides || {})), JSON.stringify(r.settings.skillOverrides));
    assert.strictEqual(r.settings.env.MY_OWN_KEY, 'mine');
});

test('seed update: a retired skill name whose copy is git-tracked is kept and named, an untracked one is pruned', POSIX_ONLY, () =>
{
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        write(repo, '.claude/skills/plugin-authoring/SKILL.md', skill('plugin-authoring'));
        // the ledger names the copy too: a second route prunes what the last run wrote and this release no longer ships
        write(repo, '.claude/alfred-code.stamp', `version: 2.0.0\nsha: 0000000\nhooks-route: copy\nmanaged-files: skills/plugin-authoring=${hashItem(path.join(repo, '.claude/skills/plugin-authoring'))}\n`);
        write(repo, '.claude/skills/create-ticket/SKILL.md', skill('create-ticket'));
        execFileSync('git', ['add', '-f', '.claude/skills/plugin-authoring/SKILL.md'], { cwd: repo });
    };
    const { steps, outs } = seedRun(['update', 'update'], '', { env: COPY_ROUTE, args: ['--installed-only'], prepare, each: inspect });
    assert.ok(stepAt(steps, 0).skills.includes('plugin-authoring'), `the tracked copy is kept: ${stepAt(steps, 0).skills.join(' ')}`);
    assert.ok(!stepAt(steps, 0).skills.includes('create-ticket'), 'the untracked retired copy is pruned');
    assert.match(outAt(outs, 0), /skill kept \(retired upstream, tracked in git\): plugin-authoring/, outAt(outs, 0));
    assert.ok(stepAt(steps, 1).skills.includes('plugin-authoring'), 'a re-run keeps it too');
    assert.doesNotMatch(outAt(outs, 0), /plugin-authoring removed/, 'the ledger route keeps it as well');
    assert.match(outAt(outs, 0), /skills\/plugin-authoring: kept - .*git tracks it here/, 'and names it');
});

// M3, 2026-10-16: a stack skill copied before the stamp recorded skills carries an OLDER stack heading - the pre-2.1.2
// javascript one below, as 14 and 28 such copies in two installs still held - and was read as the project's own, so no
// update ever touched it. Its heading is in meta/skill-headings.json, so update takes it over; a project's own skill
// under a catalog name, in words of its own, is still kept and never recorded.
const OLD_JAVASCRIPT = '---\nname: javascript\ndescription: "JavaScript language conventions, framework-agnostic - the base layer for all JS-family code. Load before writing or editing any .js, .jsx, .mjs, or .cjs file in any runtime - browser, Node, build script, service worker, extension. Covers ES modules only, named exports and boundary barrels, async/await discipline with cancellation, the two failure channels (returned result vs thrown Error), modern-feature adoption (structuredClone, iterator helpers, Temporal), untrusted-input rules, naming and shape. The type layer (TypeScript, and checked JS via JSDoc) stacks on this baseline in the type-conventions skill where the project has one; frameworks add their own layer above that. Not for C#/.NET or other languages."\n---\n\nan older body that names context7\n';
test('seed update: an unrecorded skill copy under an OLDER stack heading is taken over and recorded; the project\'s own is kept (M3)', POSIX_ONLY, () =>
{
    const { headingOf, headingHash, pastHeadings } = require('./install/skill-headings.mts') as typeof import('./install/skill-headings.mts');
    assert.ok(pastHeadings(ROOT).get('javascript')?.has(headingHash(present(headingOf(OLD_JAVASCRIPT), 'the heading'))), 'the old heading is in meta/skill-headings.json');
    const own = skill('typescript');
    const unrecord = (stamp: string) => fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').replace(/^(library-skills|picked-skills): (.*)$/gm,
        (_: string, k: string, v: string) => `${k}: ${v.split(',').filter((e) => !/^(javascript|typescript)\b/.test(e)).join(',')}`));
    const each = (repo: string, i: number) =>
    {
        const dir = path.join(repo, '.claude', 'skills');
        if (i === 0)
        {
            fs.writeFileSync(path.join(dir, 'javascript', 'SKILL.md'), OLD_JAVASCRIPT);
            fs.writeFileSync(path.join(dir, 'typescript', 'SKILL.md'), own);
            unrecord(path.join(repo, '.claude', 'alfred-code.stamp'));
        }
        return { ...inspect(repo), js: fs.readFileSync(path.join(dir, 'javascript', 'SKILL.md'), 'utf8'), ts: fs.readFileSync(path.join(dir, 'typescript', 'SKILL.md'), 'utf8') };
    };
    const { steps, outs } = seedRun(['install', 'update', 'update'], 'skill javascript\nskill typescript\n', { args: [[], ['--installed-only'], ['--installed-only']], each });
    const first = stepAt(steps, 1);
    const second = stepAt(steps, 2);
    assert.strictEqual(first.js, fs.readFileSync(path.join(ROOT, 'stack', 'skills', 'javascript', 'SKILL.md'), 'utf8'), 'the older copy is the stack\'s current one now');
    assert.ok(first.librarySkills.includes('javascript'), `and recorded: ${first.librarySkills.join(',')}`);
    assert.match(outAt(outs, 1), /taking over a copy the stamp did not record: skill javascript/, outAt(outs, 1));
    assert.strictEqual(first.ts, own, 'the project\'s own typescript is not rewritten');
    assert.ok(![...first.librarySkills, ...first.pickedSkills].some((e) => /^typescript\b/.test(e)), `nor recorded: ${first.librarySkills.join(',')}`);
    assert.match(outAt(outs, 1), /skill kept[^\n]*typescript/, outAt(outs, 1));
    assert.deepStrictEqual([second.js, second.ts, second.librarySkills, second.pickedSkills], [first.js, first.ts, first.librarySkills, first.pickedSkills], 'a re-run changes nothing');
    assert.doesNotMatch(outAt(outs, 2), /taking over a copy/, 'and takes nothing over again');
});

// Audit 2026-10-20 C23: the rule twin of M3. A stack RULE copied before the stamp recorded rules opens with an OLDER
// sentence (markdown-docs has shipped seven openings) and was kept as 'yours', so no update refreshed it and the report
// told the user to rename or remove it. Its opening is in meta/rule-openings.json, so update takes it over; a project's
// own rule under the same file name, in words of its own, is still kept and never recorded.
const OLD_MARKDOWN_DOCS = '---\ndescription: Trigger patch - a content edit to any .md misses the doc skills\' keyword triggers, so this glob routes it.\npaths: ["**/*.md"]\n---\n\nAuthoring or restructuring any .md (README, ADR, runbook) - the FIRST action after this rule attaches is the `markdown-style` Skill call, before the write lands (measured: one session regenerated a generated doc with this rule attached and never loaded it) - skip only when it is already in context this session; its\nan older body\n';
test('seed update: an unrecorded rule copy under an OLDER stack opening is taken over and recorded; the project\'s own rule is kept (C23)', POSIX_ONLY, () =>
{
    const { openingOf, openingHash, pastOpenings } = require('./install/rule-openings.mts') as typeof import('./install/rule-openings.mts');
    assert.ok(pastOpenings(ROOT).get('markdown-docs')?.has(openingHash(present(openingOf(OLD_MARKDOWN_DOCS), 'the opening'))), 'the old opening is in meta/rule-openings.json');
    const own = '---\npaths: ["**/Dockerfile"]\n---\n\nOur own container notes: pin every base image by digest.\n';
    // The state this case protects: a stamp from before library rules, which has no `library-rules:` line at all.
    const unrecord = (stamp: string) => fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').replace(/^library-rules: .*\r?\n/m, ''));
    const rule = (repo: string, name: string) => { try { return fs.readFileSync((require('./install/copy.mts') as CopyApi).ruleAt(repo, name), 'utf8'); } catch { return null; } };
    const libraryRules = (repo: string) => ((/^library-rules: (.*)$/m.exec(fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8')) || [])[1] || '').split(',').map((e) => e.split('=')[0]);
    const each = (repo: string, i: number) =>
    {
        if (i === 0)
        {
            assert.ok(rule(repo, 'markdown-docs') && rule(repo, 'devops-conventions'), 'the install wrote both rules');
            // A pre-stamp install held its rules in .claude/rules (workspace stage 4c moved them to the store).
            const st = path.join(repo, '.alfred', 'stack', 'rules');
            fs.mkdirSync(path.join(repo, '.claude', 'rules'), { recursive: true });
            for (const f of fs.readdirSync(st)) fs.renameSync(path.join(st, f), path.join(repo, '.claude', 'rules', f));
            fs.writeFileSync(path.join(repo, '.claude', 'rules', 'markdown-docs.md'), OLD_MARKDOWN_DOCS);
            fs.writeFileSync(path.join(repo, '.claude', 'rules', 'devops-conventions.md'), own);
            unrecord(path.join(repo, '.claude', 'alfred-code.stamp'));
        }
        return { md: rule(repo, 'markdown-docs'), devops: rule(repo, 'devops-conventions'), lib: libraryRules(repo) };
    };
    const { steps, outs } = seedRun(['install', 'update', 'update'], 'skill markdown-style\nskill devops\nrule markdown-docs\nrule devops-conventions\n', { args: [[], ['--installed-only'], ['--installed-only']], each });
    const first = stepAt(steps, 1);
    const second = stepAt(steps, 2);
    assert.strictEqual(first.md, fs.readFileSync(path.join(ROOT, 'stack', 'rules', 'markdown-docs.md'), 'utf8'), 'the older copy is the stack\'s current one now');
    assert.ok(first.lib.includes('markdown-docs'), `and recorded: ${first.lib.join(',')}`);
    assert.match(outAt(outs, 1), /taking over a copy the stamp did not record: rule markdown-docs/, outAt(outs, 1));
    assert.doesNotMatch(outAt(outs, 1), /rule kept: markdown-docs/, outAt(outs, 1));
    assert.strictEqual(first.devops, own, 'the project\'s own devops-conventions is not rewritten');
    assert.ok(!first.lib.includes('devops-conventions'), `nor recorded: ${first.lib.join(',')}`);
    assert.match(outAt(outs, 1), /!! rule kept: devops-conventions/, outAt(outs, 1));
    assert.deepStrictEqual(second, first, 'a re-run changes nothing');
    assert.doesNotMatch(outAt(outs, 2), /taking over a copy/, 'and takes nothing over again');
});

// installer:F2 - a retired name is pruned only where the stack's own record holds it: a project's own untracked copy under one
// of the generic retired names (skill `frontend`, seat `mobile-implementer.md`, hook `inject-code-style.js`) survives, and a
// copy the ledger records at its hash still goes.
test('seed update (audit F2): a retired skill, seat or hook the record does not hold is the project\'s own and is kept; a recorded, unedited one is pruned', POSIX_ONLY, () =>
{
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        write(repo, '.claude/skills/frontend/SKILL.md', skill('frontend'));
        write(repo, '.claude/agents/mobile-implementer.md', '---\nname: mobile-implementer\n---\nmine\n');
        write(repo, '.claude/hooks/inject-code-style.js', '// mine\n');
        write(repo, '.claude/hooks/require-convention-skill.js', '// the stack wrote this\n');
        write(repo, '.claude/alfred-code.stamp', `version: 2.0.0\nsha: 0000000\nhooks-route: copy\nmanaged-files: hooks/require-convention-skill.js=${hashItem(path.join(repo, '.claude/hooks/require-convention-skill.js'))}\n`);
    };
    const each = (repo: string) => ({
        skill: fs.existsSync(path.join(repo, '.claude/skills/frontend')), agent: fs.existsSync(path.join(repo, '.claude/agents/mobile-implementer.md')),
        mine: fs.existsSync(path.join(repo, '.claude/hooks/inject-code-style.js')), theirs: fs.existsSync(path.join(repo, '.claude/hooks/require-convention-skill.js')),
    });
    const { steps, outs } = seedRun(['update', 'update'], '', { env: COPY_ROUTE, args: ['--installed-only'], prepare, each });
    assert.deepStrictEqual(stepAt(steps, 0), { skill: true, agent: true, mine: true, theirs: false }, outAt(outs, 0));
    assert.match(outAt(outs, 0), /!! skill kept: frontend/, outAt(outs, 0));
    assert.match(outAt(outs, 0), /!! hook kept: inject-code-style\.js/, outAt(outs, 0));
    assert.deepStrictEqual(stepAt(steps, 1), stepAt(steps, 0), 'a re-run changes nothing');
});

// Shape 4 (2.1.0 Task 3): a legacy copy-route install that never wrote a stamp - old-name copies, the stack's
// hooks copied and wired, an old seat, a rule, the stack's env key - and beside them a project's own skill. The
// state is `legacy-unstamped`, update's to take: its picks come off disk under their new names, the old
// copies go, the stamp is written, and the project's own skill is neither touched nor recorded.
function unstampedLegacy(repo: string)
{
    for (const n of ['project-solve-task', 'project-commit-checkpoint', 'project-stack-usage-analyzer', 'markdown-style']) write(repo, `.claude/skills/${n}/SKILL.md`, skill(n));
    // M3: a generic catalog name carrying the stack's own heading (its shipped name and description) is the
    // stack's copy; `markdown-style` above, in words of its own, is the project's (a legacy tree cannot tell).
    write(repo, '.claude/skills/typescript/SKILL.md', fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'skills', 'typescript', 'SKILL.md'), 'utf8').replace(/\n---\n[\s\S]*$/, '\n---\nan older body\n'));
    write(repo, '.claude/skills/my-own-helper/SKILL.md', skill('my-own-helper'));
    for (const n of ['guard-catastrophic-rm', 'guard-read-whole-file', 'hook-prelude']) write(repo, `.claude/hooks/${n}.js`, '// old\n');
    write(repo, '.claude/agents/ci-failure-diagnoser.md', '---\nname: ci-failure-diagnoser\n---\n');
    write(repo, '.claude/rules/alfred-interaction.md');
    write(repo, '.claude/settings.json', JSON.stringify({
        env: { ALFRED_CODE_DOCS_PATH: '.claude/docs', MY_OWN_KEY: 'mine' },
        hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR/.claude/hooks/guard-catastrophic-rm.js"' }] },
            { matcher: 'Bash', hooks: [{ type: 'command', command: 'node my-own-check.js' }] }] },
    }, null, 2));
}
test('seed update --installed-only over an UNSTAMPED legacy install: picks under their new names, old copies gone, the project\'s own skill untouched, and a re-run is quiet', POSIX_ONLY, () =>
{
    const stampLayer = require('./install/stamp-command.mts') as StampApi;
    const before = { state: null as string | null };
    // The first run installs the core and the locked three, so the re-run's listing names them - with no
    // listing at all the read is blind, and a blind read carries the stamp's picks verbatim at the end.
    const listed = JSON.stringify(['alfred-code', 'alfred-navigation', 'alfred-documentation', 'alfred-memory'].map((n) => ({ id: `${n}@envoydev`, version: '2.1.0', scope: 'project', enabled: true })));
    const { steps, outs } = seedRun(['update', 'update'], '', {
        args: ['--installed-only'],
        prepare: (repo: string) => { unstampedLegacy(repo); before.state = stampLayer.installState(repo, { CLAUDE_CONFIG_DIR: path.join(repo, 'no-account') }); },
        each: (repo: string, i: number) =>
        {
            if (i === 0) fs.writeFileSync(path.join(path.dirname(repo), 'plugins.json'), listed);
            return { ...inspect(repo), mine: fs.readFileSync(path.join(repo, '.claude', 'skills', 'my-own-helper', 'SKILL.md'), 'utf8'),
                markdownStyle: fs.readFileSync(path.join(repo, '.claude', 'skills', 'markdown-style', 'SKILL.md'), 'utf8'),
                state: stampLayer.installState(repo, { CLAUDE_CONFIG_DIR: path.join(repo, 'no-account') }) };
        },
    });
    assert.strictEqual(before.state, 'legacy-unstamped');
    const first = stepAt(steps, 0);
    const second = stepAt(steps, 1);
    assert.strictEqual(first.state, 'installed', 'the update wrote the stamp');
    const names = (list: string[]) => list.map((e) => e.split('@')[0]);
    for (const n of ['task-solve', 'habits-commit-checkpoint', 'capture-usage-report', 'typescript'])
        assert.ok(names(first.pickedSkills).includes(n), `${n} is a pick: ${first.pickedSkills.join(',')}`);
    // M3: the generic name in words of its own is never taken over: not a pick, not rewritten, not recorded.
    assert.ok(![...first.pickedSkills, ...first.librarySkills].some((e) => /^markdown-style\b/.test(e)), `markdown-style is recorded: ${first.pickedSkills.join(',')}`);
    assert.strictEqual(first.markdownStyle, skill('markdown-style'), 'the project\'s own markdown-style is not rewritten');
    assert.match(outAt(outs, 0), /skill kept[^\n]*markdown-style/, outAt(outs, 0));
    assert.ok(names(first.pickedAgents).includes('issue-diagnoser-ci'), first.pickedAgents.join(','));
    const old = new Set([...Object.keys(RENAMED.skills), ...Object.keys(RENAMED.agents)]);
    assert.deepStrictEqual([...first.skills, ...first.agents.map((f) => f.replace(/\.md$/, ''))].filter((n) => old.has(n)), [], 'every old copy is pruned');
    assert.ok(first.skills.includes('my-own-helper'), `the project's own skill stays: ${first.skills.join(' ')}`);
    assert.strictEqual(first.mine, skill('my-own-helper'), 'and is not rewritten');
    assert.ok(![...first.pickedSkills, ...first.librarySkills].some((e) => /my-own-helper/.test(e)), 'nor recorded as a stack pick');
    // The key held the old default over no docs at all - nothing moves, and the retired key goes (2.8.0).
    assert.strictEqual(first.settings.env.ALFRED_CODE_DOCS_PATH, undefined, 'the retired key goes');
    assert.match(outAt(outs, 0), /env: ALFRED_CODE_DOCS_PATH '\.claude\/docs' removed \(the docs root is \.alfred\/docs\)/, outAt(outs, 0));
    assert.strictEqual(first.settings.env.MY_OWN_KEY, 'mine');
    const wired = JSON.stringify(first.settings.hooks || {});
    assert.ok(!wired.includes('.claude/hooks/guard-'), `the old copy's wiring goes with its file: ${wired}`);
    assert.ok(wired.includes('node my-own-check.js'), `the project's own hook stays wired: ${wired}`);
    assert.strictEqual(renamedLines(outAt(outs, 0)).length, 4, renamedLines(outAt(outs, 0)).join('\n'));
    assert.deepStrictEqual(renamedLines(outAt(outs, 1)), [], 'the re-run has nothing left to rename');
    assert.deepStrictEqual([second.pickedSkills, second.pickedAgents, second.skills, second.agents, second.settings], [first.pickedSkills, first.pickedAgents, first.skills, first.agents, first.settings], 'the re-run changes nothing');
});

// A project's own skill alone is no install to update: --installed-only refuses it as it refuses an empty tree.
test('seed update --installed-only: a project holding only its own skills is not installed', POSIX_ONLY, () =>
{
    const { code, err, result } = seedRun('update', '', {
        args: ['--installed-only'], failOk: true,
        prepare: (repo: string) => { for (const n of ['my-own-helper', 'another-one']) write(repo, `.claude/skills/${n}/SKILL.md`, skill(n)); },
        inspect: (repo: string) => ({ stamp: fs.existsSync(path.join(repo, '.claude', 'alfred-code.stamp')), skills: fs.readdirSync(path.join(repo, '.claude', 'skills')).sort() }),
    });
    assert.strictEqual(code, 1, err);
    assert.match(err, /--installed-only found nothing installed/);
    assert.deepStrictEqual(result, { stamp: false, skills: ['another-one', 'my-own-helper'] });
});

// A selection line - a walk's file or an --add / --drop - naming an old item names the new one.
test('seed install --selection and update --add: a line naming an old item installs the new one', POSIX_ONLY, () =>
{
    const { result: r, out } = seedRun('install', 'skill markdown-style\nskill project-stack-usage-analyzer\nagent ci-failure-diagnoser\nrule markdown-docs\n', { inspect });
    assert.ok(r.pickedSkills.includes('capture-usage-report') && r.skills.includes('capture-usage-report'), `${r.pickedSkills} | ${r.skills}`);
    assert.ok(r.pickedAgents.includes('issue-diagnoser-ci') && r.agents.includes('issue-diagnoser-ci'), `${r.pickedAgents} | ${r.agents}`);
    assert.ok(renamedLines(out).includes('==> renamed: skill project-stack-usage-analyzer -> capture-usage-report'), out);

    const listing = JSON.stringify([{ id: 'alfred-code@envoydev', version: '2.0.0', scope: 'project', enabled: true }]);
    const prepare = (repo: string) =>
    {
        write(repo, '.claude/rules/alfred-interaction.md');
        write(repo, '.claude/alfred-code.stamp', 'version: 2.0.0\nsha: 0000000\npicked-skills: markdown-style@alfred-code\npicked-agents: security-auditor@alfred-code\n');
    };
    const add = seedRun('update', 'skill markdown-style\n', { plugins: listing, args: ['--installed-only', '--add', 'skill project-stack-usage-analyzer'], prepare, inspect });
    assert.ok(add.result.skills.includes('capture-usage-report'), add.result.skills.join(' '));
    assert.ok(!add.out.includes('names nothing this release ships'), 'an old name is carried, never reported as unknown');

    // M3: a --drop naming the old item drops the new one - its copy, its pick, a seat's switch-off.
    const drop = seedRun(['install', 'update'], 'skill markdown-style\nskill capture-usage-report\nagent issue-diagnoser-ci\nrule markdown-docs\n', {
        plugins: listing, args: [[], ['--installed-only', '--drop', 'skill project-stack-usage-analyzer', '--drop', 'agent ci-failure-diagnoser']], each: inspect,
    });
    const before = stepAt(drop.steps, 0);
    const after = stepAt(drop.steps, 1);
    assert.ok(before.skills.includes('capture-usage-report') && before.pickedAgents.includes('issue-diagnoser-ci'), 'the install carries both');
    assert.ok(!after.skills.includes('capture-usage-report') && !after.pickedSkills.includes('capture-usage-report'), `the dropped copy and pick are gone: ${after.skills} | ${after.pickedSkills}`);
    assert.ok(!after.pickedAgents.some((e) => /diagnoser/.test(e)), after.pickedAgents.join(','));
    assert.ok(!after.agents.includes('issue-diagnoser-ci'), `the dropped seat's copy is gone: ${after.agents}\n${outAt(drop.outs, 1)}`);
    assert.deepStrictEqual(((after.local.permissions || {}).deny || []).filter((d: string) => /^Agent\(/.test(d)), [], 'and no row names it');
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
        if (/^docs\/[^/]*-evidence\.md$/.test(rel) || rel === 'docs/ecc-comparison-2026-09-20.md' || rel === 'scripts/install-renames.test.mts' || rel === 'scripts/fixtures/retired-rules.js') return;
        // the user's hand-kept diagram of the scorer's plan, drawn before the stack-modes rename: a record of its time
        if (rel === 'docs/habits-scorer-flow.html') return;
        // recorded transcripts are what a session wrote at the time, and the conformance readers match the name they hold
        // (the stack-modes spec of 2026-10-27, AC10) - only that one old name, nowhere else; the review_load matcher in
        // meta/conformance.json also keeps the capture names merged into capture-quality, which old transcripts hold (2026-10-29)
        const recorded = /^scripts\/fixtures\/conformance\//.test(rel) || rel === 'scripts/conformance.test.mts' || rel === 'meta/conformance.json';
        const buf = fs.readFileSync(full);
        if (buf.includes(0)) return;
        let text = buf.toString('utf8');
        if (rel === 'meta/stack-manifest.json') { const m = JSON.parse(text) as Record<string, unknown>; delete m.retired; delete m.renamed; delete m.renamedTopics; text = JSON.stringify(m, null, 2); }
        text.split('\n').forEach((line, i) =>
        {
            const found = line.match(old);
            if (!found) return;
            if (recorded && found.every((n) => ['habits-output-scorer', 'mode-output-scorer', 'output-scorer'].includes(n) || (rel === 'meta/conformance.json' && pairs[n] === 'capture-quality'))) return;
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

// C3 (R133 b): at local scope settings.json is never written, so an old-keyed skillOverrides there was
// neither re-keyed nor reported - the switch-off silently stopped applying. The deny half's shape: the
// new key goes into settings.local.json with the same value, and one line names the shared entry.
test('settings writer: at local scope an old skillOverrides key in settings.json is set under the new name in settings.local.json, with a line (C3)', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-c3-'));
    try
    {
        const sharedFile = path.join(dir, 'settings.json');
        const localFile = path.join(dir, 'settings.local.json');
        const shared = { skillOverrides: { 'project-quality-loop': 'off', 'project-architecture-quality-loop': 'off', 'my-own-skill': 'off' } };
        fs.writeFileSync(sharedFile, JSON.stringify(shared));
        fs.writeFileSync(localFile, JSON.stringify({ skillOverrides: { 'loop-architecture-quality': 'on' } }));
        const logs: string[] = [];
        const opts = { file: localFile, renamed: RENAMED, inheritedOverrides: shared.skillOverrides, note: (m: string) => assert.fail(m) };
        writeSettings({ ...opts, log: (m: string) => logs.push(m) });
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(localFile, 'utf8')).skillOverrides, { 'loop-architecture-quality': 'on', 'loop-code-quality': 'off' }, 'the user\'s switch-off stopped applying');
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(sharedFile, 'utf8')), shared, 'settings.json is never written at local scope');
        const text = logs.join('\n');
        assert.match(text, /settings\.local\.json: settings\.json still names skillOverrides project-quality-loop - set as loop-code-quality in settings\.local\.json; a local-scope run never writes settings\.json, a project-scope update re-keys it/);
        assert.doesNotMatch(text, /project-architecture-quality-loop/, 'a new name the local file already sets wins, silently');
        const before = fs.readFileSync(localFile, 'utf8');
        const again: string[] = [];
        writeSettings({ ...opts, log: (m: string) => again.push(m) });
        assert.strictEqual(fs.readFileSync(localFile, 'utf8'), before, 'a re-run writes nothing');
        assert.doesNotMatch(again.join('\n'), /still names skillOverrides/, 'a re-run says nothing');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 2026-10-29 (capture-quality, spec 5.2): three captures merged into one skill, so first-wins would let one part's 'off'
// switch off all three. A merged name takes a value only when every part has a spelling present and all agree.
const QUALITY_TOPICS_OF = {
    'capture-architecture-quality': 'architecture-quality', 'alfred-capture-architecture-quality': 'architecture-quality', 'project-architecture-quality-analyzer': 'architecture-quality',
    'capture-code-quality': 'code-quality', 'alfred-capture-code-quality': 'code-quality',
    'capture-test-coverage': 'test-coverage-quality', 'alfred-capture-test-coverage': 'test-coverage-quality', 'project-test-coverage-analyzer': 'test-coverage-quality',
};
const MERGED = {
    skills: { ...Object.fromEntries(Object.keys(QUALITY_TOPICS_OF).map((k) => [k, 'capture-quality'])), 'loop-test-coverage': 'loop-test-coverage-quality' },
    agents: {}, rules: {}, mcps: {}, hooks: {}, topics: QUALITY_TOPICS_OF,
};
const CURRENT_THREE = { 'capture-architecture-quality': 'off', 'capture-code-quality': 'off', 'capture-test-coverage': 'off' };

function overridesAfter(overrides: Record<string, string>)
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-merged-'));
    try
    {
        const file = path.join(dir, 'settings.json');
        fs.writeFileSync(file, JSON.stringify({ skillOverrides: overrides }));
        const logs: string[] = [];
        writeSettings({ file, renamed: MERGED, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        return { overrides: JSON.parse(fs.readFileSync(file, 'utf8')).skillOverrides, logs: logs.join('\n') };
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('the renamed map carries renamedTopics as renamed.topics, each key a renamed skill', () =>
{
    const { topics, skills } = loadManifest(ROOT).renamed;
    assert.ok(topics && typeof topics === 'object' && !Array.isArray(topics), 'renamed.topics is an object');
    for (const old of Object.keys(topics)) assert.ok(Object.hasOwn(skills, old), `${old} is a renamed skill`);
});

test('skillOverrides merge: one part off alone is not carried', () =>
{
    const r = overridesAfter({ 'capture-test-coverage': 'off', 'my-own-skill': 'off' });
    assert.deepStrictEqual(r.overrides, { 'my-own-skill': 'off' }, 'no capture-quality key, the old key gone');
    assert.match(r.logs, /skillOverrides capture-test-coverage \('off'\) not carried - capture-quality holds three captures; set capture-quality yourself to switch them all/);
});

test('skillOverrides merge: all three off are carried', () =>
{
    assert.deepStrictEqual(overridesAfter({ ...CURRENT_THREE }).overrides, { 'capture-quality': 'off' });
});

test('skillOverrides merge: a mixed spelling counts per part', () =>
{
    const r = overridesAfter({ 'alfred-capture-code-quality': 'off', 'capture-architecture-quality': 'off', 'capture-test-coverage': 'off' });
    assert.deepStrictEqual(r.overrides, { 'capture-quality': 'off' });
});

test('skillOverrides merge: one off and one on are not carried', () =>
{
    const r = overridesAfter({ ...CURRENT_THREE, 'capture-code-quality': 'on' });
    assert.deepStrictEqual(r.overrides, {});
    for (const old of Object.keys(CURRENT_THREE)) assert.match(r.logs, new RegExp(`skillOverrides ${old} \\('(off|on)'\\) not carried`), old);
});

test('skillOverrides merge: a non-off value follows the same rule', () =>
{
    const r = overridesAfter({ 'capture-code-quality': 'user-invocable-only' });
    assert.deepStrictEqual(r.overrides, {});
    assert.match(r.logs, /skillOverrides capture-code-quality \('user-invocable-only'\) not carried/);
});

test('skillOverrides merge: the new key already set stays, the old key goes', () =>
{
    assert.deepStrictEqual(overridesAfter({ 'capture-quality': 'on', 'capture-test-coverage': 'off' }).overrides, { 'capture-quality': 'on' });
});

test('skillOverrides merge: a one-to-one rename is carried as today', () =>
{
    const r = overridesAfter({ 'loop-test-coverage': 'off' });
    assert.deepStrictEqual(r.overrides, { 'loop-test-coverage-quality': 'off' });
    assert.match(r.logs, /skillOverrides loop-test-coverage re-keyed loop-test-coverage-quality/);
});

test('skillOverrides merge: the local inherited path takes the same test', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-merged-local-'));
    try
    {
        const sharedFile = path.join(dir, 'settings.json');
        const localFile = path.join(dir, 'settings.local.json');
        const run = (shared: Record<string, string>) =>
        {
            fs.writeFileSync(sharedFile, JSON.stringify({ skillOverrides: shared }));
            fs.writeFileSync(localFile, JSON.stringify({ env: {} }));
            const before = fs.readFileSync(sharedFile, 'utf8');
            const logs: string[] = [];
            writeSettings({ file: localFile, renamed: MERGED, inheritedOverrides: shared, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
            assert.strictEqual(fs.readFileSync(sharedFile, 'utf8'), before, 'settings.json is never written at local scope');
            return { local: JSON.parse(fs.readFileSync(localFile, 'utf8')), logs: logs.join('\n') };
        };
        const alone = run({ 'capture-test-coverage': 'off' });
        assert.strictEqual(alone.local.skillOverrides, undefined, 'nothing set in settings.local.json');
        assert.match(alone.logs, /capture-test-coverage.* - a project-scope update applies the rule there/);
        const all = run({ ...CURRENT_THREE });
        assert.deepStrictEqual(all.local.skillOverrides, { 'capture-quality': 'off' });
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 2026-10-29 (capture-awareness, spec 5.2): an umbrella's parts are the manifest's umbrellaParts, so an umbrella with a
// part no old name had can never carry; a spelling with no topic row is an older name of the umbrella itself and keeps
// the plain re-key. Invented names: `u` with parts a, b, c, two part spellings and one plain one.
const UMB = { skills: { 'old-a': 'u', 'old-b': 'u' }, agents: {}, rules: {}, mcps: {}, hooks: {}, topics: { 'old-a': 'a', 'old-b': 'b' }, parts: { u: ['a', 'b', 'c'] } };
const UMB2 = { ...UMB, parts: { u: ['a', 'b'] } };
const PLAIN = { ...UMB, skills: { ...UMB.skills, 'old-plain': 'u' } };
const NO_SWITCH = (old: string, value: string, tail: string) => `  !! settings.json: skillOverrides ${old}: '${value}' has no key after the merge - u has no per-part switch; ${tail}`;
function overridesWith(renamed: RenamedMap, overrides: Record<string, string>)
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-umbrella-'));
    try
    {
        const file = path.join(dir, 'settings.json');
        fs.writeFileSync(file, JSON.stringify({ skillOverrides: overrides }));
        const logs: string[] = [];
        writeSettings({ file, renamed, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        return { overrides: JSON.parse(fs.readFileSync(file, 'utf8')).skillOverrides, logs };
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
function localWith(renamed: RenamedMap, shared: Record<string, string>)
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-umbrella-local-'));
    try
    {
        const sharedFile = path.join(dir, 'settings.json');
        const localFile = path.join(dir, 'settings.local.json');
        fs.writeFileSync(sharedFile, JSON.stringify({ skillOverrides: shared }));
        fs.writeFileSync(localFile, JSON.stringify({ env: {} }));
        const before = fs.readFileSync(sharedFile, 'utf8');
        const logs: string[] = [];
        writeSettings({ file: localFile, renamed, inheritedOverrides: shared, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        assert.strictEqual(fs.readFileSync(sharedFile, 'utf8'), before, 'settings.json is never written at local scope');
        return { overrides: JSON.parse(fs.readFileSync(localFile, 'utf8')).skillOverrides, logs };
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const naming = (logs: string[], old: string) => logs.filter((l) => new RegExp(`skillOverrides ${old}\\b`).test(l));

test('mergedOverride reads the umbrella\'s parts', () =>
{
    const { mergedOverride } = require('./install/settings.mts') as typeof import('./install/settings.mts');
    const both = { 'old-a': 'off', 'old-b': 'off' };
    assert.strictEqual(mergedOverride(both, 'u', UMB).carry, false, 'part c has no spelling');
    assert.deepStrictEqual(mergedOverride(both, 'u', UMB2), { carry: true, value: 'off', olds: ['old-a', 'old-b'] });
    assert.deepStrictEqual(mergedOverride({ ...both, 'old-plain': 'off' }, 'u', { ...PLAIN, parts: UMB2.parts }).olds, ['old-a', 'old-b'], 'a plain spelling is no part\'s old name');
});

test('an older plain spelling keeps the plain re-key beside a topic row', () =>
{
    const alone = overridesWith(PLAIN, { 'old-plain': 'off' });
    assert.deepStrictEqual(alone.overrides, { u: 'off' });
    assert.ok(alone.logs.some((l) => /skillOverrides old-plain re-keyed u/.test(l)), alone.logs.join('\n'));
    const beside = overridesWith(PLAIN, { 'old-plain': 'off', 'old-a': 'on' });
    assert.deepStrictEqual(beside.overrides, { u: 'off' }, 'the merge loop first, then the plain value carries');
    // the line names the value the plain spelling carries, never 'unset' over a key the next loop sets (3.5.0 review M1)
    assert.deepStrictEqual(beside.logs.filter((l) => l.includes('!!')), [NO_SWITCH('old-a', 'on', 'it takes \'off\' from old-plain')]);
});

test('a part not carried beside an older plain spelling names what the plain spelling carries', () =>
{
    const r = overridesWith({ ...MERGED, skills: { ...MERGED.skills, 'old-quality': 'capture-quality' } }, { 'capture-test-coverage': 'off', 'old-quality': 'on' });
    assert.deepStrictEqual(r.overrides, { 'capture-quality': 'on' });
    assert.ok(r.logs.some((l) => /capture-test-coverage \('off'\) not carried - capture-quality holds three captures; it takes 'on' from old-quality/.test(l)), r.logs.join('\n'));
});

test('an umbrella that cannot carry names each old key once', () =>
{
    const r = overridesWith(UMB, { 'old-a': 'off' });
    assert.deepStrictEqual(r.overrides, {}, 'no old-a and no u');
    assert.deepStrictEqual(naming(r.logs, 'old-a'), [NO_SWITCH('old-a', 'off', 'it stays unset')]);
    const set = overridesWith(UMB, { u: 'on', 'old-a': 'off' });
    assert.deepStrictEqual(set.overrides, { u: 'on' }, 'u untouched');
    assert.deepStrictEqual(naming(set.logs, 'old-a'), [NO_SWITCH('old-a', 'off', 'it stays \'on\'')]);
});

test('capture-quality\'s carry is unchanged', () =>
{
    const { renamed } = loadManifest(ROOT);
    assert.deepStrictEqual(overridesWith(renamed, { ...CURRENT_THREE }).overrides, { 'capture-quality': 'off' });
    const alone = overridesWith(renamed, { 'capture-test-coverage': 'off' });
    assert.deepStrictEqual(alone.overrides, {});
    assert.ok(alone.logs.some((l) => /skillOverrides capture-test-coverage \('off'\) not carried - capture-quality holds three captures; set capture-quality yourself to switch them all/.test(l)), alone.logs.join('\n'));
});

test('the umbrella rule holds on the local inherited path', () =>
{
    const none = localWith(UMB, { 'old-a': 'off', 'old-b': 'off' });
    assert.strictEqual(none.overrides, undefined, 'nothing set in settings.local.json');
    for (const old of ['old-a', 'old-b'])
    {
        const lines = naming(none.logs, old);
        assert.strictEqual(lines.length, 1, `${old} named once: ${none.logs.join('\n')}`);
        assert.match(present(lines[0], 'the line'), /!! settings\.local\.json: .*u has no per-part switch; nothing set in settings\.local\.json/);
    }
    assert.deepStrictEqual(localWith(UMB2, { 'old-a': 'off', 'old-b': 'off' }).overrides, { u: 'off' });
    assert.deepStrictEqual(localWith(PLAIN, { 'old-plain': 'off' }).overrides, { u: 'off' });
    const beside = localWith(PLAIN, { 'old-plain': 'off', 'old-a': 'on' });
    assert.deepStrictEqual(beside.overrides, { u: 'off' });
    assert.strictEqual(naming(beside.logs, 'old-a').length, 1);
    assert.match(present(naming(beside.logs, 'old-a')[0], 'the line'), /u has no per-part switch; u takes 'off' from old-plain in settings\.local\.json/);
    const { renamed } = loadManifest(ROOT);
    assert.deepStrictEqual(localWith(renamed, { ...CURRENT_THREE }).overrides, { 'capture-quality': 'off' });
    assert.ok(localWith(renamed, { 'capture-test-coverage': 'off' }).logs.some((l) => /capture-test-coverage.* - a project-scope update applies the rule there/.test(l)));
});

// Spec A4: beside an older skill copy the hooks read an old capture name by its words, never from a list - this file is
// the test home allowed to spell the names.
test('qualityPart reads every old capture spelling by its words, and agrees with the manifest\'s renamedTopics', () =>
{
    const { qualityPart } = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');
    for (const [old, part] of Object.entries(QUALITY_TOPICS_OF))
    {
        assert.strictEqual(qualityPart(old, 'anything'), part, old);
        assert.strictEqual(qualityPart(`alfred-code:${old}`, ''), part, `${old} namespaced`);
    }
    for (const [old, part] of Object.entries(RENAMED.topics))
        if (RENAMED.skills[old] === 'capture-quality') assert.strictEqual(qualityPart(old, ''), part, `${old} (renamedTopics)`);
    // qualityPart is capture-quality's alone: no capture-architecture spelling reads as its architecture-quality part, the
    // longer name never matched inside the shorter (spec section 4's boundary).
    for (const other of ['capture-architecture', 'alfred-capture-architecture', 'project-architecture-analyzer', 'capture-project-code-style', 'capture-awareness', 'loop-code-quality', 'loop-architecture-quality', 'code-quality-analyzer', 'test-coverage-analyzer', 'task-solve'])
        assert.strictEqual(qualityPart(other, 'code'), '', other);
});

// The coverage loop's first name, on an older copy, is the same review: one kind, one result-line proof (spec 4).
test('the coverage loop\'s old name shares its new name\'s review kind and proof', () =>
{
    const { reviewKind, reviewProof, REVIEW_SKILL } = require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts');
    const olds = Object.keys(RENAMED.skills).filter((k) => RENAMED.skills[k] === 'loop-test-coverage-quality' && !/^(alfred|project)-/.test(k));
    assert.ok(olds.length >= 1, 'the map renames the loop');
    for (const old of olds)
    {
        assert.strictEqual(reviewKind(old), 'loop-test-coverage-quality', old);
        assert.ok(REVIEW_SKILL.test(old) && REVIEW_SKILL.test(`alfred-code:${old}`), old);
        assert.strictEqual(reviewProof(`alfred-code:${old}`), 'outcome', old);
    }
});

// Spec 5.3: a merged old name standing as a command takes its part's topic word, so `/capture-test-coverage src` still
// runs the coverage part; a path or a plain mention takes the bare new name.
function respelledSeed(text: string)
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-topic-'));
    try
    {
        write(dir, '.claude/AGENTS.md', text);
        const logs: string[] = [];
        selection.respellRenamed({ projectRoot: dir, renamed: MERGED, owned: () => true, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        return fs.readFileSync(path.join(dir, '.claude', 'AGENTS.md'), 'utf8');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('respell: the command form takes the topic', () =>
{
    const before = ['/capture-test-coverage at a line start', 'Run /capture-test-coverage src next.', 'Or `/capture-test-coverage`.', 'Or "/capture-code-quality".', 'Or (/capture-architecture-quality).', ''].join('\n');
    assert.strictEqual(respelledSeed(before), [
        '/capture-quality test-coverage-quality at a line start', 'Run /capture-quality test-coverage-quality src next.',
        'Or `/capture-quality test-coverage-quality`.', 'Or "/capture-quality code-quality".', 'Or (/capture-quality architecture-quality).', '',
    ].join('\n'));
});

// 2026-10-29 (capture-awareness, spec section 4): the code-style and architecture captures merged into capture-awareness, so
// each old command takes its part's topic word, never a bare `/capture-awareness src` the router reads as a sibling; and
// `capture-architecture` inside `capture-architecture-quality` is never re-spelled on its own.
test('respell: the seven old names respell to their part', () =>
{
    const awareness = Object.entries(RENAMED.topics).filter(([old]) => RENAMED.skills[old] === 'capture-awareness');
    assert.strictEqual(awareness.length, 7, 'the two captures and their five older spellings');
    const renamed = { ...MERGED, skills: { ...MERGED.skills, ...Object.fromEntries(awareness.map(([old]) => [old, 'capture-awareness'])) },
        topics: { ...MERGED.topics, ...Object.fromEntries(awareness) } };
    const respell = (text: string) =>
    {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-aware-'));
        try
        {
            write(dir, '.claude/AGENTS.md', text);
            selection.respellRenamed({ projectRoot: dir, renamed, owned: () => true, log: () => {}, note: (m: string) => assert.fail(m) });
            return fs.readFileSync(path.join(dir, '.claude', 'AGENTS.md'), 'utf8');
        }
        finally { fs.rmSync(dir, { recursive: true, force: true }); }
    };
    for (const [old, part] of awareness) assert.strictEqual(respell(`Run /${old} src next.\n`), `Run /capture-awareness ${part} src next.\n`, old);
    assert.strictEqual(respell('Run /capture-architecture-quality src, then /capture-architecture src.\n'),
        'Run /capture-quality architecture-quality src, then /capture-awareness architecture src.\n');
});

test('respell: a path and a plain mention take the bare name', () =>
{
    const before = ['See .claude/skills/capture-test-coverage/ for it.', 'Or `.claude/skills/capture-test-coverage`.', 'Load the capture-code-quality skill.', '/capture-test-coverage/x is a path.', 'Run /loop-test-coverage after it.', ''].join('\n');
    assert.strictEqual(respelledSeed(before), [
        'See .claude/skills/capture-quality/ for it.', 'Or `.claude/skills/capture-quality`.', 'Load the capture-quality skill.', '/capture-quality/x is a path.', 'Run /loop-test-coverage-quality after it.', '',
    ].join('\n'));
});

test('respell: a fenced line in the project\'s own file is planned with the topic form', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-topic-own-'));
    try
    {
        write(dir, '.claude/AGENTS.md', ['# Notes', '```bash', '/capture-test-coverage src', '```', ''].join('\n'));
        const plan = selection.respellOwnPlan({ projectRoot: dir, renamed: MERGED });
        assert.deepStrictEqual(plan.map((r) => [r.line, r.after, r.names]), [[3, '/capture-quality test-coverage-quality src', [['capture-test-coverage', 'capture-quality test-coverage-quality']]]]);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('seed: a local-scope update carries settings.json\'s old skillOverrides key into settings.local.json under the new name (C3)', POSIX_ONLY, () =>
{
    const { out, result } = seedRun('install', 'skill markdown-style\n', {
        args: ['--scope', 'local'],
        prepare: (repo: string) =>
        {
            fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
            fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ skillOverrides: { 'project-quality-loop': 'off' } }));
        },
        inspect: (repo: string) => ({
            shared: JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.json'), 'utf8')),
            local: JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.local.json'), 'utf8')),
        }),
    });
    assert.deepStrictEqual(result.local.skillOverrides, { 'loop-code-quality': 'off' });
    assert.deepStrictEqual(result.shared, { skillOverrides: { 'project-quality-loop': 'off' } }, 'a local-scope run never writes settings.json');
    assert.match(out, /settings\.local\.json: settings\.json still names skillOverrides project-quality-loop - set as loop-code-quality in settings\.local\.json/, out);
});

// R129 (burn-down 2026-11-04): an old key whose new name was already set was dropped, yet logged 're-keyed'.
test('a dropped skillOverrides key is logged dropped, never re-keyed', () =>
{
    const plainKey = overridesWith(PLAIN, { 'old-plain': 'off', u: 'on' });
    assert.deepStrictEqual(plainKey.overrides, { u: 'on' });
    assert.deepStrictEqual(naming(plainKey.logs, 'old-plain'), ["  settings.json: skillOverrides old-plain ('off') dropped - u already holds 'on'"]);
    const merged = overridesWith(UMB2, { 'old-a': 'off', 'old-b': 'off', u: 'on' });
    assert.deepStrictEqual(merged.overrides, { u: 'on' });
    assert.deepStrictEqual([...naming(merged.logs, 'old-a'), ...naming(merged.logs, 'old-b')], [
        "  settings.json: skillOverrides old-a ('off') dropped - u already holds 'on'",
        "  settings.json: skillOverrides old-b ('off') dropped - u already holds 'on'",
    ]);
    assert.ok(![...plainKey.logs, ...merged.logs].some((l) => /re-keyed/.test(l)));
});
