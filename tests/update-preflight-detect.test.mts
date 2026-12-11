// update-preflight-detect.test.mts - the entry guard, the env and settings detection, the compare exit codes, the catalog,
// --validate and the generated rule's policy rev.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { SCRIPT, run, scaffold } from './update-preflight-fixture.mts';

// No inherited stack env decides a case, and every scaffold and log folder lands in the suite's own temp dir, removed
// when the suite ends.
isolateHookSuite({ ownTmp: true });

// A credential-shaped value, so the 'names only' assertion below is a real test: this is what
// leaked into a transcript twice when the command read the env block with a plain dump.
const FAKE_TOKEN = 'sntrys_' + 'A'.repeat(48);

test('loading the entry runs nothing: the command runs only when the entry is the process\'s own', () => {
    const out = execFileSync(process.execPath, ['-e', `require(${JSON.stringify(SCRIPT)}); console.log('loaded')`], { encoding: 'utf8' });
    assert.strictEqual(out, 'loaded\n');
});

test('ONE call carries the compare contract, the changed classes, the fired migrations and the env key names', () => {
    const { snap, install, fixtureFile } = scaffold({
        migrations: [
            { id: 'inject-code-style-hook-to-rule', detect: { file_exists: '.claude/hooks/inject-code-style.js' } },
            { id: 'fresh-session-pct-retired', detect: { settings_env_key: 'ALFRED_CODE_FRESH_SESSION_PCT' } },
        ],
        settings: { env: { ALFRED_CODE_FRESH_SESSION_PCT: '60', SENTRY_ACCESS_TOKEN: FAKE_TOKEN } },
    });
    fs.mkdirSync(path.join(install, '.claude', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(install, '.claude', 'hooks', 'inject-code-style.js'), '// legacy');

    const { out, code } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]);
    assert.strictEqual(code, 0);
    assert.match(out, /^version: 0\.2\.60 -> 0\.2\.70$/m);
    assert.match(out, /^modified\tstack\/skills\/csharp\/SKILL\.md$/m);
    // the counts the close-out names refreshed paths from - the installer's log tail counts
    // every file it copied, which is all of them on every run
    assert.match(out, /^changed: skills=2 agents=0 rules=1 hooks=3 template=no$/m, 'distinct ITEMS: a skill folder counts once, model-windows.json is a hooks-class file');
    assert.match(out, /^migration: inject-code-style-hook-to-rule\tfile_exists$/m);
    assert.match(out, /^migration: fresh-session-pct-retired\tsettings_env_key$/m);
    assert.match(out, /^env-keys: ALFRED_CODE_FRESH_SESSION_PCT,SENTRY_ACCESS_TOKEN$/m);
});

test('an env VALUE never leaves the script - the key names are the whole output', () => {
    const { snap, install, fixtureFile } = scaffold({ settings: { env: { SENTRY_ACCESS_TOKEN: FAKE_TOKEN } } });
    const { out } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]);
    assert.ok(!out.includes(FAKE_TOKEN), 'the credential value is never printed');
    assert.ok(!out.includes('sntrys_'), 'not even a fragment of it');
    assert.match(out, /^env-keys: SENTRY_ACCESS_TOKEN$/m);
});

test('the maintainer catalog never reaches the caller - only detected ids do', () => {
    const { snap, install, fixtureFile } = scaffold({
        migrations: [{ id: 'never-fires', detect: { file_exists: '.claude/hooks/absent.js' }, why: 'y'.repeat(400) }],
    });
    const { out } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]);
    assert.match(out, /^migrations: none detected$/m);
    assert.ok(!out.includes('x'.repeat(50)), 'the catalog _comment stays out of context');
    assert.ok(!out.includes('y'.repeat(50)), 'so does an undetected entry');
});

test('settings_env_value fires only on the exact seeded value; an unknown detect kind never fires', () => {
    const migrations = [
        { id: 'autocompact-seed-dropped', detect: { settings_env_value: { key: 'CLAUDE_AUTOCOMPACT_PCT_OVERRIDE', equals: '40' } } },
        { id: 'from-the-future', detect: { some_new_kind: 'whatever' } },
    ];
    const hand = scaffold({ migrations, settings: { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '55' } } });
    assert.match(run(['--snapshot', hand.snap, '--root', hand.install, '--fixture', hand.fixtureFile]).out, /^migrations: none detected$/m);

    const seeded = scaffold({ migrations, settings: { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '40' } } });
    const out = run(['--snapshot', seeded.snap, '--root', seeded.install, '--fixture', seeded.fixtureFile]).out;
    assert.match(out, /^migration: autocompact-seed-dropped\tsettings_env_value$/m);
    assert.ok(!out.includes('from-the-future'), 'a detect kind this release does not know never claims a detection');
});

