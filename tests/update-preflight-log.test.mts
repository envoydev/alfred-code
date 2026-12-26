// update-preflight-log.test.mts - the policy rev of an older file name, --log mode's restart verdicts and a fired migration's
// payload.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { run, scaffold, tempDir } from './update-preflight-fixture.mts';

// No inherited stack env decides a case, and every scaffold and log folder lands in the suite's own temp dir, removed
// when the suite ends.
isolateHookSuite({ ownTmp: true });

test('policy-rev: none when the generated rule is not installed', () => {
    const { snap, install, fixtureFile } = scaffold();
    const out = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]).out;
    assert.match(out, /^policy-rev: none$/m);
});

// The shipped policy is the awareness capture's agents reference; the installed one its doc, or a rule it replaced.
const policyAt = (snap: string): string =>
{
    const f = path.join(snap, 'stack', 'skills', 'capture-awareness', 'references', 'agents.md');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    return f;
};

test('policy-rev: current when the stamped rev matches the shipped skill; stale otherwise', () => {
    const { snap, install, fixtureFile } = scaffold();
    fs.mkdirSync(path.join(install, '.claude', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(install, '.claude', 'rules', 'alfred-agent-awareness.md'), 'policy-rev: abc123\nsome text');
    fs.writeFileSync(policyAt(snap), 'policy-rev: abc123\nsome text');
    assert.match(run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]).out, /^policy-rev: current$/m);

    fs.writeFileSync(policyAt(snap), 'policy-rev: def456\nsome text');
    assert.match(run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]).out, /^policy-rev: stale installed=abc123 snapshot=def456$/m);

    fs.writeFileSync(path.join(install, '.claude', 'rules', 'alfred-agent-awareness.md'), 'no rev stamped here');
    assert.match(run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]).out, /^policy-rev: stale installed=none snapshot=def456$/m, 'a rule with no rev at all IS the mismatch, nothing further to check');

    // The awareness doc, once the update has written it, is read before any rule it replaced.
    fs.mkdirSync(path.join(install, '.alfred', 'docs', 'awareness'), { recursive: true });
    fs.writeFileSync(path.join(install, '.alfred', 'docs', 'awareness', 'AGENTS-AWARENESS.md'), 'policy-rev: def456\nsome text');
    assert.match(run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]).out, /^policy-rev: current$/m, 'the doc answers first');
});

test('policy-rev: an install still holding the pre-2.1.6 file name is read, not reported as none', () => {
    const { snap, install, fixtureFile } = scaffold();
    fs.mkdirSync(path.join(install, '.claude', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(install, '.claude', 'rules', 'baseline-project-agent-capabilities.md'), 'policy-rev: abc123\nsome text');
    fs.writeFileSync(policyAt(snap), 'policy-rev: abc123\nsome text');
    assert.match(run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]).out, /^policy-rev: current$/m);
});

// The step that names the log can lose its folder variable between two calls: the close must not read that as a clean run.
test('--log mode: a log that cannot be read is said, owed and answered with a restart, never read as a clean run', () => {
    const missing = path.join(tempDir('preflight-log-'), 'install.log');
    const r = run(['--log', missing]);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.out, [
        `warn: !! the install log ${missing} could not be read (ENOENT) - what this update renamed, pruned and left to do is not known`,
        'renamed: unknown', 'pruned: unknown', 'retired-kept: unknown', 'owed: 1', 'restart: yes', '',
    ].join('\n'));
});

test('--log mode: restart yes on a repaired registration in the installer log, and names each !! line', () => {
    const dir = tempDir('preflight-log-');
    const log = path.join(dir, 'install.log');
    fs.writeFileSync(log, [
        '  installed/refreshed this run - skills=12, plugins=6, mcps=5, hooks=11, agents=11, rules=9',
        '!! could not resolve playwright latest - installing unpinned (re-run when online to pin it)',
        '!! playwright-webkit: browser download failed, server not registered',
        'mcp repaired: serena',
    ].join('\n'));
    const { out } = run(['--log', log]);
    assert.match(out, /^restart: yes$/m);
    assert.match(out, /^warn: !! could not resolve playwright latest - installing unpinned \(re-run when online to pin it\)$/m);
    assert.match(out, /^warn: !! playwright-webkit: browser download failed, server not registered$/m);
});

