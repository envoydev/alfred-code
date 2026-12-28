// install-session-fixes.test.mts - an update over a real v3.28.0 install (update-command rule: the proof that each change
// reaches an install). The skill and rule copies take the new text and a second update changes nothing; the warning for a
// Node from nvm's current link prints and goes; a range log 3.28.0 wrote still counts; a skill folder that is a link keeps
// its target; and every module a copied hook file imports stands beside it. Synthetic data only; no tag, no run.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { isolateHookSuite, legacyBlock, scrubbed, testGitEnv } from '../scripts/hook-test-env.mts';
import { releaseExport, scrubStackEnv, seedRun, skipWithout, treeHash } from '../scripts/seed-sandbox.mts';
isolateHookSuite({ ownTmp: true });

const ROOT = path.join(import.meta.dirname, '..');
const HOOKS = path.join(ROOT, 'stack', 'hooks');
const TAG = 'v3.28.0';
const SKILLS = ['task-solve', 'task-solve-cross', 'capture-quality', 'habits-explain-topic', 'mode-auto-run'];
const SEL = `${SKILLS.map((name) => `skill ${name}\n`).join('')}rule alfred-quality-gates\n`;
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.28.0', scope: 'project', enabled: true }]);
const installerOf = (dir: string): string => path.join(dir, 'scripts', 'install', 'alfred-code.js');
const oldTree = (): string => releaseExport(TAG) ?? ROOT;
// The `over(scope)` shape of install-variables-convert.test.mts: the 3.28.0 install from its own export, then `updates` runs of this tree's installer.
const over = (scope: string, updates: number) =>
{
    const old = oldTree();
    return {
        plugins: PLUGINS, seed: [installerOf(old), ...Array<string>(updates).fill(installerOf(ROOT))], source: [old, ...Array<string>(updates).fill(ROOT)],
        args: [['--scope', scope], ...Array.from({ length: updates }, () => ['--scope', scope, '--installed-only'])],
    };
};

// Each copy that changed, and one sentence of it that 3.28.0 does not hold. A sentence may wrap: white space is compared as one space.
const skill = (name: string, rel = 'SKILL.md'): string => `.claude/skills/${name}/${rel}`;
const NEW_TEXTS: Array<[string, string]> = [
    [skill('task-solve'), 'An answer to a side question carries none of them.'],
    [skill('task-solve'), '<the mode-fit reason>. Plan: `<plan path>`'],
    [skill('task-solve-cross'), 'Approve it to build. Plan: `<plan path>`'],
    // One sentence of capture-quality, in this one row: another branch replaces the skill.
    [skill('capture-quality', 'references/architecture-quality.md'), 'A row whose shortcut is gone from the code is closed'],
    [skill('habits-explain-topic'), 'take a screenshot with a headless browser first'],
    [skill('habits-explain-topic', 'references/plan-page.md'), 'take a screenshot with a headless browser first'],
    [skill('mode-auto-run'), 'Where auto-run made a product choice, the first line of the close names it'],
    ['.claude/rules/alfred-quality-gates.md', 'an emulator or browser'],
];
const flat = (file: string): string => fs.readFileSync(file, 'utf8').replace(/\s+/g, ' ');
const held = (repo: string): boolean[] => NEW_TEXTS.map(([rel, text]) => flat(path.join(repo, ...rel.split('/'))).includes(text));

for (const scope of ['project', 'local'])
{
    test(`update over ${TAG}: each copy takes its new text and a second update changes nothing (${scope} scope)`, skipWithout(TAG), () =>
    {
        const { steps, outs } = seedRun<null, { held: boolean[]; hash: string }>(['install', 'update', 'update'], SEL, {
            ...over(scope, 2), each: (repo) => ({ held: held(repo), hash: treeHash(repo) }),
        });
        const rows = (at: number) => NEW_TEXTS.map(([rel, text], i) => `${rel}: '${text}' ${steps[at]?.held[i]}`);
        const all = (value: boolean) => NEW_TEXTS.map(([rel, text]) => `${rel}: '${text}' ${value}`);
        assert.deepStrictEqual(rows(0), all(false), 'no 3.28.0 copy holds a new text');
        assert.deepStrictEqual(rows(1), all(true), outs[1]);
        assert.strictEqual(steps[2]?.hash, steps[1]?.hash, `a second update changes nothing:\n${outs[2]}`);
    });
}

// ---- A range log 3.28.0 wrote: its rows carry no `compact`, and this tree's read guard still counts them. ----
interface Ranged { rows: string; third: string | number; other: string | number }

