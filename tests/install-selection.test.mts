// THE SELECTION OF THE NODE SEED - Phase 7, T4b.
//
// The filter is what stands between a walk's answers and a project's files, and its safety property
// is an intersection: a name the manifest does not carry can never be installed, so a user-authored
// skill or rule is safe by construction. The adoption rules are the other half - what an UPDATE
// pulls in that the target never asked for, and what it deliberately does not.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ruleAt } from '../scripts/install/copy.mts';
import { loadManifest, stackNames } from '../scripts/install/manifest.mts';
import type { Manifest } from '../scripts/install/manifest-types.mts';
import * as sel from '../scripts/install/selection.mts';
import type { Lists, Picked, ReadBack, Routes, Settings } from '../scripts/install/selection.mts';
import { compareVersions } from '../scripts/install/source.mts';
import { stampPath } from '../scripts/install/stamp-command.mts';
import { formerCore, placement } from '../scripts/plugin-placement.mts';
import { POSIX_ONLY, seedRun, stepAt as itemAt } from '../scripts/seed-sandbox.mts';
import { realLong } from '../scripts/test-paths.mts';
import { computeClosure, emitSelectionFile } from '../scripts/stack-select-command.mts';
import type { Graph } from '../scripts/stack-select-command.mts';
import recommendations from '../meta/recommendations.json' with { type: 'json' };
import graphJson from '../meta/stack-graph.json' with { type: 'json' };
import stackManifest from '../meta/stack-manifest.json' with { type: 'json' };

type Log = (message: string) => void;
// The always set of meta/recommendations.json, as the selection reads it.
type Always = Record<string, string[] | undefined>;
// A plugin listing row as `claude plugin list --json` writes it, every field set.
interface ListingRow { name: string; marketplace: string; scope: string; version?: string; enabled: boolean }
const GRAPH: Graph = graphJson;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'install-selection-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const LISTS: Required<Lists> = {
    skills: ['aspnet|project-aspnet', 'web|project-angular'],
    plugins: ['claude-hud@claude-plugins-official', 'csharp-lsp@claude-plugins-official'],
    mcps: ['alfred-navigation|-- uvx serena', 'browser|-- npx pw'],
    agents: ['ng-implementer.md::sonnet', 'security-auditor.md::opus'],
    rules: ['alfred-security.md::x', 'markdown-docs.md::y'],
    hooks: ['guard-read-whole-file.js::Read', 'guard-read-whole-file.js::Bash', 'docs-session.js::SessionStart'],
};

let seq = 0;
function target({ skills = [], agents = [], rules = [], hooks = [] }: { skills?: string[]; agents?: string[]; rules?: string[]; hooks?: string[] } = {}): string
{
    const claudeDir = path.join(TMP, `t-${seq++}`, '.claude');
    for (const s of skills)
    {
        fs.mkdirSync(path.join(claudeDir, 'skills', s), { recursive: true });
        fs.writeFileSync(path.join(claudeDir, 'skills', s, 'SKILL.md'), '# s\n');
    }
    const put = (dir: string, names: string[], ext: string): void =>
    {
        if (!names.length) return;
        fs.mkdirSync(path.join(claudeDir, dir), { recursive: true });
        for (const n of names) fs.writeFileSync(path.join(claudeDir, dir, `${n}${ext}`), '# x\n');
    };
    put('agents', agents, '.md');
    put('rules', rules, '.md');
    put('hooks', hooks, '.js');
    return claudeDir;
}

// --- the filter -----------------------------------------------------------

test('filter: only the named entries survive, and the manifest is the ceiling', () =>
{
    // 'skill project-invented' is not a manifest name, so it can never be installed - which is what
    // keeps a project's own skill folder safe from this filter.
    const picked = sel.parseSelection('skill project-aspnet\nplugin claude-hud\nmcp alfred-navigation\nagent ng-implementer\nrule alfred-security\nhook docs-session\nskill project-invented\n');
    const out = sel.applySelection(LISTS, picked);
    assert.deepStrictEqual(out.skills, ['aspnet|project-aspnet']);
    assert.deepStrictEqual(out.plugins, ['claude-hud@claude-plugins-official']);
    assert.deepStrictEqual(out.mcps, ['alfred-navigation|-- uvx serena']);
    assert.deepStrictEqual(out.agents, ['ng-implementer.md::sonnet']);
    assert.deepStrictEqual(out.rules, ['alfred-security.md::x']);
    assert.deepStrictEqual(out.hooks, ['docs-session.js::SessionStart']);
});

test('filter: a selection with NO hook lines keeps every hook', () =>
{
    // Hooks joined the walk later, so a file written before that layer must keep its
    // install-everything behaviour.
    const out = sel.applySelection(LISTS, sel.parseSelection('skill project-aspnet\n'));
    assert.deepStrictEqual(out.hooks, LISTS.hooks);
    assert.deepStrictEqual(out.skills, ['aspnet|project-aspnet']);
});

test('filter: comments, blank lines and stray whitespace are not names', () =>
{
    const picked = sel.parseSelection('# a walk wrote this\n\n  skill project-aspnet  \n#skill project-angular\n');
    const out = sel.applySelection(LISTS, picked);
    assert.deepStrictEqual(out.skills, ['aspnet|project-aspnet']);
});

test('filter: a hook wired twice is kept or dropped as ONE name', () =>
{
    const out = sel.applySelection(LISTS, sel.parseSelection('hook guard-read-whole-file\n'));
    assert.deepStrictEqual(out.hooks, ['guard-read-whole-file.js::Read', 'guard-read-whole-file.js::Bash']);
});

test('plan: the dry run prints six lines and counts a twice-wired hook once', () =>
{
    const lines = sel.renderPlan(LISTS);
    assert.strictEqual(lines.length, 6);
    assert.strictEqual(lines[0], 'plan skills: project-aspnet project-angular');
    assert.strictEqual(lines[5], 'plan hooks: guard-read-whole-file docs-session');
    assert.strictEqual(sel.renderPlan({}).join('\n').split('\n')[0], 'plan skills:');
});

// --- deriving from the target --------------------------------------------

test('derive: skills, agents, rules and hooks are read off disk', () =>
{
    const dir = target({ skills: ['project-aspnet'], agents: ['ng-implementer'], rules: ['alfred-security'], hooks: ['docs-session'] });
    const lines = sel.deriveFromDisk({ claudeDir: dir, knownPlugins: [] });
    for (const want of ['skill project-aspnet', 'agent ng-implementer', 'rule alfred-security', 'hook docs-session'])
        assert.ok(lines.includes(want), `${want} missing from ${lines.join(', ')}`);
});

test('derive: the plan-status engine is never read back as a hook pick (PF1)', () =>
{
    const dir = target({ hooks: ['docs-session', 'plan-status', 'handoff', 'quality-run'] });
    assert.deepStrictEqual(sel.deriveFromDisk({ claudeDir: dir, knownPlugins: [] }).filter((l) => l.startsWith('hook ')), ['hook docs-session']);
});

test('derive: a link reads as the item it points at; a dangling one is none', { skip: process.platform === 'win32' }, () =>
{
    const dir = target({});
    const real = target({ skills: ['project-aspnet'], agents: ['ng-implementer'] });
    fs.mkdirSync(path.join(dir, 'skills'), { recursive: true }); fs.mkdirSync(path.join(dir, 'agents'), { recursive: true });
    fs.symlinkSync(path.join(real, 'skills', 'project-aspnet'), path.join(dir, 'skills', 'project-aspnet'));
    fs.symlinkSync(path.join(real, 'agents', 'ng-implementer.md'), path.join(dir, 'agents', 'ng-implementer.md'));
    fs.symlinkSync(path.join(real, 'agents', 'gone.md'), path.join(dir, 'agents', 'gone.md'));
    fs.symlinkSync(path.join(real, 'skills', 'gone'), path.join(dir, 'skills', 'gone'));
    const lines = sel.deriveFromDisk({ claudeDir: dir, knownPlugins: [] });
    assert.deepStrictEqual(lines.filter((l) => /^(skill|agent) /.test(l)).sort(), ['agent ng-implementer', 'skill project-aspnet']);
});

test('derive: generated project-owned files and the engine modules are NOT items', () =>
{
    // The captures rewrite alfred-project-* and project-code-style; docs.js / memory.js are
    // engines and hook-prelude.mts the shared gate module - none of them is a hook.
    const dir = target({
        rules: ['alfred-security', 'alfred-agent-awareness', 'project-code-style'],
        hooks: ['docs-session', 'docs', 'memory', 'hook-prelude', 'fresh-session', 'shell-writes', 'hidden-chars', 'shell-guards', 'file-guards'],
    });
    const lines = sel.deriveFromDisk({ claudeDir: dir, knownPlugins: [] });
    assert.deepStrictEqual(lines.filter((l) => l.startsWith('rule ')), ['rule alfred-security']);
    assert.deepStrictEqual(lines.filter((l) => l.startsWith('hook ')), ['hook docs-session']);
});

// R56: `.claude/hooks/` is the user's folder too. With the shipped catalog to go by, only a STACK hook
// is a hook item - a user's own file there is never read back as an unknown `hook` pick, which
// configure and validate then offered to drop and the hooks layer counted every stack hook against.
test('derive: with the shipped catalog, only a stack hook is a hook item - a user\'s own file is none (R56)', () =>
{
    const dir = target({ hooks: ['docs-session', 'my-own-check', 'docs'] });
    const lines = sel.deriveFromDisk({ claudeDir: dir, knownPlugins: [], shippedHooks: ['docs-session', 'guard-catastrophic-rm'] });
    assert.deepStrictEqual(lines.filter((l) => l.startsWith('hook ')), ['hook docs-session']);
    const own = target({ hooks: ['my-own-check'] });
    assert.deepStrictEqual(sel.deriveFromDisk({ claudeDir: own, knownPlugins: [], shippedHooks: ['docs-session'] }), [], 'a lone user file is no install evidence');
});

// Task 3 (2.1.0): `.claude/skills`, `agents` and `rules` are the project's folders too. With the stack's
// names to go by - the catalog, the renamed map's old names and the retired lists - only a stack name is an
// item: a project's own skill was read back as a pick, and alone it made --installed-only claim an install.
test('derive: with the stack\'s names, a project\'s own skill, seat or rule is no item - old and retired names still are', () =>
{
    const known = stackNames(MANIFEST);
    const oldSkill = Object.keys(known.renamedSkills)[0];
    assert.ok(oldSkill !== undefined, 'the manifest renames a skill');
    const dir = target({ skills: ['markdown-style', oldSkill, 'my-own-helper'], agents: ['security-auditor', 'my-own-seat'], rules: ['alfred-security', 'my-own-rule'] });
    const lines = sel.deriveFromDisk({ claudeDir: dir, knownPlugins: [], known });
    assert.deepStrictEqual(lines.filter((l) => /^(skill|agent|rule) /.test(l)).sort(),
        ['agent security-auditor', 'rule alfred-security', `skill ${oldSkill}`, 'skill markdown-style'].sort());
    const own = target({ skills: ['my-own-helper'], agents: ['my-own-seat'], rules: ['my-own-rule'] });
    assert.deepStrictEqual(sel.deriveFromDisk({ claudeDir: own, knownPlugins: [], known }), [], 'the project\'s own files are no install evidence');
    assert.ok(sel.deriveFromDisk({ claudeDir: own, knownPlugins: [] }).includes('skill my-own-helper'), 'with no names to go by every folder is read, as before');
});

test('read-back: a project holding only its own skill is no install', () =>
{
    const claudeDir = target({ skills: ['my-own-helper'] });
    const r = sel.readBack({ claudeDir, listing: [], settings: {}, routes: ALL, manifest: MANIFEST, sourceDir: ROOT_DIR, always: {} });
    assert.strictEqual(r.installed, false, r.lines.join(', '));
});

test('derive: a skill folder without a SKILL.md is not a skill', () =>
{
    const dir = target({ skills: ['project-aspnet'] });
    fs.mkdirSync(path.join(dir, 'skills', 'half-written'), { recursive: true });
    assert.deepStrictEqual(sel.deriveFromDisk({ claudeDir: dir, knownPlugins: [] }).filter((l) => l.startsWith('skill ')),
        ['skill project-aspnet']);
});

