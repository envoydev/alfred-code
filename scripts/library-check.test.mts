// library-check.js: what a project's library copies look like against the stamp that wrote them and
// the stack running now - drift, missing, behind, a stale stamp, and each skill's skillOverrides.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import * as libraryLib from './install/library.mts';
import * as stampLib from './install/stamp-command.mts';
import * as nativeRulesLib from './install/native-rules.mts';

const require = createRequire(import.meta.url);
const { copyLibrary } = libraryLib as unknown as {
    copyLibrary(options: { sourceDir: string; skillsDir: string; agentsDir: string; rulesDir: string; skills: string[]; agents: string[]; rules: string[]; stamped: null }):
        { skills: Record<string, string>; agents: Record<string, string>; rules: Record<string, string> };
};
const { renderStamp } = stampLib as unknown as { renderStamp(fields: Record<string, unknown>): string };
const { withMarker } = nativeRulesLib as unknown as { withMarker(text: string): string };

const SCRIPT = path.join(import.meta.dirname, 'library-check.js');
const roots: string[] = [];
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

interface FixtureOptions
{
    sourceVersion?: string;
    sourceEdit?: boolean;
    settings?: unknown;
    local?: unknown;
    rawSettings?: string;
    noStamp?: boolean;
    ruleEdit?: boolean;
    docsRoot?: string;
    gitRule?: string;
    skillBody?: string;
}
interface Fixture
{
    root: string;
    src: string;
    project: string;
    config: string;
    skills: string;
    agents: string;
    rules: string;
}
interface JsonRow
{
    kind: string;
    name: string;
    mode?: string;
}
interface JsonReport
{
    rows: JsonRow[];
    invalid: number;
    blocked: unknown[];
    unrecorded: string[];
}
interface RunResult
{
    out: string;
    code: number | null;
}

function fx({
    sourceVersion = '1.3.0', sourceEdit = false, settings, local, rawSettings, noStamp = false,
    ruleEdit = false, docsRoot, gitRule = '# git\n', skillBody = 'body\n',
}: FixtureOptions = {}): Fixture
{
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'libcheck-'));
    roots.push(root);
    const src = path.join(root, 'src');
    fs.mkdirSync(path.join(src, 'stack/skills/demo'), { recursive: true });
    fs.writeFileSync(path.join(src, 'stack/skills/demo/SKILL.md'), `---\nname: demo\ndescription: d\n---\n${skillBody}`);
    fs.mkdirSync(path.join(src, 'stack/agents'), { recursive: true });
    fs.writeFileSync(path.join(src, 'stack/agents/seat.md'), '---\nname: seat\ndescription: s\n---\nbody\n');
    fs.mkdirSync(path.join(src, 'stack/rules'), { recursive: true });
    fs.writeFileSync(path.join(src, 'stack/rules/alfred-git.md'), gitRule);
    // A pristine copy of the placeholder rule, exactly as `stack/rules/alfred-docs-root.md` ships
    // it - the one rule whose PROJECT copy never matches its source byte for byte (the source holds
    // `__DOCS_ROOT__`, the project a substituted path), so `behind` needs the normalised comparison.
    fs.writeFileSync(path.join(src, 'stack/rules/alfred-docs-root.md'), "This install's root: `__DOCS_ROOT__`\n");
    fs.mkdirSync(path.join(src, 'setup-plugin/.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(src, 'setup-plugin/.claude-plugin/plugin.json'), JSON.stringify({ name: 'alfred-code', version: sourceVersion }));

    const project = path.join(root, 'proj');
    const config = path.join(root, 'config');
    const claudeDir = path.join(project, '.claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    const skills = path.join(claudeDir, 'skills');
    const agents = path.join(claudeDir, 'agents');
    const rules = path.join(claudeDir, 'rules');
    if (settings) fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify(settings));
    if (rawSettings) fs.writeFileSync(path.join(claudeDir, 'settings.json'), rawSettings);
    if (docsRoot) fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: docsRoot } }));
    const library = copyLibrary({
        sourceDir: src, skillsDir: skills, agentsDir: agents, rulesDir: rules,
        skills: ['demo'], agents: ['seat'], rules: ['alfred-git', 'alfred-docs-root'], stamped: null,
    });
    // Simulate the installer's own docs-root stamp: substitute the placeholder, then hash AFTER the
    // rewrite - exactly what alfred-code.js must do for the recorded hash to mean anything.
    const docsRootFile = path.join(rules, 'alfred-docs-root.md');
    fs.writeFileSync(docsRootFile, fs.readFileSync(docsRootFile, 'utf8').replace('__DOCS_ROOT__', docsRoot || '.alfred/docs'));
    library.rules['alfred-docs-root'] = (require('./install/library.mts') as { hashItem(item: string): string }).hashItem(docsRootFile);
    if (!noStamp)
    {
        fs.writeFileSync(path.join(claudeDir, 'alfred-code.stamp'), renderStamp({
            repoUrl: 'https://example.invalid/r', ref: 'main', sha: 'a'.repeat(40), version: '1.3.0', installed: '2026-09-24T00:00:00Z',
            action: 'install', scope: 'project', hooks: [], alwaysRules: [], alwaysMcps: [], picked: { skills: ['demo'], agents: ['seat'] }, library,
        }));
    }
    if (local) fs.writeFileSync(path.join(claudeDir, 'settings.local.json'), JSON.stringify(local));
    if (sourceEdit) fs.appendFileSync(path.join(src, 'stack/skills/demo/SKILL.md'), 'newer\n');
    if (ruleEdit) fs.appendFileSync(path.join(src, 'stack/rules/alfred-git.md'), 'newer\n');
    return { root, src, project, config, skills, agents, rules };
}

