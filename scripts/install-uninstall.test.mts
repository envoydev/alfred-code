// R10 UNINSTALL - `alfred-code.js uninstall` removes exactly what the ledger says the stack manages in
// this project, and nothing else: the library copies and every other copy whose hash still matches, the
// env keys whose value still matches, the deny entries and hook wirings it wrote, its .mcp.json entries,
// the stamp. The user's own key, hook and server stay, and so does anything edited since the stack wrote
// it. Plugin rows go at project and local scope; a user-scope row serves every project on the account,
// so its commands are printed, never run.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as inventory from '../stack/skills/capture-awareness/scripts/awareness-state-command.mts';
import * as libraryModule from './install/library.mts';
import * as stampModule from './install/stamp-command.mts';
import * as uninstall from './install/uninstall-command.mts';
import { seedRun, POSIX_ONLY, plantOlderRoot } from './seed-sandbox.mts';

const require = createRequire(import.meta.url);
// The result `each` read after a step, which the check asserts is there.
function stepAt<T>(steps: readonly (T | null | undefined)[], index: number): T
{
    const step = steps[index];
    assert.ok(step !== null && step !== undefined, `the result of step ${index} is there`);
    return step;
}
// The item at an index, which the check asserts is there.
function nth<T>(list: readonly T[], index: number): T
{
    const item = list[index];
    assert.ok(item !== undefined, `item ${index} of the list exists`);
    return item;
}
const { hashItem } = libraryModule;
const { entryHash } = stampModule;
// The hash of a file the test has just written, which the check asserts is there.
function hashOf(file: string): string
{
    const hash = hashItem(file);
    assert.ok(hash !== null, `${file} has a hash`);
    return hash;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'install-uninstall-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
let seq = 0;
const put = (file: string, body: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); };

test('removeManagedFiles: a copy whose hash still matches goes, an edited one and the user\'s own stay; emptied folders go (R10)', () =>
{
    const claudeDir = path.join(TMP, `f-${seq++}`, '.claude');
    put(path.join(claudeDir, 'skills', 'csharp', 'SKILL.md'), 'stack');
    put(path.join(claudeDir, 'skills', 'mine', 'SKILL.md'), 'mine');
    put(path.join(claudeDir, 'rules', 'alfred-git.md'), 'stack rule');
    put(path.join(claudeDir, 'rules', 'edited.md'), 'stack rule');
    put(path.join(claudeDir, 'hooks', 'docs.js'), 'engine');
    put(path.join(claudeDir, 'agents', 'seat.md'), 'seat');
    const library = { skills: { csharp: hashOf(path.join(claudeDir, 'skills', 'csharp')) }, agents: {},
        rules: { 'alfred-git': hashOf(path.join(claudeDir, 'rules', 'alfred-git.md')), edited: hashOf(path.join(claudeDir, 'rules', 'edited.md')) } };
    const files = { 'hooks/docs.js': hashOf(path.join(claudeDir, 'hooks', 'docs.js')), 'agents/seat.md': hashOf(path.join(claudeDir, 'agents', 'seat.md')) };
    fs.writeFileSync(path.join(claudeDir, 'rules', 'edited.md'), 'edited by hand');
    const logs: string[] = [];
    uninstall.removeManagedFiles({ claudeDir, skillsDir: path.join(claudeDir, 'skills'), library, files, log: (m) => logs.push(m) });
    assert.ok(!fs.existsSync(path.join(claudeDir, 'skills', 'csharp')));
    assert.ok(fs.existsSync(path.join(claudeDir, 'skills', 'mine', 'SKILL.md')), 'the user\'s own skill stays');
    assert.ok(!fs.existsSync(path.join(claudeDir, 'rules', 'alfred-git.md')));
    assert.strictEqual(fs.readFileSync(path.join(claudeDir, 'rules', 'edited.md'), 'utf8'), 'edited by hand');
    assert.ok(!fs.existsSync(path.join(claudeDir, 'hooks')), 'an emptied folder goes');
    assert.ok(!fs.existsSync(path.join(claudeDir, 'agents')));
    assert.match(logs.join('\n'), /rule edited: kept - changed since the stack wrote it, so it is yours/);
});

// F12: the CommonJS marker in a skill's scripts/ is part of the copy, so it goes with its folder.
test('removeManagedFiles: the skill marker goes with its folder', () =>
{
    const claudeDir = path.join(TMP, `f-${seq++}`, '.claude');
    const skill = path.join(claudeDir, 'skills', 'capture-awareness');
    put(path.join(skill, 'SKILL.md'), 'stack');
    put(path.join(skill, 'scripts', 'awareness-state.js'), 'module.exports = 1;\n');
    put(path.join(skill, 'scripts', 'package.json'), '{ "type": "commonjs" }\n');
    const library = { skills: { 'capture-awareness': hashOf(skill) }, agents: {}, rules: {} };
    uninstall.removeManagedFiles({ claudeDir, skillsDir: path.join(claudeDir, 'skills'), library, files: {}, log: () => {} });
    assert.ok(!fs.existsSync(path.join(skill, 'scripts', 'package.json')));
    assert.ok(!fs.existsSync(skill));
});

