// install-uninstall-files.test.mts - R10 UNINSTALL: what goes with a full uninstall - the stack files and managed entries, the status
// files, the exclude pairs and the seed preview.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as status from '../stack/hooks/session-status.mts';
import * as uninstall from '../scripts/install/uninstall-command.mts';
import { seedRun, POSIX_ONLY, stepAt as nth, stepAt } from '../scripts/seed-sandbox.mts';
import { LISTING, TMP, put } from './install-uninstall-fixture.mts';

let seq = 0;
const USER_HOOK = { type: 'command', command: 'node my-hook.js', timeout: 5 };

test('uninstall: every stack file and managed entry goes, the user\'s own hook, server and key stay (R10)', POSIX_ONLY, () =>
{
    const { calls, result, outs } = seedRun(['install', 'uninstall'], 'skill csharp\nrule markdown-docs\n', {
        plugins: LISTING,
        args: [[], ['--instructions-seed', 'remove']],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            // Mode v2 stage 2: the stack's rows sit in settings.local.json at project scope, so the user's own sit beside them there.
            const settings = path.join(repo, '.claude', 'settings.local.json');
            const data = JSON.parse(fs.readFileSync(settings, 'utf8'));
            data.env.MY_KEY = 'mine';
            data.env.ALFRED_CODE_PUSH_GATE = '0';
            data.hooks = { Stop: [{ hooks: [USER_HOOK] }] };
            fs.writeFileSync(settings, JSON.stringify(data, null, 2));
            fs.writeFileSync(path.join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { mine: { command: 'node', args: ['srv.js'] } } }));
            return fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8');
        },
        inspect: (repo) =>
        {
            const list = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort() : []);
            return {
                claude: list(path.join(repo, '.claude')),
                settings: JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.local.json'), 'utf8')),
                mcp: JSON.parse(fs.readFileSync(path.join(repo, '.mcp.json'), 'utf8')),
            };
        },
    });
    assert.ok(calls.includes('plugin uninstall alfred-code@envoydev --scope project -y'), calls.join('\n'));
    assert.ok(calls.includes('plugin uninstall alfred-navigation@envoydev --scope project -y'), calls.join('\n'));
    assert.deepStrictEqual(result.settings.env, { MY_KEY: 'mine', ALFRED_CODE_PUSH_GATE: '0' }, 'the user\'s key and a value they changed stay; every seed the stack wrote goes');
    assert.deepStrictEqual(result.settings.hooks, { Stop: [{ hooks: [USER_HOOK] }] });
    assert.deepStrictEqual(result.mcp, { mcpServers: { mine: { command: 'node', args: ['srv.js'] } } });
    assert.deepStrictEqual(Object.keys(result.settings).filter((k) => k !== 'enabledPlugins').sort(), ['env', 'hooks'], 'no attribution key, no empty list the stack wrote');
    assert.deepStrictEqual(result.claude, ['settings.local.json'], `stack files left: ${result.claude}`);
    assert.match(nth(outs, 1), /stamp removed/);
});