function run(f: Fixture, extra: string[] = []): RunResult
{
    try { return { out: execFileSync(process.execPath, [SCRIPT, '--project', f.project, '--source', f.src, ...extra], { encoding: 'utf8' }), code: 0 }; }
    catch (e) { const failure = e as { stdout?: unknown; status: number | null }; return { out: String(failure.stdout || ''), code: failure.status }; }
}

test('clean install reads clean', () =>
{
    const r = run(fx());
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /library: clean \(4 copies\)/);
});

test('a hand edit is drift', () =>
{
    const f = fx();
    fs.appendFileSync(path.join(f.skills, 'demo/SKILL.md'), 'x');
    const r = run(f);
    assert.equal(r.code, 1);
    assert.match(r.out, /drift: skill demo/);
});

test('a deleted copy is missing', () =>
{
    const f = fx();
    fs.rmSync(path.join(f.agents, 'seat'), { recursive: true });
    const r = run(f);
    assert.equal(r.code, 1);
    assert.match(r.out, /missing: agent seat/);
});

test('a newer source is behind and the stamp stale', () =>
{
    const out = run(fx({ sourceVersion: '9.9.9', sourceEdit: true })).out;
    assert.match(out, /stale stamp: the project copies are from 1\.3\.0, the stack is 9\.9\.9/);
    assert.match(out, /behind: skill demo/);
    assert.doesNotMatch(out, /behind: agent seat/, 'an unchanged source item is not behind');
});