// --instructions-at root: the seed sits at the project root, and an unedited one goes like the .claude/ one - on the
// user's 'remove' answer (2026-10-23); an edited one, a root AGENTS.md beside a .claude/ seed, and any other root file stay.
test('removeManagedFiles: an unedited root seed goes on remove, an edited one stays, and the .claude/ seed is the row while it is there', () =>
{
    const project = path.join(TMP, `f-${seq++}`);
    const claudeDir = path.join(project, '.claude');
    put(path.join(project, 'AGENTS.md'), '# seed\n');
    put(path.join(project, 'README.md'), '# seed\n');
    const files = { 'AGENTS.md': hashOf(path.join(project, 'AGENTS.md')), 'README.md': hashOf(path.join(project, 'README.md')) };
    const logs: string[] = [];
    uninstall.removeManagedFiles({ claudeDir, skillsDir: path.join(claudeDir, 'skills'), files, seed: 'remove', log: (m) => logs.push(m) });
    assert.ok(!fs.existsSync(path.join(project, 'AGENTS.md')), `the unedited root seed goes: ${logs.join(' | ')}`);
    assert.ok(fs.existsSync(path.join(project, 'README.md')), 'no other root file is ever removed');

    put(path.join(project, 'AGENTS.md'), '# seed, filled in\n');
    uninstall.removeManagedFiles({ claudeDir, skillsDir: path.join(claudeDir, 'skills'), files: { 'AGENTS.md': files['AGENTS.md'] }, seed: 'remove', log: () => {} });
    assert.strictEqual(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8'), '# seed, filled in\n', 'an edited root seed is the project\'s');

    put(path.join(project, 'AGENTS.md'), '# seed\n');
    put(path.join(claudeDir, 'AGENTS.md'), '# the .claude seed, edited\n');
    uninstall.removeManagedFiles({ claudeDir, skillsDir: path.join(claudeDir, 'skills'), files: { 'AGENTS.md': files['AGENTS.md'] }, seed: 'remove', log: () => {} });
    assert.ok(fs.existsSync(path.join(project, 'AGENTS.md')) && fs.existsSync(path.join(claudeDir, 'AGENTS.md')), 'with a .claude/AGENTS.md there, the root one is not the row');
});

// The user's ask of 2026-10-23: the seed is the one file an uninstall asks about. With no answer it stays, and the line
// names the flag; a 'keep' answer says so; seedPlan is the read-only preview /alfred-code:uninstall asks from.
test('removeManagedFiles: an unedited seed stays without a remove answer, said with the flag; seedPlan previews it', () =>
{
    const project = path.join(TMP, `f-${seq++}`);
    const claudeDir = path.join(project, '.claude');
    const seed = path.join(claudeDir, 'AGENTS.md');
    put(seed, '# seed\n');
    const files = { 'AGENTS.md': hashOf(seed) };
    assert.deepStrictEqual(uninstall.seedPlan({ projectRoot: project, files }), [{ rel: '.claude/AGENTS.md', state: 'unedited' }]);
    const logs: string[] = [];
    uninstall.removeManagedFiles({ claudeDir, skillsDir: path.join(claudeDir, 'skills'), files, log: (m) => logs.push(m) });
    assert.ok(fs.existsSync(seed), 'no answer: the seed stays');
    assert.match(logs.join('\n'), /\.claude\/AGENTS\.md: kept - .*--instructions-seed remove/);
    const kept: string[] = [];
    uninstall.removeManagedFiles({ claudeDir, skillsDir: path.join(claudeDir, 'skills'), files, seed: 'keep', log: (m) => kept.push(m) });
    assert.ok(fs.existsSync(seed));
    assert.match(kept.join('\n'), /\.claude\/AGENTS\.md: kept on your answer/);

    fs.writeFileSync(seed, '# seed, filled in\n');
    assert.deepStrictEqual(uninstall.seedPlan({ projectRoot: project, files }), [{ rel: '.claude/AGENTS.md', state: 'edited' }]);
    fs.rmSync(seed);
    assert.deepStrictEqual(uninstall.seedPlan({ projectRoot: project, files }), [], 'no file at the row');
    assert.deepStrictEqual(uninstall.seedPlan({ projectRoot: project, files: {} }), [], 'no row');
    put(path.join(project, 'CLAUDE.md'), '# seed\n');
    assert.deepStrictEqual(uninstall.seedPlan({ projectRoot: project, files: { 'AGENTS.md': hashOf(path.join(project, 'CLAUDE.md')) }, instructionsKind: 'claude' }),
        [{ rel: 'CLAUDE.md', state: 'unedited' }], 'a root seed under the CLAUDE.md answer');
});

// Review 2026-10-23: a 2.1.6 install recorded its seed under a `CLAUDE.md` row (.claude/CLAUDE.md). It is the
// instruction file all the same: previewed, and removed only on the remove answer - one reading for both.
test('removeManagedFiles: a 2.1.6 seed under its CLAUDE.md row is previewed and asked about like the AGENTS.md one', () =>
{
    const project = path.join(TMP, `f-${seq++}`);
    const claudeDir = path.join(project, '.claude');
    const seed = path.join(claudeDir, 'CLAUDE.md');
    put(seed, '# seed\n');
    const files = { 'CLAUDE.md': hashOf(seed) };
    assert.deepStrictEqual(uninstall.seedPlan({ projectRoot: project, files }), [{ rel: '.claude/CLAUDE.md', state: 'unedited' }]);
    const logs: string[] = [];
    uninstall.removeManagedFiles({ claudeDir, skillsDir: path.join(claudeDir, 'skills'), files, log: (m) => logs.push(m) });
    assert.ok(fs.existsSync(seed), `no answer: the 2.1.6 seed stays: ${logs.join(' | ')}`);
    assert.match(logs.join('\n'), /\.claude\/CLAUDE\.md: kept - .*--instructions-seed remove/);
    uninstall.removeManagedFiles({ claudeDir, skillsDir: path.join(claudeDir, 'skills'), files, seed: 'remove', log: () => {} });
    assert.ok(!fs.existsSync(seed), 'remove: it goes');
});

// Review finding 14: the CommonJS marker scopes every .js in .claude/hooks - the user's own CommonJS hooks
// too - so it stays while the folder holds anything the uninstall did not remove.
test('removeManagedFiles: the hooks CommonJS marker stays while a hook of the user\'s is left beside it', () =>
{
    const claudeDir = path.join(TMP, `f-${seq++}`, '.claude');
    put(path.join(claudeDir, 'hooks', 'docs.js'), 'engine');
    put(path.join(claudeDir, 'hooks', 'my-hook.js'), 'module.exports = 1;');
    put(path.join(claudeDir, 'hooks', 'package.json'), '{ "type": "commonjs" }\n');
    const logs: string[] = [];
    uninstall.removeManagedFiles({ claudeDir, skillsDir: path.join(claudeDir, 'skills'), files: { 'hooks/docs.js': hashOf(path.join(claudeDir, 'hooks', 'docs.js')) }, log: (m) => logs.push(m) });
    assert.deepStrictEqual(fs.readdirSync(path.join(claudeDir, 'hooks')).sort(), ['my-hook.js', 'package.json'], logs.join('\n'));
    assert.match(logs.join('\n'), /hooks marker kept: package\.json/);
    fs.rmSync(path.join(claudeDir, 'hooks', 'my-hook.js'));
    uninstall.removeManagedFiles({ claudeDir, skillsDir: path.join(claudeDir, 'skills'), log: () => {} });
    assert.ok(!fs.existsSync(path.join(claudeDir, 'hooks')), 'with nothing else left the marker goes, and the folder with it');
});

// Review finding 4: a stamp is project text, so a library name is a path segment only - a traversal
// name at a matching hash never reaches the removal, whether it came through readLibrary or not.
test('removeManagedFiles: a library name that leaves its .claude folder is never removed, even at a matching hash', () =>
{
    const base = path.join(TMP, `f-${seq++}`);
    const claudeDir = path.join(base, 'repo', '.claude');
    const outside = path.join(base, 'repo', 'src');
    put(path.join(outside, 'index.js'), 'the project\'s own code');
    put(path.join(claudeDir, 'rules', 'x.md'), 'rule');
    const library = { skills: { '../../src': hashOf(outside) }, agents: { '../../src/index': hashOf(path.join(outside, 'index.js')) }, rules: { x: hashOf(path.join(claudeDir, 'rules', 'x.md')) } };
    uninstall.removeManagedFiles({ claudeDir, skillsDir: path.join(claudeDir, 'skills'), library, log: () => {} });
    assert.ok(fs.existsSync(path.join(outside, 'index.js')), 'the directory outside .claude survives');
    assert.ok(!fs.existsSync(path.join(claudeDir, 'rules', 'x.md')), 'a valid name still goes');
});

test('removePlugins: the stack\'s rows at project or local scope are uninstalled, dependents first; user-scope rows are printed, never run (R10, ruling)', () =>
{
    const rows = [
        { name: 'alfred-code', marketplace: 'envoydev', scope: 'project', version: '2.0.0', enabled: true },
        { name: 'alfred-navigation', marketplace: 'envoydev', scope: 'project', version: '2.0.0', enabled: true },
        { name: 'chrome-control', marketplace: 'envoydev', scope: 'user', version: '2.0.0', enabled: true },
        { name: 'csharp-lsp', marketplace: 'claude-plugins-official', scope: 'project', version: '1.0.0', enabled: true },
    ];
    const calls: string[] = [];
    // The CLI refuses a dependency first while its dependent is installed.
    const cli = (argv: string[]) => { calls.push(argv.join(' ')); return !(argv[2] === 'alfred-navigation@envoydev' && !calls.some((c) => c.startsWith('plugin uninstall alfred-code@'))); };
    const logs: string[] = [];
    uninstall.removePlugins({ rows, market: 'envoydev', scope: 'project', thirdParty: ['csharp-lsp@claude-plugins-official'], cli, log: (m) => logs.push(m), note: (m) => logs.push(`NOTE ${m}`) });
    assert.ok(calls.includes('plugin uninstall alfred-code@envoydev --scope project -y'));
    assert.ok(calls.includes('plugin uninstall alfred-navigation@envoydev --scope project -y'));
    assert.ok(!calls.some((c) => /chrome-control|csharp-lsp/.test(c)), calls.join('\n'));
    const text = logs.join('\n');
    assert.doesNotMatch(text, /NOTE/, 'a dependency refused first is retried once its dependent is gone');
    assert.match(text, /chrome-control@envoydev is installed at user scope - every project on this account loads it, so it is not removed here: claude plugin uninstall chrome-control@envoydev --scope user/);
    assert.match(text, /csharp-lsp@claude-plugins-official .*not removed.*claude plugin uninstall csharp-lsp@claude-plugins-official --scope project/);

    const userCalls: string[][] = [];
    uninstall.removePlugins({ rows: rows.map((r) => ({ ...r, scope: 'user' })), market: 'envoydev', scope: 'user', cli: (a) => { userCalls.push(a); return true; }, log: () => {} });
    assert.deepStrictEqual(userCalls, [], 'a user-scope install is never uninstalled from here');
});

// The stack's marketplace also lists alfred-tools and alfred-mods from their own GitHub repos: a row of one shares
// the stack key but is not the stack's, and the matrix of 2026-10-27 saw uninstall take it with the core. Since the
// catalog left this repo (2026-11-14) the snapshot carries no marketplace.json, so the stack's own names decide: the
// core, the folded hooks entry and every retired plugin; anything else under the key is foreign.
test('removePlugins: a foreign entry under the stack key stays installed; foreignEntries names the stack\'s own from the snapshot', () =>
{
    const plugins = require('./install/plugins-command.mts') as typeof import('./install/plugins-command.mts');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foreign-'));
    try
    {
        const bare = plugins.foreignEntries(tmp);
        assert.ok(!bare.has('alfred-code') && bare.has('alfred-tools'), 'no manifest: the core alone is the stack\'s');
        fs.mkdirSync(path.join(tmp, 'meta'));
        fs.writeFileSync(path.join(tmp, 'meta', 'retired-plugins.json'), '{ not json');
        assert.ok(plugins.foreignEntries(tmp).has('alfred-navigation'), 'an unreadable retired list claims nothing more');
        fs.writeFileSync(path.join(tmp, 'meta', 'retired-plugins.json'), JSON.stringify({ plugins: [{ name: 'alfred-navigation' }] }));
        fs.writeFileSync(path.join(tmp, 'meta', 'stack-manifest.json'), JSON.stringify({ retired: { plugins: ['ponytail'] } }));
        const foreign = plugins.foreignEntries(tmp);
        for (const own of ['alfred-code', 'alfred-code-hooks', 'alfred-navigation', 'ponytail']) assert.ok(!foreign.has(own), `${own} is the stack's`);
        for (const other of ['alfred-tools', 'alfred-mods', 'a-plugin-listed-later']) assert.ok(foreign.has(other), `${other} is the marketplace's`);
        assert.ok(plugins.foreignEntries(path.join(import.meta.dirname, '..')).has('alfred-mods') && !plugins.foreignEntries(path.join(import.meta.dirname, '..')).has('alfred-navigation'), 'the real tree: the mod is foreign, a retired stack plugin is not');

        const rows = [
            { name: 'alfred-code', marketplace: 'envoydev', scope: 'project', version: '2.12.0', enabled: true },
            { name: 'alfred-tools', marketplace: 'envoydev', scope: 'project', version: '0.1.0', enabled: true },
        ];
        const calls: string[] = [];
        uninstall.removePlugins({ rows, market: 'envoydev', scope: 'project', foreign, cli: (a) => { calls.push(a.join(' ')); return true; }, log: () => {} });
        assert.deepStrictEqual(calls, ['plugin uninstall alfred-code@envoydev --scope project -y']);
    }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// End to end through the Node seed and a recording `claude`: install on the default plugin route, the
// user adds their own hook, server and key, then uninstall.
const LISTING = JSON.stringify([
    { id: 'alfred-code@envoydev', scope: 'project', version: '2.0.0', enabled: true },
    { id: 'alfred-navigation@envoydev', scope: 'project', version: '2.0.0', enabled: true },
]);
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
    const status = require('../stack/hooks/session-status.mts') as typeof import('../stack/hooks/session-status.mts');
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
    const status = require('../stack/hooks/session-status.mts') as typeof import('../stack/hooks/session-status.mts');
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
    const status = require('../stack/hooks/session-status.mts') as typeof import('../stack/hooks/session-status.mts');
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
    const status = require('../stack/hooks/session-status.mts') as typeof import('../stack/hooks/session-status.mts');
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
    const script = path.join(import.meta.dirname, 'install', 'uninstall.js');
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

test('uninstall: a stamp from before the ledger is refused with the route to take, and nothing is touched (R10 ruling)', POSIX_ONLY, () =>
{
    const { code, err, result } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        failOk: true,
        each: (repo, i) =>
        {
            if (i !== 0) return;
            const stamp = path.join(repo, '.claude', 'alfred-code.stamp');
            fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').split('\n').filter((l) => !l.startsWith('managed-')).join('\n'));
        },
        inspect: (repo) => ({ stamp: fs.existsSync(path.join(repo, '.claude', 'alfred-code.stamp')), rule: fs.existsSync((require('./install/copy.mts') as { ruleAt(projectRoot: string, name: string): string }).ruleAt(repo, 'markdown-docs')) }),
    });
    assert.strictEqual(code, 1);
    assert.match(err, /predates the install ledger.*run \/alfred-code:update once .*then uninstall/);
    assert.deepStrictEqual(result, { stamp: true, rule: true });
});

test('uninstall: nothing installed is refused before anything runs', POSIX_ONLY, () =>
{
    const { code, err, calls } = seedRun('uninstall', '', { failOk: true });
    assert.strictEqual(code, 1);
    assert.match(err, /no alfred-code install here/);
    assert.deepStrictEqual(calls, []);
});

// Review finding 1: the ledger claims an entry in the FILE it was recorded for. A local-scope install
// records its secret-file denies in settings.local.json; a move back to project scope carries them into
// settings.json - but the ones the team's settings.json already held were never the stack's there, so
// uninstall leaves them.
test('uninstall after a move off local scope keeps the deny entries settings.json held before the move', POSIX_ONLY, () =>
{
    const { result, outs } = seedRun(['install', 'update', 'uninstall'], 'rule markdown-docs\n', {
        args: [['--scope', 'local'], ['--scope', 'project'], []],
        prepare: (repo) => put(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['Read(.env)', 'Read(*.pem)', 'Bash(rm -rf:*)'] } })),
        inspect: (repo) => JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.json'), 'utf8')),
    });
    assert.deepStrictEqual(result.permissions, { deny: ['Read(.env)', 'Read(*.pem)', 'Bash(rm -rf:*)'] }, nth(outs, 2));
});