// T12c (AC22): since 3.0.0 the stack's variables sit in <data root>/.variables - an env detect on one of them reads the
// project's files through the loader, so a value only .variables holds still fires its migration.
test('a preflight settings_env_value row matches a key only .variables holds', () => {
    const migrations = [
        { id: 'level-reseed', detect: { settings_env_value: { key: 'ALFRED_CODE_SCORING_LEVEL', equals: '70' } } },
        { id: 'history-retired', detect: { settings_env_key: 'ALFRED_CODE_HISTORY' } },
    ];
    const s = scaffold({ migrations, settings: { env: {} } });
    fs.mkdirSync(path.join(s.install, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(s.install, '.alfred', '.variables'), 'ALFRED_CODE_SCORING_LEVEL=70\nALFRED_CODE_HISTORY=4\n');
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: path.join(s.install, 'no-account') };
    for (const k of Object.keys(env)) if (k.startsWith('ALFRED_CODE_')) delete env[k];
    const out = run(['--snapshot', s.snap, '--root', s.install, '--fixture', s.fixtureFile], env).out;
    assert.match(out, /^migration: level-reseed\tsettings_env_value$/m, out);
    assert.match(out, /^migration: history-retired\tsettings_env_key$/m, out);
    fs.writeFileSync(path.join(s.install, '.alfred', '.variables'), 'ALFRED_CODE_SCORING_LEVEL=80\n');
    assert.match(run(['--snapshot', s.snap, '--root', s.install, '--fixture', s.fixtureFile], env).out, /^migrations: none detected$/m, 'another value does not fire');
});

test('settings_env_all fires only when every key holds the value, and names the off edit', () => {
    const migrations = [{ id: 'default-off-with-the-tiers',
        detect: { settings_env_all: { keys: ['ALFRED_CODE_A', 'ALFRED_CODE_B'], equals: '0' } },
        off_settings_env: { key: 'ALFRED_CODE_C', with: ['ALFRED_CODE_A', 'ALFRED_CODE_B'], when_value: ['300000', '180000'], to: '0' } }];
    for (const env of [{ ALFRED_CODE_A: '0', ALFRED_CODE_B: '5' }, { ALFRED_CODE_A: '0' }, {}])
    {
        const s = scaffold({ migrations, settings: { env } });
        assert.match(run(['--snapshot', s.snap, '--root', s.install, '--fixture', s.fixtureFile]).out, /^migrations: none detected$/m, JSON.stringify(env));
    }
    const all = scaffold({ migrations, settings: { env: { ALFRED_CODE_A: '0', ALFRED_CODE_B: '0' } } });
    const out = run(['--snapshot', all.snap, '--root', all.install, '--fixture', all.fixtureFile]).out;
    assert.match(out, /^migration: default-off-with-the-tiers\tsettings_env_all$/m, out);
    assert.match(out, /^ {2}env-off: ALFRED_CODE_C: 300000 \| 180000 \| absent -> 0 \(with ALFRED_CODE_A, ALFRED_CODE_B at 0\)$/m, out);
});

test('a BOM-prefixed settings.json is read like any other (audit F5)', () => {
    const migrations = [{ id: 'fresh-session-pct-retired', detect: { settings_env_key: 'ALFRED_CODE_FRESH_SESSION_PCT' } }];
    const bom = scaffold({ migrations });
    fs.writeFileSync(path.join(bom.install, '.claude', 'settings.json'), `\uFEFF${JSON.stringify({ env: { ALFRED_CODE_FRESH_SESSION_PCT: '60' } })}`);
    const out = run(['--snapshot', bom.snap, '--root', bom.install, '--fixture', bom.fixtureFile]).out;
    assert.match(out, /^migration: fresh-session-pct-retired\tsettings_env_key$/m, out);
});