// 2.1.0 moved every skill into the project and the seats became linked library copies: a stamp from before it (no
// `seats-route:`) under a source at or past it is the skew window, and the stale line names the move.
test('a stamp from before 2.1.0 under a 2.1 source names the move in the stale line', () =>
{
    const out = run(fx({ sourceVersion: '2.1.0' })).out;
    assert.match(out, /stale stamp: the project copies are from 1\.3\.0, the stack is 2\.1\.0 - run \/alfred-code:update \(2\.1\.0 moved every skill into the project, and every seat is now a library copy linked per pick, the core carries none/);
    const f = fx({ sourceVersion: '2.2.0' });
    const stamp = path.join(f.project, '.claude', 'alfred-code.stamp');
    fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').replace(/^version: .*$/m, 'version: 2.1.0\nseats-route: plugin'));
    const moved = run(f).out;
    assert.match(moved, /stale stamp: the project copies are from 2\.1\.0, the stack is 2\.2\.0 - run \/alfred-code:update$/m, 'a stamp past the move is plainly stale');
});

// R29: rules are a third kind, checked exactly like skills and agents - drift, missing, behind.
test('a hand-edited rule is drift', () =>
{
    const f = fx();
    fs.appendFileSync(path.join(f.rules, 'alfred-git.md'), 'x');
    const r = run(f);
    assert.equal(r.code, 1);
    assert.match(r.out, /drift: rule alfred-git/);
});

test('a deleted rule copy is missing', () =>
{
    const f = fx();
    fs.rmSync(path.join(f.rules, 'alfred-git.md'));
    const r = run(f);
    assert.equal(r.code, 1);
    assert.match(r.out, /missing: rule alfred-git/);
});

test('a newer source rule is behind', () =>
{
    const out = run(fx({ sourceVersion: '9.9.9', ruleEdit: true })).out;
    assert.match(out, /behind: rule alfred-git/);
});

// alfred-docs-root.md is never byte-identical between the pristine source (which holds the
// __DOCS_ROOT__ placeholder) and the project copy (which the installer substitutes) - a raw
// hashItem-vs-hashItem compare would read it as permanently 'behind'. The normalised comparison
// restores the placeholder's resolved value into the SOURCE content before hashing, so an
// up-to-date copy reads clean, and only a REAL upstream change to the rule (beyond the
// placeholder line) reads as behind.
test('alfred-docs-root is compared normalised - the placeholder never reads as behind by itself', () =>
{
    const clean = run(fx({ docsRoot: 'team/docs' }));
    assert.equal(clean.code, 0, clean.out);
    assert.doesNotMatch(clean.out, /behind: rule alfred-docs-root/, 'an up-to-date, substituted copy is not behind just because the source still holds the placeholder');

    const f = fx({ sourceVersion: '9.9.9' });
    fs.appendFileSync(path.join(f.src, 'stack/rules/alfred-docs-root.md'), 'a real upstream change\n');
    const out = run(f).out;
    assert.match(out, /behind: rule alfred-docs-root/, 'a genuine content change past the placeholder still reads as behind');
});

// 2026-11-03: a SKILL.md naming the approval stamp's path is installed with `${CLAUDE_PROJECT_DIR}` where the source says
// `<project root>` (library.renderSkillFile), so the comparison renders the source the same way before hashing it.
test('a skill whose copy the installer rendered is compared rendered - it never reads as behind by itself', () =>
{
    const skillBody = 'Write `<project root>/<data root>/state/approvals/<plan id>/APPROVAL` first.\n';
    const f = fx({ skillBody });
    assert.match(fs.readFileSync(path.join(f.skills, 'demo/SKILL.md'), 'utf8'), /\$\{CLAUDE_PROJECT_DIR\}\/<data root>\/state\/approvals\//);
    const r = run(f);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /library: clean \(4 copies\)/);
    assert.doesNotMatch(r.out, /behind: skill demo/);

    const g = fx({ skillBody, sourceVersion: '9.9.9', sourceEdit: true });
    assert.match(run(g).out, /behind: skill demo/, 'a real change past the rewrite still reads as behind');
});

// R29: a stamp written before rules joined the library (skills/agents present, no library-rules
// line at all) must never report every rule as drift or missing on the first check after the
// upgrade - there is nothing recorded yet to compare against, so there is nothing to report.
test('a stamp with no library-rules line reports no rule rows - never false drift', () =>
{
    const f = fx();
    const stamp = path.join(f.project, '.claude', 'alfred-code.stamp');
    const text = fs.readFileSync(stamp, 'utf8').replace(/^library-rules: .*$/m, 'library-rules: ');
    // Simulate the pre-R29 shape exactly: the line is ABSENT, not merely empty.
    fs.writeFileSync(stamp, text.split('\n').filter((l) => !l.startsWith('library-rules:')).join('\n'));
    const got: JsonReport = JSON.parse(run(f, ['--json']).out);
    assert.ok(!got.rows.some((r) => r.kind === 'rule'), 'no rule rows at all when the stamp never recorded any');
    assert.ok(got.rows.some((r) => r.kind === 'skill'), 'skills/agents are still checked normally');
});

test('skillOverrides is reported per skill, local over project', () =>
{
    const f = fx({ settings: { skillOverrides: { demo: 'off' } }, local: { skillOverrides: { demo: 'name-only' } } });
    const got: JsonReport = JSON.parse(run(f, ['--json']).out);
    const demo = got.rows.find((r) => r.name === 'demo');
    const seat = got.rows.find((r) => r.name === 'seat');
    assert.ok(demo, 'the skill has a row');
    assert.ok(seat, 'the agent has a row');
    assert.equal(demo.mode, 'name-only');
    assert.equal(seat.mode, undefined, 'an agent has no skillOverrides');
    assert.match(run(fx({ settings: { skillOverrides: { demo: 'off' } } })).out, /switched: skill demo is 'off' in skillOverrides/);
});

test('no stamp, or a stamp without library lines, reads as nothing to check', () =>
{
    const r = run(fx({ noStamp: true }));
    assert.equal(r.code, 0);
    assert.match(r.out, /no library stamp/);
    // A 1.2.0 project: its stamp carries no library lines.
    const f = fx();
    const stamp = path.join(f.project, '.claude', 'alfred-code.stamp');
    fs.writeFileSync(stamp, 'sha: abc\nversion: 1.2.0\npicked-skills: demo\n');
    assert.match(run(f).out, /no library stamp/);
    assert.equal(fs.readFileSync(stamp, 'utf8'), 'sha: abc\nversion: 1.2.0\npicked-skills: demo\n', 'a read-only check leaves the stamp as it was');
});

test('a malformed settings file does not crash the check', () =>
{
    const r = run(fx({ rawSettings: '{garbage' }));
    assert.equal(r.code, 0, r.out);
});

// I6 (R47, fix round 1): a project-native install (never migrated, its own stamp and skills always
// in the project) can still be shadowed by an UNRELATED personal account skill of the same name -
// Claude Code runs personal over project, so --config-dir is checked whether or not it was this
// run's stamp source.
test('an account skill of the same name shadows a project library copy - flagged, exit 1 (I6)', () =>
{
    const f = fx();
    fs.mkdirSync(path.join(f.config, 'skills', 'demo'), { recursive: true });
    fs.writeFileSync(path.join(f.config, 'skills', 'demo', 'SKILL.md'), '---\nname: demo\ndescription: d\n---\nbody\n');
    const r = run(f, ['--config-dir', f.config]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /shadowed: skill demo - an account copy at .*skills.demo overrides this project's own/);
    assert.match(r.out, new RegExp(`rm -rf '${path.join(f.config, 'skills', 'demo').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'`));
});

test('no --config-dir given, or no matching account skill, never reports shadowed', () =>
{
    const f = fx();
    assert.doesNotMatch(run(f).out, /shadowed:/, 'no --config-dir at all');
    fs.mkdirSync(path.join(f.config, 'skills'), { recursive: true });
    fs.writeFileSync(path.join(f.config, 'skills', 'unrelated.txt'), 'not a skill dir\n');
    const r = run(f, ['--config-dir', f.config]);
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /shadowed:/);
});

// N1 (R58 fix round 2, security): a PROJECT stamp with a traversal name must never reach the shadow
// check's rm -rf - the re-review's exact probe (`..=h1` resolving to the account dir itself, which
// really exists, so a shape-blind shadow check reads it as shadowed and prints `rm -rf '<acct>'`).
test('a traversal name in the project stamp never reaches the shadow check or a printed rm -rf (N1)', () =>
{
    const f = fx();
    const stamp = path.join(f.project, '.claude', 'alfred-code.stamp');
    const text = fs.readFileSync(stamp, 'utf8').replace(/^library-skills: (.*)$/m, (line, hashes) => `library-skills: ${hashes},..=h1`);
    fs.writeFileSync(stamp, text);
    // configDir itself is a real directory - exactly what '..' resolves to from configDir/skills/..,
    // the shape-blind bug the re-review's probe exploited.
    fs.mkdirSync(f.config, { recursive: true });
    const r = run(f, ['--config-dir', f.config]);
    assert.doesNotMatch(r.out, /shadowed:/, r.out);
    assert.doesNotMatch(r.out, /rm -rf/, r.out);
});

// Fix round 4 (security, the re-review's observation): the drift/missing rows validate a stamp name
// BEFORE the join - `../../../outside` once hashed a whole tree outside the project and echoed the
// raw name as `drift: skill ../../../outside`. The name is counted, never read or printed.
test('a traversal name in the drift/missing rows is never joined, hashed or echoed - only counted', () =>
{
    const f = fx();
    const stamp = path.join(f.project, '.claude', 'alfred-code.stamp');
    const text = fs.readFileSync(stamp, 'utf8')
        .replace(/^library-skills: (.*)$/m, (line, hashes) => `library-skills: ${hashes},../../../outside=deadbeef`)
        .replace(/^library-rules: (.*)$/m, (line, hashes) => `library-rules: ${hashes},../../../outside-rule=deadbeef`);
    fs.writeFileSync(stamp, text);
    // Both targets really exist where the joins land, so a shape-blind loop hashes them and reads drift.
    fs.mkdirSync(path.join(f.root, 'outside'), { recursive: true });
    fs.writeFileSync(path.join(f.root, 'outside', 'SECRET.txt'), 'not the stack\'s\n');
    fs.writeFileSync(path.join(f.root, 'outside-rule.md'), '# not the stack\'s\n');
    const r = run(f);
    assert.doesNotMatch(r.out, /outside/, r.out);
    assert.match(r.out, /^invalid: 2 stamp name\(s\) are not valid item names - skipped, never read$/m, r.out);
    assert.strictEqual(r.code, 1, 'a corrupted stamp is a finding');
    const json: JsonReport = JSON.parse(run(f, ['--json']).out);
    assert.ok(json.rows.every((row) => !row.name.includes('outside')), JSON.stringify(json.rows));
    assert.strictEqual(json.invalid, 2);
});

// R54 M3: the stamp is read from the PROJECT only - an account-dir stamp is another install's, never
// this project's, whether the project's own stamp carries no library lines or is absent altogether.
test('an account-dir stamp is never read as this project\'s, with or without a project stamp (M3)', () =>
{
    const f = fx();
    const stamp = path.join(f.project, '.claude', 'alfred-code.stamp');
    fs.mkdirSync(f.config, { recursive: true });
    fs.copyFileSync(stamp, path.join(f.config, 'alfred-code.stamp'));
    fs.writeFileSync(stamp, 'sha: abc\nversion: 2.0.0\npicked-skills: demo\n');
    const r = run(f, ['--config-dir', f.config]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /no library stamp/, 'the project has its own stamp - the account one is not this install');
    fs.rmSync(stamp);
    assert.match(run(f, ['--config-dir', f.config]).out, /no library stamp/, 'no project stamp - the account one is still not read');
});

// R83 b: at local scope the docs-root rule is stamped from settings.local.json over settings.json, so
// the normalised comparison has to un-stamp THAT value - reading settings.json alone saw the local
// path as a hand edit and reported drift on every check.
test('at local scope the docs-root rule is compared against the local docs path, never read as drift (R83 b)', () =>
{
    const f = fx({ docsRoot: 'docs/mine' });
    const claudeDir = path.join(f.project, '.claude');
    fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs/shared' } }));
    fs.writeFileSync(path.join(claudeDir, 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_DOCS_PATH: 'docs/mine' } }));
    const stamp = path.join(claudeDir, 'alfred-code.stamp');
    fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').replace(/^scope: .*$/m, 'scope: local'));
    const r = run(f);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /library: clean \(4 copies\)/);
});