// Review finding 6: the first update of a pre-ledger install has no ledger to read, so a secret-file
// deny already in settings.json may be the team's - never claimed, so uninstall leaves it.
test('uninstall after the first update of a pre-ledger install keeps a secret-file deny the team held', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install', 'update', 'uninstall'], 'rule markdown-docs\n', {
        prepare: (repo) => put(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['Read(.env)'] } })),
        each: (repo, i) =>
        {
            if (i !== 0) return;
            const stamp = path.join(repo, '.claude', 'alfred-code.stamp');
            fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').split('\n').filter((l) => !l.startsWith('managed-')).join('\n'));
        },
        inspect: (repo) => JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.json'), 'utf8')),
    });
    assert.ok(result.permissions.deny.includes('Read(.env)'), JSON.stringify(result.permissions));
});

// Review finding 3: a plugin listing that is not JSON is no empty list - uninstall refuses before any
// change, so the stamp still lists what a retry must remove.
test('uninstall with an unreadable plugin listing refuses before any change', POSIX_ONLY, () =>
{
    const { code, err, calls, result } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        plugins: LISTING, failOk: true,
        each: (repo, i) => { if (i === 0) fs.writeFileSync(path.join(path.dirname(repo), 'plugins.json'), 'Error: not logged in'); },
        inspect: (repo) => ({ stamp: fs.existsSync(path.join(repo, '.claude', 'alfred-code.stamp')), rule: fs.existsSync((require('./install/copy.mts') as { ruleAt(projectRoot: string, name: string): string }).ruleAt(repo, 'markdown-docs')) }),
    });
    assert.strictEqual(code, 1);
    assert.match(err, /claude plugin list --json.*run uninstall again/);
    assert.ok(!calls.some((c) => c.startsWith('plugin uninstall')), calls.join('\n'));
    assert.deepStrictEqual(result, { stamp: true, rule: true });
});