// Until 2.10.1 a registered server read back as an `mcp` line (the four engines folded onto `browser`); the stack ships no
// server since, so the read takes no server list, and a server's plugin row - the stack's old one or the user's own - is no
// plugin the manifest knows.
test('derive: a registered MCP server is no selection line', () =>
{
    const lines = sel.deriveFromDisk({
        claudeDir: target({ skills: ['x'] }),
        plugins: ['alfred-navigation@envoydev', 'chrome-control@envoydev', 'firefox-control@envoydev', 'my-own@y'],
        knownPlugins: MANIFEST.plugins,
    });
    assert.deepStrictEqual(lines, ['skill x']);
});

test('derive: only KNOWN plugins are taken from the listing, and none listed is none picked', () =>
{
    const dir = target({ skills: ['x'] });
    const known = ['claude-hud@claude-plugins-official', 'csharp-lsp@claude-plugins-official'];
    const got = sel.deriveFromDisk({ claudeDir: dir, plugins: ['claude-hud@x', 'someone-elses@y'], knownPlugins: known });
    assert.deepStrictEqual(got.filter((l) => l.startsWith('plugin ')), ['plugin claude-hud']);
    // update INSTALLS an absent plugin, so a manifest-set fallback put all five on a project whose
    // user picked none - a listing that names none of them, or one that could not be read.
    for (const plugins of [[], ['alfred-code@envoydev']])
        assert.deepStrictEqual(sel.deriveFromDisk({ claudeDir: dir, plugins, knownPlugins: known }).filter((l) => l.startsWith('plugin ')), [], JSON.stringify(plugins));
});

test('derive: the nothing-installed guard reads the FILE layers only', () =>
{
    // A machine-level plugin listing, or a shared .mcp.json, is no evidence that THIS target has an
    // install - a bare `any lines` test could never fail, because the plugin fallback always adds some.
    assert.strictEqual(sel.hasInstall(['plugin claude-hud', 'mcp alfred-navigation']), false);
    assert.strictEqual(sel.hasInstall(['plugin claude-hud', 'rule alfred-security']), true);
});

// --- adoption -------------------------------------------------------------

test('adopt-hooks: every shipped hook reaches an install that HAS hooks', () =>
{
    // A hook the release added is invisible to a disk scan - measured: the commit gate reached zero
    // of three consuming projects.
    const logs: string[] = [];
    const out = sel.adoptHooks({
        lines: ['hook docs-session'],
        catalog: ['docs-session.js::SessionStart', 'guard-ungated-commit.js::Bash'],
        shippedBefore: [], log: (m: string) => logs.push(m),
    });
    assert.ok(out.includes('hook guard-ungated-commit'), out.join(', '));
    assert.ok(logs.some((m) => /adopting hook guard-ungated-commit/.test(m)), logs.join(' | '));
});

test('adopt-hooks: a hook the PREVIOUS stamp shipped and disk no longer has stays out', () =>
{
    const logs: string[] = [];
    const out = sel.adoptHooks({
        lines: ['hook docs-session'],
        catalog: ['docs-session.js::SessionStart', 'communication-reminder.js::Stop'],
        shippedBefore: ['docs-session', 'communication-reminder'], log: (m: string) => logs.push(m),
    });
    assert.ok(!out.includes('hook communication-reminder'), 'a deliberate drop was re-adopted');
    assert.ok(logs.some((m) => /was dropped from this install/.test(m)), logs.join(' | '));
});

test('adopt-hooks: an install with NO hooks adopts none', () =>
{
    assert.deepStrictEqual(sel.adoptHooks({ lines: ['rule alfred-security'], catalog: ['docs-session.js::SessionStart'] }),
        ['rule alfred-security']);
});

test('adopt-always: the locked baseline is adopted with NO drop exception - and no server, which none is since 2.10.1', () =>
{
    // A stamp that named the shipped list once read as a drop of everything, and a locked rule
    // never arrived - so the always set ignores the stamp entirely.
    const logs: string[] = [];
    const out = sel.adoptAlways({
        lines: ['rule markdown-docs', 'mcp alfred-navigation'],
        always: { rules: ['alfred-security', 'alfred-interaction'], mcps: ['alfred-memory'] },
        log: (m: string) => logs.push(m),
    });
    assert.ok(out.includes('rule alfred-security') && out.includes('rule alfred-interaction'), out.join(', '));
    assert.ok(!out.includes('mcp alfred-memory'), 'an older always list\'s server is never adopted');
    assert.strictEqual(logs.filter((m) => /adopting/.test(m)).length, 2);
});

test('adopt-always: a layer this install does not carry at all stays absent', () =>
{
    const out = sel.adoptAlways({
        lines: ['rule markdown-docs'],
        always: { rules: ['alfred-security'], mcps: ['navigation', 'memory'] },
    });
    assert.ok(!out.some((l) => l.startsWith('mcp ')), 'servers were adopted into an install that registers none');
});

// THE --installed-only READ-BACK, whole (Phase 8 T1). On the plugin routes `.claude/` holds only the
// extras, so the seats, hooks and MCP entries are read back from the state those routes write - and
// NOTHING is written back for a surface the run found no evidence of: a failed `claude plugin list`
// once turned into all thirteen hooks switched off and the eight core seats denied, for good.
const ROOT_DIR = path.join(import.meta.dirname, '..');
const MANIFEST = loadManifest(ROOT_DIR);
const ALL: Routes = { skills: true, hooks: true };
// The hooks copy route beside plugin-carried skills (the mixed route), and the full copy route.
const MIXED: Routes = { hooks: false, skills: true };
const FULL_COPY: Routes = { hooks: false, skills: false };
const ALWAYS: Always = recommendations.always;
// The hook names the manifest ships, with no extension and each once.
const shippedHooks = (manifest: Manifest): string[] => [...new Set(manifest.catalogs.hooks.map((entry) => entry.replace(/::.*$/s, '').replace(/\.js$/, '')))];
const row = (id: string, extra: Partial<ListingRow> = {}): ListingRow =>
{
    const [name = '', marketplace = ''] = id.split('@');
    return { name, marketplace, scope: 'project', version: '1', enabled: true, ...extra };
};
// The hook lines of a read-back, in its order.
const hookLines = (r: ReadBack): string[] => r.lines.filter((l) => l.startsWith('hook '));

interface ReadBackCaseOptions
{
    listing?: ListingRow[]; settings?: Settings; routes?: Routes; hooks?: string[]; stampPicked?: Picked | null; stampHooks?: string[];
    lastHooksRoute?: string | null; marketplace?: string; seatsRoute?: string | null; log?: Log;
}
function readBackCase({ listing = [], settings = {}, routes = ALL, hooks = [], stampPicked, stampHooks = [], lastHooksRoute = null, marketplace, seatsRoute, log }: ReadBackCaseOptions = {}): ReadBack
{
    const claudeDir = target({ rules: ['alfred-security'], hooks });
    return sel.readBack({
        claudeDir, listing, settings, routes, manifest: MANIFEST, sourceDir: ROOT_DIR,
        stampHooks, lastHooksRoute, always: {}, stampPicked, marketplace, seatsRoute, log,
    });
}

// The hooks ride the core (2.0.0, 'Fold into core'): the core's row is what says the hooks arrive
// through a plugin - there is no hooks entry to list.
test('read-back: a healthy listing reads seats and hooks back, an older release\'s server entry as no line, and answers both surfaces', () =>
{
    const r = readBackCase({
        listing: [row('alfred-code@envoydev'), row('alfred-navigation@envoydev')],
        settings: { permissions: { deny: ['Agent(alfred-code:security-auditor)'] }, env: { ALFRED_CODE_HOOKS_OFF: 'communication-reminder' } },
    });
    assert.ok(r.lines.includes('agent evidence-gatherer') && !r.lines.includes('agent security-auditor'));
    assert.ok(r.lines.includes('hook docs-session') && !r.lines.includes('hook communication-reminder'));
    assert.ok(!r.lines.some((l) => l.startsWith('mcp ')), r.lines.join(', '));
    assert.deepStrictEqual(r.answered, { hooks: true, agents: true });
});

test('read-back: an EMPTY listing (the CLI failed) answers neither surface of a 2.1 install - nothing is switched off', () =>
{
    const claudeDir = target({ rules: ['alfred-security'] });
    const r = sel.readBack({ claudeDir, listing: [], settings: {}, routes: ALL, manifest: MANIFEST, sourceDir: ROOT_DIR, always: ALWAYS,
        stampPicked: { skills: [], agents: ['aspnet-implementer@alfred-code'] }, seatsRoute: 'plugin' });
    assert.ok(r.installed, 'the rules on disk still prove an install');
    assert.deepStrictEqual(r.answered, { hooks: false, agents: false }, 'its seats ride the core - on no disk');
    // Before 2.1.0 (no `seats-route:`) every seat but the always ones was a disk copy: the disk answers.
    const older = readBackCase({ listing: [] });
    assert.deepStrictEqual(older.answered, { hooks: false, agents: true });
    assert.ok(!older.lines.some((l) => /^hook /.test(l)));
});

test('read-back: a plugin-route install with nothing on disk is still an install - its own project entries prove it', () =>
{
    // Every pick carried by an entry and no rule copied (a hand selection) left `.claude/` empty of
    // skills, seats, rules and hooks, and the update refused with 'found nothing installed'.
    const bare = (listing: ListingRow[]): ReadBack => sel.readBack({
        claudeDir: target({}), listing, settings: {}, routes: ALL, manifest: MANIFEST, sourceDir: ROOT_DIR, always: {},
    });
    const project = bare([row('alfred-code@envoydev'), row('alfred-navigation@envoydev')]);
    assert.ok(project.installed, 'the project-scoped entries were not read as an install');
    assert.ok(project.lines.some((l) => l.startsWith('hook ')) && !project.lines.some((l) => l.startsWith('mcp ')), project.lines.join(', '));
    assert.ok(bare([row('alfred-code@envoydev', { scope: 'local' })]).installed, 'a local-scope entry is this project too');
    // An ACCOUNT-scope entry is every project's - reading it as this one's would install into a
    // project the stack never touched.
    assert.strictEqual(bare([row('alfred-code@envoydev', { scope: 'user' })]).installed, false);
    assert.strictEqual(bare([row('alfred-navigation@envoydev', { enabled: false })]).installed, false, 'a parked entry is no install');
    // The core is locked on: its listing flag can read false for a moved project-scope core that runs (S22).
    assert.strictEqual(bare([row('alfred-code@envoydev', { enabled: false })]).installed, true, 'a listed core is an install whatever its flag');
    assert.strictEqual(bare([row('alfred-code@other-market')]).installed, false, 'another marketplace is not ours');
});

test('read-back: copied hooks on disk still answer the hooks surface without the core listed', () =>
{
    const r = readBackCase({ listing: [], hooks: ['guard-read-whole-file'] });
    assert.strictEqual(r.answered.hooks, true);
});

test('read-back: a PARKED core still answers the hooks, and an older release\'s engine entries read back as no line', () =>
{
    const r = readBackCase({ listing: [
        row('alfred-code@envoydev', { enabled: false }),
        row('firefox-control@envoydev', { enabled: false }), row('webkit-control@envoydev'),
    ] });
    assert.strictEqual(r.answered.hooks, true, 'the core carrying the hooks is locked on - HOOKS_OFF is the hook state, not its listing flag (S22)');
    assert.ok(!r.lines.some((l) => l.startsWith('mcp ')), r.lines.join(', '));
});

test('read-back: the core reads as enabled whatever the listing flag says (S22) - only an item\'s own off-switch holds', () =>
{
    // No `seats-route:` in the stamp: a 2.0.x install, whose core carried the always closure.
    const core = formerCore();
    const seat = 'code-style-analyzer';
    assert.ok(core.agents.includes(seat) && core.skills.includes('markdown-style'), 'fixture: the core carries both');
    const stale = { enabled: false };
    const r = readBackCase({
        listing: [row('alfred-code@envoydev', stale)],
        settings: { permissions: { deny: [`Agent(alfred-code:${seat})`] }, env: { ALFRED_CODE_HOOKS_OFF: 'communication-reminder' } },
    });
    assert.deepStrictEqual(r.parked, [], 'the core is not parked by its flag');
    assert.deepStrictEqual(r.answered, { hooks: true, agents: true });
    assert.ok(r.lines.includes('skill markdown-style'), r.lines.join(', '));
    assert.ok(!r.lines.includes(`agent ${seat}`), 'the denied seat stays off');
    assert.ok(r.lines.includes('hook docs-session') && !r.lines.includes('hook communication-reminder'), 'HOOKS_OFF still holds');
    assert.deepStrictEqual(sel.leftOut({ parked: r.parked, deny: r.deny }), [`agent ${seat}`], 'only the denied seat is left out - no core item for the flag');
    const inv = sel.planInventory({ lists: {}, listing: [row('alfred-code@envoydev', stale), row('csharp-lsp@claude-plugins-official', stale)], answered: r.answered, pluginCatalog: ['csharp-lsp'] });
    assert.deepStrictEqual(inv.plugins_disabled, ['csharp-lsp'], 'validate shows no DISABLED row for the core');
});