test(`update over ${TAG}: a range log 3.28.0 wrote still counts toward the cap`, skipWithout(TAG), () =>
{
    const old = oldTree();
    const { steps } = seedRun<null, Ranged | null>(['install', 'update'], SEL, {
        ...over('project', 1),
        each: (repo, step): Ranged | null =>
        {
            const work = path.dirname(repo);
            const tmp = path.join(work, 'hook-tmp');
            const big = path.join(repo, 'src', 'big.ts');
            const session = 'ranges';
            const read = (hooks: string, sid: string, from: number, to: number) =>
            {
                const env: NodeJS.ProcessEnv = { ...scrubbed(), HOME: work, USERPROFILE: work, CLAUDE_PROJECT_DIR: repo, TMPDIR: tmp, TEMP: tmp, TMP: tmp };
                for (const name of ['CLAUDE_CONFIG_DIR', 'CLAUDE_PLUGIN_ROOT']) delete env[name];
                const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: big, offset: from, limit: to - from + 1 }, session_id: sid, cwd: repo });
                return legacyBlock(spawnSync(process.execPath, [path.join(hooks, 'guard-read-whole-file.js')], { input, encoding: 'utf8', cwd: repo, env }));
            };
            if (step === 0)
            {
                // A file git tracks: the guard lets the ranges of a file the tree adds run past the cap.
                fs.mkdirSync(tmp);
                fs.mkdirSync(path.dirname(big));
                fs.writeFileSync(big, Array.from({ length: 1000 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n');
                for (const args of [['add', '--', 'src/big.ts'], ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'seed']])
                    assert.strictEqual(spawnSync('git', args, { cwd: repo, env: testGitEnv() }).status, 0);
                const hooks = path.join(old, 'stack', 'hooks');
                assert.strictEqual(read(hooks, session, 1, 300).status, 0, 'the first range, 3.28.0');
                assert.strictEqual(read(hooks, session, 301, 600).status, 0, 'the second range fills the cap, 3.28.0');
                return null;
            }
            const log = fs.readFileSync(path.join(tmp, `guard-read-${session}-ranges.jsonl`), 'utf8');
            const third = read(HOOKS, session, 601, 800);
            return { rows: log, third: third.status === 2 && /ranged reads of/.test(third.stderr) ? 'capped' : `${third.status} ${third.stderr}`, other: read(HOOKS, 'fresh', 601, 800).status ?? -1 };
        },
    });
    const after = steps[1] as Ranged;
    assert.strictEqual(after.rows.trim().split('\n').length, 2, 'the log holds the two rows 3.28.0 wrote');
    assert.ok(!after.rows.includes('compact'), 'and neither carries the new field');
    assert.strictEqual(after.third, 'capped', 'this tree counts them');
    assert.strictEqual(after.other, 0, 'the same range with no such rows passes');
});

// ---- A skill folder that is a link (the user's own). ----
test(`update over ${TAG}: a skill folder that is a link is replaced by the new copy, and the link's target is unharmed`, skipWithout(TAG), () =>
{
    const theirs = (repo: string) => path.join(path.dirname(repo), 'theirs');
    const link = (repo: string) => path.join(repo, '.claude', 'skills', 'task-solve');
    const { steps, outs } = seedRun<null, { target: string; linked: boolean; text: string }>(['install', 'update'], SEL, {
        ...over('project', 1),
        each: (repo, step) =>
        {
            if (step === 0)
            {
                fs.renameSync(link(repo), theirs(repo));
                fs.symlinkSync(theirs(repo), link(repo), 'junction');
            }
            return { target: treeHash(theirs(repo)), linked: fs.lstatSync(link(repo)).isSymbolicLink(), text: flat(path.join(link(repo), 'SKILL.md')) };
        },
    });
    const sentence = 'An answer to a side question carries none of them.';
    assert.strictEqual(steps[0]?.linked, true, 'the 3.28.0 skill folder is a link now');
    assert.ok(steps[1]?.text.includes(sentence), outs[1]);
    assert.strictEqual(steps[1]?.linked, false, 'the copy is a real folder');
    assert.strictEqual(steps[1]?.target, steps[0]?.target, 'nothing was written through the link or removed behind it');
});

