// update-preflight-new-items.test.mts - the new items a compare brings: core, library and seat items, renames, the stamp base
// and the user's off-state.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isolateHookSuite } from './hook-test-env.mts';
import { loadManifest } from './install/manifest.mts';
import { valueHash } from './install/stamp-command.mts';
import { SCRIPT, run, scaffold } from './update-preflight-fixture.mts';

// No inherited stack env decides a case, and every scaffold and log folder lands in the suite's own temp dir, removed
// when the suite ends.
isolateHookSuite({ ownTmp: true });

// T3: what a release ADDED, classified against THIS install - `new:` lines the update command asks
// from, instead of an FYI the user exits past. The listing is read from a file here; the command
// lets the script capture `claude plugin list --json` itself.
const NEW_FIXTURE = { files: [
    { status: 'added', filename: 'stack/skills/markdown-style/SKILL.md' },
    { status: 'added', filename: 'stack/skills/dotnet-web-backend/SKILL.md' },
    // a new FILE inside an existing skill is no new item
    { status: 'added', filename: 'stack/skills/csharp/references/new-topic.md' },
    { status: 'added', filename: 'stack/agents/code-style-analyzer.md' },
    { status: 'renamed', filename: 'stack/rules/sql-conventions.md' },
    // a name this release does not ship is no item at all
    { status: 'added', filename: 'stack/hooks/hook-prelude.mts' },
    { status: 'added', filename: 'stack/hooks/docs-session.js' },
] };

test('new items: a core item arrives, a library item is offered, the user\'s off-state wins', () => {
    const { snap, install, fixtureFile } = scaffold({
        fixture: NEW_FIXTURE,
        settings: { permissions: { deny: ['Agent(alfred-code:code-style-analyzer)'] }, env: { ALFRED_CODE_HOOKS_OFF: '' } },
    });
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([
        { id: 'alfred-code@envoydev', enabled: true },
    ]));
    const { out, code } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]);
    assert.strictEqual(code, 0, out);
    const rows = out.split('\n').filter((l) => l.startsWith('new: '));
    assert.deepStrictEqual(rows.filter((r) => !r.startsWith('new: rule ')), [
        'new: skill markdown-style\tarrives\t-',
        'new: skill dotnet-web-backend\toffer\t-\tleave',
        'new: agent code-style-analyzer\toff\t-',
        'new: hook docs-session\tarrives\talfred-code',
    ]);
    // a renamed line with no old copy on disk is a plain offer; its closure copies a library skill
    // the project lacks, so the recommendation is leave and the copy is named
    assert.match(rows.find((r) => r.startsWith('new: rule sql-conventions')) ?? '', /^new: rule sql-conventions\toffer\t-\tleave\tcopies=[a-z-]+(,[a-z-]+)*$/);
});

// N6 (re-review): Claude Code puts settings.local.json's env into every process it starts, so a route
// switch the runner keeps there reached the classification as the run's own - while the installer (C5)
// follows settings.json at project and user scope. The preflight reads the routes the installer's way:
// a value only the local file holds yields to settings.json; a shell export it does not hold stands;
// at local scope the local file is the install's own settings and stands too.
test('new items: a seat is offered the same on every route, whatever settings.local.json says - no entry carries it (N6 for seats)', () => {
    // A seat is a copy on every route since it left the core, so the route (which derive-state's own N6 test reads) no longer shows in its row.
    const fixture = { files: [{ status: 'added', filename: 'stack/agents/evidence-gatherer.md' }] };
    const env = { ...process.env, ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' };
    const verdict = ({ local, stamp }: { local: boolean; stamp?: string }) =>
    {
        const { snap, install, fixtureFile } = scaffold({ fixture, settings: { env: {} }, ...(stamp ? { stamp } : {}) });
        if (local) fs.writeFileSync(path.join(install, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' } }));
        const listing = path.join(install, 'listing.json');
        fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true }]));
        const { out } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing], env);
        return (/^new: agent evidence-gatherer\t.*$/m.exec(out) || [out])[0];
    };
    const seat = 'new: agent evidence-gatherer\toffer\t-\tleave';
    assert.strictEqual(verdict({ local: true }), seat);
    assert.strictEqual(verdict({ local: false }), seat);
    assert.strictEqual(verdict({ local: true, stamp: 'sha: aaa111\nversion: 0.2.60\nscope: local\n' }), seat);
});