// Review finding 5: an update the settings file refused (it did not parse) wrote nothing there, so the
// ledger keeps that file's entries as the last run recorded them - once the file is fixed, uninstall
// still knows every key the stack wrote.
test('uninstall after an update over a malformed settings.json still removes every stack key', POSIX_ONLY, () =>
{
    let good = '';
    const { result, outs } = seedRun(['install', 'update', 'update', 'uninstall'], 'rule markdown-docs\n', {
        failOk: true,
        // Mode v2 stage 2: the file the stack writes, and so the one that breaks, is settings.local.json.
        each: (repo, i) =>
        {
            const file = path.join(repo, '.claude', 'settings.local.json');
            if (i === 0) { good = fs.readFileSync(file, 'utf8'); fs.writeFileSync(file, '{ broken'); }
            if (i === 1) fs.writeFileSync(file, good);
        },
        inspect: (repo) =>
        {
            const file = path.join(repo, '.claude', 'settings.local.json');
            return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
        },
    });
    assert.match(nth(outs, 1), /!! settings: \.claude\/settings\.local\.json is not valid JSON - no settings row was written or moved this run/, nth(outs, 1));
    assert.deepStrictEqual(Object.keys(result.env || {}).filter((k) => k.startsWith('ALFRED_CODE_')), [], nth(outs, 3));
    assert.ok(!result.attribution && !result.worktree, JSON.stringify(result));
});

