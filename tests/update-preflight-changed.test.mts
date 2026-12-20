// update-preflight-changed.test.mts - the migration and env-key reads at each scope, a legacy install, the changed-here counts
// and the log's renamed and pruned lines.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { loadManifest } from '../scripts/install/manifest.mts';
import { run, scaffold, tempDir, type Fixture } from './update-preflight-fixture.mts';

// No inherited stack env decides a case, and every scaffold and log folder lands in the suite's own temp dir, removed
// when the suite ends.
isolateHookSuite({ ownTmp: true });

// R99 (Task 18b fix round 2): at project and user scope the update migrates a STACK key
// settings.local.json holds as well (the writer's overlay), so the preflight reports that migration too.
// A key of the local file that is not the stack's is never the run's to migrate.
test('migrations: at project scope a stack key settings.local.json holds is detected too, never its other keys (R99)', () => {
    const migrations = [
        { id: 'fresh-session-default-reseed', detect: { settings_env_value: { key: 'ALFRED_CODE_FRESH_SESSION_DEFAULT', equals: '250000' } } },
        { id: 'autocompact-seed-dropped', detect: { settings_env_value: { key: 'CLAUDE_AUTOCOMPACT_PCT_OVERRIDE', equals: '40' } } },
    ];
    const { snap, install, fixtureFile } = scaffold({ migrations, stamp: 'sha: aaa111\nversion: 0.2.60\nscope: project\n', settings: { env: { SHARED_ONLY: '1' } } });
    fs.writeFileSync(path.join(install, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_FRESH_SESSION_DEFAULT: '250000', CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '40' } }));
    const out = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]).out;
    assert.match(out, /^migration: fresh-session-default-reseed\tsettings_env_value$/m, out);
    assert.ok(!/^migration: autocompact-seed-dropped/m.test(out), 'a non-stack key of the local file is not the run\'s to migrate');
    assert.match(out, /^env-keys: SHARED_ONLY$/m, 'the before-state is still the file the run writes');
});

// The env-keys before-state is the file THIS run writes: settings.local.json at local scope (the
// stamp's `scope:` line), settings.json at every other.
test('env-keys: the before-state is the file the run writes - settings.local.json at local scope', () => {
    const { snap, install, fixtureFile } = scaffold({ stamp: 'sha: aaa111\nversion: 0.2.60\nscope: local\n', settings: { env: { SHARED_ONLY: '1' } } });
    fs.writeFileSync(path.join(install, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_MEMORY_DB: '/x' } }));
    const local = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]);
    assert.match(local.out, /^env-keys: ALFRED_CODE_MEMORY_DB$/m, local.out);
    fs.writeFileSync(path.join(install, '.claude', 'alfred-code.stamp'), 'sha: aaa111\nversion: 0.2.60\nscope: project\n');
    const shared = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]);
    assert.match(shared.out, /^env-keys: SHARED_ONLY$/m, shared.out);
});

// Task 3 (2.1.0): an unstamped legacy copy-route install (`stamp.js state` reads `legacy-unstamped`) takes
// update's normal path. A tree with no stack signature stays a fresh project. No data move is offered to either: the docs
// move unasked since 2.8.0, the stack ships no server since 2.10.1 (so its `.serena` stays where it is), and the data
// root is always `.alfred` (2026-11-11), so the preflight prints no `data-move:` line at all.
test('an unstamped legacy install takes update\'s path with no data-move line, and its old server data stays; a tree with no stack signature is the same', () => {
    const legacyKey = { ALFRED_CODE_DOCS_PATH: '.claude/docs' };
    const { snap, install, fixtureFile } = scaffold({ stamp: null, settings: { env: legacyKey } });
    fs.mkdirSync(path.join(install, '.claude', 'docs', 'architecture'), { recursive: true });
    fs.writeFileSync(path.join(install, '.claude', 'docs', 'architecture', 'ARCHITECTURE.md'), '# arch\n');
    fs.mkdirSync(path.join(install, '.serena'), { recursive: true });
    fs.writeFileSync(path.join(install, '.serena', 'project.yml'), 'project_name: x\n');
    const bare = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]);
    assert.doesNotMatch(bare.out, /^data-move:/m, bare.out);
    fs.mkdirSync(path.join(install, '.claude', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(install, '.claude', 'hooks', 'guard-catastrophic-rm.js'), '// old\n');
    const legacy = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]);
    assert.strictEqual(legacy.code, 2, 'still no stamp to compare');
    assert.doesNotMatch(legacy.out, /^data-move:/m, legacy.out);
    assert.ok(fs.existsSync(path.join(install, '.serena', 'project.yml')), 'the old server data is left where it is');
});