test('new items: a relative --root and --settings still read the stamp\'s ledgered local route (the copy route)', () => {
    const fixture = { files: [{ status: 'added', filename: 'stack/agents/evidence-gatherer.md' }] };
    const KEY = 'ALFRED_CODE_SKILLS_VIA_PLUGIN';
    const { snap, install, fixtureFile } = scaffold({ fixture, settings: { env: {} }, stamp: `sha: aaa111\nversion: 0.2.60\nmanaged-env: settings.local.json:${KEY}=${valueHash('false')}\n` });
    fs.writeFileSync(path.join(install, '.claude', 'settings.local.json'), JSON.stringify({ env: { [KEY]: 'false' } }));
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true }]));
    const env = { ...process.env };
    delete env[KEY];
    const cwd = path.dirname(install);
    const out = execFileSync('node', [SCRIPT, '--snapshot', snap, '--root', 'project', '--settings', path.join('project', '.claude', 'settings.json'), '--fixture', fixtureFile, '--listing', listing], { encoding: 'utf8', env, cwd });
    assert.match((/^new: agent evidence-gatherer\t.*$/m.exec(out) ?? [''])[0], /^new: agent evidence-gatherer\toffer\t-/, 'the ledgered copy route is read, not the plugin route');
});

test('new items: a library skill the project already copied makes the rule that pulls it the free take', () => {
    const { snap, install, fixtureFile } = scaffold({ fixture: { files: [{ status: 'added', filename: 'stack/rules/sql-conventions.md' }] } });
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true }]));
    const before = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]).out;
    const copies = /^new: rule sql-conventions\toffer\t-\tleave\tcopies=(\S+)$/m.exec(before);
    assert.ok(copies, before);
    for (const name of (copies[1] ?? '').split(','))
    {
        fs.mkdirSync(path.join(install, '.claude', 'skills', name), { recursive: true });
        fs.writeFileSync(path.join(install, '.claude', 'skills', name, 'SKILL.md'), '---\nname: x\n---\n');
    }
    const { out, code } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]);
    assert.strictEqual(code, 0, out);
    assert.match(out, /^new: rule sql-conventions\toffer\t-\ttake$/m);
});

test('new items: none added prints `new: none`; an unreadable listing leaves an always skill arriving and a library item offered', () => {
    const quiet = scaffold({ fixture: { files: [{ status: 'modified', filename: 'stack/skills/csharp/SKILL.md' }] } });
    const r1 = run(['--snapshot', quiet.snap, '--root', quiet.install, '--fixture', quiet.fixtureFile]);
    assert.match(r1.out, /^new: none$/m);

    const blind = scaffold({ fixture: { files: [{ status: 'added', filename: 'stack/skills/markdown-style/SKILL.md' }, { status: 'added', filename: 'stack/skills/dotnet-web-backend/SKILL.md' }] } });
    const bad = path.join(blind.install, 'listing.json');
    fs.writeFileSync(bad, '{ not json');
    const r2 = run(['--snapshot', blind.snap, '--root', blind.install, '--fixture', blind.fixtureFile, '--listing', bad]);
    // An always-closure skill is a copy (2.1.0) - it arrives whatever the listing says.
    assert.match(r2.out, /^new: skill markdown-style\tarrives\t-$/m);
    // a library item is a copy, so no plugin listing decides it
    assert.match(r2.out, /^new: skill dotnet-web-backend\toffer\t-\tleave$/m);
});