// AN EARLIER RELEASE'S REGISTRATIONS. Up to 2.10.0 the MCP copy route registered the stack's servers at local and user
// scope in the ACCOUNT file and recorded each in the stamp's `managed-mcp:` ledger (`<scope>:<name>=<hash>`). No server
// ships since 2.10.1, but an install that never ran the update since still holds them: uninstall removes a local one the
// ledger records at its hash, keeps one changed since and the user's own, and prints a user-scope one's remove command.
// The stub below keeps `claude mcp remove` in the account file the way the CLI does (local: the project's own row, user:
// the top level).
const MCP_STUB = path.join(TMP, 'mcp-stub.js');
put(MCP_STUB, `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json');
let data = {};
try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
const [verb, ...rest] = process.argv.slice(3);
const holder = (scope) => (scope === 'user' ? data : ((data.projects ||= {})[process.cwd()] ||= {}));
if (verb === 'remove')
{
    const scope = rest[rest.indexOf('-s') + 1];
    const servers = holder(scope).mcpServers || {};
    if (!servers[rest[0]]) { process.stderr.write('No MCP server named ' + rest[0] + '\\n'); process.exit(1); }
    delete servers[rest[0]];
}
else process.exit(1);
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(data, null, 2));
`);
const RECORDING_CLAUDE = ['printf \'%s\\n\' "$*" >> "$CLAUDE_STUB_LOG"',
    'if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then cat "$CLAUDE_STUB_PLUGINS"; fi',
    `if [ "$1" = "mcp" ]; then exec "${process.execPath}" "${MCP_STUB}" "$@"; fi`, 'exit 0'].join('\n');
// The parts of the account file these tests read: the user-scope servers and, per project, the local-scope ones.
interface ServerHolder { mcpServers?: Record<string, unknown> }
interface Account extends ServerHolder { projects?: Record<string, ServerHolder> }
const accountFileOf = (repo: string): string => path.join(path.dirname(repo), 'acct', '.claude.json');
const accountOf = (repo: string): Account => { try { return JSON.parse(fs.readFileSync(accountFileOf(repo), 'utf8')); } catch { return {}; } };
const localServers = (account: Account): string[] => Object.values(account.projects || {}).map((p) => Object.keys(p.mcpServers || {})).flat().sort();
const SERVER = (name: string) => ({ type: 'stdio', command: 'node', args: ['-e', `/* ${name} */`] });
// Lays an earlier release's registrations over the install the seed just made: `ledgered` the stack wrote (in the account
// file and the ledger, `changed` edited since), `own` the user's (the account file alone).
function olderRegistrations(repo: string, { scope = 'local', ledgered = [], changed = [], own = [] }: { scope?: string; ledgered?: string[]; changed?: string[]; own?: string[] })
{
    const account = accountOf(repo);
    const holder = scope === 'user' ? account : ((account.projects ||= {})[fs.realpathSync(repo)] ||= {});
    const servers = (holder.mcpServers ||= {});
    const rows: string[] = [];
    for (const name of [...ledgered, ...changed])
    {
        servers[name] = SERVER(name);
        rows.push(`${scope}:${name}=${entryHash(SERVER(name))}`);
        if (changed.includes(name)) servers[name] = { ...SERVER(name), args: ['mine.js'] };
    }
    for (const name of own) servers[name] = { command: 'node', args: [`${name}.js`] };
    fs.mkdirSync(path.dirname(accountFileOf(repo)), { recursive: true });
    fs.writeFileSync(accountFileOf(repo), JSON.stringify(account, null, 2));
    const stampFile = path.join(repo, '.claude', 'alfred-code.stamp');
    fs.writeFileSync(stampFile, fs.readFileSync(stampFile, 'utf8').replace(/^managed-mcp:.*$/m, `managed-mcp: ${rows.join(',')}`));
}

test('uninstall removes an earlier release\'s local-scope registrations the ledger records, and keeps one changed since and the user\'s own', POSIX_ONLY, () =>
{
    const { calls, result, outs, steps } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        tools: { claude: RECORDING_CLAUDE },
        args: [['--scope', 'local'], []],
        each: (repo, i) =>
        {
            if (i === 0) olderRegistrations(repo, { ledgered: ['alfred-navigation', 'alfred-memory'], changed: ['alfred-documentation'], own: ['mine'] });
            return fs.readFileSync(path.join(path.dirname(repo), 'claude-calls.log'), 'utf8').split('\n').filter(Boolean).length;
        },
        inspect: (repo) => ({ servers: localServers(accountOf(repo)), stamp: fs.existsSync(path.join(repo, '.claude', 'alfred-code.stamp')) }),
    });
    const removes = calls.slice(stepAt(steps, 0)).filter((c) => /^mcp remove /.test(c)).sort();
    assert.deepStrictEqual(removes, ['mcp remove alfred-memory -s local', 'mcp remove alfred-navigation -s local'], nth(outs, 1));
    assert.deepStrictEqual(result.servers, ['alfred-documentation', 'mine'], nth(outs, 1));
    assert.match(nth(outs, 1), /mcp removed: alfred-navigation \(local scope\)/);
    assert.match(nth(outs, 1), /mcp alfred-documentation: kept - the local-scope registration changed since the stack registered it/, nth(outs, 1));
    assert.strictEqual(result.stamp, false, nth(outs, 1));
});

test('uninstall prints an earlier release\'s user-scope registrations\' remove commands and never runs them', POSIX_ONLY, () =>
{
    const { calls, result, outs, steps } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        tools: { claude: RECORDING_CLAUDE },
        args: [['--scope', 'user'], []],
        each: (repo, i) =>
        {
            if (i === 0) olderRegistrations(repo, { scope: 'user', ledgered: ['chrome-control'] });
            return fs.readFileSync(path.join(path.dirname(repo), 'claude-calls.log'), 'utf8').split('\n').filter(Boolean).length;
        },
        inspect: (repo) => Object.keys(accountOf(repo).mcpServers || {}).sort(),
    });
    assert.deepStrictEqual(calls.slice(stepAt(steps, 0)).filter((c) => c.startsWith('mcp remove')), [], calls.join('\n'));
    assert.deepStrictEqual(result, ['chrome-control'], nth(outs, 1));
    assert.match(nth(outs, 1), /chrome-control is registered at user scope.*claude mcp remove chrome-control -s user/);
});

