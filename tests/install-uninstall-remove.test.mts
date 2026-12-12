// install-uninstall-remove.test.mts - R10 UNINSTALL: removeManagedFiles (hash-matched copies, seeds, markers) and removePlugins (the stack's
// rows at project or local scope, a foreign entry kept).
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as plugins from '../scripts/install/plugins-command.mts';
import * as uninstall from '../scripts/install/uninstall-command.mts';
import { TMP, hashOf, put } from './install-uninstall-fixture.mts';

let seq = 0;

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