test('new items: a compare naming no shipped item never calls `claude plugin list`', () => {
    const { snap, install, fixtureFile } = scaffold();   // adds stack/hooks/guard-new-thing.js, which no release ships
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-bin-'));
    const calls = path.join(bin, 'calls.log');
    fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho "$*" >> "${calls}"\nexit 1\n`, { mode: 0o755 });
    try
    {
        const out = execFileSync('node', [SCRIPT, '--snapshot', snap, '--root', install, '--fixture', fixtureFile], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
        assert.match(out, /^new: none$/m);
        assert.ok(!fs.existsSync(calls), 'the CLI was called for nothing');
    }
    catch (e) { const failure = e as { stdout?: string }; if (failure.stdout === undefined) throw e; assert.fail(failure.stdout); }
    finally { fs.rmSync(bin, { recursive: true, force: true }); }
});

test('new items: a real rename line carries its old name, and an old copy on disk makes it renamed - carried, not offered', () => {
    const { snap, install, fixtureFile } = scaffold({ fixture: { files: [
        { status: 'renamed', filename: 'stack/rules/sql-conventions.md', previous_filename: 'stack/rules/old-sql.md' },
    ] } });
    fs.mkdirSync(path.join(install, '.claude', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(install, '.claude', 'rules', 'old-sql.md'), '# old\n');
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true }]));
    const { out } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]);
    assert.match(out, /^renamed\tstack\/rules\/sql-conventions\.md\t<- stack\/rules\/old-sql\.md$/m, 'the compare line shape this parser reads');
    assert.match(out, /^new: rule sql-conventions\trenamed\t-\tfrom=old-sql\told-on-disk$/m);
});

// Task 22: a skill the release RENAMED is the same item continuing whether or not the compare saw a
// rename - git reports a rewritten folder as added plus removed - so the snapshot's `renamed` map
// names its old spelling: a library copy on disk is carried (renamed), never offered, and a core one
// arrives. The old names come from the map, never spelled here.
test('new items: the snapshot\'s renamed map names the old spelling when the compare saw only an add', () => {
    const renamed = loadManifest(path.join(import.meta.dirname, '..')).renamed;
    const oldOf = (to: string) => Object.keys(renamed.skills).find((k) => renamed.skills[k] === to);
    const { snap, install, fixtureFile } = scaffold({ fixture: { files: [
        { status: 'added', filename: 'stack/skills/capture-usage-report/SKILL.md' },
        { status: 'added', filename: 'stack/skills/task-solve/SKILL.md' },
    ] } });
    fs.writeFileSync(path.join(snap, 'meta', 'stack-manifest.json'), JSON.stringify({ renamed }));
    const old = oldOf('capture-usage-report');
    assert.ok(old !== undefined);
    fs.mkdirSync(path.join(install, '.claude', 'skills', old), { recursive: true });
    fs.writeFileSync(path.join(install, '.claude', 'skills', old, 'SKILL.md'), `---\nname: ${old}\n---\n`);
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true }]));
    const { out, code } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]);
    assert.strictEqual(code, 0, out);
    assert.match(out, new RegExp(`^new: skill capture-usage-report\\trenamed\\t-\\tfrom=${old}\\told-on-disk$`, 'm'), out);
    assert.match(out, new RegExp(`^new: skill task-solve\\tarrives\\t-\\tfrom=${oldOf('task-solve')}$`, 'm'), out);
});

// M8 (Task 22 fix round 1): a renamed library item whose OLD name the stamp's picks never named and the
// disk never held was declined under that name - offering it under the new one presents a declined item
// as new. A picked old name with no copy is still offered, and a stamp with no picks line judges nothing.
test('new items: a renamed library item the stamp never picked, with no old copy, is not offered as new', () => {
    const renamed = loadManifest(path.join(import.meta.dirname, '..')).renamed;
    const old = Object.keys(renamed.skills).find((k) => renamed.skills[k] === 'capture-usage-report');
    assert.ok(old !== undefined);
    const fixture = { files: [{ status: 'added', filename: 'stack/skills/capture-usage-report/SKILL.md' }] };
    const newLines = (stamp: string) =>
    {
        const { snap, install, fixtureFile } = scaffold({ fixture, stamp });
        fs.writeFileSync(path.join(snap, 'meta', 'stack-manifest.json'), JSON.stringify({ renamed }));
        const listing = path.join(install, 'listing.json');
        fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true }]));
        const { out, code } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]);
        assert.strictEqual(code, 0, out);
        return out.split('\n').filter((l) => l.startsWith('new:')).join('\n');
    };
    const base = 'sha: aaa111\nversion: 0.2.60\n';
    assert.strictEqual(newLines(`${base}picked-skills: markdown-style@alfred-code\n`), 'new: none',
        'an old name the picks never named, with no copy, is not offered under its new one');
    assert.match(newLines(`${base}picked-skills: ${old}\n`), new RegExp(`^new: skill capture-usage-report\\toffer\\t.*from=${old}`, 'm'),
        'a picked old name with no copy on disk is still offered');
    assert.match(newLines(base), /^new: skill capture-usage-report\toffer\t/m,
        'a stamp with no picks line judges nothing - still an offer');
});

test('new items: global mode reads the account dir itself - its settings.json, not <account>/.claude/', () => {
    const { snap, install, fixtureFile } = scaffold({ fixture: { files: [{ status: 'added', filename: 'stack/agents/code-style-analyzer.md' }] } });
    const acct = path.join(install, '.claude-work');
    fs.mkdirSync(acct, { recursive: true });
    fs.writeFileSync(path.join(acct, 'settings.json'), JSON.stringify({ permissions: { deny: ['Agent(alfred-code:code-style-analyzer)'] } }));
    fs.copyFileSync(path.join(install, '.claude', 'alfred-code.stamp'), path.join(acct, 'alfred-code.stamp'));
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true }]));
    const { out } = run(['--snapshot', snap, '--root', acct, '--fixture', fixtureFile, '--listing', listing]);
    assert.match(out, /^new: agent code-style-analyzer\toff\t-$/m, out);
});

test('new items: an arriving rename still names its old copy for the prune; None holds while the core is listed, whatever its flag', () => {
    const { snap, install, fixtureFile } = scaffold({
        stamp: 'sha: aaa111\nversion: 0.2.60\nshipped-hooks: guard-read-whole-file\n',
        settings: { env: { ALFRED_CODE_HOOKS_OFF: 'guard-read-whole-file' } },
        fixture: { files: [
            { status: 'renamed', filename: 'stack/rules/alfred-security.md', previous_filename: 'stack/rules/old-security.md' },
            { status: 'added', filename: 'stack/hooks/docs-session.js' },
        ] },
    });
    fs.mkdirSync(path.join(snap, 'meta'), { recursive: true });
    fs.writeFileSync(path.join(snap, 'meta', 'recommendations.json'), JSON.stringify({ always: { rules: ['alfred-security'] } }));
    fs.mkdirSync(path.join(install, '.claude', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(install, '.claude', 'rules', 'old-security.md'), '# old\n');
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true }]));
    const on = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]).out;
    assert.match(on, /^new: rule alfred-security\tarrives\t-\tfrom=old-security\told-on-disk$/m, on);
    assert.match(on, /^new: hook docs-session\toff\talfred-code$/m, 'None held');
    // The core carrying the hooks is locked on: its listing flag can read false while it runs (S22),
    // and the installer's read-back holds the None the same way.
    fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: false }]));
    const stale = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]).out;
    assert.match(stale, /^new: hook docs-session\toff\talfred-code$/m, 'None held - the flag is not the hook state');
    fs.writeFileSync(listing, JSON.stringify([{ id: 'serena@envoydev', enabled: true }]));
    const absent = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]).out;
    assert.match(absent, /^new: hook docs-session\tarrives\talfred-code$/m, 'no core listed: the installer installs it and writes no hook none - the hook arrives');
});

test('new items: a stale disabled flag on the core changes no verdict - a core item arrives, a denied seat stays off (S22)', () => {
    const { snap, install, fixtureFile } = scaffold({
        fixture: NEW_FIXTURE,
        settings: { permissions: { deny: ['Agent(alfred-code:code-style-analyzer)'] }, env: { ALFRED_CODE_HOOKS_OFF: '' } },
    });
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: false }]));
    const { out, code } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]);
    assert.strictEqual(code, 0, out);
    assert.deepStrictEqual(out.split('\n').filter((l) => l.startsWith('new: ') && !l.startsWith('new: rule ')), [
        'new: skill markdown-style\tarrives\t-',
        'new: skill dotnet-web-backend\toffer\t-\tleave',
        'new: agent code-style-analyzer\toff\t-',
        'new: hook docs-session\tarrives\talfred-code',
    ]);
});

// An explicit --marketplace wins over the key the listing names: a key no core row is listed under reads
// the core as absent - which no longer moves a skill (a copy since 2.1.0, whatever the key), and a denied
// seat stays off either way.
test('new items: an explicit --marketplace wins over the listing\'s key - a skill still arrives, a denied seat stays off', () => {
    const { snap, install, fixtureFile } = scaffold({
        fixture: NEW_FIXTURE,
        settings: { permissions: { deny: ['Agent(alfred-code:code-style-analyzer)'] } },
    });
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true }]));
    const forced = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing, '--marketplace', 'elsewhere']).out;
    assert.match(forced, /^new: skill markdown-style\tarrives\t-$/m, forced);
    assert.match(forced, /^new: agent code-style-analyzer\toff\t-$/m, forced);
});

// `claude plugin list --json` prints every project's project-scope rows. Another project on the same
// account may run the core under the other key - the key is this project's, read from its own rows.
test('new items: the key comes from THIS project\'s rows, never another project\'s', () => {
    const { snap, install, fixtureFile } = scaffold({ fixture: NEW_FIXTURE });
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([
        { id: 'alfred-code@envoydev', enabled: true, scope: 'project', projectPath: path.join(path.dirname(install), 'other-project') },
        { id: 'alfred-code@my-fork', enabled: true, scope: 'project', projectPath: install },
    ]));
    const { out, code } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]);
    assert.strictEqual(code, 0, out);
    assert.match(out, /^new: skill markdown-style\tarrives\t-$/m, out);
    assert.match(out, /^new: hook docs-session\tarrives\talfred-code$/m, out);
});

// I8 (R51): the compare base is the PROJECT's own stamp. A stamp in the account dir is no project's
// install - with none in the project the run is the plain 'no stamp' exit (2), whatever the account holds.
test('the project stamp is the compare base - an account-dir stamp never is (I8)', () => {
    const { snap, install, fixtureFile } = scaffold({ stamp: null, fixture: { files: [] } });
    fs.mkdirSync(path.join(install, '.claude', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(install, '.claude', 'hooks', 'docs.js'), '');
    const acct = path.join(path.dirname(install), 'acct');
    fs.mkdirSync(acct, { recursive: true });
    fs.writeFileSync(path.join(acct, 'alfred-code.stamp'), 'sha: aaa111\nversion: 1.3.0\nscope: global\n');
    const env = { ...process.env, CLAUDE_CONFIG_DIR: acct };
    const { out, code } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile], env);
    assert.strictEqual(code, 2, out);
    assert.match(out, /^no-stamp$/m, out);

    fs.writeFileSync(path.join(install, '.claude', 'alfred-code.stamp'), 'sha: aaa111\nversion: 2.0.0\n');
    const own = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile], env);
    assert.strictEqual(own.code, 0, own.out);
    assert.match(own.out, /^version: 2\.0\.0 -> 0\.2\.70$/m, own.out);
});

// M4 (Task 16 review, R54): a switch-off that lives in settings.local.json - a local-scope install's
// deny, or its ALFRED_CODE_HOOKS_OFF - is the user's off-state too; the classification reads both files
// the way Claude Code lays them (env key by key, the local file winning; deny combined).
test('new items: a deny or a hooks-off in settings.local.json is the user\'s off-state too (M4)', () => {
    const fixture = { files: [{ status: 'added', filename: 'stack/agents/code-style-analyzer.md' }, { status: 'added', filename: 'stack/hooks/docs-session.js' }] };
    const { snap, install, fixtureFile } = scaffold({ fixture, settings: { env: { ALFRED_CODE_HOOKS_OFF: '' } } });
    fs.writeFileSync(path.join(install, '.claude', 'settings.local.json'), JSON.stringify({
        permissions: { deny: ['Agent(alfred-code:code-style-analyzer)'] }, env: { ALFRED_CODE_HOOKS_OFF: 'docs-session' },
    }));
    const listing = path.join(install, 'listing.json');
    fs.writeFileSync(listing, JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true }]));
    const { out, code } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile, '--listing', listing]);
    assert.strictEqual(code, 0, out);
    assert.match(out, /^new: agent code-style-analyzer\toff\t-$/m, out);
    assert.match(out, /^new: hook docs-session\toff\talfred-code$/m, out);
});