// Audit 2026-11-03 SYS-03: the session status file and its exclude line are written in every install (session-status.mts),
// so uninstall takes both back - the status files and their emptied folders, and only the exclude pair the stack added:
// the user's own exclude lines and a file of session-inspector's own beside status/ stay.
test('uninstall: the session status files and the exclude line the stack added go, the user\'s own lines and session-inspector\'s files stay', POSIX_ONLY, () =>
{
    const { result, outs } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        plugins: LISTING,
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '*.mine\n');
            // what an older release wrote: the root's status file, its exclude pair and the list of bases
            put(path.join(repo, '.claude', 'session-inspector', 'status', 's1.json'), '{}');
            fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), `${status.EXCLUDE_COMMENT}\n/.claude/session-inspector/status/\n`);
            put(path.join(repo, '.claude', 'session-inspector', 'HANDOFF.md'), '# handoff\n');
            // a folder an older release listed: uninstall passes no options, so it is swept at any age, with the list
            put(path.join(repo, 'sub', '.claude', 'session-inspector', 'status', 's2.json'), '{}');
            const list = path.join(repo, '.alfred', 'state', 'sessions', 'status-folders.json');
            put(list, JSON.stringify([repo, path.join(repo, 'sub')].map((b) => b.split(path.sep).join('/'))));
            return fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8');
        },
        inspect: (repo) => ({
            status: fs.existsSync(path.join(repo, '.claude', 'session-inspector', 'status')),
            stray: fs.existsSync(path.join(repo, 'sub', '.claude')),
            list: fs.existsSync(path.join(repo, '.alfred', 'state', 'sessions', 'status-folders.json')),
            handoff: fs.existsSync(path.join(repo, '.claude', 'session-inspector', 'HANDOFF.md')),
            exclude: fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8'),
        }),
    });
    assert.strictEqual(result.status, false, nth(outs, 1));
    assert.strictEqual(result.stray, false, 'a listed folder is swept at any age');
    assert.strictEqual(result.list, false, 'the list of folders goes');
    assert.strictEqual(result.handoff, true, 'session-inspector\'s own file stays');
    assert.ok(result.exclude.endsWith('*.mine\n'), `the user's own line stays: ${result.exclude}`);
    assert.doesNotMatch(result.exclude, /session-inspector/, 'the pair the stack added goes');
    assert.match(nth(outs, 1), /session status: 2 files removed/);
    assert.match(nth(outs, 1), /info\/exclude: 1 line the stack added removed/);
});

// The status files live under the data root now (`<data root>/state/sessions/status`), and no exclude line covers them: an
// uninstall takes the files and the emptied folder, under the kept data root and under the one the hook writes to.
test('uninstall removes the data-root status files', POSIX_ONLY, () =>
{
    const folderOf = (repo: string, dataRoot: string): string => path.join(repo, dataRoot, 'state', 'sessions', 'status');
    const run = (repo: string, dataRoot: string): string =>
    {
        const logs: string[] = [];
        uninstall.removeSessionStatus({ projectRoot: repo, dataRoot, log: (m) => logs.push(m), note: () => {}, deps: { uptime: () => 0 } });
        return logs.join('\n');
    };

    const repo = path.join(TMP, `data-root-${seq++}`);
    fs.mkdirSync(repo, { recursive: true });
    const folder = folderOf(repo, '.alfred');
    put(path.join(folder, 's1.json'), '{}');
    put(path.join(folder, 's2.json'), '{}');
    const handoff = path.join(repo, '.claude', 'session-inspector', 'HANDOFF.md');
    put(handoff, '# handoff\n');
    const log = run(repo, '.alfred');
    assert.ok(!fs.existsSync(folder), 'the emptied status folder goes');
    assert.ok(fs.existsSync(path.join(repo, '.alfred', 'state', 'sessions')), 'the folders above it stay');
    assert.ok(fs.existsSync(handoff), 'the mod\'s own file stays');
    assert.match(log, /session status: 2 files removed, and the emptied \.alfred\/state\/sessions\/status/);

    const kept = path.join(TMP, `data-root-kept-${seq++}`);
    fs.mkdirSync(kept, { recursive: true });
    const keptFolder = folderOf(kept, 'legacy-data');
    const writtenFolder = folderOf(kept, '.alfred');
    put(path.join(keptFolder, 'a.json'), '{}');
    put(path.join(writtenFolder, 'b.json'), '{}');
    put(path.join(writtenFolder, 'notes.txt'), 'the user\'s own file');
    const keptLog = run(kept, 'legacy-data');
    assert.ok(!fs.existsSync(keptFolder), 'the kept root\'s folder is emptied');
    assert.ok(!fs.existsSync(path.join(writtenFolder, 'b.json')), 'the status file under the written root goes too');
    assert.ok(fs.existsSync(path.join(writtenFolder, 'notes.txt')), 'a file the pattern does not name stays, and so does its folder');
    assert.match(keptLog, /session status: 2 files removed/);
});