// The CLI replaces an account file it cannot parse at its first call, keeping the old one as
// `backups/.claude.json.corrupted.<ms>` (measured on 2.1.284). This stub does the same - the call that meets it prints the
// CLI's notice and none of its own answer - and otherwise answers as the recording stub.
const REPLACING_STUB = path.join(TMP, 'replacing-stub.js');
put(REPLACING_STUB, `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json');
if (['plugin', 'mcp'].includes(process.argv[2]))
{
    try { JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (err)
    {
        if (err.code !== 'ENOENT')
        {
            const dir = path.join(path.dirname(file), 'backups');
            fs.mkdirSync(dir, { recursive: true });
            fs.renameSync(file, path.join(dir, '.claude.json.corrupted.' + Date.now()));
            fs.writeFileSync(file, '{}');
            process.stderr.write('Claude configuration file at ' + file + ' is corrupted\\nThe corrupted file has already been backed up.\\n');
            process.exit(1);
        }
    }
}
`);
const REPLACING_CLAUDE = [`printf '%s\\n' "$*" >> "$CLAUDE_STUB_LOG"`, `"${process.execPath}" "${REPLACING_STUB}" "$1" || exit 1`,
    ...RECORDING_CLAUDE.split('\n').slice(1)].join('\n');
// What every command runs before the installer (source-protocol.md's `claude plugin marketplace update`): a claude call
// that meets the corrupt file first - by the time the installer reads it, it is a fresh, valid one (review 2.1.6 B1).
const snippetCall = (repo: string): void =>
{
    try { execFileSync(process.execPath, [REPLACING_STUB, 'plugin'], { env: { ...process.env, CLAUDE_CONFIG_DIR: path.join(path.dirname(repo), 'acct') }, stdio: 'ignore' }); }
    catch { /* the CLI's own exit 1 on a replaced file */ }
};
// The install a minute before: the stamp's `installed:` second is what a later backup is newer than.
const backdate = (repo: string): void =>
{
    const file = path.join(repo, '.claude', 'alfred-code.stamp');
    const then = new Date(Date.now() - 60000);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^installed: .*$/m, `installed: ${then.toISOString().replace(/\.\d{3}Z$/, 'Z')}`)
        .replace(/^installed-ms: .*$/m, `installed-ms: ${then.getTime()}`));
};

// Review 2.1.6 m3 and re-verify N1: an account file the CLI replaced moved the recorded registrations into its backup, so
// removing nothing and deleting the stamp would leave them with no record. Uninstall refuses before any change, naming the
// backup and the update as the way out - the file unreadable at its start, or replaced since the stamp by a call before it
// - and runs once a whole copy is put back.
test('uninstall over a replaced account file refuses before any change and names the backup; a copy put back lets it run', POSIX_ONLY, () =>
{
    for (const [label, snippet, restored] of [['unreadable at its start', false, false], ['replaced by an earlier call', true, false], ['put back', true, true]])
    {
        const { code, err, calls, result, steps } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
            tools: { claude: REPLACING_CLAUDE }, failOk: true,
            args: [['--scope', 'local'], []],
            each: (repo, i) =>
            {
                if (i !== 0) return null;
                olderRegistrations(repo, { ledgered: ['alfred-navigation', 'alfred-memory'] });
                const whole = fs.readFileSync(accountFileOf(repo), 'utf8');
                fs.writeFileSync(accountFileOf(repo), '{"projects": { "x": [1,2, garbage');
                if (snippet) { snippetCall(repo); backdate(repo); }
                if (restored) fs.writeFileSync(accountFileOf(repo), whole);
                return fs.readFileSync(path.join(path.dirname(repo), 'claude-calls.log'), 'utf8').split('\n').filter(Boolean).length;
            },
            inspect: (repo) => fs.existsSync(path.join(repo, '.claude', 'alfred-code.stamp')),
        });
        const after = calls.slice(stepAt(steps, 0));
        if (restored)
        {
            assert.strictEqual(code, 0, `${label}: ${err}`);
            assert.strictEqual(after.filter((c) => /^mcp remove /.test(c)).length, 2, after.join('\n'));
            assert.strictEqual(result, false, `${label}: the stamp stays`);
            continue;
        }
        assert.strictEqual(code, 1, `${label}: ${err}`);
        assert.strictEqual(result, true, `${label}: the stamp was removed`);
        assert.match(err, /backups\/\.claude\.json\.corrupted\.\d+/, `${label}: the refusal names the backup:\n${err}`);
        assert.match(err, /\/alfred-code:update/, `${label}: the refusal names the update as a way out:\n${err}`);
        // 2.10.1: no update registers a server, so the way out is the update forgetting what the file no longer holds.
        assert.doesNotMatch(err, /registers them again/, `${label}: ${err}`);
        assert.match(err, /\/alfred-code:update, which drops the record of the registrations it no longer holds/, `${label}: ${err}`);
        assert.ok(!after.some((c) => /^(mcp remove|plugin uninstall)/.test(c)), `${label}: ${after.join('\n')}`);
    }
});

// M4: the kept-data line read ALFRED_CODE_DATA_PATH after the settings pass had removed it, so a custom root was
// named as the default .alfred/ - the folder the user would then look in is the wrong one.
test('uninstall: the kept data root is the one in effect - an older custom root named, never the default', POSIX_ONLY, () =>
{
    const { outs } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', { args: [['--scope', 'project'], []], each: (repo, i) => (i === 0 ? void plantOlderRoot(repo, '.data') : null) });
    assert.match(nth(outs, 1), /kept, yours or your data: .*the data root \.data\/ - /, nth(outs, 1));
    assert.doesNotMatch(nth(outs, 1), /navigation index|browser profiles|memory database/, 'the kept line names no server data');
});