// audit 2026-10-11, session 5e550052: the close named the release delta ('changed: skills=10 agents=44') as this
// install's refresh while the installer copied 9 of the 10 skills and the install enabled 21 seats. `changed-here:`
// is the part this install carries - a copy on disk, a seat on the core no deny names, a hook the plugin route carries
// and HOOKS_OFF does not name - and the release's own `changed:` line stays as it was.
test('changed-here: the release delta narrowed to what this install carries, on the plugin and the copy route', () => {
    const fixture = { files: [
        { status: 'modified', filename: 'stack/skills/csharp/SKILL.md' },
        { status: 'modified', filename: 'stack/skills/dotnet/SKILL.md' },
        { status: 'modified', filename: 'stack/agents/code-reviewer.md' },
        { status: 'modified', filename: 'stack/agents/security-auditor.md' },
        { status: 'modified', filename: 'stack/rules/markdown-docs.md' },
        { status: 'modified', filename: 'stack/rules/web-conventions.md' },
        { status: 'modified', filename: 'stack/hooks/guard-secret-value.js' },
        { status: 'modified', filename: 'stack/hooks/guard-catastrophic-rm.js' },
        { status: 'modified', filename: 'stack/hooks/model-windows.json' },
    ] };
    const lay = (install: string) => {
        fs.mkdirSync(path.join(install, '.claude', 'skills', 'csharp'), { recursive: true });
        fs.writeFileSync(path.join(install, '.claude', 'skills', 'csharp', 'SKILL.md'), '---\nname: csharp\n---\n');
        fs.mkdirSync(path.join(install, '.claude', 'rules'), { recursive: true });
        fs.writeFileSync(path.join(install, '.claude', 'rules', 'markdown-docs.md'), '# r\n');
        fs.mkdirSync(path.join(install, '.claude', 'hooks'), { recursive: true });
        fs.writeFileSync(path.join(install, '.claude', 'hooks', 'model-windows.json'), '{}');
    };
    const plugin = scaffold({ fixture, stamp: 'sha: aaa111\nversion: 0.2.60\nseats-route: plugin\nhooks-route: plugin\n',
        settings: { permissions: { deny: ['Agent(alfred-code:security-auditor)'] }, env: { ALFRED_CODE_HOOKS_OFF: 'guard-catastrophic-rm' } } });
    lay(plugin.install);
    const p = run(['--snapshot', plugin.snap, '--root', plugin.install, '--fixture', plugin.fixtureFile]).out;
    assert.match(p, /^changed: skills=2 agents=2 rules=2 hooks=3 template=no$/m, 'the release delta is unchanged');
    assert.match(p, /^changed-here: skills=1 agents=1 rules=1 hooks=2$/m, p);
    const copy = scaffold({ fixture, stamp: 'sha: aaa111\nversion: 0.2.60\nseats-route: copy\nhooks-route: copy\n', settings: { env: {} } });
    lay(copy.install);
    fs.mkdirSync(path.join(copy.install, '.claude', 'agents'), { recursive: true });
    fs.writeFileSync(path.join(copy.install, '.claude', 'agents', 'code-reviewer.md'), '---\nname: code-reviewer\n---\n');
    fs.writeFileSync(path.join(copy.install, '.claude', 'hooks', 'guard-secret-value.js'), '// copy\n');
    const c = run(['--snapshot', copy.snap, '--root', copy.install, '--fixture', copy.fixtureFile]).out;
    assert.match(c, /^changed-here: skills=1 agents=1 rules=1 hooks=2$/m, 'the copy route counts copies on disk only');
});

// A hook's code sits in the -command.mts module its thin entry loads, so a release can change that module alone.
test('changed-here: on the plugin route a hook\'s -command.mts module counts, unless HOOKS_OFF names its hook', () => {
    const fixture = { files: [
        { status: 'modified', filename: 'stack/hooks/guard-secret-value-command.mts' },
        { status: 'modified', filename: 'stack/hooks/guard-catastrophic-rm-command.mts' },
    ] };
    const { snap, install, fixtureFile } = scaffold({ fixture, stamp: 'sha: aaa111\nversion: 0.2.60\nseats-route: plugin\nhooks-route: plugin\n',
        settings: { env: { ALFRED_CODE_HOOKS_OFF: 'guard-catastrophic-rm' } } });
    const out = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]).out;
    assert.match(out, /^changed: skills=0 agents=0 rules=0 hooks=2 template=no$/m, out);
    assert.match(out, /^changed-here: skills=0 agents=0 rules=0 hooks=1$/m, out);
});

// session audit 2026-11-27, R14: a compare cut at the 300-file cap lists only part of the release, so a count read from
// it - 'skills=0' - claims the install carries nothing when the rest of the list was never seen.
test('changed-here: a truncated compare says it was not counted and never reports 0', () => {
    const files = [];
    for (let i = 0; i < 300; i++) files.push({ status: 'modified', filename: `stack/skills/other-${i}/references/f.md` });
    const { snap, install, fixtureFile } = scaffold({ fixture: { files }, stamp: 'sha: aaa111\nversion: 0.2.60\nseats-route: plugin\nhooks-route: plugin\n', settings: { env: {} } });
    const { out } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]);
    assert.match(out, /^TRUNCATED/m, 'the fixture is past the compare cap');
    assert.match(out, /^changed-here: not counted \(the compare stops at 300 files\)$/m, out);
    assert.doesNotMatch(out, /changed-here: skills=/, 'no count from a partial list');
    assert.match(out, /^changed: not counted \(the compare stops at 300 files\)$/m, out);
    assert.doesNotMatch(out, /^changed: skills=/m, 'no zero count beside TRUNCATED');
});

