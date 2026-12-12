// update-preflight-workspace.test.mts - the workspace lines of a nested project, a declined item in a child, a fixed root and
// the flag refusals.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { realKey } from '../scripts/install/workspace.mts';
import { putWorkspace, readWorkspaceRecord } from './workspace-fixture.mts';
import { SCRIPT, run, scaffold, type WorkspaceInput } from './update-preflight-fixture.mts';

// No inherited stack env decides a case, and every scaffold and log folder lands in the suite's own temp dir, removed
// when the suite ends.
isolateHookSuite({ ownTmp: true });

// The role ask (roles spec D2, AC3, AC4): a nested checkout never asked gets `role-ask never`, a 2.12 `parent none` and
// any answer end it, and a child whose back-reference was deleted by hand gets `role-ask rejoin`.
function nestedPreflight({ parentRecord = null, childRecord = null }: { parentRecord?: WorkspaceInput | null; childRecord?: WorkspaceInput | null } = {})
{
    const { snap, install, fixtureFile } = scaffold();
    const parent = path.dirname(install);
    fs.mkdirSync(path.join(parent, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(parent, '.claude', 'alfred-code.stamp'), 'sha: aaa111\nversion: 0.2.60\n');
    execFileSync('git', ['init', '-q', install]);
    for (const [dir, record] of [[parent, parentRecord], [install, childRecord]] satisfies [string, WorkspaceInput | null][]) if (record !== null) putWorkspace(dir, record);
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(parent, 'acct'), ALFRED_CODE_WORKSPACE: '1' };   // on by default since 3.0.0; pinned so a launch 0 in the caller's env cannot freeze it
    delete env.ALFRED_CODE_UNATTENDED;
    const full = (extra: NodeJS.ProcessEnv = {}) => run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile], { ...env, ...extra }).out;
    const asks = (extra: NodeJS.ProcessEnv = {}) => run(['--asks', '--root', install], { ...env, ...extra }).out;
    return { install, parent, env, full, asks };
}

test('update-preflight prints workspace: role-ask never for a nested project never asked, never a join line, and nothing after parent none', () =>
{
    const p = nestedPreflight();
    assert.match(p.full(), /^workspace: role-ask never \.\.$/m);
    assert.match(p.asks(), /^workspace: role-ask never \.\.$/m);
    assert.doesNotMatch(p.full() + p.asks(), /^workspace: join /m);
    const unattended = p.full({ ALFRED_CODE_UNATTENDED: '1' });
    assert.ok(unattended.indexOf('workspace: role-ask') < unattended.indexOf('unattended: on'), unattended);
    assert.doesNotMatch(p.full({ ALFRED_CODE_WORKSPACE: '0' }), /^workspace:/m, 'the kill switch asks nothing');
    // A 2.12 `parent none` exists only in the old line file: the file's format is the subject.
    putWorkspace(p.install, { parentNone: true }, { legacy: true });
    assert.doesNotMatch(p.full(), /^workspace:/m, 'a 2.12 parent none was answered');
    assert.doesNotMatch(p.asks(), /^workspace:/m);
    const joined = nestedPreflight({ parentRecord: { children: ['project'] }, childRecord: { parent: '..' } });
    assert.doesNotMatch(joined.full(), /^workspace:/m, 'a joined child is asked nothing');
});

test('AC3: after either answer to role-ask never, two updates print no role-ask and change no project file', () =>
{
    for (const answer of ['join:..', 'standalone'])
    {
        const p = nestedPreflight();
        execFileSync('node', [path.join(import.meta.dirname, '..', 'scripts', 'workspace.js'), 'role', '--root', p.install, '--answer', answer], { encoding: 'utf8', env: p.env });
        const stampText = (d: string) => { try { return fs.readFileSync(path.join(d, '.claude', 'alfred-code.stamp'), 'utf8'); } catch { return null; } };
        const files = () => [[p.parent, p.install].map((d) => readWorkspaceRecord(d).text), [p.parent, p.install].map(stampText)];
        const before = files();
        for (let i = 0; i < 2; i++) assert.doesNotMatch(p.full() + p.asks(), /^workspace: role-ask/m, `${answer}: update ${i + 1}`);
        assert.deepStrictEqual(files(), before, `${answer}: no file changed`);
    }
});