// 2.1.5 audit M75: skillOverrides is the sanctioned per-project lever for a locked skill, but a shipped
// rule that still sends the model to the skill makes that call fail - 'off' and 'user-invocable-only'
// both refuse a model Skill call (code.claude.com/docs/en/skills, 'Override skill visibility from
// settings'), while 'name-only' only hides the description and keeps it callable.
const POINTER = '# git\n\nA commit is next - the FIRST action is the `demo` Skill call, before the command runs.\n';

test('a skill a shipped rule sends the model to, switched off in skillOverrides, is a blocked finding (M75)', () =>
{
    const off = run(fx({ gitRule: POINTER, settings: { skillOverrides: { demo: 'off' } } }));
    assert.equal(off.code, 1, off.out);
    assert.match(off.out, /blocked: skill demo is 'off' in skillOverrides, but alfred-git\.md sends the model to it/);
    const json = JSON.parse(run(fx({ gitRule: POINTER, local: { skillOverrides: { demo: 'user-invocable-only' } } }), ['--json']).out);
    assert.deepStrictEqual(json.blocked, [{ skill: 'demo', mode: 'user-invocable-only', rules: ['alfred-git'] }], 'user-invocable-only refuses a model call too');
});

test('name-only, a local on over a shared off, an unnamed skill and a malformed settings file raise no blocked row (M75)', () =>
{
    for (const [label, f] of [
        ['name-only keeps the call', fx({ gitRule: POINTER, settings: { skillOverrides: { demo: 'name-only' } } })],
        ['the local file wins', fx({ gitRule: POINTER, settings: { skillOverrides: { demo: 'off' } }, local: { skillOverrides: { demo: 'on' } } })],
        ['no rule names it', fx({ settings: { skillOverrides: { demo: 'off' } } })],
        ['a bare word is no pointer', fx({ gitRule: '# git\n\nrun the demo first\n', settings: { skillOverrides: { demo: 'off' } } })],
        ['malformed settings', fx({ gitRule: POINTER, rawSettings: '{ not json' })],
    ] as [string, Fixture][])
    {
        const r = run(f);
        assert.doesNotMatch(r.out, /blocked:/, `${label}: ${r.out}`);
        assert.equal(r.code, 0, `${label}: ${r.out}`);
        assert.deepStrictEqual(JSON.parse(run(f, ['--json']).out).blocked, [], label);
    }
});