test('read-back: a claude-hud the user disabled stays parked for configure, and validate proposes no enable for it', () =>
{
    const off = { enabled: false };
    const inv = sel.planInventory({ lists: {}, listing: [row('claude-hud@claude-hud', off), row('csharp-lsp@claude-plugins-official', off)], answered: { hooks: false, agents: false }, pluginCatalog: ['claude-hud', 'csharp-lsp'] });
    assert.deepStrictEqual(inv.plugins_disabled, ['csharp-lsp'], 'no DISABLED row - its accept action would be an enable');
    assert.deepStrictEqual(inv.parked_plugins, ['claude-hud', 'csharp-lsp'], 'configure keeps it parked (derive-state keep-parked)');
    assert.ok(!inv.plugins.some((p) => p.name === 'claude-hud'), 'never read back as installed');
});

test('read-back: another marketplace\'s same-named plugin is never read as a stack pick', () =>
{
    const r = readBackCase({ listing: [row('alfred-code@envoydev'), row('sentry@claude-plugins-official', { scope: 'user' }), row('playwright@claude-plugins-official')] });
    assert.ok(!r.lines.includes('mcp sentry') && !r.lines.includes('mcp browser'), r.lines.filter((l) => l.startsWith('mcp ')).join(','));
});


test('read-back: a malformed deny or env block reads as absent, never aborts the update', () =>
{
    const r = readBackCase({ listing: [row('alfred-code@envoydev')], settings: { permissions: { deny: { oops: 1 } }, env: 'x' } });
    assert.ok(r.lines.includes('agent security-auditor'));
});

test('read-back: a stamp with no picked lines (an older install) takes what the enabled entries carry as picked', () =>
{
    const listing = [row('alfred-code@envoydev')];
    const older = readBackCase({ listing, stampPicked: null, seatsRoute: 'plugin', settings: { permissions: { deny: ['Agent(alfred-code:security-auditor)'] } } });
    assert.ok(older.closeFrom.includes('agent aspnet-implementer') && older.closeFrom.includes('agent evidence-gatherer'), 'carried by the enabled core');
    assert.ok(!older.closeFrom.includes('agent security-auditor'), 'a denied seat is no pick');
    const current = readBackCase({ listing, stampPicked: { skills: [], agents: [] }, seatsRoute: 'plugin' });
    assert.ok(!current.closeFrom.includes('agent aspnet-implementer'), 'a stamp that recorded its picks is the answer, even an empty one');
    const blind = readBackCase({ listing: [], stampPicked: null, seatsRoute: 'plugin' });
    assert.ok(!blind.closeFrom.some((l) => /^(skill|agent) /.test(l)), 'no listing - nothing to adopt');
});

test('addLines: --add unions well-formed lines once, and logs each', () =>
{
    const logs: string[] = [];
    const out = sel.addLines(['rule alfred-security'], ['rule sql-conventions', 'rule alfred-security'], (m: string) => logs.push(m));
    assert.deepStrictEqual(out, ['rule alfred-security', 'rule sql-conventions']);
    assert.strictEqual(logs.length, 1);
    assert.match(itemAt(logs, 0), /adding rule sql-conventions/);
});

// The read-back CLOSED through the graph, as the frozen twin does - found missing from the Node seed
// in Phase 8 T3: a dependency a new release introduced, or one an --add pulls in, never arrived. The
// closure runs over what the user PICKED (disk, the stamp's picked lines, --add), never over what an
// entry merely carries: closing those would re-add an MCP the walk let the user drop.

test('closeLines: a picked rule pulls in what it requires, logged as required', () =>
{
    const logs: string[] = [];
    const out = sel.closeLines(['rule dotnet-repair-agents'], { from: ['rule dotnet-repair-agents'], graph: GRAPH, log: (m: string) => logs.push(m) });
    const want = computeClosure(GRAPH, { rules: ['dotnet-repair-agents'] }).agents;
    assert.ok(want.length > 0, 'the fixture rule requires seats');
    for (const a of want) assert.ok(out.includes(`agent ${a}`), `missing agent ${a}`);
    assert.ok(logs.some((l) => /^installed-only: required: agent /.test(l)), logs.join('\n'));
});

test('closeLines: a skill an entry merely CARRIES pulls in nothing, and hook lines pass through untouched', () =>
{
    // No shipped skill needs a server since 2026-10-24, so the fixture graph gives one an edge.
    const graph: Graph = structuredClone(GRAPH);
    const [needy, node] = Object.entries(graph.skills)[0] ?? [];
    assert.ok(needy !== undefined && node !== undefined, 'the graph holds a skill');
    graph.skills[needy] = { ...node, mcps: ['some-server'] };
    assert.ok(computeClosure(graph, { skills: [needy] }).mcps.length > 0, 'the fixture skill needs an MCP');
    const lines = [`skill ${needy}`, 'hook none', 'skill my-own-skill'];
    const out = sel.closeLines(lines, { from: ['hook none', 'skill my-own-skill'], graph });
    assert.deepStrictEqual(out, lines, 'no closure over a carried-only skill; the user\'s own item and hook none survive');
});

test('closeLines: no graph is a logged no-op, never a crash', () =>
{
    const logs: string[] = [];
    assert.deepStrictEqual(sel.closeLines(['rule x'], { from: ['rule x'], graph: null, log: (m: string) => logs.push(m) }), ['rule x']);
    assert.match(itemAt(logs, 0), /closure skipped/);
});

test('read-back: closeFrom is the picked set - disk and the stamp - never an item the core merely carries', () =>
{
    const claudeDir = target({ skills: ['markdown-style'], rules: ['alfred-security'] });
    const r = sel.readBack({ claudeDir, listing: [row('alfred-code@envoydev')], settings: {}, routes: ALL, manifest: MANIFEST, sourceDir: ROOT_DIR, always: {},
        stampPicked: { skills: ['markdown-style'], agents: ['security-auditor@alfred-code'] }, seatsRoute: 'plugin' });
    assert.ok(r.closeFrom.includes('rule alfred-security') && r.closeFrom.includes('skill markdown-style'), 'disk');
    assert.ok(r.closeFrom.includes('agent security-auditor'), 'the stamp');
    assert.ok(!r.lines.includes('agent evidence-gatherer') && !r.closeFrom.includes('agent evidence-gatherer'), 'carried by the core, never picked');
    // A stamp from before 2.1.0: what its core carried ran here, and is copies and allowed seats from now
    // on - so it is recorded as picked in the same run, or the next run's stamp would differ.
    const older = readBackCase({ listing: [row('alfred-code@envoydev')], stampPicked: { skills: ['markdown-style'], agents: [] } });
    assert.ok(older.closeFrom.includes('agent evidence-gatherer') && older.closeFrom.includes('skill habits-done-gate'), older.closeFrom.join(','));
});

test('closeLines: a requirement never switches back on a denied seat - it is left out and said; a parked core holds no seat or skill to park', () =>
{
    const logs: string[] = [];
    const seats = computeClosure(GRAPH, { rules: ['dotnet-repair-agents'] }).agents;
    const out = sel.closeLines(['rule dotnet-repair-agents'], { from: ['rule dotnet-repair-agents'], graph: GRAPH, parked: ['alfred-code'], log: (m: string) => logs.push(m) });
    for (const a of seats) assert.ok(out.includes(`agent ${a}`), `the seat ${a} is a library copy: no parked entry holds it back`);
    assert.ok(!logs.some((l) => /is parked here/.test(l)), logs.join('\n'));
    assert.ok(out.includes('skill task-solve-cross'), 'a library skill has no entry to be parked');
    const denyLogs: string[] = [];
    const out2 = sel.closeLines(['rule dotnet-repair-agents'], { from: ['rule dotnet-repair-agents'], graph: GRAPH, deny: [`Agent(alfred-code-dotnet:${seats[0]})`], log: (m) => denyLogs.push(m) });
    assert.ok(!out2.includes(`agent ${seats[0]}`), 'the denied seat stayed out');
    assert.ok(denyLogs.some((l) => /left out, switched off in permissions.deny/.test(l)));
});

test('read-back: after the walk\'s None, a hook a new release adds stays off too', () =>
{
    const shipped = shippedHooks(MANIFEST);
    const before = shipped.slice(1);   // the last release shipped all but the first
    const r = readBackCase({ listing: [row('alfred-code@envoydev')], settings: { env: { ALFRED_CODE_HOOKS_OFF: before.join(',') } }, stampHooks: before });
    assert.deepStrictEqual(r.lines.filter((l) => l.startsWith('hook ')), ['hook none']);
    const some = readBackCase({ listing: [row('alfred-code@envoydev')], settings: { env: { ALFRED_CODE_HOOKS_OFF: before.slice(1).join(',') } }, stampHooks: before });
    assert.ok(some.lines.includes(`hook ${shipped[0]}`), 'only a full None holds - a partial switch-off lets a new hook arrive');
});

// A hook the user added to ALFRED_CODE_HOOKS_OFF by hand while its copy stayed on disk is read as switched off, not picked: no
// line for it, and on a copy route it comes back as `offCopies`, which the update applies like `--drop 'hook <name>'` (copy and
// wiring go, the off-list as the route writes it). Measured on the copy routes and over v3.14.2: the copy was a pick, the list went empty.
test('read-back: a copied hook the stored off-list names whole reads as off - a part entry or another hook changes nothing', () =>
{
    const copy = MIXED;
    const core = row('alfred-code@envoydev');
    const messages: string[] = [];
    const whole = readBackCase({ listing: [core], routes: copy, hooks: ['guard-read-whole-file', 'docs-session'], stampHooks: ['guard-read-whole-file', 'docs-session'],
        lastHooksRoute: 'copy', settings: { env: { ALFRED_CODE_HOOKS_OFF: 'guard-read-whole-file' } }, log: (m) => messages.push(m) });
    assert.ok(!whole.lines.includes('hook guard-read-whole-file'), 'no line for the hook the off-list names');
    assert.ok(!whole.closeFrom.includes('hook guard-read-whole-file'), 'and none to close over');
    assert.ok(whole.lines.includes('hook docs-session'), 'a copied hook the list does not name is still a pick');
    assert.ok(messages.includes('installed-only: hook guard-read-whole-file is copied here but ALFRED_CODE_HOOKS_OFF names it - read as switched off'), messages.join('\n'));
    assert.deepStrictEqual(whole.offCopies, ['guard-read-whole-file'], 'a copy route hands the copied-but-off hooks back as drops');
    assert.strictEqual(messages.filter((m) => m.includes('guard-read-whole-file')).length, 1, messages.join('\n'));
    const silent: string[] = [];
    const unstamped = readBackCase({ listing: [core], routes: copy, hooks: ['communication-reminder', 'docs-session'], stampHooks: [], lastHooksRoute: 'copy',
        settings: { env: { ALFRED_CODE_HOOKS_OFF: 'communication-reminder' } }, log: (m) => silent.push(m) });
    assert.ok(!unstamped.lines.includes('hook communication-reminder'), 'a stamp that never shipped the hook does not adopt it back');
    assert.ok(!silent.some((m) => /was dropped from this install/.test(m)), `adoption says nothing for it: ${silent.join(' | ')}`);
    const viaPlugin = readBackCase({ listing: [core], routes: ALL, hooks: ['guard-read-whole-file', 'docs-session'], lastHooksRoute: 'copy', stampHooks: ['guard-read-whole-file', 'docs-session'],
        settings: { env: { ALFRED_CODE_HOOKS_OFF: 'guard-read-whole-file' } } });
    assert.deepStrictEqual(viaPlugin.offCopies, [], 'the plugin route keeps no copies, so nothing to drop');
    const part = readBackCase({ listing: [core], routes: copy, hooks: ['guard-ungated-commit'], lastHooksRoute: 'copy',
        settings: { env: { ALFRED_CODE_HOOKS_OFF: 'guard-ungated-commit:push' } } });
    assert.ok(part.lines.includes('hook guard-ungated-commit') && part.closeFrom.includes('hook guard-ungated-commit'), 'a part entry stands no whole hook down');
    const renamed = readBackCase({ listing: [core], routes: copy, hooks: ['communication-reminder', 'docs-session'], lastHooksRoute: 'copy',
        settings: { env: { ALFRED_CODE_HOOKS_OFF: 'guard-answer-length' } } });
    assert.ok(!renamed.lines.includes('hook communication-reminder'), 'an old spelling reads as the new name');
    assert.ok(hookLines(renamed).includes('hook docs-session'));
});