test('--log mode: restart yes on --hooks above 0 even when the log shows mcps=0', () => {
    const dir = tempDir('preflight-log-');
    const log = path.join(dir, 'install.log');
    fs.writeFileSync(log, '  installed/refreshed this run - skills=12, plugins=6, mcps=0, hooks=11, agents=11, rules=9');
    assert.match(run(['--log', log, '--hooks', '3']).out, /^restart: yes$/m);
    assert.match(run(['--log', log, '--hooks', '0']).out, /^restart: no$/m);
});

test('--log mode: restart no and no warn lines on a clean, MCP-less, hook-less run', () => {
    const dir = tempDir('preflight-log-');
    const log = path.join(dir, 'install.log');
    fs.writeFileSync(log, '  installed/refreshed this run - skills=12, plugins=6, mcps=0, hooks=0, agents=11, rules=9');
    const { out } = run(['--log', log]);
    assert.match(out, /^restart: no$/m);
    assert.doesNotMatch(out, /^warn: /m);
});

// audit 2026-10-10, session 5e550061: `restart: yes` on an update that changed nothing the session holds. The summary's
// `mcps=<n>` is the selection's size, printed on every run (measured 3 on the plugin route and on the MCP copy route
// alike), and the delta's `--hooks 3` counted although the stamp read `hooks-route: plugin` and the session already ran
// that release's hooks from the plugin cache.
const SNAP_VERSION: string = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'setup-plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version;
function logCase(lines: string[], { route = 'plugin', running = SNAP_VERSION }: { route?: string | null; running?: string | null } = {}): (extra?: string[]) => string | undefined
{
    const dir = tempDir('preflight-log-');
    const log = path.join(dir, 'install.log');
    fs.writeFileSync(log, ['==>   installed/refreshed this run - skills=31, plugins=0, mcps=3, hooks=18, agents=0, rules=9', ...lines].join('\n'));
    fs.mkdirSync(path.join(dir, 'project', '.claude'), { recursive: true });
    if (route) fs.writeFileSync(path.join(dir, 'project', '.claude', 'alfred-code.stamp'), `version: ${SNAP_VERSION}\nhooks-route: ${route}\n`);
    const plugin = path.join(dir, 'cache', 'alfred-code', String(running));
    if (running) { fs.mkdirSync(path.join(plugin, 'setup-plugin', '.claude-plugin'), { recursive: true }); fs.writeFileSync(path.join(plugin, 'setup-plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ version: running })); }
    return (extra = []) => (/^restart: (yes|no)$/m.exec(run(['--log', log, '--root', path.join(dir, 'project'), ...(running ? ['--running', plugin] : []), ...extra]).out) || [])[1];
}

test('--log mode: the summary\'s selection count alone is no restart', () => {
    assert.strictEqual(logCase([])(), 'no', 'mcps=3 is the selection, not a registration');
    assert.strictEqual(logCase(['==>   plugin alfred-code: 2.2.2 (already newest)', '==> plugin update [project]: alfred-code@envoydev'])(), 'no');
});

test('--log mode: every line that changed what the session loaded is a restart', () => {
    for (const line of [
        '==> mcp [project]: alfred-navigation', '==>   mcp repaired: alfred-memory (local scope)', '==>   mcp pruned: browser',
        '==>   mcp removed: chrome-control (.mcp.json)', '==> mcp refreshed [user]: alfred-memory (this release\'s shape)',
        '==> plugin install [project]: alfred-navigation@envoydev', '==> plugin enable [project]: alfred-memory@envoydev (installed but disabled)',
        '==>   !! plugin disabled [local]: chrome-control@envoydev (the copy route registers it)', '==> plugin uninstalled [project]: typescript-lsp@claude-plugins-official (no longer picked)',
        '==> plugin moved [local -> project]: claude-hud@claude-hud', '==>   plugin pruned (retired upstream) [project]: ponytail@ponytail',
        '==>   renamed: plugin navigation@envoydev -> alfred-navigation@envoydev [project]', '==>   plugin alfred-navigation: 2.2.1 -> 2.2.2',
        '==>   plugin claude-hud: 0.0.9 (installed this run)',
    ]) assert.strictEqual(logCase([line])(), 'yes', line);
});

test('--log mode: a hook delta owes a restart only where the session does not already run those hooks', () => {
    assert.strictEqual(logCase([])(['--hooks', '3']), 'no', 'plugin route, the session on the snapshot\'s release: the new hooks are live');
    assert.strictEqual(logCase([], { running: '0.0.1' })(['--hooks', '3']), 'yes', 'the session loaded another release');
    assert.strictEqual(logCase([], { running: '0.0.1' })(), 'yes', 'another release: its commands and server plugins are older too');
    assert.strictEqual(logCase([], { route: 'copy' })(['--hooks', '3']), 'yes', 'the copy route\'s hooks are copies, not the plugin\'s');
    assert.strictEqual(logCase([], { route: null })(['--hooks', '3']), 'yes', 'no stamp: the route is unknown');
    assert.strictEqual(logCase([], { running: null })(['--hooks', '3']), 'yes', 'no --running: the session\'s release is unknown');
    assert.strictEqual(logCase([])(['--hooks', '0']), 'no');
});

// 2026-11-10: update's walk passed `--running "${CLAUDE_PLUGIN_ROOT}"`, which the Bash tool expands to '' - the release
// check was silently dropped. The walk passes the RESOLVED line's `running=` version now; `?` or empty is no check.
test('--log mode: --running takes the version the session loaded', () => {
    const at = (running: string, extra: string[] = []) => logCase([], { running: null })(['--running', running, ...extra]);
    const [maj, min, pat = 0] = SNAP_VERSION.split('.').map(Number);
    const older = `${maj}.${min}.${Math.max(0, pat - 1) === pat ? pat + 1 : pat - 1}`;
    assert.strictEqual(at(older), 'yes', 'another release than the snapshot: a restart');
    assert.strictEqual(at(`v${older}`), 'yes', 'a v-prefixed version reads the same');
    assert.strictEqual(at(SNAP_VERSION, ['--hooks', '3']), 'no', 'the same release: the plugin route\'s hooks are live');
    assert.strictEqual(at('?'), 'no', '? is no release check');
    assert.strictEqual(at('?', ['--hooks', '3']), 'yes', '? leaves the release unknown, so a hook delta owes a restart');
});

test('a FIRED migration carries everything the caller acts on, so the catalog is never opened', () => {
    // Reading 'just that one entry by id' still pulled the whole catalog into context: measured
    // 2,182 of a 5,180-char read was the maintainer `_comment` - 42%, paid on every update of
    // every consuming project. The fields that matter are printed for the entries that fired.
    const { snap, install, fixtureFile } = scaffold({
        migrations: [
            { id: 'fired-one',
              detect: { file_exists: '.claude/hooks/inject-code-style.js' },
              remove: ['.claude/hooks/inject-code-style.js'],
              unwire_settings_hook: 'inject-code-style.js::PostToolUse',
              why: 'style delivery moved to a generated rule',
              then: 're-run /capture-awareness project-code-style' },
            { id: 'env-one',
              detect: { settings_env_key: 'ALFRED_CODE_OLD_KEY' },
              rename_settings_env: { from: 'ALFRED_CODE_OLD_KEY', to: 'ALFRED_CODE_NEW_KEY' },
              why: 'the key was renamed' },
            { id: 'reset-one',
              detect: { settings_env_value: { key: 'ALFRED_CODE_EXAMPLE', equals: 'old' } },
              clear_settings_env: { key: 'ALFRED_CODE_EXAMPLE', when_value: 'old', to: 'new' },
              why: 'a seeded default that turned out wrong is reset only where it still holds the seed' },
            { id: 'fold-one',
              detect: { settings_env_key: 'ALFRED_CODE_FOLDED' },
              fold_settings_env: { key: 'ALFRED_CODE_FOLDED', when_value: '0', into: 'ALFRED_CODE_HOOKS_OFF', entry: 'some-hook:part' },
              why: 'an on/off key folded into the hooks csv' },
            { id: 'quiet-one',
              detect: { file_exists: '.claude/hooks/never-here.js' },
              why: 'this entry did not fire and must print nothing',
              then: 'nothing' },
        ],
        settings: { env: { ALFRED_CODE_OLD_KEY: '1', ALFRED_CODE_EXAMPLE: 'old', ALFRED_CODE_FOLDED: '0' } },
    });
    fs.mkdirSync(path.join(install, '.claude', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(install, '.claude', 'hooks', 'inject-code-style.js'), '// legacy');

    const { out } = run(['--snapshot', snap, '--root', install, '--fixture', fixtureFile]);
    assert.match(out, /^migration: fired-one\tfile_exists$/m, 'the id line is unchanged - existing branches still read');
    assert.match(out, /^ {2}why: style delivery moved to a generated rule$/m, 'the reason the report labels it with');
    assert.match(out, /^ {2}then: re-run \/capture-awareness project-code-style$/m, 'the follow-up the report prints');
    assert.match(out, /^ {2}remove: \.claude\/hooks\/inject-code-style\.js$/m, 'what the prune list takes');
    assert.match(out, /^ {2}unwire: inject-code-style\.js::PostToolUse$/m, 'the exact settings.json entry to drop');
    assert.match(out, /^ {2}env-rename: ALFRED_CODE_OLD_KEY -> ALFRED_CODE_NEW_KEY$/m, 'the env edit, on the entry that carries one');
    assert.match(out, /^ {2}env-reset: ALFRED_CODE_EXAMPLE: old -> new$/m, 'a seeded default the installers reset, on the entry that carries one');
    assert.match(out, /^ {2}env-fold: ALFRED_CODE_FOLDED: 0 -> ALFRED_CODE_HOOKS_OFF \+= some-hook:part \(any other value goes\)$/m, 'a key folded into a csv');
    assert.doesNotMatch(out, /quiet-one|did not fire/, 'an entry that did not fire costs nothing at all');
    assert.doesNotMatch(out, /xxxx/, 'and the maintainer comment never reaches the caller');
});

// D5.4: a retired copy the stamp does not record is kept as the project's own, and each `!!` line is owed to the user.
test('--log mode: retired-kept names each kept retired copy and owed counts every !! line', () => {
    const dir = tempDir('preflight-log-');
    const log = path.join(dir, 'install.log');
    const reason = 'retired upstream, but the stamp does not record it, so it is yours - remove it by hand if it is the stack\'s';
    fs.writeFileSync(log, [
        `==>   !! hook kept: a.js - ${reason}`,
        `==>   !! skill kept: b - ${reason}`,
        '==>   !! rule kept: c.md - retired upstream, but edited since the stack wrote it, so it is yours - merge what you need, then remove it by hand',
        '  installed/refreshed this run - skills=1, plugins=0, mcps=0, hooks=0, agents=0, rules=0',
    ].join('\n'));
    const { out } = run(['--log', log]);
    assert.match(out, /^retired-kept: 2 - hook a\.js, skill b$/m, out);
    assert.match(out, /^owed: 3$/m, out);
    assert.ok(out.indexOf('pruned:') < out.indexOf('retired-kept:') && out.indexOf('retired-kept:') < out.indexOf('owed:'), 'after pruned:, in this order');
});

test('--log mode: a clean log has retired-kept none and owed 0', () => {
    const dir = tempDir('preflight-log-');
    const log = path.join(dir, 'install.log');
    fs.writeFileSync(log, '  installed/refreshed this run - skills=1, plugins=0, mcps=0, hooks=0, agents=0, rules=0');
    const { out } = run(['--log', log]);
    assert.match(out, /^retired-kept: none$/m, out);
    assert.match(out, /^owed: 0$/m, out);
});