test('changed: an untruncated compare prints its counts as before', () => {
    const fixture = { files: [{ status: 'modified', filename: 'stack/skills/other-1/SKILL.md' }] };
    const { snap, install, fixtureFile } = scaffold({ fixture, stamp: 'sha: aaa111\nversion: 0.2.60\nseats-route: plugin\nhooks-route: plugin\n', settings: { env: {} } });
    const { out } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]);
    assert.match(out, /^changed: skills=1 agents=0 rules=0 hooks=0 template=no$/m, out);
    assert.doesNotMatch(out, /not counted/, out);
});

// audit 2026-10-11, session 5e550051: the compare API caps at 300 files (`TRUNCATED`), and the 8 renames past the cap
// never reached the ask - it named 26 renamed skill copies, and the installer pruned 34. Every old name of the
// snapshot's `renamed` map whose copy is on disk is a rename row, listed by the compare or not.
test('new items: a rename the truncated compare never listed is still a renamed row when its old copy is on disk', () => {
    const renamed = loadManifest(path.join(import.meta.dirname, '..')).renamed;
    const pairs = Object.entries(renamed.skills).filter(([, to]) => to.startsWith('task-')).slice(0, 2);
    assert.strictEqual(pairs.length, 2);
    const [[oldA = '', toA = ''] = [], [oldB = '', toB = ''] = []] = pairs;
    const files: Fixture['files'] = [{ status: 'renamed', filename: `stack/skills/${toA}/SKILL.md`, previous_filename: `stack/skills/${oldA}/SKILL.md` }];
    for (let i = 0; i < 300; i++) files.push({ status: 'modified', filename: `stack/skills/csharp/references/f${i}.md` });
    const { snap, install, fixtureFile } = scaffold({ fixture: { files } });
    fs.writeFileSync(path.join(snap, 'meta', 'stack-manifest.json'), JSON.stringify({ renamed }));
    for (const old of [oldA, oldB])
    {
        fs.mkdirSync(path.join(install, '.claude', 'skills', old), { recursive: true });
        fs.writeFileSync(path.join(install, '.claude', 'skills', old, 'SKILL.md'), `---\nname: ${old}\n---\n`);
    }
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true }]));
    const { out, code } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]);
    assert.strictEqual(code, 0, out);
    assert.match(out, /^TRUNCATED/m, 'the fixture is past the compare cap');
    for (const [old, to] of [[oldA, toA], [oldB, toB]])
        assert.match(out, new RegExp(`^new: skill ${to}\\t\\S+\\t.*from=${old}\\told-on-disk`, 'm'), `${old} -> ${to}:\n${out}`);
});

// audit 2026-10-11, session 5e550051: the close stated 'Renamed: 35 skills' and 'the 26 old skill copies' from memory,
// against 34 of each in the log. `--log` prints the installer's own counts, the pruned items by name.
test('--log mode: the installer\'s renamed and pruned lines are counted, the pruned ones named', () => {
    const dir = tempDir('preflight-log-');
    const log = path.join(dir, 'install.log');
    fs.writeFileSync(log, [
        '==> renamed: skill old-solve -> new-solve',
        '==> renamed: skill old-design -> new-design',
        '==> renamed: agent old-seat -> new-seat',
        '==>   renamed: .claude/AGENTS.md - 3 old skill or seat name(s) re-spelled to the new names',
        '==>   skill pruned (retired upstream): old-solve',
        '==>   skill pruned (retired upstream): old-design',
        '==>   skill kept (retired upstream, tracked in git): plugin-authoring',
        '==>   plugin pruned (retired upstream) [project]: ponytail@ponytail',
    ].join('\n'));
    const { out } = run(['--log', log]);
    assert.match(out, /^renamed: 3 \(skill=2 agent=1\)$/m, out);
    assert.match(out, /^pruned: 3 \(skill=2 plugin=1\) - skill old-solve, old-design; plugin ponytail@ponytail$/m, out);
    fs.writeFileSync(log, '==>   installed/refreshed this run - skills=12, plugins=6, mcps=0, hooks=0, agents=11, rules=9');
    const quiet = run(['--log', log]).out;
    assert.match(quiet, /^renamed: none$/m);
    assert.match(quiet, /^pruned: none$/m);
});

// D5.5: a compare that cannot run for want of a stamp (exit 2) knows no delta. The close must not print zero counts as if it did,
// and the walk takes no fast path on it.
test('no-stamp prints changed: unknown', () => {
    const { snap, install, fixtureFile } = scaffold({ stamp: null });
    const { out, code } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]);
    assert.strictEqual(code, 2, 'the compare exits 2 with no stamp');
    assert.match(out, /^changed: unknown$/m, out);
    assert.doesNotMatch(out, /^changed: skills=/m, 'no zero counts beside unknown');
});

test('a stamped compare still prints its counts', () => {
    const { snap, install, fixtureFile } = scaffold();
    const { out } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]);
    assert.match(out, /^changed: skills=2 /m, out);
    assert.doesNotMatch(out, /^changed: unknown$/m);
});