test('update-preflight prints no workspace line in a project with nothing installed above it', () =>
{
    const { snap, install, fixtureFile } = scaffold();
    execFileSync('git', ['init', '-q', install]);
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(path.dirname(install), 'acct') };
    env.ALFRED_CODE_WORKSPACE = '1';   // on by default since 3.0.0; pinned so a launch 0 in the caller's env cannot freeze it
    assert.doesNotMatch(run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile], env).out, /^workspace:/m);
    assert.doesNotMatch(run(['--asks', '--root', install], env).out, /^workspace:/m);
});

test('a child whose child line was deleted by hand gets workspace: role-ask rejoin .., and role --answer rejoin brings the line back', () =>
{
    const p = nestedPreflight({ parentRecord: {}, childRecord: { parent: '..' } });
    assert.match(p.full(), /^workspace: role-ask rejoin \.\.$/m);
    const joined = execFileSync('node', [path.join(import.meta.dirname, '..', 'scripts', 'workspace.js'), 'role', '--root', p.install, '--answer', 'rejoin'], { encoding: 'utf8', env: p.env });
    assert.ok(joined.split('\n').includes(`role: child of .. (${path.basename(p.parent)})`), joined);
    assert.deepStrictEqual(readWorkspaceRecord(p.parent).record.children, ['project']);
    assert.doesNotMatch(p.full(), /^workspace:/m);
});

// R063 (burn-down 2026-11-04): in a linked child, a 'no' to a release-added offer the parent's set holds was overridden -
// the installer adds every parent line the child does not ignore. Such an offer carries `parent-held`, so the walk turns
// a decline into a --drop, which the installer records as the child's ignore line; it is marked take, never leave.
test('R063: a declined release-added item the parent holds stays declined in a child-only update', () =>
{
    const fixture = { files: [{ status: 'added', filename: 'stack/skills/dotnet-web-backend/SKILL.md' }, { status: 'added', filename: 'stack/skills/npm/SKILL.md' }] };
    const { snap, install, fixtureFile } = scaffold({ fixture });
    const parent = path.dirname(install);
    fs.mkdirSync(path.join(parent, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(parent, '.claude', 'alfred-code.stamp'), 'sha: aaa111\nversion: 0.2.60\n');
    execFileSync('git', ['init', '-q', install]);
    putWorkspace(parent, { role: 'root', children: ['project'] });
    putWorkspace(install, { parent: '..' });
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(parent, 'acct'), ALFRED_CODE_WORKSPACE: '1' };
    delete env.ALFRED_CODE_UNATTENDED;
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true }]));
    const plan = path.join(parent, 'parent.json');
    fs.writeFileSync(plan, JSON.stringify({ root: realKey(parent), failures: 0, skills: ['dotnet-web-backend'], agents: [], rules: [], hooks: [], mcps: [], plugins: [] }));
    const rows = (extra = []) => run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing, '--parent-plan', plan, ...extra], env).out.split('\n').filter((l) => l.startsWith('new: '));
    const got = rows();
    assert.match(got.find((r) => r.startsWith('new: skill dotnet-web-backend')) || '', /^new: skill dotnet-web-backend\toffer\t-\ttake\tparent-held$/, got.join('\n'));
    // It arrives from the parent either way, so it is marked take: an unattended run's 'Take the recommended' keeps it, and
    // only a person's no ignores it here.
    assert.match(got.find((r) => r.startsWith('new: skill npm')) || '', /^new: skill npm\toffer\t-\tleave$/, 'an offer the parent does not hold is a plain offer');
    putWorkspace(install, { parent: '..', ignore: { skill: ['dotnet-web-backend'] } });
    assert.match(rows().find((r) => r.startsWith('new: skill dotnet-web-backend')) || '', /^new: skill dotnet-web-backend\toffer\t-\tleave$/, 'an item this child already ignores is no parent-held offer');
    putWorkspace(install, { parent: '..' });
    putWorkspace(parent, { role: 'root' });
    assert.match(rows().find((r) => r.startsWith('new: skill dotnet-web-backend')) || '', /^new: skill dotnet-web-backend\toffer\t-\tleave$/, 'an unlinked project inherits nothing');
});