test('uninstall leaves status files behind a data-root link that leaves the project', POSIX_ONLY, () =>
{
    const repo = path.join(TMP, `data-root-link-${seq++}`);
    const outside = path.join(TMP, `data-root-outside-${seq++}`);
    put(path.join(outside, 'sessions', 'status', 's1.json'), '{}');
    fs.mkdirSync(path.join(repo, '.alfred'), { recursive: true });
    fs.symlinkSync(outside, path.join(repo, '.alfred', 'state'));
    uninstall.removeSessionStatus({ projectRoot: repo, log: () => {}, note: () => {}, deps: { uptime: () => 0 } });
    assert.ok(fs.existsSync(path.join(outside, 'sessions', 'status', 's1.json')), 'a file outside the project is never removed');
});

// A run past the exclude deadline (the installer's own uptime is easily past 8 s) leaves the pairs and the list that names
// their bases, and says so: the stamp stays and uninstall can be run again.
test('uninstall: past the exclude time limit the pairs and the list stay, and one line says to run it again', POSIX_ONLY, () =>
{
    const repo = path.join(TMP, `late-${seq++}`);
    fs.mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo, stdio: 'pipe' });
    const sub = path.join(repo, 'sub');
    put(path.join(sub, '.claude', 'session-inspector', 'status', 's2.json'), '{}');
    const exclude = path.join(repo, '.git', 'info', 'exclude');
    fs.appendFileSync(exclude, `${status.EXCLUDE_COMMENT}\n/sub/.claude/session-inspector/status/\n`);
    const list = path.join(repo, '.alfred', 'state', 'sessions', 'status-folders.json');
    put(list, JSON.stringify([sub.split(path.sep).join('/')]));
    const logs: string[] = [];
    const notes: string[] = [];
    uninstall.removeSessionStatus({ projectRoot: repo, log: (m) => logs.push(m), note: (m) => notes.push(m), deps: { uptime: () => 9000 } });
    assert.ok(fs.readFileSync(exclude, 'utf8').includes('/sub/.claude/session-inspector/status/'), 'the pair stays');
    assert.ok(fs.existsSync(list), 'the list stays');
    assert.strictEqual(notes.length, 1, notes.join('\n'));
    assert.match(nth(notes, 0), /session status: the exclude clean-up was cut short at the time limit .*run uninstall again/);
    uninstall.removeSessionStatus({ projectRoot: repo, log: (m) => logs.push(m), note: (m) => notes.push(m), deps: { uptime: () => 0 } });
    assert.ok(!fs.readFileSync(exclude, 'utf8').includes('/sub/'), 'a run in time takes the pair');
    assert.ok(!fs.existsSync(list));
    assert.strictEqual(notes.length, 1, 'and says nothing more');
});

// final review, item 2: the installer has no hook timeout, so its own process age never cuts the clean-up short, and a
// repository with no status folder and no pair has nothing to be late for.
test('uninstall: the installer\'s own uptime is no deadline - a run past 8 s of process age still takes the pair and the list', POSIX_ONLY, () =>
{
    const repo = path.join(TMP, `age-${seq++}`);
    fs.mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo, stdio: 'pipe' });
    const sub = path.join(repo, 'sub');
    put(path.join(sub, '.claude', 'session-inspector', 'status', 's2.json'), '{}');
    const exclude = path.join(repo, '.git', 'info', 'exclude');
    fs.appendFileSync(exclude, `${status.EXCLUDE_COMMENT}\n/sub/.claude/session-inspector/status/\n`);
    const list = path.join(repo, '.alfred', 'state', 'sessions', 'status-folders.json');
    put(list, JSON.stringify([sub.split(path.sep).join('/')]));
    const notes: string[] = [];
    const realUptime = process.uptime;
    process.uptime = () => 9;
    try { uninstall.removeSessionStatus({ projectRoot: repo, note: (m) => notes.push(m) }); }
    finally { process.uptime = realUptime; }
    assert.deepStrictEqual(notes, [], 'no time-limit note');
    assert.ok(!fs.readFileSync(exclude, 'utf8').includes('/sub/'), 'the pair goes');
    assert.ok(!fs.existsSync(list), 'the list goes');
});