// The stack switched Claude's own memory off for its memory server until 2.10.1 (init's import). An uninstall over an
// install that never updated past it takes that switch-off back - the run's own settings file only - and one set since
// is the user's: kept, and said.
test('uninstall lifts the memory switch-off a pre-2.10.1 stack wrote, and keeps one set after it', POSIX_ONLY, () =>
{
    for (const [version, after] of [['2.10.0', undefined], ['2.10.1', false]])
    {
        const { outs, steps } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
            args: [['--scope', 'project'], []],
            each: (repo, i) =>
            {
                const settings = path.join(repo, '.claude', 'settings.json');
                if (i === 0)
                {
                    const stampFile = path.join(repo, '.claude', 'alfred-code.stamp');
                    fs.writeFileSync(stampFile, fs.readFileSync(stampFile, 'utf8').replace(/^version: .*$/m, `version: ${version}`));
                    // That release wrote the switch-off to settings.json at project scope; mode v2 stage 2's install writes no settings.json.
                    const data = fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings, 'utf8')) : {};
                    fs.writeFileSync(settings, JSON.stringify({ ...data, autoMemoryEnabled: false, mine: 1 }, null, 2));
                }
                return fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings, 'utf8')) : null;
            },
        });
        assert.strictEqual(stepAt(steps, 1).autoMemoryEnabled, after, `${version}\n${nth(outs, 1)}`);
        assert.strictEqual(stepAt(steps, 1).mine, 1, `${version}: the user's own key went`);
        if (after === undefined) assert.match(nth(outs, 1), /settings\.json: autoMemoryEnabled: false removed - /, nth(outs, 1));
        else assert.match(nth(outs, 1), /autoMemoryEnabled: false stays in settings\.json - yours/, nth(outs, 1));
    }
});

// Custom memory (spec P2) wrote the switch-off ledgered, so uninstall takes it back and names nothing as the user's.
test('uninstall takes a ledgered switch-off back and names none as yours', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
        args: [['--scope', 'project', '--memory', 'custom'], []],
        // Mode v2 stage 2: the ledgered switch-off is written to settings.local.json at project scope.
        each: (repo, i) =>
        {
            const settings = path.join(repo, '.claude', 'settings.local.json');
            const data = fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings, 'utf8')) : null;
            if (i === 0) fs.writeFileSync(settings, JSON.stringify({ ...data, mine: 1 }, null, 2));
            return data;
        },
    });
    assert.strictEqual(stepAt(steps, 0).autoMemoryEnabled, false, nth(outs, 0));
    assert.match(nth(outs, 0), /settings\.local\.json: autoMemoryEnabled: false written - /, nth(outs, 0));
    assert.strictEqual(stepAt(steps, 1).mine, 1, 'the user\'s own key went');
    assert.strictEqual(stepAt(steps, 1).autoMemoryEnabled, undefined, nth(outs, 1));
    assert.doesNotMatch(nth(outs, 1), /autoMemoryEnabled: false stays/, nth(outs, 1));
    assert.match(nth(outs, 1), /attribution \/ worktree \/ auto-compact \/ memory keys removed/, nth(outs, 1));
});

// Review Focus 5: a settings file the run cannot read was not written, so its ledger row stands as recorded.
test('an update over an unreadable settings file keeps the switch-off\'s ledger row', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], 'rule markdown-docs\n', {
        args: [['--scope', 'project', '--memory', 'custom'], ['--installed-only', '--scope', 'project'], ['--installed-only', '--scope', 'project']],
        // Mode v2 stage 2: the file the stack writes, and so the one that breaks, is settings.local.json.
        each: (repo, i) =>
        {
            const settings = path.join(repo, '.claude', 'settings.local.json');
            const stamp = fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8');
            if (i === 0) { const text = fs.readFileSync(settings, 'utf8'); fs.writeFileSync(settings, '{ not json'); fs.writeFileSync(`${settings}.good`, text); }
            if (i === 1) fs.renameSync(`${settings}.good`, settings);
            return { row: /^managed-settings: .*settings\.local\.json:autoMemoryEnabled=/m.test(stamp), off: i === 2 ? JSON.parse(fs.readFileSync(settings, 'utf8')).autoMemoryEnabled : null };
        },
    });
    assert.deepStrictEqual(steps.map((s) => s.row), [true, true, true], outs.join('\n---\n'));
    assert.strictEqual(stepAt(steps, 2).off, false, 'the restored file still holds the stack\'s switch-off');
});

// Final review I1, end to end: a local-scope custom install moved to project scope keeps the choice and its switch-off
// in settings.local.json; the committed settings.json never switches the team's memory off.
test('a local custom install moved to project scope keeps memory off in settings.local.json alone', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], 'rule markdown-docs\n', {
        args: [['--scope', 'local', '--memory', 'custom'], ['--installed-only', '--scope', 'project'], ['--installed-only', '--scope', 'project']],
        each: (repo) =>
        {
            const read = (n: string) => { try { return JSON.parse(fs.readFileSync(path.join(repo, '.claude', n), 'utf8')); } catch { return null; } };
            return { shared: read('settings.json'), local: read('settings.local.json'), stamp: fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8') };
        },
    });
    for (const i of [1, 2])
    {
        const step = stepAt(steps, i);
        assert.ok(!step.shared || !Object.hasOwn(step.shared, 'autoMemoryEnabled'), `step ${i}: ${JSON.stringify(step.shared)}\n${outs[i]}`);
        assert.strictEqual(step.local && step.local.autoMemoryEnabled, false, `step ${i}: ${JSON.stringify(step.local)}\n${outs[i]}`);
        assert.strictEqual(step.local.env.ALFRED_CODE_MEMORY, 'custom');
        assert.match(step.stamp, /settings\.local\.json:autoMemoryEnabled=/, step.stamp);
    }
    assert.ok(!/autoMemoryEnabled/.test(nth(outs, 2)), `the second update said: ${nth(outs, 2)}`);
});

// F26 (the 2026-10-28 workspace run): a rule a capture generated is the user's file, so uninstall kept it - and with
// the docs it names left behind it still loaded in every session. One its generator would write as is now goes.
const REPO_ROOT = path.join(import.meta.dirname, '..');
// The 3.3.0 marker byte for byte: the doc-shapes section that held it left with the capture-awareness merge (2026-10-29).
const ARCH_TEXT = '---\ndescription: Project architecture capture marker - generated by /capture-architecture; edit via a re-run.\n---\n\n' // legacy
    + 'The architecture docs are captured for this project - read them before a structural change.\n';