// The fixed root: an older install's folder R is read through the one reader until an update moves it. The preflight
// names R/docs, reads R's workspace record and its .variables, prints no data-move line and makes no .alfred.
test('fixed root: the preflight prints no data-move line and reads a custom root\'s files', () =>
{
    const R = 'var/data';
    const migrations = [{ id: 'level-reseed', detect: { settings_env_value: { key: 'ALFRED_CODE_SCORING_LEVEL', equals: '70' } } }];
    const { snap, install, fixtureFile } = scaffold({ migrations, settings: { env: { ALFRED_CODE_DATA_PATH: R, ALFRED_CODE_DOCS_PATH: 'legacy/docs' } } });
    const parent = path.dirname(install);
    fs.mkdirSync(path.join(parent, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(parent, '.claude', 'alfred-code.stamp'), 'sha: aaa111\nversion: 0.2.60\n');
    execFileSync('git', ['init', '-q', install]);
    putWorkspace(parent, {});
    putWorkspace(install, { parent: '..' }, { dataRoot: R });
    fs.writeFileSync(path.join(install, ...R.split('/'), '.variables'), 'ALFRED_CODE_SCORING_LEVEL=70\n');
    fs.mkdirSync(path.join(install, 'legacy', 'docs', 'architecture'), { recursive: true });
    fs.writeFileSync(path.join(install, 'legacy', 'docs', 'architecture', 'ARCHITECTURE.md'), '# arch\n');
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(parent, 'acct') };
    for (const k of Object.keys(env)) if (k.startsWith('ALFRED_CODE_')) delete env[k];
    env.ALFRED_CODE_WORKSPACE = '1';
    const full = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile], env).out;
    const asks = run(['--asks', '--root', install], env).out;
    const offers = run(['--offers', '--root', install], env).out;
    for (const [name, out] of [['the full read', full], ['--asks', asks], ['--offers', offers]] satisfies [string, string][]) assert.doesNotMatch(out, /^data-move:/m, `${name}\n${out}`);
    for (const out of [full, asks]) assert.match(out, /^docs-move: offer legacy\/docs -> \.alfred\/docs\t/m, out);     // where the run lands them, once it has moved var/data
    assert.match(full, /^workspace: role-ask rejoin \.\.$/m, full);
    assert.match(asks, /^workspace: role-ask rejoin \.\.$/m, asks);
    assert.match(full, /^migration: level-reseed\tsettings_env_value$/m, full);
    assert.match(offers, /^instructions: /m, offers);
    assert.ok(!fs.existsSync(path.join(install, '.alfred')), 'no .alfred folder is made');
});

test('update-preflight: changed-here counts a store rule; OLD_COPY finds a rule in either folder (workspace stage 4c)', () => {
    const fixture = { files: [{ status: 'modified', filename: 'stack/rules/markdown-docs.md' },
        { status: 'renamed', filename: 'stack/rules/sql-conventions.md', previous_filename: 'stack/rules/old-sql.md' }] };
    const { snap, install, fixtureFile } = scaffold({ fixture, stamp: 'sha: aaa111\nversion: 0.2.60\nseats-route: copy\nhooks-route: copy\n', settings: { env: {} } });
    const store = path.join(install, '.alfred', 'stack', 'rules');
    fs.mkdirSync(store, { recursive: true });
    for (const n of ['markdown-docs', 'old-sql']) fs.writeFileSync(path.join(store, `${n}.md`), '# r\n');
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true }]));
    const { out } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]);
    assert.match(out, /^changed-here: skills=0 agents=0 rules=1 hooks=0$/m, out);
    assert.match(out, /^new: rule sql-conventions\trenamed\t-\tfrom=old-sql\told-on-disk$/m, out);
});

// A value flag given last has no value: the CLI names it and exits 2, never a TypeError from path.resolve(undefined)
// (regrade 2026-12-08, records-3.md).
test('a value flag given last is refused with its name, not a stack', () =>
{
    let failed: { status: number; stderr: string } | null = null;
    try { execFileSync(process.execPath, [SCRIPT, '--offers', '--root'], { encoding: 'utf8', stdio: 'pipe' }); }
    catch (e) { failed = e as { status: number; stderr: string }; }
    assert.ok(failed, 'the run fails');
    assert.strictEqual(failed.status, 2);
    assert.match(String(failed.stderr), /--root takes a value/);
    assert.doesNotMatch(String(failed.stderr), /TypeError/);
});