// Review M3: a copy-route install whose user dropped EVERY hook has none on disk, and the read-back
// took that for 'every hook' - the update copied and wired all of them back (measured at b825638 too).
// Ruling R55: only the stamp's `hooks-route: copy` says the None was a choice. A leftover prelude is no
// evidence - a plugin-route stint, or one before 2.0.0 pruned it, leaves it behind.
test('read-back: a copy-route install that kept no hook reads back `hook none` only when its stamp says the copy route ran last', () =>
{
    const shipped = shippedHooks(MANIFEST);
    const core = row('alfred-code@envoydev');
    for (const routes of [MIXED, FULL_COPY])
    {
        const r = readBackCase({ listing: [core], routes, hooks: ['hook-prelude'], stampHooks: shipped, lastHooksRoute: 'copy' });
        assert.deepStrictEqual(hookLines(r), ['hook none'], JSON.stringify(routes));
        assert.strictEqual(r.answered.hooks, true);
        const newer = readBackCase({ listing: [core], routes, stampHooks: shipped.slice(1), lastHooksRoute: 'copy' });
        assert.deepStrictEqual(hookLines(newer), ['hook none'], 'a hook this release added stays off with the rest');
    }
    const copy = MIXED;
    for (const lastHooksRoute of [null, 'plugin'])
    {
        const bare = readBackCase({ listing: [core], routes: copy, hooks: ['hook-prelude', 'fresh-session'], stampHooks: shipped, lastHooksRoute });
        assert.deepStrictEqual(hookLines(bare), [], `${lastHooksRoute}: a leftover prelude is no None - nothing stored, every hook stays on`);
        const stored = readBackCase({ listing: [core], routes: copy, hooks: ['hook-prelude'], stampHooks: shipped, lastHooksRoute,
            settings: { env: { ALFRED_CODE_HOOKS_OFF: 'communication-reminder' } } });
        assert.deepStrictEqual(hookLines(stored).sort(), shipped.filter((h) => h !== 'communication-reminder').map((h) => `hook ${h}`).sort(),
            `${lastHooksRoute}: the stored off list is kept`);
    }
    const plugin = readBackCase({ listing: [core], hooks: ['hook-prelude'], stampHooks: shipped, lastHooksRoute: 'copy' });
    assert.ok(!plugin.lines.includes('hook none'), 'the plugin route reads its hooks from the core and ALFRED_CODE_HOOKS_OFF');
});