test('settings_hook_wired reads the wiring, not a file; the matcher scopes it', () => {
    const migrations = [{ id: 'unwire-one-matcher', detect: { settings_hook_wired: 'guard-stop-contract.js::AskUserQuestion' } }];
    const wired = { hooks: { AskUserQuestion: [{ hooks: [{ command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/guard-stop-contract.js"' }] }] } };
    const a = scaffold({ migrations, settings: wired });
    assert.match(run(['--snapshot', a.snap, '--root', a.install, '--fixture', a.fixtureFile]).out, /^migration: unwire-one-matcher\tsettings_hook_wired$/m);

    const elsewhere = { hooks: { Stop: [{ hooks: [{ command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/guard-stop-contract.js"' }] }] } };
    const b = scaffold({ migrations, settings: elsewhere });
    assert.match(run(['--snapshot', b.snap, '--root', b.install, '--fixture', b.fixtureFile]).out, /^migrations: none detected$/m);
});

// Mode v2 stage 2 (Task 7): the stack wires its hooks in settings.local.json at every scope, and an older install's wiring
// may still sit in settings.json - the detect fires on either file, each holding hooks of its own.
test('a settings_hook_wired migration fires on a wiring settings.local.json holds at project scope', () => {
    const migrations = [{ id: 'unwire-one-matcher', detect: { settings_hook_wired: 'guard-stop-contract.js::AskUserQuestion' } }];
    const wire = (event: string) => ({ hooks: { [event]: [{ hooks: [{ command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/guard-stop-contract.js"' }] }] } });
    for (const [shared, local] of [[wire('Stop'), wire('AskUserQuestion')], [wire('AskUserQuestion'), wire('Stop')]] satisfies [Record<string, unknown>, Record<string, unknown>][])
    {
        const a = scaffold({ migrations, settings: shared, stamp: 'sha: aaa111\nversion: 0.2.60\nscope: project\n' });
        fs.writeFileSync(path.join(a.install, '.claude', 'settings.local.json'), JSON.stringify(local));
        const out = run(['--snapshot', a.snap, '--root', a.install, '--fixture', a.fixtureFile]).out;
        assert.match(out, /^migration: unwire-one-matcher\tsettings_hook_wired$/m, out);
    }
});

test('settings_hook_wired reads an exec-form wiring too - the script in args - and args that are no list name nothing', () => {
    const migrations = [{ id: 'unwire-one-matcher', detect: { settings_hook_wired: 'guard-stop-contract.js::AskUserQuestion' } }];
    const exec = { hooks: { AskUserQuestion: [{ hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PROJECT_DIR}/.claude/hooks/guard-stop-contract.js'] }] }] } };
    const a = scaffold({ migrations, settings: exec });
    assert.match(run(['--snapshot', a.snap, '--root', a.install, '--fixture', a.fixtureFile]).out, /^migration: unwire-one-matcher\tsettings_hook_wired$/m);

    const odd = { hooks: { AskUserQuestion: [{ hooks: [{ type: 'command', command: 'node', args: 'guard-stop-contract.js' }] }] } };
    const b = scaffold({ migrations, settings: odd });
    assert.match(run(['--snapshot', b.snap, '--root', b.install, '--fixture', b.fixtureFile]).out, /^migrations: none detected$/m);
});

test('the compare exit codes pass through unchanged, and the preflight still reports the rest', () => {
    const { snap, install, fixtureFile } = scaffold({
        stamp: null,
        migrations: [{ id: 'fresh-session-pct-retired', detect: { settings_env_key: 'ALFRED_CODE_FRESH_SESSION_PCT' } }],
        settings: { env: { ALFRED_CODE_FRESH_SESSION_PCT: '60' } },
    });
    const { out, code } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]);
    assert.strictEqual(code, 2, 'no-stamp is still the refresh-only signal');
    assert.match(out, /^no-stamp$/m);
    assert.match(out, /^migration: fresh-session-pct-retired\tsettings_env_key$/m, 'a migration detect does not depend on the compare');
    assert.match(out, /^env-keys: ALFRED_CODE_FRESH_SESSION_PCT$/m);
});

test('the shipped catalog parses under the shipped detect vocabulary - every entry has a known kind', () => {
    const catalog = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'migrations.json'), 'utf8'));
    const known = new Set(['file_exists', 'settings_env_key', 'settings_env_value', 'settings_env_all', 'settings_hook_wired']);
    for (const e of catalog.migrations)
    {
        const kinds = Object.keys(e.detect || {});
        assert.strictEqual(kinds.length, 1, `${e.id} declares exactly one detect kind`);
        assert.ok(known.has(kinds[0] ?? ''), `${e.id} uses a detect kind the preflight implements (${kinds[0]})`);
    }
});

test('validate: yes on a multi-release version span (major/minor move, or a patch move over 1)', () => {
    const { snap, install, fixtureFile } = scaffold({ stamp: 'sha: aaa111\nversion: 0.2.60\n' });
    fs.writeFileSync(path.join(snap, 'RELEASE-SOURCE'), 'sha: bbb222\nversion: 0.2.75\n');
    const out = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]).out;
    assert.match(out, /^validate: yes$/m, 'a 15-patch move spans more than one release');

    const minor = scaffold({ stamp: 'sha: aaa111\nversion: 0.2.60\n' });
    fs.writeFileSync(path.join(minor.snap, 'RELEASE-SOURCE'), 'sha: bbb222\nversion: 0.3.0\n');
    const outMinor = run(['--snapshot', minor.snap, '--root', minor.install, '--fixture', minor.fixtureFile]).out;
    assert.match(outMinor, /^validate: yes$/m, 'a minor bump is always multi-release, whatever the patch');
});

test('validate: no on a single-release version span, or no span at all', () => {
    const { snap, install, fixtureFile } = scaffold({ stamp: 'sha: aaa111\nversion: 0.2.60\n' });
    fs.writeFileSync(path.join(snap, 'RELEASE-SOURCE'), 'sha: bbb222\nversion: 0.2.61\n');
    assert.match(run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]).out, /^validate: no$/m, 'exactly one patch step');

    const same = scaffold({ stamp: 'sha: bbb222\nversion: 0.2.70\n' });
    fs.writeFileSync(path.join(same.snap, 'RELEASE-SOURCE'), 'sha: bbb222\nversion: 0.2.70\n');
    assert.match(run(['--snapshot', same.snap, '--root', same.install, '--fixture', same.fixtureFile]).out, /^validate: no$/m, 'same revision, nothing to validate');
});