// ---- Node from nvm: the warning of the current link, and nothing once the fix is done. ----
const VERSION = `v${process.versions.node}`;
const SHELL_FILES = ['.zshrc', '.zprofile', '.bashrc', '.bash_profile', '.profile'];
const SHELL_TEXT = 'export NVM_SYMLINK_CURRENT=true\nexport PATH="$HOME/.nvm/current/bin:$PATH"\n';
let copied: { node: string | null; why: string } | undefined;
// One copy of this Node, run once: a build that loads libraries beside itself does not run from another folder.
function nodeCopy(): { node: string | null; why: string }
{
    if (copied) return copied;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'node-copy-'));
    const node = path.join(dir, 'node');
    fs.copyFileSync(process.execPath, node);
    fs.chmodSync(node, 0o755);
    const ran = spawnSync(node, ['--version'], { encoding: 'utf8' });
    return (copied = ran.status === 0 && ran.stdout.trim() === VERSION ? { node, why: '' } : { node: null, why: `a copy of this Node does not run (${ran.status ?? ran.error?.message})` });
}

interface Nvm { link: string; noDefault: string; fixed: string; shell: string[][] }

for (const scope of ['project', 'local'])
{
    test(`update over ${TAG}: Node from nvm's current link is warned, and nothing is said once the fix is done (${scope} scope)`, skipWithout(TAG), (t: TestContext) =>
    {
        if (process.platform === 'win32') return t.skip('nvm and its current link are POSIX only');
        const { node, why } = nodeCopy();
        if (!node) return t.skip(why);
        const nvmOf = (work: string) => path.join(work, '.nvm');
        const versionBin = (work: string) => path.join(nvmOf(work), 'versions', 'node', VERSION, 'bin');
        const linkBin = (work: string) => path.join(nvmOf(work), 'current', 'bin');
        const shellOf = (work: string) => SHELL_FILES.map((name) => fs.readFileSync(path.join(work, name), 'utf8'));
        const { steps } = seedRun<null, Nvm>(['install'], SEL, {
            ...over(scope, 0),
            prepare: (repo, work) =>
            {
                fs.mkdirSync(versionBin(work), { recursive: true });
                fs.copyFileSync(node, path.join(versionBin(work), 'node'));
                fs.chmodSync(path.join(versionBin(work), 'node'), 0o755);
                fs.symlinkSync(path.join(nvmOf(work), 'versions', 'node', VERSION), path.join(nvmOf(work), 'current'));
                for (const name of SHELL_FILES) fs.writeFileSync(path.join(work, name), SHELL_TEXT);
            },
            each: (repo): Nvm =>
            {
                const work = path.dirname(repo);
                const shell: string[][] = [shellOf(work)];
                // The update as that shell starts it: the Node under `bin`, first on PATH.
                const update = (bin: string): string =>
                {
                    const env: NodeJS.ProcessEnv = { ...scrubStackEnv({ ...process.env }), HOME: work, CLAUDE_CONFIG_DIR: path.join(work, 'acct'),
                        PATH: [bin, path.join(work, 'bin'), process.env.PATH].join(path.delimiter), CLAUDE_STUB_LOG: path.join(work, 'claude-calls.log'), CLAUDE_STUB_PLUGINS: path.join(work, 'plugins.json') };
                    delete env.NVM_DIR;
                    const out = execFileSync(path.join(bin, 'node'), [installerOf(ROOT), 'update', '--installed-only', '--scope', scope, '--source', ROOT], { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
                    shell.push(shellOf(work));
                    return out;
                };
                const link = update(linkBin(work));
                const noDefault = update(versionBin(work));
                fs.mkdirSync(path.join(nvmOf(work), 'alias'));
                fs.writeFileSync(path.join(nvmOf(work), 'alias', 'default'), `${process.versions.node}\n`);
                return { link, noDefault, fixed: update(versionBin(work)), shell };
            },
        });
        const got = steps[0] as Nvm;
        assert.ok(got.link.includes("node comes from nvm's current link"), got.link);
        // The control for the empty answer below: the same home with no default yet is warned about the version folder.
        assert.ok(got.noDefault.includes('node comes from one nvm version folder') && !got.noDefault.includes("nvm's current link"), got.noDefault);
        assert.ok(!got.fixed.includes('node comes from'), got.fixed);
        for (const shell of got.shell) assert.deepStrictEqual(shell, SHELL_FILES.map(() => SHELL_TEXT), 'no shell file is edited');
    });
}

// ---- The new hook modules reach an install: every relative import of an installed hook file finds its file. ----
const NEW_MODULES = ['auto-approval.mts', 'run-scan.mts', 'run-words.mts', 'run-made.mts', 'run-made-rows.mts', 'run-messages.mts', 'run-made-constants.mts', 'run-made-git.mts', 'run-words-constants.mts', 'own-lines.mts', 'guard-catastrophic-rm-trees.mts', 'shell-writes-find.mts', 'hook-prelude-presence.mts', 'away-acts-constants.mts', 'away-acts-log.mts', 'away-acts-tools.mts', 'away-acts.mts', 'away-acts-places.mts', 'away-acts-reads.mts', 'away-acts-reads-constants.mts', 'away-acts-parts.mts', 'away-acts-lex.mts', 'away-acts-lex-constants.mts', 'away-acts-shell-constants.mts', 'away-acts-grammar.mts', 'away-acts-part.mts', 'away-acts-lands.mts', 'away-acts-git.mts', 'away-acts-windows.mts', 'away-acts-files.mts', 'away-acts-files-constants.mts', 'away-acts-prompts.mts', 'away-acts-prompts-constants.mts', 'away-acts-prompts-files.mts', 'away-acts-prompts-net.mts', 'away-acts-prompts-compose.mts', 'away-acts-prompts-words.mts'];
const HOOK_PICKS = ['guard-stop-contract', 'guard-unapproved-dispatch', 'guard-catastrophic-rm', 'guard-cross-project-write'];
const hookFiles = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((rel) => /\.(?:js|mts)$/.test(rel) && !/\.test\./.test(rel));
// The modules a file loads at run time, by its relative `from`, `import` and `require` strings. A type-only line is erased
// by Node before the file runs, so it is left out. Only paths come back: no line of a file reaches a message.
function loads(file: string): string[]
{
    const code = fs.readFileSync(file, 'utf8')
        .replace(/^\s*\/\*[\s\S]*?\*\//gm, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/\bimport\s+type\s[^;]*?\sfrom\s*['"][^'"]+['"]/g, '')
        .replace(/\btypeof\s+import\(\s*['"][^'"]+['"]\s*\)/g, '');
    return [...code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1] as string);
}
interface Walk { files: number; missing: string[]; wanted: string[]; absent: string[] }
function walk(dir: string): Walk
{
    const missing: string[] = [];
    const named = new Set<string>();
    const files = hookFiles(dir);
    for (const rel of files)
    {
        for (const spec of loads(path.join(dir, rel)))
        {
            const target = path.resolve(dir, path.dirname(rel), spec);
            named.add(path.basename(target));
            if (!fs.existsSync(target)) missing.push(`${path.basename(rel)} -> ${path.basename(target)}`);
        }
    }
    const wanted = NEW_MODULES.filter((name) => named.has(name));
    return { files: files.length, missing, wanted, absent: NEW_MODULES.filter((name) => !fs.existsSync(path.join(dir, name))) };
}

for (const route of ['copy', 'plugin'])
{
    for (const scope of ['project', 'user', 'local'])
    {
        const name = route === 'copy' ? 'every module a copied hook imports stands beside it' : 'the plugin serves the hooks: the copied engines and the plugin folder resolve';
        test(`update over ${TAG}, ${route} route, ${scope} scope: ${name}`, skipWithout(TAG), () =>
        {
            const { steps, outs } = seedRun<null, Walk & { entry: boolean }>(['install', 'update'], SEL + HOOK_PICKS.map((hook) => `hook ${hook}\n`).join(''), {
                ...over(scope, 1),
                env: route === 'copy' ? { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' } : {},
                each: (repo) =>
                {
                    // Every scope copies into the project's own folder, user scope included.
                    const dir = path.join(repo, '.claude', 'hooks');
                    return { ...walk(dir), entry: fs.existsSync(path.join(dir, 'guard-stop-contract.js')) };
                },
            });
            const [before, after] = steps as [Walk & { entry: boolean }, Walk & { entry: boolean }];
            assert.ok(after.files > 0, `the hooks folder holds files\n${outs[1]}`);
            assert.strictEqual(after.entry, route === 'copy', 'a hook itself is copied on the copy route only');
            assert.deepStrictEqual(after.missing, [], outs[1]);
            if (route === 'copy')
            {
                assert.deepStrictEqual(before.absent, NEW_MODULES, 'the 3.28.0 install holds none of them');
                assert.deepStrictEqual(after.wanted, NEW_MODULES, 'a copied file imports each one');
                assert.deepStrictEqual(after.absent, [], outs[1]);
                return;
            }
            const plugin = walk(HOOKS);
            assert.deepStrictEqual(plugin.missing, []);
            assert.deepStrictEqual(plugin.absent, []);
        });
    }
}