// M3, 2026-10-16: a skill folder the stamp does not record whose heading the stack shipped under that name (an older
// copy, made before the stamp recorded skills) is reported - update takes it over. A folder under a stack name in words
// of its own, a name the stack never shipped and a recorded copy are not.
test('an unrecorded copy under a heading the stack shipped is reported unrecorded; the project\'s own is not', () =>
{
    const { headingOf, headingHash } = require('./install/skill-headings.mts') as typeof import('./install/skill-headings.mts');
    const f = fx();
    const older = '---\nname: langy\ndescription: an older, much longer description\n---\nold body\n';
    fs.mkdirSync(path.join(f.src, 'stack/skills/langy'), { recursive: true });
    fs.writeFileSync(path.join(f.src, 'stack/skills/langy/SKILL.md'), '---\nname: langy\ndescription: short\n---\nbody\n');
    fs.mkdirSync(path.join(f.src, 'meta'));
    const olderHeading = headingOf(older);
    assert.ok(olderHeading, 'the older copy has a heading');
    fs.writeFileSync(path.join(f.src, 'meta/skill-headings.json'), JSON.stringify({ skills: {
        langy: [headingHash(olderHeading)], other: [headingHash('other\nx')], demo: [headingHash('demo\nd')] } }));
    const put = (name: string, text: string): void => { fs.mkdirSync(path.join(f.skills, name), { recursive: true }); fs.writeFileSync(path.join(f.skills, name, 'SKILL.md'), text); };
    put('langy', older);
    put('other', '---\nname: other\ndescription: our own words\n---\n');
    put('never-shipped', '---\nname: never-shipped\ndescription: x\n---\n');
    const r = run(f);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /unrecorded: skill langy - an older stack copy the stamp does not record; \/alfred-code:update takes it over/);
    assert.doesNotMatch(r.out, /unrecorded: skill (other|never-shipped|demo)/, 'own words, an unknown name and a recorded copy are not reported');
    assert.match(r.out, /library: 1 finding\(s\)/);
    assert.deepEqual(JSON.parse(run(f, ['--json']).out).unrecorded, ['langy']);
    fs.rmSync(path.join(f.src, 'meta'), { recursive: true });
    assert.equal(run(f).code, 0, 'a source with no headings file reports none');
});

test('a rule in the store (workspace stage 4c) is read, changed and missing each reported', () =>
{
    const f = fx();
    const store = path.join(f.project, '.alfred', 'stack', 'rules');
    fs.mkdirSync(path.dirname(store), { recursive: true });
    fs.renameSync(f.rules, store);
    // The store's rules are native files too, as the installer writes them (marked).
    fs.mkdirSync(f.rules);
    for (const name of fs.readdirSync(store)) fs.writeFileSync(path.join(f.rules, name), withMarker(fs.readFileSync(path.join(store, name), 'utf8')));
    let r = run(f);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /library: clean \(4 copies\)/);
    fs.appendFileSync(path.join(store, 'alfred-git.md'), 'x');
    r = run(f);
    assert.match(r.out, /drift: rule alfred-git/);
    fs.rmSync(path.join(store, 'alfred-git.md'));
    fs.rmSync(path.join(f.rules, 'alfred-git.md'));   // ruleAt reads the native file when the store has none
    r = run(f);
    assert.match(r.out, /missing: rule alfred-git/);
});