test('uninstall: a fresh repository with no status folder and no pair is never late, whatever the clock says', POSIX_ONLY, () =>
{
    const repo = path.join(TMP, `fresh-${seq++}`);
    fs.mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo, stdio: 'pipe' });
    const notes: string[] = [];
    uninstall.removeSessionStatus({ projectRoot: repo, note: (m) => notes.push(m), deps: { uptime: () => 9000 } });
    assert.deepStrictEqual(notes, [], 'no note');
    assert.ok(!fs.existsSync(path.join(repo, '.alfred', 'state', 'sessions', 'status-folders.json')), 'no list written');
});

// E-batch SYS-03: a pair for a base the list has dropped, whose status folder is gone, goes with the uninstall; a pair whose
// folder is still there (another project's, in use) stays whole.
test('uninstall: a dropped base\'s exclude pair is swept, a pair in use stays', POSIX_ONLY, () =>
{
    const pair = (rel: string): string => `${status.EXCLUDE_COMMENT}\n/${rel}/.claude/session-inspector/status/\n`;
    const { result, outs } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        plugins: LISTING,
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            fs.mkdirSync(path.join(repo, 'live', '.claude', 'session-inspector', 'status'), { recursive: true });
            fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '*.mine\n' + pair('dropped') + pair('live'));
            return null;
        },
        inspect: (repo) => fs.readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8'),
    });
    assert.ok(result.includes('*.mine\n' + pair('live')), `the user's line and the pair in use stay: ${result}`);
    assert.doesNotMatch(result, /\/dropped\//, 'the dropped base\'s pair goes');
    assert.match(nth(outs, 1), /info\/exclude: 1 line the stack added removed/);
});

// The preview and the answer through the real installer: `uninstall.js seed` names the unedited seed, and an uninstall
// given no answer keeps it while everything else goes (the user's ask of 2026-10-23).
test('uninstall: the seed preview names the unedited seed, and with no answer the seed alone stays', POSIX_ONLY, () =>
{
    const script = path.join(import.meta.dirname, '..', 'scripts', 'install', 'uninstall.js');
    const { result, outs, steps } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        plugins: LISTING,
        each: (repo, i) => (i === 0 ? execFileSync(process.execPath, [script, 'seed', repo], { encoding: 'utf8' }) : null),
        inspect: (repo) => ({
            claude: fs.existsSync(path.join(repo, '.claude')) ? fs.readdirSync(path.join(repo, '.claude')).sort() : [],
            after: execFileSync(process.execPath, [script, 'seed', repo], { encoding: 'utf8' }),
        }),
    });
    assert.strictEqual(stepAt(steps, 0), 'instructions-seed: .claude/AGENTS.md unedited\n');
    assert.ok(result.claude.includes('AGENTS.md'), `the seed stays: ${result.claude}`);
    assert.ok(!result.claude.includes('alfred-code.stamp'), 'the rest of the uninstall ran');
    assert.match(nth(outs, 1), /\.claude\/AGENTS\.md: kept - .*--instructions-seed remove/);
    assert.strictEqual(result.after, 'instructions-seed: none\n', 'no stamp left: nothing to preview');
});

// A project the stack never touched before: nothing already there is adopted (no stamp = nothing
// managed yet), so the user's own deny entry and attribution key survive the round trip even at the
// value the stack would have written; with nothing else of theirs, every stack file goes.
test('uninstall: what the project held before the first install is never the stack\'s, even at the stack\'s own value (R10)', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        plugins: LISTING,
        args: [[], ['--instructions-seed', 'remove']],
        prepare: (repo) => put(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['Read(.env)'] }, attribution: { commit: '' } })),
        inspect: (repo) => ({
            files: fs.readdirSync(path.join(repo, '.claude')).sort(),
            settings: JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.json'), 'utf8')),
        }),
    });
    const { enabledPlugins, ...rest } = result.settings;
    assert.deepStrictEqual(rest, { permissions: { deny: ['Read(.env)'] }, attribution: { commit: '' } });
    assert.ok(!enabledPlugins || Object.keys(enabledPlugins).length, 'an emptied enabledPlugins goes; what is left is the plugin CLI\'s own rows, which the stub does not remove');
    assert.deepStrictEqual(result.files, ['settings.json']);
});