// The awareness rule the generator writes for a project, which the check asserts it writes.
function composedRule(projectRoot: string, docs: string): string
{
    const { text } = inventory.composeAwarenessRule({ projectRoot, docs });
    assert.ok(text !== null, `the generator writes a rule for ${docs}`);
    return text;
}
let genSeq = 0;
function genProject(rules: Record<string, string | ((root: string) => string)>, { awareness = false }: { awareness?: boolean } = {})
{
    const root = path.join(TMP, `gen-${genSeq++}`);
    if (awareness) put(path.join(root, '.alfred', 'docs', 'awareness', 'PROJECT-AWARENESS.md'), '# Project awareness\n\nRun `npm test`.\n');
    for (const [name, body] of Object.entries(rules)) put(path.join(root, '.claude', 'rules', `${name}.md`), typeof body === 'function' ? body(root) : body);
    const lines: string[] = [];
    uninstall.removeGeneratedRules({ claudeDir: path.join(root, '.claude'), projectRoot: root, sourceDir: REPO_ROOT, docsPath: '.alfred/docs', log: (l) => lines.push(l) });
    return { root, lines, has: (name: string) => fs.existsSync(path.join(root, '.claude', 'rules', `${name}.md`)) };
}

test('F26: a fresh architecture rule goes, CRLF and all', () =>
{
    const g = genProject({ 'alfred-architecture': ARCH_TEXT.replace(/\n/g, '\r\n') });
    assert.ok(!g.has('alfred-architecture'), g.lines.join('\n'));
    assert.deepStrictEqual(g.lines, ['  rule removed: alfred-architecture (generated)']);
});

test('F26: an edited architecture rule stays and is named', () =>
{
    const g = genProject({ 'alfred-architecture': `${ARCH_TEXT}\nMy own note.\n` });
    assert.ok(g.has('alfred-architecture'));
    assert.deepStrictEqual(g.lines, ['  kept: .claude/rules/alfred-architecture.md - edited since it was generated']);
});

// The 3.5.0 review, M4: a 3.5.0 update re-spelled the marker's description on a project with no map (measured
// 2026-10-30), so that text is the stack's own too - unedited it goes, edited it is still kept and named.
const ARCH_TEXT_350 = ARCH_TEXT.replace('/capture-architecture;', '/capture-awareness architecture;'); // legacy
test('removeGeneratedRules removes a marker 3.5.0 respelled', () =>
{
    const g = genProject({ 'alfred-architecture': ARCH_TEXT_350 });
    assert.ok(!g.has('alfred-architecture'), g.lines.join('\n'));
    assert.deepStrictEqual(g.lines, ['  rule removed: alfred-architecture (generated)']);
    const edited = genProject({ 'alfred-architecture': `${ARCH_TEXT_350}\nMy own note.\n` });
    assert.ok(edited.has('alfred-architecture'));
    assert.deepStrictEqual(edited.lines, ['  kept: .claude/rules/alfred-architecture.md - edited since it was generated']);
});

test('F26: an awareness rule equal to its generator goes; one with no docs left is kept', () =>
{
    const text = (root: string): string => composedRule(root, '.alfred/docs');
    const g = genProject({ 'alfred-awareness': text }, { awareness: true });
    assert.ok(!g.has('alfred-awareness'), g.lines.join('\n'));
    assert.deepStrictEqual(g.lines, ['  rule removed: alfred-awareness (generated)']);
    const bare = genProject({ 'alfred-awareness': '---\ndescription: x\n---\n\n@.alfred/docs/awareness/PROJECT-AWARENESS.md\n' });
    assert.ok(bare.has('alfred-awareness'));
    assert.deepStrictEqual(bare.lines, ['  kept: .claude/rules/alfred-awareness.md - its generator writes nothing here now']);
});

test('F26: a legacy name is kept and named; an absent rule writes no line', () =>
{
    const g = genProject({ 'project-code-style': '# style\n' });
    assert.ok(g.has('project-code-style'));
    assert.deepStrictEqual(g.lines, ['  kept: .claude/rules/project-code-style.md - no generator to compare it with']);
    assert.deepStrictEqual(genProject({}).lines, []);
});

test('F26: uninstall under an older custom data root removes the awareness rule the capture wrote under .data/docs', POSIX_ONLY, () =>
{
    const { result, outs } = seedRun(['install', 'uninstall'], 'skill csharp\n', {
        plugins: LISTING,
        args: [[], []],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            plantOlderRoot(repo, '.data');
            put(path.join(repo, '.data', 'docs', 'awareness', 'PROJECT-AWARENESS.md'), '# Project awareness\n\nRun `npm test`.\n');
            put(path.join(repo, '.claude', 'rules', 'alfred-awareness.md'), composedRule(repo, '.data/docs'));
            return null;
        },
        inspect: (repo) => ({ rule: fs.existsSync(path.join(repo, '.claude', 'rules', 'alfred-awareness.md')) }),
    });
    assert.strictEqual(result.rule, false, nth(outs, 1));
    assert.match(nth(outs, 1), /rule removed: alfred-awareness \(generated\)/);
    assert.doesNotMatch(nth(outs, 1), /edited since it was generated/);
});

// Workspace stage 4c: the canary is a files row of the ledger, living in .claude/rules.
test('uninstall: the canary goes at its hash and stays when edited; .claude/rules stays when the user\'s rule is in it', POSIX_ONLY, () =>
{
    const at = (repo: string, f: string): string => path.join(repo, '.claude', 'rules', f);
    for (const edit of [false, true])
    {
        const { result, outs } = seedRun(['install', 'uninstall'], 'rule markdown-docs\n', {
            each: (repo, i) => { if (i !== 0) return; put(at(repo, 'mine.md'), '# my own rule\n'); if (edit) fs.appendFileSync(at(repo, 'alfred-rules.md'), '\nmy note\n'); },
            inspect: (repo) => ({ canary: fs.existsSync(at(repo, 'alfred-rules.md')), mine: fs.existsSync(at(repo, 'mine.md')) }),
        });
        assert.deepStrictEqual(result, { canary: edit, mine: true }, nth(outs, 1));
    }
});