// N4 (Task 18b fix round 2): R94 infers the last route as 'copy' from a stored switch, but only the
// literal stamp line makes an EMPTY folder a None (R55). An older copy install - the switch stored false,
// no route line, no hook left on disk, nothing named off - reads as every hook on, never as `hook none`
// with every guard silent.
test('read-back: a stored copy-route switch under a stamp with no hooks route never makes an empty folder a None (R55, N4)', () =>
{
    const shipped = shippedHooks(MANIFEST);
    const core = row('alfred-code@envoydev');
    for (const routes of [MIXED, FULL_COPY])
    {
        const r = readBackCase({ listing: [core], routes, hooks: ['hook-prelude'], stampHooks: shipped, lastHooksRoute: null, settings: { env: { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' } } });
        assert.deepStrictEqual(hookLines(r), [], 'ALFRED_CODE_HOOKS_VIA_PLUGIN=false, no route line: nothing stored is every hook, never a None');
        assert.strictEqual(r.answered.hooks, false);
    }
});

// m8 (fix round 5): stack hooks on disk under a stamp that says 'plugin' are a copy-route switch that
// died part way - the plugin route prunes every copy - so they are set aside for the stored list.
// m12 (Task 16b): on the mixed route and the full copy route alike.
// R94 (Task 18b fix round 1): with NO `hooks-route:` line the last route is inferred. It was the copy
// route when the stored hooks switch is false or the folder's stack hooks are wired as
// `.claude/hooks/<name>.js` - a copy route wires what it copies - and the disk is the record then.
// Otherwise it was the plugin route, and the folder is set aside exactly as under a 'plugin' stamp.
test('read-back: a partial hook folder is no pick unless the copy route made it - the stamp, else the stored switch or the wiring (R94)', () =>
{
    const shipped = shippedHooks(MANIFEST);
    const partial = shipped.slice(0, 5);
    const core = row('alfred-code@envoydev');
    const sortedHooks = (r: ReadBack): string[] => hookLines(r).sort();
    const offOne = shipped.filter((h) => h !== 'communication-reminder').map((h) => `hook ${h}`).sort();
    const wiring = (names: string[]) => ({ PreToolUse: names.map((h) => ({ matcher: 'Bash', hooks: [{ type: 'command', command: `"$CLAUDE_PROJECT_DIR/.claude/hooks/${h}.js"`, timeout: 10 }] })) });
    for (const copy of [MIXED, FULL_COPY])
    {
        const route = copy.skills ? 'mixed' : 'full copy';
        for (const lastHooksRoute of ['plugin', null])
        {
            const at = `${route}, ${lastHooksRoute}`;
            const bare = readBackCase({ listing: [core], routes: copy, hooks: partial, stampHooks: shipped, lastHooksRoute });
            assert.deepStrictEqual(sortedHooks(bare), [], `${at}, nothing stored: every hook stays on`);
            assert.ok(!bare.closeFrom.some((l) => l.startsWith('hook ')), `${at}: a set-aside file never reaches the closure`);
            const stored = readBackCase({ listing: [core], routes: copy, hooks: partial, stampHooks: shipped, lastHooksRoute,
                settings: { env: { ALFRED_CODE_HOOKS_OFF: 'communication-reminder' } } });
            assert.deepStrictEqual(sortedHooks(stored), offOne, `${at}: the stored list`);
        }
        const disk = partial.map((h) => `hook ${h}`).sort();
        const copyStamp = readBackCase({ listing: [core], routes: copy, hooks: partial, stampHooks: shipped, lastHooksRoute: 'copy' });
        assert.deepStrictEqual(sortedHooks(copyStamp), disk, `${route}, copy: the disk is the record`);
        const switchOff = readBackCase({ listing: [core], routes: copy, hooks: partial, stampHooks: shipped, lastHooksRoute: null, settings: { env: { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' } } });
        assert.deepStrictEqual(sortedHooks(switchOff), disk, `${route}, no line, ALFRED_CODE_HOOKS_VIA_PLUGIN=false stored: the copy route ran - the disk is the record`);
        const wired = readBackCase({ listing: [core], routes: copy, hooks: partial, stampHooks: shipped, lastHooksRoute: null, settings: { hooks: wiring(partial) } });
        assert.deepStrictEqual(sortedHooks(wired), disk, `${route}, no line, the folder wired as copies: the disk is the record`);
        const userWired = readBackCase({ listing: [core], routes: copy, hooks: partial, stampHooks: shipped, lastHooksRoute: null, settings: { hooks: wiring(['my-own-check']) } });
        assert.deepStrictEqual(sortedHooks(userWired), [], `${route}, no line, only the user's own hook wired: no copy-route evidence`);
    }
    // The R56 probe the review measured: no line, ONE stack hook left in the folder, the stored off list,
    // the run on the hooks copy route - every hook but the one named off stays on, never the one left in the folder alone.
    const probe = readBackCase({ listing: [core], routes: MIXED, hooks: ['guard-secret-value'], stampHooks: shipped, lastHooksRoute: null,
        settings: { env: { ALFRED_CODE_HOOKS_OFF: 'communication-reminder' } } });
    assert.strictEqual(sortedHooks(probe).length, shipped.length - 1, sortedHooks(probe).join(', '));
    assert.deepStrictEqual(sortedHooks(probe), offOne);
    const said: string[] = [];
    readBackCase({ listing: [core], routes: MIXED, hooks: ['guard-secret-value'], stampHooks: shipped, lastHooksRoute: null, log: (m) => said.push(m) });
    assert.ok(said.some((m) => /the stamp names no hooks route, and nothing stored or wired says the copy route made the hooks copied here/.test(m)), said.join('\n'));
});

// R56, carried from 11b re-review 2: on the default plugin route a user's own `.js` in `.claude/hooks/`
// beside a failing or core-less `claude plugin list` read back as a hook pick, the hooks layer counted
// every stack hook as dropped, and the run wrote all of them off - the guards silenced. A user file
// is no hook item, so neither surface is answered and nothing is written back.
test('read-back: a user\'s own hook file never answers the hooks layer - a blind or core-less listing switches nothing off (R56)', () =>
{
    for (const listing of [[], [row('alfred-navigation@envoydev')]])
    {
        const r = readBackCase({ listing, hooks: ['my-own-check'] });
        assert.ok(!r.lines.some((l) => l.startsWith('hook ')), `${JSON.stringify(listing)}: ${r.lines.join(', ')}`);
        assert.strictEqual(r.answered.hooks, false);
    }
    // On the copy route, beside no stack hook, it is no 'every hook' either: the stored list, else nothing.
    const copy = readBackCase({ listing: [row('alfred-code@envoydev')], routes: MIXED, hooks: ['my-own-check'], lastHooksRoute: 'copy' });
    assert.deepStrictEqual(copy.lines.filter((l) => l.startsWith('hook ')), ['hook none'], 'the copy route kept no stack hook - the user file does not change that');
    // No `hooks-route:` line: a folder holding the user's own file and a leftover prelude is no record
    // of the picks either - the stored list decides, and with none stored nothing is answered.
    const copyRoute = MIXED;
    const unknown = readBackCase({ listing: [row('alfred-code@envoydev')], routes: copyRoute, hooks: ['my-own-check', 'hook-prelude'], lastHooksRoute: null });
    assert.deepStrictEqual(unknown.lines.filter((l) => l.startsWith('hook ')), [], unknown.lines.join(', '));
    assert.strictEqual(unknown.answered.hooks, false);
    const shipped = shippedHooks(MANIFEST);
    const stored = readBackCase({ listing: [row('alfred-code@envoydev')], routes: copyRoute, hooks: ['my-own-check'], lastHooksRoute: null, stampHooks: shipped,
        settings: { env: { ALFRED_CODE_HOOKS_OFF: 'communication-reminder' } } });
    assert.deepStrictEqual(stored.lines.filter((l) => l.startsWith('hook ')).sort(), shipped.filter((h) => h !== 'communication-reminder').map((h) => `hook ${h}`).sort());
});

// A flip from the plugin route to the copies leaves no hook on disk and the off-state in
// ALFRED_CODE_HOOKS_OFF - read back as the plugin route reads it, or every hook is copied and the
// run writes the value empty.
test('read-back: a flip to the hooks copy route carries the plugin route\'s ALFRED_CODE_HOOKS_OFF across', () =>
{
    const shipped = shippedHooks(MANIFEST);
    const copy = MIXED;
    const off = shipped.slice(0, 2);
    const r = readBackCase({ listing: [row('alfred-code@envoydev')], routes: copy, stampHooks: shipped, settings: { env: { ALFRED_CODE_HOOKS_OFF: off.join(',') } } });
    assert.deepStrictEqual(r.lines.filter((l) => l.startsWith('hook ')).sort(), shipped.slice(2).map((h) => `hook ${h}`).sort());
    assert.strictEqual(r.answered.hooks, true);
    const all = readBackCase({ listing: [row('alfred-code@envoydev')], routes: copy, stampHooks: shipped, settings: { env: { ALFRED_CODE_HOOKS_OFF: shipped.join(',') } } });
    assert.deepStrictEqual(all.lines.filter((l) => l.startsWith('hook ')), ['hook none'], 'every hook named off is a None');
    const unset = readBackCase({ listing: [row('alfred-code@envoydev')], routes: copy, stampHooks: shipped, settings: { env: { ALFRED_CODE_HOOKS_OFF: '' } } });
    assert.ok(!unset.lines.some((l) => l.startsWith('hook ')), 'nothing named off: every hook, as before');
});

// R116 matrix re-run (R22): a switch onto the FULL copy route disables the core, and that route reads
// skills and seats from the disk - where a plugin-route install holds only the extras. The core's items
// are read back only while the core is still ON at this run's scope (the rows the stand-down disables):
// once it is off, the copies on disk are the record, and a dropped copy must not come back.
test('read-back: a switch onto the full copy route reads back what the core still ON at this scope carried - an off or other-scope core adds nothing (R116)', () =>
{
    // No `seats-route:` in the stamp: a 2.0.x install, whose core carried the always closure.
    const core = formerCore();
    const seat = 'code-style-analyzer';
    const back = ({ listing, isOn, scope = 'project', settings = {} }: { listing: ListingRow[]; isOn?: () => boolean; scope?: string; settings?: Settings }): ReadBack => sel.readBack({
        claudeDir: target({ rules: ['alfred-security'] }), listing, settings, routes: {}, manifest: MANIFEST,
        sourceDir: ROOT_DIR, always: {}, stampPicked: { skills: ['markdown-style@alfred-code'], agents: [] }, marketplace: 'envoydev', scope, isOn,
    });
    const items = (r: ReadBack): string[] => r.lines.filter((l) => /^(skill|agent) /.test(l));
    const on = back({ listing: [row('alfred-code@envoydev')], settings: { permissions: { deny: [`Agent(alfred-code:${seat})`] } } });
    assert.deepStrictEqual(core.skills.filter((s) => !on.lines.includes(`skill ${s}`)), [], items(on).join(', '));
    assert.deepStrictEqual(core.agents.filter((a) => a !== seat && !on.lines.includes(`agent ${a}`)), [], items(on).join(', '));
    assert.ok(!on.lines.includes(`agent ${seat}`), 'a denied seat stays off');
    // The settings file's word before the listing's flag (S22): a stale false flag is still a core that runs.
    const stale = back({ listing: [row('alfred-code@envoydev', { enabled: false })], isOn: () => true });
    assert.ok(stale.lines.includes('skill capture-awareness'), items(stale).join(', '));
    const off = back({ listing: [row('alfred-code@envoydev')], isOn: () => false });
    assert.deepStrictEqual(items(off), [], 'a core already off (a switched install re-run) adds nothing');
    const elsewhere = back({ listing: [row('alfred-code@envoydev', { scope: 'user' })] });
    assert.deepStrictEqual(items(elsewhere), [], 'a core at another scope keeps running there - nothing to carry across');
    const plugin = sel.readBack({ claudeDir: target({ rules: ['alfred-security'] }), listing: [row('alfred-code@envoydev')], settings: {},
        routes: { skills: false, hooks: true }, manifest: MANIFEST, sourceDir: ROOT_DIR, always: {}, stampPicked: { skills: [], agents: [] }, marketplace: 'envoydev', scope: 'project' });
    assert.ok(!plugin.lines.includes('skill capture-awareness'), 'a partial copy route keeps the core on - it carries its own items');
});

test('capture-first-look is retired: no stack row, in retired.skills, no rename points at it (item 1)', () =>
{
    assert.ok(!stackManifest.skills.some((s) => s.name === 'capture-first-look'));
    assert.ok(stackManifest.retired.skills.includes('capture-first-look'));
    assert.ok(!Object.values(stackManifest.renamed.skills).includes('capture-first-look'));
    assert.ok(!recommendations.always.skills.includes('capture-first-look'));
});

test('closeLines: what a LEFT-OUT item requires is not pulled in either', () =>
{
    // A fixture graph: one seat the rule requires needs a server nothing else in the closure needs.
    const seat = GRAPH.rules['dotnet-repair-agents']?.agents[0];
    const seatNode = seat === undefined ? undefined : GRAPH.agents[seat];
    assert.ok(seat !== undefined && seatNode !== undefined, 'the graph holds the rule and its seat');
    const graph: Graph = { ...GRAPH, agents: { ...GRAPH.agents, [seat]: { ...seatNode, mcps: ['alfred-documentation'] } } };
    assert.ok(!computeClosure(GRAPH, { rules: ['dotnet-repair-agents'] }).mcps.includes('alfred-documentation'), 'the real closure does not need the server');
    const from = { from: ['rule dotnet-repair-agents'], graph };
    assert.ok(sel.closeLines(['rule dotnet-repair-agents'], from).includes('mcp alfred-documentation'), 'the fixture seat pulls the server in');
    const out = sel.closeLines(['rule dotnet-repair-agents'], { ...from, deny: [`Agent(alfred-code:${seat})`] });
    assert.ok(!out.includes(`agent ${seat}`));
    assert.ok(!out.includes('mcp alfred-documentation'), 'the server came in only through the denied seat');
});

test('dropLines: --drop removes a line and keeps the hooks answer - dropping the last hook is `hook none`', () =>
{
    const logs: string[] = [];
    assert.deepStrictEqual(sel.dropLines(['agent a', 'hook h1', 'rule r'], ['agent a'], (m: string) => logs.push(m)), ['hook h1', 'rule r']);
    assert.match(itemAt(logs, 0), /dropping agent a - named by --drop/);
    assert.deepStrictEqual(sel.dropLines(['hook h1', 'rule r'], ['hook h1']), ['rule r', 'hook none']);
    assert.deepStrictEqual(sel.dropLines(['rule r'], ['hook h1']), ['rule r'], 'no hook lines to begin with - nothing to answer');
});

// Phase 8 T4: configure and validate read the install through the installer's OWN read-back
// (`--print-plan --plan-out`), never by hand - a hand inventory unioned what the entries carry
// without subtracting the denied seats, so every configure run switched them back on.
test('planInventory: the inventory JSON - names per category, no server, plugins with scope, parked ones apart', () =>
{
    const inv = sel.planInventory({
        lists: {
            skills: ['a|csharp'], agents: ['evidence-gatherer.md'], rules: ['alfred-security.md'],
            hooks: ['guard-read-whole-file.js::Read', 'guard-read-whole-file.js::Bash', 'docs-session.js'],
            mcps: [], plugins: ['claude-hud@claude-plugins-official', 'csharp-lsp@claude-plugins-official'],
        },
        listing: [row('claude-hud@claude-plugins-official', { scope: 'user' }), row('csharp-lsp@claude-plugins-official', { enabled: false }), row('alfred-code-devops@envoydev', { enabled: false }), row('superpowers@claude-plugins-official', { scope: 'user' })],
        answered: { hooks: true, agents: false },
        pluginCatalog: ['superpowers', 'claude-hud', 'csharp-lsp'],
        leftOut: ['agent security-auditor'],
    });
    assert.deepStrictEqual(inv.skills, ['csharp']);
    assert.deepStrictEqual(inv.hooks, ['guard-read-whole-file', 'docs-session']);
    assert.deepStrictEqual(inv.mcps, [], 'the stack ships no server since 2.10.1');
    assert.deepStrictEqual(inv.plugins, [{ name: 'claude-hud', scope: 'user' }, { name: 'superpowers', scope: 'user' }],
        'an enabled catalog plugin the selection never lists (an optional pick the user installed, R72) is kept all the same');
    assert.deepStrictEqual(inv.parked_plugins, ['csharp-lsp'], 'only CATALOG plugins parked here - the read-back would enable them');
    assert.deepStrictEqual(inv.left_out, ['agent security-auditor']);
    assert.deepStrictEqual(inv.plugins_disabled, ['csharp-lsp', 'alfred-code-devops'], 'a parked stack entry is the same third state');
    assert.deepStrictEqual(inv.answered, { hooks: true, agents: false });
    // 2.2.0: each installed optional item's scope, for the walk's move offer; a required one carries none.
    assert.deepStrictEqual(inv.scopes, { 'claude-hud': 'global', 'csharp-lsp': 'project' });
});

// T4: a --drop that takes a stack entry out of the plugin set must DISABLE that entry, or the
// dropped skill keeps loading through it. Only what the drop itself removed, dependents first.
test('droppedEntries: what the drop took out of the set, folded onto the listing, dependents first', () =>
{
    const listing = [
        row('alfred-code-aspnet@envoydev'), row('alfred-code-csharp@envoydev'),
        row('alfred-code-devops@envoydev'), row('alfred-code-web@envoydev', { enabled: false }),
    ];
    const deps = { 'alfred-code-aspnet': ['alfred-code-csharp'], 'alfred-code-csharp': ['alfred-code'] };
    const got = sel.droppedEntries({
        before: ['alfred-code', 'alfred-code-aspnet', 'alfred-code-csharp', 'alfred-code-web', 'alfred-code-devops'],
        after: ['alfred-code', 'alfred-code-devops'],
        listing, deps, marketplace: 'envoydev',
    });
    assert.deepStrictEqual(got.map((r) => r.name), ['alfred-code-aspnet', 'alfred-code-csharp'],
        'aspnet before the csharp it depends on; the parked web entry is not touched; devops stays');
});

test('leftOut: every item a parked entry carries (none for the core), and every stack seat the deny list names', () =>
{
    const deny = ['Agent(alfred-code:evidence-gatherer)', 'Agent(alfred-code-x:security-auditor)', 'Agent(my-own-seat)', 'Bash(curl:*)'];
    assert.deepStrictEqual(sel.leftOut({ parked: ['not-an-entry'], deny }).sort(), ['agent evidence-gatherer', 'agent security-auditor']);
    const core = placement().plugins['alfred-code'];
    assert.deepStrictEqual([core.skills, core.agents], [[], []], 'the core carries no seat and no skill');
    assert.deepStrictEqual(sel.leftOut({ parked: ['alfred-code'], deny }).sort(), ['agent evidence-gatherer', 'agent security-auditor'], 'a parked core leaves out nothing of its own - only the seats a leftover deny row names');
});

test('droppedEntries: the core is never queued', () =>
{
    const listing = ['alfred-code', 'alfred-code-devops'].map((n) => row(`${n}@envoydev`));
    const got = sel.droppedEntries({ before: ['alfred-code', 'alfred-code-devops'], after: [], listing, deps: {}, marketplace: 'envoydev' });
    assert.deepStrictEqual(got.map((r) => r.name), ['alfred-code-devops'], 'only the droppable entry');
});

test('deriveFromDisk: a global install reads its skills from the account dir, the rest from the project', () =>
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dfd-'));
    try
    {
        const proj = path.join(root, 'proj', '.claude'); const acct = path.join(root, 'acct', 'skills');
        fs.mkdirSync(path.join(proj, 'rules'), { recursive: true }); fs.writeFileSync(path.join(proj, 'rules', 'alfred-git.md'), 'x');
        fs.mkdirSync(path.join(acct, 'csharp'), { recursive: true }); fs.writeFileSync(path.join(acct, 'csharp', 'SKILL.md'), 'x');
        const lines = sel.deriveFromDisk({ claudeDir: proj, skillsDir: acct });
        assert.ok(lines.includes('skill csharp') && lines.includes('rule alfred-git'), lines.join(','));
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// A registered marketplace KEY never changes, so the core may be listed under any key. The seed hands
// readBack the key it resolved; the rows under it are the same install, and its stamp picks are kept.
test('read-back: an install under another marketplace key is the same install, and its stamp picks are kept', () =>
{
    const KEY = 'other-key';
    const stampPicked = { skills: ['task-solve-cross@alfred-code'], agents: ['security-auditor@alfred-code'] };
    const settings = { permissions: { deny: ['Agent(alfred-code:code-style-analyzer)'] }, env: { ALFRED_CODE_HOOKS_OFF: 'communication-reminder' } };
    const now = readBackCase({ listing: [row('alfred-code@envoydev'), row('alfred-navigation@envoydev')], stampPicked, settings });
    const r = readBackCase({ listing: [row(`alfred-code@${KEY}`), row(`alfred-navigation@${KEY}`)], stampPicked, settings, marketplace: KEY });
    assert.deepStrictEqual(r.answered, { hooks: true, agents: true });
    assert.ok(r.lines.includes('agent evidence-gatherer') && !r.lines.includes('agent code-style-analyzer'), 'the core seats, the deny honoured');
    assert.ok(r.lines.includes('hook docs-session') && !r.lines.includes('hook communication-reminder'));
    assert.ok(r.closeFrom.includes('skill task-solve-cross') && r.closeFrom.includes('agent security-auditor'), 'the stamp picks are kept');
    assert.strictEqual(r.blind, false);
    assert.deepStrictEqual(r.lines.slice().sort(), now.lines.slice().sort(), 'the same read-back as under the default key');
    const other = readBackCase({ listing: [row(`alfred-code@${KEY}`)], stampPicked, settings });
    assert.ok(!other.lines.includes('agent evidence-gatherer') && !other.lines.includes('hook docs-session'), 'rows under a key the seed did not resolve are not read');
});

// R109: a plugin the stack once offered (superpowers) is no pick and no retirement - its line is
// dropped with ONE line whatever brought it (a selection, an --add), and the listed copy an older
// install picked is named on the first update past the release that dropped it only.
test('former picks: dropped from the lines with one line, the listed copy named only past its release', () =>
{
    const said = new Set<string>();
    const logs: string[] = [];
    const log = (m: string) => logs.push(m);
    const kept = sel.dropFormerPicks({ lines: ['skill markdown-style', 'plugin superpowers', 'plugin csharp-lsp'], log, said });
    assert.deepStrictEqual(kept, ['skill markdown-style', 'plugin csharp-lsp']);
    const listing = [{ name: 'superpowers', marketplace: 'claude-plugins-official', scope: 'user', enabled: true }];
    sel.dropFormerPicks({ listing, lastVersion: '1.3.0', compare: compareVersions, log, said });
    assert.strictEqual(logs.length, 1, logs.join('\n'));
    assert.match(itemAt(logs, 0), /^plugin superpowers: no longer a stack pick .* never refreshed, disabled or uninstalled$/);

    const fresh: string[] = [];
    sel.dropFormerPicks({ listing, lastVersion: '1.3.0', compare: compareVersions, log: (m) => fresh.push(m) });
    assert.strictEqual(fresh.length, 1, 'an older install\'s listed copy is named');
    for (const lastVersion of ['2.0.0', '2.1.0', ''])
    {
        const quiet: string[] = [];
        sel.dropFormerPicks({ listing, lastVersion, compare: compareVersions, log: (m) => quiet.push(m) });
        assert.deepStrictEqual(quiet, [], `stamp '${lastVersion}': the copy is the user's own, no line`);
    }
});

// An install made before the 2.0.0 rename lists serena, context7 and playwright-<engine>; one after it the alfred- names and
// the engines. Until 2.10.1 the read-back took each under its current name; the stack ships no server since, so none of
// them - old name or new, plugin row or .mcp.json registration - reads back as a selection line.
test('read-back: an older install\'s server entries, under any name, read back as no selection line', () =>
{
    const listing = [
        row('alfred-code@envoydev'), row('serena@envoydev'), row('context7@envoydev'), row('alfred-memory@envoydev'),
        row('playwright-chrome@envoydev', { enabled: false }), row('playwright-webkit@envoydev', { enabled: false }),
    ];
    const r = readBackCase({ listing });
    assert.ok(!r.lines.some((l) => l.startsWith('mcp ')), r.lines.join(','));
    // A copy-route install's .mcp.json names them the old way too.
    const claudeDir = target({ rules: ['alfred-security'] });
    const copy = sel.readBack({ claudeDir, listing: [], settings: {}, routes: FULL_COPY,
        manifest: MANIFEST, sourceDir: ROOT_DIR, stampHooks: [], always: {} });
    assert.ok(!copy.lines.some((l) => l.startsWith('mcp ')), copy.lines.join(','));
});

test('selection lines: an older walk\'s mcp serena / context7 / playwright read as the new names, once each', () =>
{
    const logs: string[] = [];
    const said = new Set<string>();
    const out = sel.renameLines(['mcp serena', 'mcp context7', 'mcp playwright', 'mcp alfred-memory', 'mcp serena', 'mcp memory', 'mcp navigation', 'skill csharp'], { renamed: MANIFEST.renamed, log: (m: string) => logs.push(m), said });
    assert.deepStrictEqual(out, ['mcp alfred-navigation', 'mcp alfred-documentation', 'mcp browser', 'mcp alfred-memory', 'mcp alfred-navigation', 'mcp alfred-memory', 'mcp alfred-navigation', 'skill csharp']);
    // 2.2.0: a 2.x walk's navigation / documentation / memory read as their alfred- names, in one step from either era.
    assert.deepStrictEqual(logs, ['renamed: mcp serena -> alfred-navigation', 'renamed: mcp context7 -> alfred-documentation', 'renamed: mcp playwright -> browser',
        'renamed: mcp memory -> alfred-memory', 'renamed: mcp navigation -> alfred-navigation']);
});

// ---------------------------------------------------------------------------------------------
// 2.1.0: every skill a project copy, every seat on the core, an unpicked seat denied. THE BLOCKER the
// flip brings: a 2.0.0 install read as 'what the core carries minus what is denied' reads all 44 seats
// as picked (its unpicked stack seats were library, never denied) and loses its always skills (carried
// by nothing now). Its stamp has no `seats-route:` line, so its core is read as the always closure.

test('read-back (2.1.0 BLOCKER): a 2.0.0 install keeps its picks - always skills as copies, library seats off disk, no other seat', () =>
{
    const claudeDir = target({ skills: ['csharp'], agents: ['aspnet-implementer'], rules: ['alfred-security'] });
    const former = formerCore();
    const stampPicked = { skills: [...former.skills.map((s) => `${s}@alfred-code`), 'csharp'], agents: ['security-auditor@alfred-code', 'evidence-gatherer@alfred-code', 'aspnet-implementer'] };
    const r = sel.readBack({
        claudeDir, listing: [row('alfred-code@envoydev'), row('alfred-navigation@envoydev')],
        settings: { permissions: { deny: ['Agent(alfred-code:code-style-analyzer)'] } }, routes: ALL, manifest: MANIFEST, sourceDir: ROOT_DIR,
        always: ALWAYS, stampPicked, seatsRoute: null, ledgerSeats: ['code-style-analyzer'],
    });
    for (const s of former.skills) assert.ok(r.lines.includes(`skill ${s}`) && r.closeFrom.includes(`skill ${s}`), `the always skill ${s} is kept as a pick`);
    assert.ok(r.closeFrom.includes('skill csharp') && r.closeFrom.includes('agent aspnet-implementer'), 'the library picks on disk');
    assert.ok(r.lines.includes('agent security-auditor') && r.lines.includes('agent evidence-gatherer'));
    assert.ok(!r.lines.includes('agent code-style-analyzer'), 'a denied 2.0.0 core seat stays off');
    const seats = r.lines.filter((l) => l.startsWith('agent ')).map((l) => l.slice(6));
    assert.deepStrictEqual(seats.filter((a) => !former.agents.includes(a)), ['aspnet-implementer'], `no stack seat 2.0.0 never copied: ${seats.join(',')}`);
});

test('read-back (2.1.0): a 2.1 install reads its seats off the core minus denied, as its stamp knew them - a seat a release added waits for its offer', () =>
{
    const claudeDir = target({ skills: ['csharp', 'habits-done-gate'], rules: ['alfred-security'] });
    const r = sel.readBack({
        claudeDir, listing: [row('alfred-code@envoydev')], routes: ALL, manifest: MANIFEST, sourceDir: ROOT_DIR, always: {},
        settings: { permissions: { deny: ['Agent(alfred-code:web-angular-implementer)'] } },
        stampPicked: { skills: ['csharp', 'habits-done-gate'], agents: ['security-auditor@alfred-code', 'aspnet-implementer@alfred-code'] },
        seatsRoute: 'plugin', ledgerSeats: ['web-angular-implementer', 'aspnet-verifier'],
    });
    assert.ok(r.lines.includes('agent aspnet-implementer') && r.lines.includes('agent security-auditor'));
    assert.ok(r.lines.includes('agent aspnet-verifier'), 'the stack denied it and the deny is gone - the user allowed it by hand');
    assert.ok(!r.lines.includes('agent web-angular-implementer'), 'denied');
    assert.ok(!r.lines.includes('agent dotnet-console-implementer'), 'unknown to the last install - a new seat');
    assert.ok(r.lines.includes('skill csharp') && !r.lines.includes('skill habits-clarify'), 'the skills come off the disk');
});

test('read-back (2.1.0): after a run that copied the seats, they are read off the disk alone', () =>
{
    const claudeDir = target({ skills: ['csharp'], agents: ['aspnet-implementer'], rules: ['alfred-security'] });
    const r = sel.readBack({
        claudeDir, listing: [row('alfred-code@envoydev')], routes: ALL, manifest: MANIFEST, sourceDir: ROOT_DIR, always: {},
        settings: {}, stampPicked: { skills: ['csharp'], agents: ['aspnet-implementer@alfred-code'] }, seatsRoute: 'copy',
    });
    assert.deepStrictEqual(r.lines.filter((l) => l.startsWith('agent ')), ['agent aspnet-implementer']);
});

test('adopt-always (2.1.0): the always skills are adopted with no drop exception; an always seat unless denied, and only while the core loads it', () =>
{
    const always = { skills: ['habits-done-gate'], agents: ['security-auditor', 'code-style-analyzer'], rules: ['alfred-security'] };
    const out = sel.adoptAlways({ lines: ['rule alfred-security', 'skill csharp'], always, deny: ['Agent(alfred-code:code-style-analyzer)'], coreOn: true });
    assert.ok(out.includes('skill habits-done-gate'), out.join(','));
    assert.ok(out.includes('agent security-auditor') && !out.includes('agent code-style-analyzer'), 'a denied always seat stays off');
    const noCore = sel.adoptAlways({ lines: ['rule alfred-security', 'skill csharp'], always, coreOn: false });
    assert.ok(noCore.includes('skill habits-done-gate') && !noCore.includes('agent security-auditor'), 'with no core, absence on disk is the seat\'s off-state');
});

test('read-back (2.1.0): a stamp missing its `seats-route:` line never reads a seat it homes in the core as unrun', () =>
{
    const claudeDir = target({ skills: ['csharp'], rules: ['alfred-security'] });
    const r = sel.readBack({
        claudeDir, listing: [row('alfred-code@envoydev')], routes: ALL, manifest: MANIFEST, sourceDir: ROOT_DIR, always: ALWAYS,
        settings: { permissions: { deny: ['Agent(alfred-code:aspnet-verifier)'] } },
        stampPicked: { skills: ['csharp'], agents: ['aspnet-implementer@alfred-code', 'aspnet-verifier@alfred-code', 'no-such-seat@alfred-code', 'web-angular-verifier'] },
        seatsRoute: null,
    });
    assert.ok(r.lines.includes('agent aspnet-implementer') && r.closeFrom.includes('agent aspnet-implementer'), 'homed in the core: it ran there');
    assert.ok(!r.lines.includes('agent aspnet-verifier'), 'denied since - off');
    assert.ok(!r.lines.includes('agent no-such-seat'), 'a name the release does not ship is never read');
    assert.ok(!r.lines.includes('agent web-angular-verifier'), 'a library seat with no copy on disk was dropped by hand');
});

test('planInventory: scopes - global for a user row, project and local as such, the narrowest when at several; a required item or a retired server none', () =>
{
    const r = (name: string, scope: string, version = '1.0.0'): ListingRow => ({ name, marketplace: 'm', version, scope, enabled: true });
    const inv = sel.planInventory({ lists: {}, listing: [r('claude-hud', 'user'), r('claude-hud', 'project'), r('csharp-lsp', 'local'), r('typescript-lsp', 'user'),
        r('webkit-control', 'local'), r('windows-control', 'user'), r('alfred-navigation', 'user'), r('alfred-code', 'user'), r('typescript-lsp', 'project', '')],
        answered: { hooks: false, agents: false } });
    assert.deepStrictEqual(inv.scopes, { 'claude-hud': 'project', 'csharp-lsp': 'local', 'typescript-lsp': 'global' }, 'a row with no version is not installed');
});

// 2026-10-20: a hook a release renamed reads under its new name - a selection line, and in the read-back a copied file,
// the stamp's shipped list and a stored HOOKS_OFF - so a switched-off hook stays off and a kept one is no new hook.
test('renamed hooks: a hook line is re-spelled once, and the read-back reads the old name as the new one', () =>
{
    const logs: string[] = [];
    const renaming = { renamed: { hooks: { 'guard-answer-length': 'communication-reminder' } }, log: (m: string) => logs.push(m), said: new Set<string>() };
    assert.deepStrictEqual(sel.renameLines(['hook guard-answer-length', 'hook guard-a', 'skill x'], renaming), ['hook communication-reminder', 'hook guard-a', 'skill x']);
    sel.renameLines(['hook guard-answer-length'], renaming);
    assert.deepStrictEqual(logs, ['renamed: hook guard-answer-length -> communication-reminder'], 'one line per rename per run');
    const manifest = MANIFEST;
    assert.strictEqual(manifest.renamed.hooks['guard-answer-length'], 'communication-reminder', 'the manifest carries the rename');
    assert.ok(manifest.retired.hooks.includes('guard-answer-length.js'), 'and retires the old file, so its copy and wiring go');
    assert.ok(manifest.catalogs.hooks.some((e) => e.startsWith('communication-reminder.js::')) && !manifest.catalogs.hooks.some((e) => e.startsWith('guard-answer-length.js::')));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-rename-'));
    try
    {
        const claudeDir = path.join(root, '.claude');
        fs.mkdirSync(path.join(claudeDir, 'hooks'), { recursive: true });
        fs.writeFileSync(path.join(claudeDir, 'hooks', 'guard-answer-length.js'), '// v2.5.0 copy\n');
        const back = sel.readBack({ claudeDir, settings: {}, routes: { hooks: false }, manifest,
            sourceDir: ROOT_DIR, stampHooks: ['guard-answer-length'], lastHooksRoute: 'copy', log: () => {} });
        assert.ok(back.lines.includes('hook communication-reminder') && !back.lines.includes('hook guard-answer-length'), back.lines.filter((l) => l.startsWith('hook ')).join(', '));
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// 2026-11-22: guard-answer became communication-reminder. A guard-answer.js copy, the stamp's shipped name and a stored off-list of
// either old spelling read back as the new hook, switched off or kept, and the manifest retires both old files.
test('renamed hooks: guard-answer reads back as communication-reminder - a copy, the stamp and a stored off-list (2026-11-22)', () =>
{
    const manifest = MANIFEST;
    assert.strictEqual(manifest.renamed.hooks['guard-answer'], 'communication-reminder');
    assert.strictEqual(manifest.renamed.hooks['guard-answer-length'], 'communication-reminder', 'straight to the new name, no chain');
    assert.ok(manifest.retired.hooks.includes('guard-answer.js') && manifest.retired.hooks.includes('guard-answer-length.js'));
    assert.deepStrictEqual(sel.renameLines(['hook guard-answer', 'hook guard-answer-length'], { renamed: manifest.renamed, log: () => {}, said: new Set<string>() }),
        ['hook communication-reminder', 'hook communication-reminder']);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-rename2-'));
    try
    {
        const claudeDir = path.join(root, '.claude');
        fs.mkdirSync(path.join(claudeDir, 'hooks'), { recursive: true });
        fs.writeFileSync(path.join(claudeDir, 'hooks', 'guard-answer.js'), '// 3.15.1 copy\n');
        const read = (off: string): string[] => sel.readBack({ claudeDir, settings: { env: off ? { ALFRED_CODE_HOOKS_OFF: off } : {} }, routes: { hooks: false }, manifest,
            sourceDir: ROOT_DIR, stampHooks: ['guard-answer'], lastHooksRoute: 'copy', log: () => {} }).lines;
        const kept = read('');
        assert.ok(kept.includes('hook communication-reminder') && !kept.includes('hook guard-answer'), kept.filter((l) => l.startsWith('hook ')).join(', '));
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
    const on = readBackCase({ listing: [row('alfred-code@envoydev')] });
    assert.ok(on.lines.includes('hook communication-reminder'), 'on the plugin route the hook reads as picked');
    for (const stored of ['guard-answer', 'guard-answer.js', 'Guard-Answer-Length', 'communication-reminder'])
    {
        const off = readBackCase({ listing: [row('alfred-code@envoydev')], settings: { env: { ALFRED_CODE_HOOKS_OFF: `docs-session:gate, ${stored}` } } });
        assert.ok(!off.lines.includes('hook communication-reminder') && !off.lines.some((l) => l === 'hook guard-answer'), `${stored}: stays off`);
        assert.ok(off.lines.includes('hook docs-session'), `${stored}: no other hook moves`);
    }
    const part = readBackCase({ listing: [row('alfred-code@envoydev')], settings: { env: { ALFRED_CODE_HOOKS_OFF: 'guard-answer:scorer,guard-answer:scoring' } } });
    assert.ok(part.lines.includes('hook communication-reminder'), 'a part entry never switches the whole hook off');
});

// E-batch B-m6: a rename to a hook's PART (`memory-session` -> `preferences-session:host`) is an off-list spelling, never a hook
// name - no selection line takes it and the shipped list does not gain the old name.
test('B-m6: a part-qualified rename value is no selection line', () =>
{
    const manifest = MANIFEST;
    assert.strictEqual(manifest.renamed.hooks['memory-session'], 'preferences-session:host', 'the manifest carries the part rename');
    assert.deepStrictEqual(sel.renameLines(['hook memory-session'], { renamed: manifest.renamed }), ['hook memory-session']);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-part-rename-'));
    try
    {
        const claudeDir = path.join(root, '.claude');
        fs.mkdirSync(path.join(claudeDir, 'hooks'), { recursive: true });
        fs.writeFileSync(path.join(claudeDir, 'hooks', 'memory-session.js'), '// v2.10.0 copy\n');
        const back = sel.readBack({ claudeDir, settings: { env: { ALFRED_CODE_HOOKS_OFF: 'memory-session' } }, routes: { hooks: false }, manifest,
            sourceDir: ROOT_DIR, stampHooks: ['memory-session', 'docs-session'], lastHooksRoute: 'copy', log: () => {} });
        const hooks = back.lines.filter((l) => l.startsWith('hook '));
        assert.ok(!hooks.some((l) => l.includes(':')), hooks.join(', '));
        assert.ok(!hooks.includes('hook memory-session'), `a retired hook read as shipped: ${hooks.join(', ')}`);
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// F5 (the 2026-10-28 workspace run): one home for the always-on lock the installer and stack-select both read.
test('lockedLines: the always rules and skills and the locked hooks, nothing else', () =>
{
    const hooks = sel.LOCKED_HOOKS.map((h) => `hook ${h}`);
    assert.deepStrictEqual(sel.lockedLines({ rules: ['a'], skills: ['b'], agents: ['c'] }), new Set(['rule a', 'skill b', ...hooks]));
    assert.strictEqual(sel.lockedLines(undefined).size, hooks.length);
    assert.strictEqual(sel.lockedLines({ rules: 'a' }).size, hooks.length);
});

// E-batch O4: a hand-written partial --selection on install was applied as given - its closure came only at the next
// update. The install route closes it (closeLines, labelled 'selection'); the walk's own closed selection is unchanged.
test('O4: a partial --selection on install is closed', () =>
{
    const graph = GRAPH;
    const logs: string[] = [];
    const partial = ['agent angular-test-resolver', 'hook none'];
    const closed = sel.closeSelection(partial, { graph, log: (m: string) => logs.push(m) });
    for (const want of ['skill habits-done-gate', 'skill habits-root-cause']) assert.ok(closed.includes(want), want);
    assert.ok(logs.some((l) => /^selection: required: skill habits-done-gate - /.test(l)), logs.join('\n'));
    assert.ok(!logs.some((l) => /installed-only/.test(l)), 'the install route says selection, not installed-only');
    assert.deepStrictEqual(sel.closeSelection(closed, { graph, log: () => {} }), closed, 'a re-run adds nothing');
    const walk = emitSelectionFile(computeClosure(graph, { skills: ['review-code'], agents: ['angular-test-resolver'], rules: ['alfred-interaction'], mcps: [], plugins: [], hooks: [] }), { hooksAnswered: true }).split('\n');
    const quiet: string[] = [];
    assert.deepStrictEqual(sel.closeSelection(walk, { graph, log: (m) => quiet.push(m) }), walk, "the walk's own selection is byte-equal");
    assert.deepStrictEqual(quiet, []);
    assert.deepStrictEqual(sel.closeSelection(partial, { graph: null, log: () => {} }), partial, 'no graph: applied as given');
});

// Burn-down Task 5's finding: a hand-written partial --selection on install left out the locked always-on rules and
// skills, which the first update then adopted - the install and its first update disagreed. The install adopts them as
// the update does (labelled 'selection'); an always seat stays the selection's word, since its off-switch is the deny.
test('a partial --selection on install takes the locked always-on rules and skills, and the first update adds none', POSIX_ONLY, () =>
{
    const { always } = recommendations;
    const missing = (repo: string): string[] => [
        ...always.rules.filter((n) => !fs.existsSync(ruleAt(repo, n))).map((n) => `rule ${n}`),
        ...always.skills.filter((n) => !fs.existsSync(path.join(repo, '.claude', 'skills', n, 'SKILL.md'))).map((n) => `skill ${n}`),
    ];
    const { steps, outs } = seedRun(['install', 'update'], 'skill csharp\nrule markdown-docs\nhook none\n', {
        plugins: JSON.stringify([{ id: 'alfred-code@envoydev', version: '2.0.0', scope: 'project', enabled: true }]),
        args: [['--scope', 'project'], ['--scope', 'project', '--installed-only']],
        each: (repo) => missing(repo),
    });
    assert.deepStrictEqual(steps[0], [], 'every locked row is on disk after the install');
    const install = itemAt(outs, 0);
    assert.match(install, /^(?:==> )?selection: adopting rule alfred-security - /m, install.split('\n').filter((l) => /adopting/.test(l)).join('\n'));
    assert.doesNotMatch(install, /installed-only: adopting/, 'the install route says selection');
    assert.doesNotMatch(itemAt(outs, 1), /adopting (?:rule|skill) /, 'the first update adopts nothing more');
    assert.deepStrictEqual(steps[1], []);
});

// Session audit 2 (C8): habits-evaluate-proposal is a new always skill. An install of the last release holds neither
// its folder nor its name in the stamp's picked-skills and library-skills lines, so the update must add it: an install,
// the skill dropped from disk and from both stamp lines (what an older install looks like), then the update.
test('an update over an install that lacks a newly added always skill copies it back', POSIX_ONLY, () =>
{
    const NEW = 'habits-evaluate-proposal';
    const shipped = fs.readFileSync(path.join(ROOT_DIR, 'stack', 'skills', NEW, 'SKILL.md'), 'utf8');
    const skillAt = (repo: string): string => path.join(repo, '.claude', 'skills', NEW);
    const stampOf = (repo: string): string => stampPath({ scope: 'project', projectRoot: repo });
    const copied = (repo: string): boolean => { try { return fs.readFileSync(path.join(skillAt(repo), 'SKILL.md'), 'utf8') === shipped; } catch { return false; } };
    const named = (repo: string): number => fs.readFileSync(stampOf(repo), 'utf8').split('\n').filter((l) => /^(picked-skills|library-skills):/.test(l) && l.includes(NEW)).length;
    const state: { copied: boolean; named: number }[] = [];
    const { steps, outs } = seedRun(['install', 'update', 'update'], 'skill csharp\nrule markdown-docs\nhook none\n', {
        plugins: JSON.stringify([{ id: 'alfred-code@envoydev', version: '2.0.0', scope: 'project', enabled: true }]),
        args: [['--scope', 'project'], ['--scope', 'project', '--installed-only'], ['--scope', 'project', '--installed-only']],
        each: (repo) =>
        {
            state.push({ copied: copied(repo), named: named(repo) });
            if (state.length === 1)
            {
                // the older install: no folder, and no name in the stamp's picked-skills and library-skills lines
                fs.rmSync(skillAt(repo), { recursive: true, force: true });
                const file = stampOf(repo);
                const text = fs.readFileSync(file, 'utf8').split('\n').map((l) =>
                {
                    if (!/^(picked-skills|library-skills):/.test(l)) return l;
                    const at = l.indexOf(': ');
                    return l.slice(0, at + 2) + l.slice(at + 2).split(',').filter((e) => e !== NEW && !e.startsWith(`${NEW}=`)).join(',');
                }).join('\n');
                fs.writeFileSync(file, text);
                assert.strictEqual(named(repo), 0, 'the stamp no longer names the skill');
            }
            return null;
        },
    });
    assert.deepStrictEqual(state[0], { copied: true, named: 2 }, `the install copies it and names it in both picked-skills and library-skills: ${JSON.stringify(state[0])}`);
    const updated = itemAt(state, 1);
    assert.strictEqual(updated.copied, true, 'the update copies the shipped SKILL.md back, byte for byte');
    assert.strictEqual(updated.named, 2, 'the update names it in the stamp again, in both lines');
    assert.deepStrictEqual(state[2], updated, 'a re-run changes nothing');
    assert.match(itemAt(outs, 1), new RegExp(`skill ${NEW}`), 'the update names it');
});

// Seats left the core plugin: every picked seat is linked under its bare name, so a roster written while the core
// carried them (`alfred-code:<seat>`) is re-spelled bare - whether or not a project copy sits beside it.
test('respellRosterSeats: a core-prefixed seat in the roster becomes bare, other plugins and prose stay', () =>
{
    const projectRoot = path.join(TMP, `roster-${seq++}`);
    const rule = path.join(projectRoot, '.claude', 'rules', 'alfred-agent-awareness.md');
    fs.mkdirSync(path.dirname(rule), { recursive: true });
    fs.writeFileSync(rule, [
        '# caps', '', '## Subagent seats',
        'alfred-code:aspnet-verifier, aspnet-implementer, house-wpf:wpf-implementer, my-own-seat', '',
        '## MCP routing', 'dispatch alfred-code:aspnet-verifier never; prose is left alone', '',
    ].join('\n'));
    const first = sel.respellRosterSeats({ projectRoot, core: 'alfred-code' });
    const text = fs.readFileSync(rule, 'utf8');
    assert.equal(first, 1);
    assert.match(text, /^aspnet-verifier, aspnet-implementer, house-wpf:wpf-implementer, my-own-seat$/m, text);
    assert.match(text, /dispatch alfred-code:aspnet-verifier never/, 'only the seats line is re-spelled');
    assert.equal(sel.respellRosterSeats({ projectRoot, core: 'alfred-code' }), 0, 'a re-run changes nothing');
});

// The captures of 3.11.0 to 3.28.0 stamped 'no guard' into the inventory's two desktop rows, and only a capture rewrites that
// doc. The old rows here are today's rows of the capture's map with the old words back in, so the update must end in the map.
const DESKTOP_NOW = fs.readFileSync(path.join(ROOT_DIR, 'stack', 'skills', 'capture-awareness', 'references', 'agents.md'), 'utf8').split(/\r?\n/).filter((l) => /^- `(?:windows|macos)-desktop` - /.test(l));
const DESKTOP_OLD = DESKTOP_NOW.map((l) => l.replace('with at most the web-command guard in front of it', 'with no guard in front of it'));
const OWN_ROW = "- `my-desktop` - `Shell` runs any command with no guard in front of it - only on the user's ask";
const inventory = (rows: string[], eol = '\n'): string => ['# Agents awareness', '', '## Notes', ...DESKTOP_OLD, '', '## MCP routing', ...rows, OWN_ROW, '', '## Plugins', 'none', ''].join(eol);
const DESKTOP_DOC = '.alfred/docs/awareness/AGENTS-AWARENESS.md';
const desktopRun = (text: string | null) =>
{
    const projectRoot = path.join(TMP, `desktop-${seq++}`);
    const file = path.join(projectRoot, ...DESKTOP_DOC.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (text !== null) fs.writeFileSync(file, text);
    const logs: string[] = [];
    const notes: string[] = [];
    const run = (): number => sel.respellDesktopRows({ projectRoot, docsPath: '.alfred/docs', log: (m) => logs.push(m), note: (m) => notes.push(m) });
    return { file, logs, notes, run };
};

test('respellDesktopRows: the two old rows end as the capture writes them now, line ends kept, and a second run changes nothing', () =>
{
    assert.strictEqual(DESKTOP_NOW.length, 2);
    DESKTOP_NOW.forEach((l, i) => assert.notStrictEqual(l, DESKTOP_OLD[i], 'the map holds the new words'));
    for (const eol of ['\n', '\r\n'])
    {
        const { file, logs, notes, run } = desktopRun(inventory(DESKTOP_OLD, eol));
        assert.strictEqual(run(), 2);
        assert.strictEqual(fs.readFileSync(file, 'utf8'), inventory(DESKTOP_NOW, eol), 'only the two generated rows change');
        assert.deepStrictEqual(logs, [`  desktop rows: ${DESKTOP_DOC} - 2 row(s) now name the web-command guard`]);
        assert.strictEqual(run(), 0);
        assert.strictEqual(fs.readFileSync(file, 'utf8'), inventory(DESKTOP_NOW, eol));
        assert.strictEqual(logs.length, 1);
        assert.deepStrictEqual(notes, []);
    }
});

test('respellDesktopRows: a reworded phrase is left alone, and the user\'s other words in a row stay', () =>
{
    const reworded = DESKTOP_OLD.map((l) => l.replace('with no guard in front of it', 'with no guard at all'));
    const left = desktopRun(inventory(reworded));
    assert.strictEqual(left.run(), 0);
    assert.strictEqual(fs.readFileSync(left.file, 'utf8'), inventory(reworded));
    assert.deepStrictEqual([...left.logs, ...left.notes], []);
    const added = desktopRun(inventory(DESKTOP_OLD.map((l) => `${l} Ask me first.`)));
    assert.strictEqual(added.run(), 2);
    assert.strictEqual(fs.readFileSync(added.file, 'utf8'), inventory(DESKTOP_NOW.map((l) => `${l} Ask me first.`)));
});

test('respellDesktopRows: no doc says nothing, and a doc that cannot be read or written ends in a note', (t) =>
{
    const none = desktopRun(null);
    assert.strictEqual(none.run(), 0);
    assert.deepStrictEqual([...none.logs, ...none.notes], []);
    const folder = desktopRun(null);
    fs.mkdirSync(folder.file);
    assert.strictEqual(folder.run(), 0);
    assert.match(folder.notes.join('\n'), /AGENTS-AWARENESS\.md .*could not be updated .*re-run \/capture-awareness/);
    const held = desktopRun(inventory(DESKTOP_OLD));
    t.mock.method(fs, 'writeFileSync', () => { throw new Error('write refused'); });
    assert.strictEqual(held.run(), 0);
    t.mock.restoreAll();
    assert.strictEqual(fs.readFileSync(held.file, 'utf8'), inventory(DESKTOP_OLD));
    assert.match(held.notes.join('\n'), /could not be updated \(write refused\)/);
    assert.deepStrictEqual(held.logs, []);
});

test('respellDesktopRows: a byte that is not UTF-8 elsewhere in the doc stays as it was', () =>
{
    // 0xE9 alone is no UTF-8: a utf8 round trip writes U+FFFD over it
    const doc = (rows: string[]): Buffer => Buffer.concat([Buffer.from([0xe9, 0x0a]), Buffer.from(inventory(rows)), Buffer.from([0xff])]);
    const { file, run } = desktopRun('');
    fs.writeFileSync(file, doc(DESKTOP_OLD));
    assert.strictEqual(run(), 2);
    assert.deepStrictEqual(fs.readFileSync(file), doc(DESKTOP_NOW));
});

test('respellDesktopRows: a write that fails midway keeps the old doc and leaves no temp file', (t) =>
{
    const { file, notes, run } = desktopRun(inventory(DESKTOP_OLD));
    const real = fs.writeFileSync;
    t.mock.method(fs, 'writeFileSync', (at: string, data: Buffer | string) =>
    {
        real(at, data.slice(0, 10));
        throw new Error('disk full');
    });
    assert.strictEqual(run(), 0);
    t.mock.restoreAll();
    assert.strictEqual(fs.readFileSync(file, 'utf8'), inventory(DESKTOP_OLD), 'the doc is not truncated');
    assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), [path.basename(file)]);
    assert.match(notes.join('\n'), /could not be updated \(disk full\)/);
});

test('respellDesktopRows: the doc keeps its file mode, and a linked doc stays a link with the real file written', POSIX_ONLY, () =>
{
    const { file, run } = desktopRun(null);
    const real = path.join(TMP, `desktop-target-${seq++}.md`);
    fs.writeFileSync(real, inventory(DESKTOP_OLD));
    fs.chmodSync(real, 0o664);
    fs.symlinkSync(real, file);
    assert.strictEqual(run(), 2);
    assert.ok(fs.lstatSync(file).isSymbolicLink(), 'still a link');
    assert.strictEqual(fs.readFileSync(real, 'utf8'), inventory(DESKTOP_NOW));
    assert.strictEqual(fs.statSync(real).mode & 0o777, 0o664);
});

test('respellDesktopRows: a read-only doc stays as it is and ends in a note', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'chmod does not stop this user' }, () =>
{
    const { file, logs, notes, run } = desktopRun(inventory(DESKTOP_OLD));
    fs.chmodSync(file, 0o444);
    assert.strictEqual(run(), 0);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), inventory(DESKTOP_OLD));
    assert.strictEqual(fs.statSync(file).mode & 0o777, 0o444);
    assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), [path.basename(file)]);
    assert.match(notes.join('\n'), /could not be updated \(EACCES.*re-run \/capture-awareness/);
    assert.deepStrictEqual(logs, []);
});

test('respellDesktopRows: a heading or a row inside a fenced block is quoted text and stays', () =>
{
    for (const fence of ['```', '~~~', '````'])
    {
        const inner = fence === '````' ? ['```'] : [];
        const quoted = [fence, ...inner, '## MCP routing', ...DESKTOP_OLD, ...inner, fence];
        const doc = (rows: string[]): string => ['# Agents awareness', '', ...quoted, '', '## MCP routing', ...quoted, ...rows, ''].join('\n');
        const { file, run } = desktopRun(doc(DESKTOP_OLD));
        assert.strictEqual(run(), 2, fence);
        assert.strictEqual(fs.readFileSync(file, 'utf8'), doc(DESKTOP_NOW), fence);
    }
});

test('respellDesktopRows: a fence line with an info string does not close the block it sits in', () =>
{
    const quoted = ['```', '```md', ...DESKTOP_OLD, '```'];
    const doc = (rows: string[]): string => ['# Agents awareness', '', '## MCP routing', ...quoted, ...rows, ''].join('\r\n');
    const { file, run } = desktopRun(doc(DESKTOP_OLD));
    assert.strictEqual(run(), 2);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), doc(DESKTOP_NOW));
});

test('respellDesktopRows: a temp file this run did not make is left as it is', () =>
{
    const { file, notes, run } = desktopRun(inventory(DESKTOP_OLD));
    const temp = `${realLong(file)}.${process.pid}.tmp`;
    fs.writeFileSync(temp, 'not the run\'s');
    assert.strictEqual(run(), 0);
    assert.strictEqual(fs.readFileSync(temp, 'utf8'), 'not the run\'s');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), inventory(DESKTOP_OLD));
    assert.match(notes.join('\n'), /could not be updated \(EEXIST/);
});

test('respellDesktopRows: a row that holds the phrase twice has both replaced, so a second run finds nothing', () =>
{
    const twice = (rows: string[]): string => inventory(rows.map((l) => `${l} Again: ${l.slice(l.indexOf(l.includes('`Shell` runs') ? '`Shell` runs' : '`App`\'s `launch_executable`'))}`));
    const { file, run } = desktopRun(twice(DESKTOP_OLD));
    assert.strictEqual(run(), 2);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), twice(DESKTOP_NOW));
    assert.strictEqual(run(), 0);
});

test('an update over an install whose inventory holds the old desktop rows writes the new ones', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun(['install', 'update', 'update'], 'skill csharp\nrule markdown-docs\nhook none\n', {
        plugins: JSON.stringify([{ id: 'alfred-code@envoydev', version: '2.0.0', scope: 'project', enabled: true }]),
        args: [['--scope', 'project'], ['--scope', 'project', '--installed-only'], ['--scope', 'project', '--installed-only']],
        each: (repo, i) =>
        {
            const file = path.join(repo, ...DESKTOP_DOC.split('/'));
            if (i === 0) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, inventory(DESKTOP_OLD)); }
            return fs.readFileSync(file, 'utf8');
        },
    });
    assert.strictEqual(steps[1], inventory(DESKTOP_NOW), itemAt(outs, 1));
    assert.match(itemAt(outs, 1), /desktop rows: \.alfred\/docs\/awareness\/AGENTS-AWARENESS\.md - 2 row\(s\)/);
    assert.strictEqual(steps[2], steps[1]);
    assert.doesNotMatch(itemAt(outs, 2), /desktop rows:/, 'a second update finds nothing');
});
