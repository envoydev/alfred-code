// Workspace stage 3, Task 2: the home, the move and the links in one project - the store in `.alfred/stack/<kind>` where
// git cannot commit a link, one link per item in `.claude/<kind>`, the stamp's `links:` line.
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as libraryLib from './install/library.mts';
import * as nativeRulesLib from './install/native-rules.mts';
import * as stampLib from './install/stamp-command.mts';
import * as workspaceLib from './install/workspace.mts';
import { seedRun, POSIX_ONLY } from './seed-sandbox.mts';
import { putWorkspace, readWorkspaceValues } from './workspace-fixture.mts';

const require = createRequire(import.meta.url);

type EnvVars = Record<string, string | undefined>;
interface LinkRecord { path: string; kind: string; hash: string }
interface Library { version: string; skills: Record<string, string>; agents: Record<string, string>; rules: Record<string, string>; invalid: number }
// The stack's CommonJS modules have inferred types that do not hold here: the members this file uses.
interface StampApi
{
    readLibrary(file: string): Library | null;
    readLinks(file: string): LinkRecord[];
    readLedger(file: string): { files: Record<string, string> | null } | null;
    readPicked(file: string): { skills: string[]; agents: string[] } | null;
    readSeatsRoute(file: string): string | null;
    markLine(file: string, key: string, value: string | null): boolean;
    linksValue(record: LinkRecord[]): string;
}
interface WorkspaceApi
{
    writeWorkspace(projectRoot: string, change: (record: unknown) => unknown, options?: { env: Record<string, string> }): { ok: boolean };
    setParent(record: unknown, parent: string): unknown;
    addChild(record: unknown, child: string): unknown;
    removeChild(record: unknown, child: string): unknown;
    addIgnore(record: unknown, category: string, name: string): unknown;
    locate(projectRoot: string): { lock: string };
    applyRole(projectRoot: string, answer: string, options: { env: Record<string, string> }): { ok: boolean };
}
// What the rule loader's `rulesFor` answers: the rules it sends, by name.
interface RulesSessionApi { rulesFor(start: string, env: EnvVars): { always: { name: string }[]; scoped: { name: string }[] } }
interface NativeRulesApi { withMarker(text: string): string; hasMarker(text: string): boolean }
const stamp = stampLib as unknown as StampApi;
const workspace = workspaceLib as unknown as WorkspaceApi;
const nativeRules = nativeRulesLib as unknown as NativeRulesApi;
const { hashItem } = libraryLib as unknown as { hashItem(path: string): string | null };

// A value a step read that may be absent: a failure where it is.
const present = <Value,>(value: Value, what: string): NonNullable<Value> =>
{
    if (value === null || value === undefined) assert.fail(`${what} exists`);
    return value;
};
// The output or the answer of run `index` of a seeded run: a failure where the run has none.
const outAt = (outs: readonly string[], index: number): string => present(outs[index], `run ${index + 1} printed`);
const stepAt = <Steps extends readonly unknown[], Index extends number>(steps: Steps, index: Index): NonNullable<Steps[Index]> => present(steps[index], `run ${index + 1} answered`);

const SELECTION = 'skill markdown-style\nskill javascript\nagent evidence-gatherer\n';
const COPY: EnvVars = { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' };
const ROUTES: [string, EnvVars][] = [['plugin', {}], ['copy', COPY]];
const UPDATE_ROUTES: [string, EnvVars, string][] = [['plugin', {}, 'library'], ['copy', COPY, 'copy']];
const stampOf = (repo: string) => path.join(repo, '.claude', 'alfred-code.stamp');
const store = (repo: string, kind: string, name = '') => path.join(repo, '.alfred', 'stack', kind, name);
const claude = (repo: string, kind: string, name = '') => path.join(repo, '.claude', kind, name);
// A settings file the run wrote: the keys this file reads.
interface SettingsFile { permissions?: { deny?: string[] }; skillOverrides?: unknown }
const lstat = (p: string): fs.Stats | null => { try { return fs.lstatSync(p); } catch { return null; } };
// An entry the run must have left in a folder: a failure where there is none.
const statOf = (p: string): fs.Stats => present(lstat(p), `${p} exists`);
const ledgerFiles = (repo: string): Record<string, string> => present(stamp.readLedger(stampOf(repo)), 'the ledger').files ?? {};
const libraryOf = (repo: string): Library => present(stamp.readLibrary(stampOf(repo)), 'the library record');
const ignoreClaude = (repo: string) => fs.writeFileSync(path.join(repo, '.gitignore'), '.claude/\n');
// The tree's state: every file's hash under .claude/skills, .claude/agents and the store, links read as links.
function tree(repo: string)
{
    const out: Record<string, string | null> = {};
    const walk = (dir: string, rel: string): void =>
    {
        for (const e of (() => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } })())
        {
            const at = path.join(dir, e.name);
            if (e.isSymbolicLink()) out[`${rel}/${e.name}`] = `-> ${fs.readlinkSync(at)}`;
            else if (e.isDirectory()) walk(at, `${rel}/${e.name}`);
            else out[`${rel}/${e.name}`] = hashItem(at);
        }
    };
    walk(path.join(repo, '.claude', 'skills'), 'cs');
    walk(path.join(repo, '.claude', 'agents'), 'ca');
    walk(path.join(repo, '.alfred', 'stack'), 'st');
    return out;
}

test('store: a fresh local install keeps each picked skill once in the store and links it from .claude', POSIX_ONLY, () =>
{
    const { result, out } = seedRun('install', SELECTION, {
        args: ['--scope', 'local'],
        inspect: (repo) => ({
            lib: libraryOf(repo), record: stamp.readLinks(stampOf(repo)),
            real: fs.readdirSync(claude(repo, 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name),
            linked: fs.readdirSync(claude(repo, 'skills')).filter((n) => statOf(claude(repo, 'skills', n)).isSymbolicLink()),
            inStore: fs.readdirSync(store(repo, 'skills')),
            reads: fs.readFileSync(claude(repo, 'skills', 'markdown-style/SKILL.md'), 'utf8').length > 0,
        }),
    });
    const skills = Object.keys(result.lib.skills).sort();
    assert.ok(skills.includes('markdown-style') && skills.includes('javascript'), skills.join(','));
    assert.deepStrictEqual(result.real, [], 'no real library folder in .claude/skills');
    assert.deepStrictEqual(result.linked.sort(), skills);
    assert.deepStrictEqual(result.inStore.sort(), skills);
    assert.ok(result.reads);
    assert.deepStrictEqual(result.record.filter((e) => e.path.startsWith('skills/')).map((e) => e.path).sort(), skills.map((s) => `skills/${s}`));
    assert.ok(result.record.every((e) => e.kind === 'symlink'));
    assert.match(out, /link: \.claude\/skills\/markdown-style -> \.alfred\/stack\/skills\/markdown-style/);
});

test('store: on the copy route a picked agent is a folder in the store, linked from .claude/agents', POSIX_ONLY, () =>
{
    const { result } = seedRun('install', SELECTION, {
        env: COPY, args: ['--scope', 'local'],
        inspect: (repo) => ({
            agent: lstat(claude(repo, 'agents', 'evidence-gatherer')), inStore: fs.existsSync(store(repo, 'agents', 'evidence-gatherer/evidence-gatherer.md')),
            record: stamp.readLinks(stampOf(repo)), files: ledgerFiles(repo),
        }),
    });
    assert.ok(present(result.agent, 'the seat link').isSymbolicLink());
    assert.ok(result.inStore);
    assert.ok(result.record.some((e) => e.path === 'agents/evidence-gatherer' && e.kind === 'symlink'));
    assert.ok(result.files['agents/evidence-gatherer.md'] && result.files['skills/markdown-style'], 'the managed-files rows still hash the items');
});

test('store: an update over copies moves each stamped one, keeps the user\'s own, and a second update changes nothing', POSIX_ONLY, () =>
{
    for (const env of [{}, COPY])
    {
        const { outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
            env,
            each: (repo, i) =>
            {
                if (i === 0)
                {
                    assert.ok(fs.lstatSync(claude(repo, 'skills', 'markdown-style')).isDirectory(), 'project scope, .claude visible: copies');
                    ignoreClaude(repo);
                    fs.appendFileSync(claude(repo, 'skills', 'javascript/SKILL.md'), '\nmy edit\n');
                    fs.mkdirSync(claude(repo, 'skills', 'my-skill'), { recursive: true });
                    fs.writeFileSync(claude(repo, 'skills', 'my-skill/SKILL.md'), 'mine');
                    fs.mkdirSync(claude(repo, 'agents'), { recursive: true });
                    fs.writeFileSync(claude(repo, 'agents', 'my-agent.md'), 'mine');
                }
                return tree(repo);
            },
            inspect: (repo) => ({ record: stamp.readLinks(stampOf(repo)), mine: lstat(claude(repo, 'skills', 'my-skill')), agent: lstat(claude(repo, 'agents', 'my-agent.md')) }),
        });
        assert.match(outAt(outs, 1), /skill moved to the store: markdown-style$/m);
        assert.match(outAt(outs, 1), /skill moved to the store: javascript$/m);
        assert.match(outAt(outs, 1), env === COPY ? /skill \[project\]: javascript$/m : /overwriting a hand-edited copy: skill javascript$/m, 'the edited copy is refreshed as today (ruling 4)');
        assert.ok(present(stepAt(steps, 1)['cs/markdown-style'], 'the moved copy').startsWith('-> '), 'the moved copy is now a link');
        assert.ok(stepAt(steps, 1)['st/skills/markdown-style/SKILL.md'], 'and sits in the store');
        assert.ok(!/moved to the store|^link: /m.test(outAt(outs, 2)), outAt(outs, 2));
        assert.deepStrictEqual(stepAt(steps, 2), stepAt(steps, 1), 'the second update leaves every file as it was');
        if (env === COPY) assert.ok(present(stepAt(steps, 1)['ca/evidence-gatherer'], 'the moved seat').startsWith('-> '));
    }
});

test('store: a flat agent copy at its stamped hash moves to a folder; one edited since is kept', POSIX_ONLY, () =>
{
    const { outs, result } = seedRun(['install', 'update', 'update'], `${SELECTION}agent code-quality-analyzer\n`, {
        env: COPY, args: ['--scope', 'local'],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            // An older install: each agent a flat file in the store, linked as a file, the stamp listing the file.
            for (const n of ['evidence-gatherer', 'code-quality-analyzer'])
            {
                const text = fs.readFileSync(store(repo, 'agents', `${n}/${n}.md`), 'utf8');
                fs.rmSync(store(repo, 'agents', n), { recursive: true });
                fs.unlinkSync(claude(repo, 'agents', n));
                fs.writeFileSync(store(repo, 'agents', `${n}.md`), n === 'code-quality-analyzer' ? `${text}\nmy edit\n` : text);
                fs.symlinkSync(path.join('..', '..', '.alfred', 'stack', 'agents', `${n}.md`), claude(repo, 'agents', `${n}.md`));
            }
            stamp.markLine(stampOf(repo), 'links', stamp.linksValue(stamp.readLinks(stampOf(repo)).map((e) => (e.path.startsWith('agents/') ? { ...e, path: `${e.path}.md` } : e))));
            return null;
        },
        inspect: (repo) => ({
            record: stamp.readLinks(stampOf(repo)),
            movedFlat: lstat(store(repo, 'agents', 'evidence-gatherer.md')), movedFolder: fs.existsSync(store(repo, 'agents', 'evidence-gatherer/evidence-gatherer.md')),
            oldLink: lstat(claude(repo, 'agents', 'evidence-gatherer.md')), link: lstat(claude(repo, 'agents', 'evidence-gatherer')),
            editedFlat: fs.readFileSync(store(repo, 'agents', 'code-quality-analyzer.md'), 'utf8'),
        }),
    });
    assert.match(outAt(outs, 1), /agent moved to a folder: evidence-gatherer$/m);
    assert.ok(!/agent moved to a folder: code-quality-analyzer/.test(outAt(outs, 1)), outAt(outs, 1));
    assert.match(outAt(outs, 1), /agent kept: \.alfred\/stack\/agents\/code-quality-analyzer\.md - edited since it was copied from the store, so it is yours$/m);
    assert.ok(!/link skipped/.test(outAt(outs, 1)), outAt(outs, 1));
    assert.strictEqual(result.movedFlat, null, 'the flat copy is gone');
    assert.ok(result.movedFolder);
    assert.strictEqual(result.oldLink, null, 'the old file link is dropped');
    assert.ok(present(result.link, 'the seat link').isSymbolicLink());
    assert.match(result.editedFlat, /my edit/, 'the edited flat copy stays, untouched');
    assert.ok(result.record.some((e) => e.path === 'agents/evidence-gatherer' && e.kind === 'symlink'));
    assert.ok(!result.record.some((e) => e.path.endsWith('.md')));
    assert.ok(!/agent moved to a folder/.test(outAt(outs, 2)), 'a second update changes nothing');
});

const MINE = '---\nname: security-auditor\ndescription: mine\n---\nMY OWN SEAT\n';
for (const [route, env] of ROUTES)
    test(`store: a stamp with no ledger keeps the user's own flat agent that shares a stack seat's name (${route} route)`, POSIX_ONLY, () =>
    {
        const { outs, result } = seedRun(['install', 'update', 'update'], 'skill markdown-style\nagent evidence-gatherer\n', {
            env, args: [['--scope', 'local'], [], []],
            each: (repo, i) =>
            {
                if (i !== 0) return null;
                // An install from before the ledger: the stamp has no managed-* lines. The user's own flat seat sits in .claude/agents.
                fs.writeFileSync(stampOf(repo), fs.readFileSync(stampOf(repo), 'utf8').split('\n').filter((l) => !/^(managed-|workspace-(mcp|wrap))/.test(l)).join('\n'));
                fs.mkdirSync(claude(repo, 'agents'), { recursive: true });
                fs.writeFileSync(claude(repo, 'agents', 'security-auditor.md'), MINE);
                return null;
            },
            inspect: (repo) => ({
                flat: lstat(claude(repo, 'agents', 'security-auditor.md')) && fs.readFileSync(claude(repo, 'agents', 'security-auditor.md'), 'utf8'),
                folderLink: lstat(claude(repo, 'agents', 'security-auditor')),
                storeFolder: lstat(store(repo, 'agents', 'security-auditor')),
                storeFlat: lstat(store(repo, 'agents', 'security-auditor.md')),
            }),
        });
        assert.strictEqual(result.flat, MINE, 'the user\'s file stays, untouched');
        assert.strictEqual(result.storeFolder, null, 'nothing of it enters the store');
        assert.strictEqual(result.storeFlat, null);
        assert.ok(!/agent moved to a folder: security-auditor/.test(outAt(outs, 1)), outAt(outs, 1));
        assert.ok(!/agent moved to a folder: security-auditor/.test(outAt(outs, 2)), outAt(outs, 2));
    });

test('store: on the copy route in a git-visible .claude, an edited flat seat from an older install stays and no folder is written beside it', POSIX_ONLY, () =>
{
    const { outs, result } = seedRun(['install', 'update', 'update'], 'skill markdown-style\nagent evidence-gatherer\n', {
        env: COPY,
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            const d = claude(repo, 'agents');
            const text = fs.readFileSync(path.join(d, 'evidence-gatherer', 'evidence-gatherer.md'), 'utf8');
            fs.rmSync(path.join(d, 'evidence-gatherer'), { recursive: true });
            fs.writeFileSync(path.join(d, 'evidence-gatherer.md'), `${text}\nMY EDIT\n`);
            return null;
        },
        inspect: (repo) => ({
            names: fs.readdirSync(claude(repo, 'agents')).filter((n) => n.startsWith('evidence-gatherer')),
            flat: fs.readFileSync(claude(repo, 'agents', 'evidence-gatherer.md'), 'utf8'),
        }),
    });
    assert.deepStrictEqual(result.names, ['evidence-gatherer.md'], 'one definition of the seat');
    assert.match(result.flat, /MY EDIT/);
    assert.ok(!/overwriting a hand-edited copy[^\n]*evidence-gatherer/.test(outAt(outs, 1)), outAt(outs, 1));
    assert.match(outAt(outs, 1), /agent kept: \.claude\/agents\/evidence-gatherer\.md - edited since it was copied from the store, so it is yours/);
});

test('store: the user\'s own skill folder and agent file stay in .claude, off the record', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install', 'update'], SELECTION, {
        env: COPY,
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            ignoreClaude(repo);
            fs.mkdirSync(claude(repo, 'skills', 'my-skill'), { recursive: true });
            fs.writeFileSync(claude(repo, 'skills', 'my-skill/SKILL.md'), 'mine');
            fs.writeFileSync(claude(repo, 'agents', 'my-agent.md'), 'mine');
            return null;
        },
        inspect: (repo) => ({ record: stamp.readLinks(stampOf(repo)), skill: lstat(claude(repo, 'skills', 'my-skill')), agent: lstat(claude(repo, 'agents', 'my-agent.md')) }),
    });
    const own = { skill: present(result.skill, 'the own skill folder'), agent: present(result.agent, 'the own agent file') };
    assert.ok(own.skill.isDirectory() && !own.skill.isSymbolicLink());
    assert.ok(own.agent.isFile() && !own.agent.isSymbolicLink());
    assert.ok(!result.record.some((e) => /my-/.test(e.path)));
});

test('store: a --print-plan run over an install not yet moved writes nothing', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SELECTION, {
        args: [[], ['--installed-only', '--print-plan']],
        each: (repo, i) => { if (i === 0) ignoreClaude(repo); return tree(repo); },
        inspect: (repo) => fs.existsSync(path.join(repo, '.alfred', 'stack')),
    });
    assert.deepStrictEqual(stepAt(steps, 1), stepAt(steps, 0));
    assert.match(outAt(outs, 1), /^plan skills: .*\bmarkdown-style\b/m);
    assert.ok(!/moved to the store/.test(outAt(outs, 1)));
});

test('store: a project-scope install whose .claude git sees keeps copies and says why', POSIX_ONLY, () =>
{
    const { out, result } = seedRun('install', SELECTION, {
        inspect: (repo) => ({ store: fs.existsSync(store(repo, 'skills')), copy: lstat(claude(repo, 'skills', 'markdown-style')), record: stamp.readLinks(stampOf(repo)) }),
    });
    assert.ok(!result.store);
    const copy = present(result.copy, 'the skill copy');
    assert.ok(copy.isDirectory() && !copy.isSymbolicLink());
    assert.deepStrictEqual(result.record, []);
    assert.match(out, /skills stay as copies in \.claude\/skills: git does not ignore that folder here/);
});

for (const [route, env] of ROUTES)
    test(`store: a move from the local to the project scope keeps every pick, each link turned into a real copy (${route} route)`, POSIX_ONLY, () =>
    {
        const { codes, outs, result } = seedRun(['install', 'update', 'update'], SELECTION, {
            env, args: [['--scope', 'local'], ['--scope', 'project', '--installed-only'], ['--installed-only']],
            inspect: (repo) => ({
                picked: present(stamp.readPicked(stampOf(repo)), 'the picks').skills, record: stamp.readLinks(stampOf(repo)),
                kinds: ['javascript', 'markdown-style'].map((n) => lstat(claude(repo, 'skills', n))).map((st) => st && (st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'dir' : 'other')),
                reads: fs.existsSync(claude(repo, 'skills', 'markdown-style/SKILL.md')),
            }),
        });
        assert.deepStrictEqual(codes, [0, 0, 0]);
        assert.ok(['javascript', 'markdown-style'].every((n) => result.picked.includes(n)), result.picked.join(','));
        assert.deepStrictEqual(result.kinds, ['dir', 'dir']);
        assert.ok(result.reads);
        assert.deepStrictEqual(result.record, []);
        assert.match(outAt(outs, 1), /link replaced by a copy: \.claude\/skills\/markdown-style/);
        assert.doesNotMatch(outAt(outs, 1) + outAt(outs, 2), /pruned \(library item not picked\): markdown-style/);
    });

test('store: a local -> project move over a store item that differs from the release keeps no stale record or store item', POSIX_ONLY, () =>
{
    const { codes, outs, result } = seedRun(['install', 'update'], SELECTION, {
        args: [['--scope', 'local'], ['--scope', 'project', '--installed-only']],
        each: (repo, i) => (i === 0 ? fs.appendFileSync(store(repo, 'skills', 'markdown-style/SKILL.md'), '\nedited\n') : null),
        inspect: (repo) => ({ st: lstat(claude(repo, 'skills', 'markdown-style')), record: stamp.readLinks(stampOf(repo)), inStore: fs.existsSync(store(repo, 'skills', 'markdown-style')) }),
    });
    assert.deepStrictEqual(codes, [0, 0]);
    const folder = present(result.st, 'the skill folder');
    assert.ok(folder.isDirectory() && !folder.isSymbolicLink());
    assert.deepStrictEqual(result.record, [], outAt(outs, 1));
    assert.ok(!result.inStore, 'the refreshed store item moved into .claude');
    assert.match(outAt(outs, 1), /overwriting a hand-edited copy: skill markdown-style/);
});

test('store: a local -> project -> local round trip links every skill again from the store, and nothing is left behind', POSIX_ONLY, () =>
{
    const { codes, outs, steps, result } = seedRun(['install', 'update', 'update'], SELECTION, {
        args: [['--scope', 'local'], ['--scope', 'project', '--installed-only'], ['--scope', 'local', '--installed-only']],
        each: (repo, i) => (i === 1 ? fs.existsSync(store(repo, 'skills', 'markdown-style')) : null),
        inspect: (repo) => ({ st: lstat(claude(repo, 'skills', 'markdown-style')), reads: fs.existsSync(claude(repo, 'skills', 'markdown-style/SKILL.md')) }),
    });
    assert.deepStrictEqual(codes, [0, 0, 0]);
    assert.strictEqual(stepAt(steps, 1), false, 'the project-scope run moved the store item back into .claude');
    assert.ok(present(result.st, 'the skill link').isSymbolicLink() && result.reads);
    assert.doesNotMatch(outAt(outs, 2), /link skipped/);
});

test('store: a listed link whose target the user removed is removed and named at the next run', POSIX_ONLY, () =>
{
    const { outs, result } = seedRun(['install', 'update', 'update'], SELECTION, {
        args: ['--scope', 'local'],
        each: (repo, i) =>
        {
            if (i === 0) { fs.mkdirSync(store(repo, 'skills', 'my-own'), { recursive: true }); fs.writeFileSync(store(repo, 'skills', 'my-own/SKILL.md'), 'mine'); }
            if (i === 1)
            {
                assert.ok(statOf(claude(repo, 'skills', 'my-own')).isSymbolicLink(), 'the user\'s own item in the store is linked too');
                fs.rmSync(store(repo, 'skills', 'my-own'), { recursive: true });
            }
            return null;
        },
        inspect: (repo) => ({ link: lstat(claude(repo, 'skills', 'my-own')), record: stamp.readLinks(stampOf(repo)) }),
    });
    assert.match(outAt(outs, 2), /link removed: \.claude\/skills\/my-own - its target is gone$/m);
    assert.strictEqual(result.link, null);
    assert.ok(!result.record.some((e) => e.path === 'skills/my-own'));
});

test('store: an update whose move fails keeps every copy in .claude this run, and the next update moves them', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], SELECTION, {
        args: [[], [], ['--installed-only', '--print-plan'], []],
        each: (repo, i) =>
        {
            if (i === 0) { ignoreClaude(repo); fs.mkdirSync(path.join(repo, '.alfred', 'stack'), { recursive: true }); fs.writeFileSync(store(repo, 'skills'), 'a file'); }
            const kept = lstat(claude(repo, 'skills', 'markdown-style'));
            const snap = { real: kept && kept.isDirectory() && !kept.isSymbolicLink() };
            if (i === 2) fs.rmSync(store(repo, 'skills'));
            return snap;
        },
    });
    assert.match(outAt(outs, 1), / {2}!! skills stay in \.claude this run: \S+ could not be moved \(E[A-Z]+\)$/m);
    assert.ok(stepAt(steps, 1).real, 'the copy is still a real folder in .claude');
    assert.match(outAt(outs, 2), /^plan skills: .*\bmarkdown-style\b/m);
    assert.match(outAt(outs, 3), /skill moved to the store: markdown-style$/m);
    assert.ok(!stepAt(steps, 3).real);
});

test('store: an uninstall removes the links first, the store items at their hash, keeps an edited one and the user\'s own', POSIX_ONLY, () =>
{
    const { out, result } = seedRun(['install', 'uninstall'], SELECTION, {
        env: COPY, args: [['--scope', 'local'], []],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            fs.appendFileSync(store(repo, 'skills', 'javascript/SKILL.md'), '\nmy edit\n');
            fs.mkdirSync(store(repo, 'skills', 'my-own'), { recursive: true });
            fs.writeFileSync(store(repo, 'skills', 'my-own/SKILL.md'), 'mine');
            return null;
        },
        inspect: (repo) => ({
            links: (fs.existsSync(claude(repo, 'skills')) ? fs.readdirSync(claude(repo, 'skills')) : []).filter((n) => statOf(claude(repo, 'skills', n)).isSymbolicLink()),
            md: fs.existsSync(store(repo, 'skills', 'markdown-style')), js: fs.existsSync(store(repo, 'skills', 'javascript/SKILL.md')),
            mine: fs.existsSync(store(repo, 'skills', 'my-own/SKILL.md')), agents: fs.existsSync(store(repo, 'agents')),
        }),
    });
    assert.deepStrictEqual(result.links, []);
    assert.strictEqual(result.md, false);
    assert.strictEqual(result.js, true);
    assert.match(out, /skill javascript: kept - changed since the stack wrote it/);
    assert.strictEqual(result.mine, true);
    assert.strictEqual(result.agents, false, 'the agents store went once empty');
});

// Workspace stage 3, Task 3: what a root holds for its joined members (memberPicks, the `member-picks:` line, the seats).
const member = (repo: string, rel: string, picks: string, route = 'plugin'): void =>
{
    fs.mkdirSync(path.join(repo, rel, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(repo, rel, '.claude', 'alfred-code.stamp'), `seats-route: ${route}\nown-picks: ${picks}\n`);
    putWorkspace(path.join(repo, rel), { parent: '..' });
    putWorkspace(repo, { children: [rel] });
};
const lineOf = (text: string, key: string): string | null => ((new RegExp(`^${key}: ?(.*)$`, 'm').exec(text) || [])[1] ?? null);
// The value of a stamp line the run must have written: a failure where there is none.
const lineIn = (text: string, key: string): string => present(lineOf(text, key), `the ${key} line`);
const bare = (text: string) => text.split('\n').filter((l) => !/^installed(-ms)?:/.test(l)).join('\n');
const ROOT_ONLY = 'skill markdown-style\n';

// A member joins only a stamped root, so each test installs the root first and adds the member after that run.
test('root: a member\'s own skill is held in the root\'s store and on member-picks, never on picked-skills or the plan', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], ROOT_ONLY, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only'], ['--installed-only', '--print-plan']],
        each: (repo, i) =>
        {
            if (i === 0) member(repo, 'api', 'skill/csharp');
            return { stamp: fs.readFileSync(stampOf(repo), 'utf8'), store: fs.existsSync(store(repo, 'skills', 'csharp/SKILL.md')), link: lstat(claude(repo, 'skills', 'csharp')) };
        },
    });
    const text = stepAt(steps, 1).stamp;
    assert.ok(stepAt(steps, 1).store && stepAt(steps, 1).link?.isSymbolicLink(), outAt(outs, 1));
    assert.strictEqual(lineOf(text, 'member-picks'), 'skill/csharp');
    assert.match(lineIn(text, 'library-skills'), /(^|,)csharp=/);
    assert.doesNotMatch(lineIn(text, 'picked-skills'), /(^|,)csharp(,|$)/);
    assert.match(outAt(outs, 1), /kept for members below: csharp/);
    assert.strictEqual(bare(stepAt(steps, 2).stamp), bare(text), 'an --installed-only update writes the same stamp');
    assert.doesNotMatch(present(outAt(outs, 3).split('\n').find((l) => l.startsWith('plan skills:')), 'the plan skills line'), /\bcsharp\b/);
});

test('root: a member that drops its pick drops the item; a root that picks it itself takes it off member-picks', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], ROOT_ONLY, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only'], ['--installed-only', '--add', 'skill devops']],
        each: (repo, i) =>
        {
            if (i === 0) member(repo, 'api', 'skill/csharp');
            if (i === 1) fs.writeFileSync(path.join(repo, 'api', '.claude', 'alfred-code.stamp'), 'seats-route: plugin\nown-picks: skill/devops\n');
            return { stamp: fs.readFileSync(stampOf(repo), 'utf8'), csharp: fs.existsSync(store(repo, 'skills', 'csharp')), devops: fs.existsSync(store(repo, 'skills', 'devops')) };
        },
    });
    assert.ok(!stepAt(steps, 2).csharp && stepAt(steps, 2).devops, outAt(outs, 2));
    assert.strictEqual(lineOf(stepAt(steps, 2).stamp, 'member-picks'), 'skill/devops');
    assert.ok(stepAt(steps, 3).devops);
    assert.strictEqual(lineOf(stepAt(steps, 3).stamp, 'member-picks'), null);
    assert.match(lineIn(stepAt(steps, 3).stamp, 'picked-skills'), /(^|,)devops(,|$)/);
});

test('root: a seat a member picked is held in the root\'s store and linked; a deny row for it, hand-written or not, goes', POSIX_ONLY, () =>
{
    const rows = (repo: string): string[] => ((JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.local.json'), 'utf8')).permissions || {}).deny || []).filter((r: string) => /^Agent\(/.test(r));
    const ROW = 'Agent(alfred-code:evidence-gatherer)';
    const { outs, steps } = seedRun(['install', 'update', 'update'], ROOT_ONLY, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0) member(repo, 'api', 'agent/evidence-gatherer');
            if (i === 1) { const f = path.join(repo, '.claude', 'settings.local.json'); const d = JSON.parse(fs.readFileSync(f, 'utf8')); d.permissions = { ...d.permissions, deny: [...(d.permissions?.deny || []), ROW] }; fs.writeFileSync(f, JSON.stringify(d, null, 2)); }
            return { rows: rows(repo), held: fs.existsSync(store(repo, 'agents', 'evidence-gatherer/evidence-gatherer.md')), line: lineOf(fs.readFileSync(stampOf(repo), 'utf8'), 'member-picks') };
        },
    });
    assert.deepStrictEqual(stepAt(steps, 0).rows, [], 'no seat is denied');
    assert.strictEqual(stepAt(steps, 1).held, true, outAt(outs, 1));
    assert.strictEqual(stepAt(steps, 1).line, 'agent/evidence-gatherer');
    assert.match(outAt(outs, 1), /kept for members below: evidence-gatherer/);
    assert.deepStrictEqual(stepAt(steps, 2).rows, [], 'the row put back by hand names a shipped seat: the update takes it out');
    assert.match(outAt(outs, 2), /settings\.local\.json: agent deny rows removed .*evidence-gatherer/);
});

test('root: a root whose .claude/skills git sees holds no member-only skill and says so', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], ROOT_ONLY, {
        args: [[], ['--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0) member(repo, 'api', 'skill/csharp');
            return { csharp: fs.existsSync(claude(repo, 'skills', 'csharp')), line: lineOf(fs.readFileSync(stampOf(repo), 'utf8'), 'member-picks') };
        },
    });
    assert.match(outAt(outs, 1), /member pick skills\/csharp not held: \.claude\/skills is not ignored here/);
    assert.strictEqual(stepAt(steps, 1).csharp, false);
    assert.strictEqual(stepAt(steps, 1).line, null);
});

test('root: a run that finds the root locked keeps its member-picks line and names the lock', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], ROOT_ONLY, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0) member(repo, 'api', 'skill/csharp');
            if (i === 1) fs.writeFileSync(path.join(repo, '.alfred', 'workspace.lock'), String(process.pid));
            return { line: lineOf(fs.readFileSync(stampOf(repo), 'utf8'), 'member-picks'), csharp: fs.existsSync(store(repo, 'skills', 'csharp')) };
        },
    });
    assert.match(outAt(outs, 2), /!! workspace: the store is locked - member picks are read at the next run/);
    assert.strictEqual(stepAt(steps, 2).line, 'skill/csharp', outAt(outs, 2));
    assert.ok(stepAt(steps, 2).csharp);
});

// The keep (workspace-child-stacks, Task 5): what the root dropped that a set-aside child still uses.
const KEEP_SEL = `${ROOT_ONLY}skill csharp\n`;
const setAside = (repo: string, keptFor?: Record<string, string[]>, rel = 'api'): void => { member(repo, rel, ''); putWorkspace(repo, { children: [rel], includeAsked: [rel], ...(keptFor === undefined ? {} : { keptFor }) }); };
// The workspace record a step read: a failure where the project holds none.
const recordIn = (state: { record: Record<string, unknown> | null }): Record<string, unknown> => present(state.record, 'the workspace record');
const keepState = (repo: string) => ({ stamp: fs.readFileSync(stampOf(repo), 'utf8'), store: fs.existsSync(store(repo, 'skills', 'csharp/SKILL.md')), link: lstat(claude(repo, 'skills', 'csharp')), record: readWorkspaceValues(repo) });

test('root: a kept skill for a set-aside member stays in the store and on member-picks, never on picked-skills or the root\'s links', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], KEEP_SEL, {
        args: [['--scope', 'local'], ['--installed-only', '--drop', 'skill csharp']],
        each: (repo, i) =>
        {
            if (i === 0) { assert.ok(lstat(claude(repo, 'skills', 'csharp')), 'the root links csharp as its own pick'); setAside(repo, { api: ['skill csharp', 'plugin typescript-lsp'] }); }
            return keepState(repo);
        },
    });
    const got = stepAt(steps, 1);
    assert.ok(got.store, outAt(outs, 1));
    assert.strictEqual(got.link, null, 'the root\'s own link to a kept-only skill goes');
    assert.strictEqual(lineOf(got.stamp, 'member-picks'), 'skill/csharp');
    assert.strictEqual(lineOf(got.stamp, 'kept-only'), 'skill/csharp');
    assert.match(lineIn(got.stamp, 'library-skills'), /(^|,)csharp=/);
    assert.doesNotMatch(lineIn(got.stamp, 'picked-skills'), /(^|,)csharp(,|$)/);
    assert.match(outAt(outs, 1), /kept for members below: csharp/);
    assert.doesNotMatch(outAt(outs, 1), /TypeError/);
    assert.deepStrictEqual(recordIn(got).keptFor, { api: ['skill csharp', 'plugin typescript-lsp'] }, 'the record is unchanged');
});

test('root: a renamed kept skill is held under its new name and written back; a retired one is dropped and named', POSIX_ONLY, () =>
{
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'keep-source-'));
    try
    {
        (require('./clean-export.mts') as typeof import('./clean-export.mts')).cleanExport(path.join(import.meta.dirname, '..'), source);
        const file = path.join(source, 'meta', 'stack-manifest.json');
        const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
        manifest.renamed.skills = { ...manifest.renamed.skills, 'csharp-old': 'csharp' };
        manifest.retired.skills = [...manifest.retired.skills, 'csharp-gone'];
        fs.writeFileSync(file, JSON.stringify(manifest, null, 2));
        const { outs, steps } = seedRun(['install', 'update'], ROOT_ONLY, {
            source, args: [['--scope', 'local'], ['--installed-only']],
            each: (repo, i) =>
            {
                if (i === 0) setAside(repo, { api: ['skill csharp-old', 'skill csharp-gone'] });
                return keepState(repo);
            },
        });
        const got = stepAt(steps, 1);
        assert.ok(got.store, outAt(outs, 1));
        assert.strictEqual(lineOf(got.stamp, 'member-picks'), 'skill/csharp');
        assert.match(outAt(outs, 1), /kept line skill csharp-old read as skill csharp/);
        assert.match(outAt(outs, 1), /kept line skill csharp-gone dropped: retired/);
        assert.deepStrictEqual(recordIn(got).keptFor, { api: ['skill csharp'] }, 'the record holds the new name and no retired line');
    }
    finally { fs.rmSync(source, { recursive: true, force: true }); }
});

test('root: a kept skill of a middle root is held at the top, and the top has no link to it', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], ROOT_ONLY, {
        args: [['--scope', 'local'], ['--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                member(repo, 'mid', '');
                const mid = path.join(repo, 'mid');
                fs.mkdirSync(path.join(mid, 'tool', '.claude'), { recursive: true });
                fs.writeFileSync(path.join(mid, 'tool', '.claude', 'alfred-code.stamp'), 'own-picks: \n');
                putWorkspace(path.join(mid, 'tool'), { parent: '..' });
                putWorkspace(mid, { parent: '..', children: ['tool'], includeAsked: ['tool'], keptFor: { tool: ['skill csharp'] } });
            }
            return keepState(repo);
        },
    });
    const got = stepAt(steps, 1);
    assert.ok(got.store, outAt(outs, 1));
    assert.strictEqual(got.link, null);
    assert.strictEqual(lineOf(got.stamp, 'member-picks'), 'skill/csharp');
    assert.strictEqual(lineOf(got.stamp, 'kept-only'), 'skill/csharp');
});

test('root: a keep is held when the workspace lock is refused, and a line the child ignores is dropped on the next run', POSIX_ONLY, () =>
{
    const lock = (repo: string) => path.join(repo, '.alfred', 'workspace.lock');
    const { outs, steps } = seedRun(['install', 'update', 'update'], ROOT_ONLY, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0) { setAside(repo, { api: ['skill csharp'] }); fs.writeFileSync(lock(repo), String(process.pid)); }
            if (i === 1) { fs.rmSync(lock(repo), { force: true }); putWorkspace(path.join(repo, 'api'), { parent: '..', ignore: { skill: ['csharp'] } }); }
            return keepState(repo);
        },
    });
    assert.match(outAt(outs, 1), /!! workspace: the store is locked/);
    assert.ok(stepAt(steps, 1).store, outAt(outs, 1));
    assert.strictEqual(lineOf(stepAt(steps, 1).stamp, 'kept-only'), 'skill/csharp');
    assert.ok(!stepAt(steps, 2).store, outAt(outs, 2));
    assert.strictEqual(lineOf(stepAt(steps, 2).stamp, 'kept-only'), null);
    assert.strictEqual(recordIn(stepAt(steps, 2)).keptFor, undefined, 'the ignored line left the record');
});

test('root: a drop with no --keep call is kept for each set-aside child by the backstop and written to the record', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], KEEP_SEL, {
        args: [['--scope', 'local'], ['--installed-only', '--drop', 'skill csharp'], ['--installed-only']],
        each: (repo, i) => { if (i === 0) setAside(repo, undefined); return keepState(repo); },
    });
    const got = stepAt(steps, 1);
    assert.ok(got.store, outAt(outs, 1));
    assert.deepStrictEqual(recordIn(got).keptFor, { api: ['skill csharp'] }, outAt(outs, 1));
    assert.strictEqual(lineOf(got.stamp, 'kept-only'), 'skill/csharp');
    assert.strictEqual(got.link, null);
    assert.deepStrictEqual(stepAt(steps, 2).record, got.record, 'the next update keeps the line');
    assert.strictEqual(bare(stepAt(steps, 2).stamp), bare(got.stamp), 'and changes nothing');
    assert.ok(stepAt(steps, 2).store && stepAt(steps, 2).link === null);
});

test('root: a backstop line whose write-back the lock refused is kept again and written by the next run', POSIX_ONLY, () =>
{
    const lock = (repo: string) => path.join(repo, '.alfred', 'workspace.lock');
    const { outs, steps } = seedRun(['install', 'update', 'update'], KEEP_SEL, {
        args: [['--scope', 'local'], ['--installed-only', '--drop', 'skill csharp'], ['--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0) { setAside(repo, undefined); fs.writeFileSync(lock(repo), String(process.pid)); }
            if (i === 1) fs.rmSync(lock(repo), { force: true });
            return keepState(repo);
        },
    });
    assert.match(outAt(outs, 1), /!! workspace: the kept lines of \. were not written \(locked\)/);
    assert.ok(stepAt(steps, 1).store, outAt(outs, 1));
    assert.strictEqual(recordIn(stepAt(steps, 1)).keptFor, undefined, 'the refused write left the record without the line');
    assert.strictEqual(lineOf(stepAt(steps, 1).stamp, 'kept-only'), 'skill/csharp');
    assert.ok(stepAt(steps, 2).store, outAt(outs, 2));
    assert.strictEqual(lineOf(stepAt(steps, 2).stamp, 'kept-only'), 'skill/csharp');
    assert.deepStrictEqual(recordIn(stepAt(steps, 2)).keptFor, { api: ['skill csharp'] }, 'the next run wrote it');
});

test('root: the backstop keeps nothing for a child that ignores the dropped pick, and nothing for an included one', POSIX_ONLY, () =>
{
    const ignoring = seedRun(['install', 'update'], KEEP_SEL, {
        args: [['--scope', 'local'], ['--installed-only', '--drop', 'skill csharp']],
        each: (repo, i) => { if (i === 0) { setAside(repo, undefined); putWorkspace(path.join(repo, 'api'), { parent: '..', ignore: { skill: ['csharp'] } }); } return keepState(repo); },
    });
    assert.ok(!stepAt(ignoring.steps, 1).store, outAt(ignoring.outs, 1));
    assert.strictEqual(recordIn(stepAt(ignoring.steps, 1)).keptFor, undefined);
    const included = seedRun(['install', 'update'], KEEP_SEL, {
        args: [['--scope', 'local'], ['--installed-only', '--drop', 'skill csharp']],
        each: (repo, i) => { if (i === 0) member(repo, 'api', ''); return keepState(repo); },
    });
    assert.ok(!stepAt(included.steps, 1).store, outAt(included.outs, 1));
    assert.strictEqual(recordIn(stepAt(included.steps, 1)).keptFor, undefined);
});

test('root: an update that drops nothing keeps nothing for a set-aside child and writes no record, and a second update changes nothing', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], KEEP_SEL, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only']],
        each: (repo, i) => { if (i === 0) setAside(repo, undefined); return { ...keepState(repo), tree: tree(repo), file: fs.readFileSync(path.join(repo, '.alfred', 'workspace.json'), 'utf8') }; },
    });
    assert.strictEqual(recordIn(stepAt(steps, 1)).keptFor, undefined, outAt(outs, 1));
    assert.strictEqual(lineOf(stepAt(steps, 1).stamp, 'kept-only'), null);
    assert.ok(stepAt(steps, 1).link, 'the root still links its own pick');
    assert.strictEqual(stepAt(steps, 2).file, stepAt(steps, 1).file);
    assert.deepStrictEqual(stepAt(steps, 2).tree, stepAt(steps, 1).tree);
    assert.strictEqual(bare(stepAt(steps, 2).stamp), bare(stepAt(steps, 1).stamp));
});

test('root: a run with the workspace switched off keeps what it kept for a set-aside child', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], KEEP_SEL, {
        env: [{}, {}, { ALFRED_CODE_WORKSPACE: '0' }],
        args: [['--scope', 'local'], ['--installed-only', '--drop', 'skill csharp'], ['--installed-only']],
        each: (repo, i) => { if (i === 0) setAside(repo, undefined); return keepState(repo); },
    });
    assert.strictEqual(lineOf(stepAt(steps, 1).stamp, 'kept-only'), 'skill/csharp', outAt(outs, 1));
    assert.ok(stepAt(steps, 2).store, outAt(outs, 2));
    assert.strictEqual(lineOf(stepAt(steps, 2).stamp, 'kept-only'), 'skill/csharp');
    assert.strictEqual(lineOf(stepAt(steps, 2).stamp, 'member-picks'), 'skill/csharp');
    assert.strictEqual(stepAt(steps, 2).link, null);
});

// Workspace stage 3, Task 4: the joined child. `ws` is a plain folder (no repository, so every kind is linkable) holding
// the root, and `ws/api` a child below it in its own repository; every run is at local scope. A step: { at, act, sel, args, before(ws), after(ws) }.
const KID_SEL = 'skill javascript\nrule alfred-security\n';
// A joined child is its own repository (workspace.js joinVerdict refuses a same-repository or a plain folder).
const gitInit = (dir: string): void => { fs.mkdirSync(dir, { recursive: true }); (require('./install/runtime.mts') as typeof import('./install/runtime.mts')).execCommand('git', ['init', '-q', dir]); };
// A step of `child`: where it runs (`at`), what (`act`), its selection, env and flags, a hook before the run and what it answers after.
interface ChildStep<Answer>
{
    at?: string; act?: string; sel?: string; env?: EnvVars; args?: string[] | ((ws: string, work: string) => string[]);
    before?: (ws: string, work: string) => unknown; after?: (ws: string) => Answer;
}
interface ChildOptions { prepare?: (ws: string) => void }
type Seeded<Steps> = Omit<ReturnType<typeof seedRun<null, unknown>>, 'steps'> & { steps: Steps };
// The answers come back as a tuple: the answer type of each step, read from its `after`.
function child<Answers extends unknown[]>(steps: { [Step in keyof Answers]: ChildStep<Answers[Step]> }, options?: ChildOptions): Seeded<{ [Step in keyof Answers]: Answers[Step] | null }>;
function child(steps: ChildStep<unknown>[], { prepare = () => {} }: ChildOptions = {}): Seeded<unknown[]>
{
    return seedRun<null, unknown>(steps.map((s) => s.act || 'install'), '', {
        plugins: JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]),
        cwds: steps.map((s) => path.join('ws', ...(s.at && s.at !== '.' ? s.at.split('/') : []))),
        env: steps.map((s) => ({ ALFRED_CODE_WORKSPACE: '1', ...(s.env || {}) })),
        args: steps.map((s, i) => (repo, work) =>
        {
            const ws = path.join(work, 'ws');
            if (s.before) s.before(ws, work);
            const sel = path.join(work, `sel-${i}.txt`);
            fs.writeFileSync(sel, s.sel ?? KID_SEL);
            const act = s.act || 'install';
            return [...(act === 'install' ? ['--selection', sel, '--scope', 'local'] : act === 'update' ? ['--installed-only', '--scope', 'local'] : []), ...(typeof s.args === 'function' ? s.args(ws, work) : s.args || [])];
        }),
        prepare: (repo, work) => { gitInit(path.join(work, 'ws', 'api')); prepare(path.join(work, 'ws')); },
        each: (repo, i) => { const after = steps[i]?.after; return after ? after(path.join(path.dirname(repo), 'ws')) : null; },
    });
}
const joinTo = (rel: string) => (ws: string, work: string): void =>
{
    const env = { CLAUDE_CONFIG_DIR: path.join(work, 'acct') };
    assert.ok(workspace.writeWorkspace(path.join(ws, rel), (m) => workspace.setParent(m, '..'), { env }).ok);
    assert.ok(workspace.writeWorkspace(ws, (m) => workspace.addChild(m, rel), { env }).ok);
};
const joinApi = joinTo('api');
const linkOf = (dir: string, kind: string, name: string): string | null => { const st = lstat(claude(dir, kind, name)); return st && st.isSymbolicLink() ? fs.realpathSync.native(claude(dir, kind, name)) : null; };
const OWN_PICK = 'npm';

test('child: its --print-plan lists the skills it links, the root\'s and its own pick', POSIX_ONLY, () =>
{
    const { outs } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: joinApi },
        { at: 'api', act: 'update', args: ['--print-plan'] },
    ]);
    const plan = outAt(outs, 2).split('\n').find((l) => l.startsWith('plan skills:')) || '';
    assert.match(plan, /\bjavascript\b/, outAt(outs, 2));
    assert.match(plan, new RegExp(`\\b${OWN_PICK}\\b`), outAt(outs, 2));
});

const acct = (work: string) => ({ CLAUDE_CONFIG_DIR: path.join(work, 'acct') });
const kidState = (ws: string) => { const kid = path.join(ws, 'api'); return { js: linkOf(kid, 'skills', 'javascript'), npm: linkOf(kid, 'skills', OWN_PICK), stamp: fs.readFileSync(stampOf(kid), 'utf8'), kidStore: fs.existsSync(store(kid, 'skills')) ? fs.readdirSync(store(kid, 'skills')) : [], rootStore: fs.existsSync(store(ws, 'skills')) ? fs.realpathSync.native(store(ws, 'skills')) : null }; };
const inRoot = (got: { rootStore: string | null }, p: string | null): boolean => Boolean(p && got.rootStore) && p !== null && p.startsWith((got.rootStore ?? '') + path.sep);

test('child: a run whose parent read-back is in doubt keeps every link and its own pick', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: joinApi },
        { at: 'api', act: 'update', before: (ws, work) => fs.writeFileSync(path.join(work, 'blind.json'), '{"blind":true}'), args: (ws, work) => ['--parent-plan', path.join(work, 'blind.json')], after: kidState },
    ]);
    const got = stepAt(steps, 2);
    assert.ok(got.js && got.npm, outAt(outs, 2));
    assert.match(lineIn(got.stamp, 'own-picks'), new RegExp(`skill/${OWN_PICK}`));
    assert.match(lineIn(got.stamp, 'picked-skills'), /(^|,)javascript(,|$)/);
});

test('child: a run with the workspace switched off keeps every link it made', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: joinApi },
        { at: 'api', act: 'update', env: { ALFRED_CODE_WORKSPACE: '0' }, after: kidState },
    ]);
    const got = stepAt(steps, 2);
    assert.ok(inRoot(got, got.js) && inRoot(got, got.npm), outAt(outs, 2));
    assert.deepStrictEqual(got.kidStore, []);
});

test('child: unlisted, then its root uninstalled, it keeps its picks as items of its own store', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: joinApi },
        { at: '.', act: 'uninstall', before: (ws, work) => assert.ok(workspace.writeWorkspace(ws, (m) => workspace.removeChild(m, 'api'), { env: acct(work) }).ok) },
        { at: 'api', act: 'update', after: kidState },
    ]);
    const got = stepAt(steps, 3);
    assert.ok(got.js && got.npm && got.js.includes(`${path.sep}api${path.sep}`) && got.npm.includes(`${path.sep}api${path.sep}`), outAt(outs, 3));
    assert.ok(['javascript', OWN_PICK].every((n) => got.kidStore.includes(n)), got.kidStore.join(','));
    assert.match(lineIn(got.stamp, 'picked-skills'), new RegExp(`(^|,)${OWN_PICK}(,|$)`));
});

test('root: a run with the workspace switched off keeps its members\' picks in its store', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: joinApi },
        { at: '.', act: 'update', env: { ALFRED_CODE_WORKSPACE: '0' }, after: (ws) => ({ ...kidState(ws), root: fs.readFileSync(stampOf(ws), 'utf8') }) },
    ]);
    const got = stepAt(steps, 2);
    assert.ok(inRoot(got, got.npm), outAt(outs, 2));
    assert.strictEqual(lineOf(got.root, 'member-picks'), `skill/${OWN_PICK}`);
});

test('child: on the copy route its move to the project scope copies the root\'s items and leaves the root\'s store as it was', POSIX_ONLY, () =>
{
    // The move names git versioning: the root's `local` would hide .claude at project scope too (the agent-folder pass), and links stay.
    const mark = (ws: string) => [store(ws, 'skills', 'javascript/SKILL.md'), store(ws, 'agents', 'evidence-gatherer.md')];
    const { outs, steps } = child([
        { at: '.', env: COPY, sel: `${KID_SEL}agent evidence-gatherer\n` },
        { at: 'api', before: joinApi, env: COPY, sel: `${KID_SEL}agent evidence-gatherer\n` },
        { at: 'api', act: 'update', env: COPY, args: ['--scope', 'project', '--docs-versioning', 'git'], before: (ws) => mark(ws).forEach((f) => fs.appendFileSync(f, '\nroot-mark\n')),
            after: (ws) => ({ root: mark(ws).map((f) => fs.readFileSync(f, 'utf8').includes('root-mark')), kid: lstat(claude(path.join(ws, 'api'), 'skills', 'javascript')) }) },
    ]);
    assert.deepStrictEqual(stepAt(steps, 2).root, [true, true], outAt(outs, 2));
    const kid = present(stepAt(steps, 2).kid, 'the child skill');
    assert.ok(kid.isDirectory() && !kid.isSymbolicLink());
});

test('child: a leave that fails on the root\'s lock leaves every link pointing at the root', POSIX_ONLY, () =>
{
    const { steps } = child([
        { at: '.' },
        { at: 'api', before: joinApi, after: (ws) =>
        {
            const lock = workspace.locate(ws).lock;
            fs.mkdirSync(path.dirname(lock), { recursive: true });
            fs.writeFileSync(lock, String(process.pid));
            const left = workspace.applyRole(path.join(ws, 'api'), 'leave:standalone', { env: acct(path.dirname(ws)) });
            fs.unlinkSync(lock);
            return { left, ...kidState(ws) };
        } },
    ]);
    const got = stepAt(steps, 1);
    assert.strictEqual(got.left.ok, false);
    assert.ok(inRoot(got, got.js), got.js ?? undefined);
    assert.deepStrictEqual(got.kidStore, []);
});

test('child: its install links the root\'s skills, holds no copy of them, and its own pick goes to the root\'s store', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: joinApi, after: (ws) => ({ js: linkOf(path.join(ws, 'api'), 'skills', 'javascript'), npm: linkOf(path.join(ws, 'api'), 'skills', OWN_PICK), kidStore: fs.existsSync(store(path.join(ws, 'api'), 'skills')) && fs.readdirSync(store(path.join(ws, 'api'), 'skills')), root: fs.readFileSync(stampOf(ws), 'utf8'), kid: fs.readFileSync(stampOf(path.join(ws, 'api')), 'utf8') }) },
        { at: 'api', act: 'update' },
        { at: '.', act: 'update', after: (ws) => fs.readFileSync(stampOf(ws), 'utf8') },
    ]);
    const got = stepAt(steps, 1);
    assert.ok(got.js && got.js.endsWith(path.join('.alfred', 'stack', 'skills', 'javascript')) && !got.js.includes(`${path.sep}api${path.sep}`), outAt(outs, 1));
    assert.ok(got.npm && got.npm.endsWith(path.join('.alfred', 'stack', 'skills', OWN_PICK)) && !got.npm.includes(`${path.sep}api${path.sep}`), outAt(outs, 1));
    assert.deepStrictEqual(got.kidStore || [], [], 'the child keeps no stack copy of its own');
    assert.match(outAt(outs, 1), new RegExp(`store: skills/${OWN_PICK} added to \\.\\./?\\.alfred/stack|store: skills/${OWN_PICK} added to `));
    assert.strictEqual(lineOf(got.root, 'member-picks'), `skill/${OWN_PICK}`);
    assert.match(lineIn(got.root, 'library-skills'), new RegExp(`(^|,)${OWN_PICK}=`));
    assert.match(lineIn(got.kid, 'own-picks'), new RegExp(`skill/${OWN_PICK}`));
    assert.match(outAt(outs, 2), /workspace: from \.\. - 0 added, 0 dropped/);
    for (const key of ['library-skills', 'member-picks']) assert.strictEqual(lineOf(stepAt(steps, 3), key), lineOf(got.root, key), `the root's next run keeps the ${key} the child's add wrote`);
});

test('child: an inherited skill the child edited stays in its own store, linked from there', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.', args: [], env: {} },
        { at: 'api', before: (ws, work) => { joinApi(ws, work); }, after: (ws) => linkOf(path.join(ws, 'api'), 'skills', 'javascript') },
        { at: 'api', act: 'update', before: (ws) =>
        {
            // The child's copy from an older release, edited by hand: put back as a real folder with its stamped hash.
            const kid = path.join(ws, 'api');
            fs.unlinkSync(claude(kid, 'skills', 'javascript'));
            fs.cpSync(store(ws, 'skills', 'javascript'), claude(kid, 'skills', 'javascript'), { recursive: true });
            const file = stampOf(kid);
            const h = hashItem(claude(kid, 'skills', 'javascript'));
            fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^library-skills: ?(.*)$/m, (l, v) => `library-skills: ${[v, `javascript=${h}`].filter(Boolean).join(',')}`).replace(/^links:.*\n/m, ''));
            fs.appendFileSync(path.join(claude(kid, 'skills', 'javascript'), 'SKILL.md'), '\nedited here\n');
        }, after: (ws) => { const link = linkOf(path.join(ws, 'api'), 'skills', 'javascript'); return { link, text: link && fs.readFileSync(path.join(link, 'SKILL.md'), 'utf8'), rootText: fs.readFileSync(path.join(store(ws, 'skills', 'javascript'), 'SKILL.md'), 'utf8') }; } },
    ]);
    assert.ok(stepAt(steps, 1), outAt(outs, 1));
    assert.ok(stepAt(steps, 2).link?.includes(path.join('api', '.alfred', 'stack', 'skills', 'javascript')), outAt(outs, 2));
    assert.ok(present(stepAt(steps, 2).text, 'the edited text').includes('edited here'));
    assert.match(outAt(outs, 2), /!! skill kept: javascript - linked from above, but edited here/);
    assert.ok(!stepAt(steps, 2).rootText.includes('edited here'), 'the root\'s store keeps the stack\'s text');
});

test('child: a root locked by another run leaves the add for the next run, the pick a real item in the child\'s store', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}skill ${OWN_PICK}\n`, before: (ws, work) => { joinApi(ws, work); fs.writeFileSync(path.join(ws, '.alfred', 'workspace.lock'), String(process.pid)); },
            after: (ws) => { fs.rmSync(path.join(ws, '.alfred', 'workspace.lock'), { force: true }); return linkOf(path.join(ws, 'api'), 'skills', OWN_PICK); } },
        { at: 'api', act: 'update', after: (ws) => ({ link: linkOf(path.join(ws, 'api'), 'skills', OWN_PICK), root: lineOf(fs.readFileSync(stampOf(ws), 'utf8'), 'member-picks') }) },
    ]);
    assert.match(outAt(outs, 1), new RegExp(`!! store: \\.\\. is locked - skills/${OWN_PICK} is added at the next run`));
    assert.ok(stepAt(steps, 1) && stepAt(steps, 1).includes(path.join('api', '.alfred', 'stack', 'skills', OWN_PICK)), outAt(outs, 1));
    const moved = stepAt(steps, 2).link;
    assert.ok(moved && !moved.includes(`${path.sep}api${path.sep}`), outAt(outs, 2));
    assert.strictEqual(stepAt(steps, 2).root, `skill/${OWN_PICK}`);
});

const localOf = (dir: string): { skillOverrides?: unknown } => { try { return JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.local.json'), 'utf8')); } catch { return {}; } };
const ROOT_TWO = `${KID_SEL}skill ${OWN_PICK}\n`;

test('child: an ignored root skill is not linked and gets no row', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.', sel: ROOT_TWO },
        { at: 'api', sel: ROOT_TWO, before: joinApi, after: (ws) => linkOf(path.join(ws, 'api'), 'skills', 'javascript') },
        { at: 'api', act: 'update', before: (ws, work) =>
        {
            const env = { CLAUDE_CONFIG_DIR: path.join(work, 'acct') };
            assert.ok(workspace.writeWorkspace(path.join(ws, 'api'), (m) => workspace.addIgnore(m, 'skill', 'javascript'), { env }).ok);
        }, after: (ws) => ({ js: lstat(claude(path.join(ws, 'api'), 'skills', 'javascript')), npm: linkOf(path.join(ws, 'api'), 'skills', OWN_PICK), over: localOf(path.join(ws, 'api')).skillOverrides }) },
    ]);
    assert.ok(stepAt(steps, 1), outAt(outs, 1));
    assert.strictEqual(stepAt(steps, 2).js, null, outAt(outs, 2));
    assert.ok(stepAt(steps, 2).npm, 'the root\'s other skill stays linked');
    assert.strictEqual(stepAt(steps, 2).over, undefined);
});

test('child: a sibling\'s pick held at the root is never linked in another child, and gets no row there', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: ROOT_TWO, before: joinApi, after: (ws) => linkOf(path.join(ws, 'api'), 'skills', OWN_PICK) },
        { at: 'web', before: joinTo('web'), after: (ws) => ({ link: lstat(claude(path.join(ws, 'web'), 'skills', OWN_PICK)), js: linkOf(path.join(ws, 'web'), 'skills', 'javascript'), over: localOf(path.join(ws, 'web')).skillOverrides }) },
    ], { prepare: (ws) => gitInit(path.join(ws, 'web')) });
    assert.ok(stepAt(steps, 1), outAt(outs, 1));
    assert.strictEqual(stepAt(steps, 2).link, null, outAt(outs, 2));
    assert.ok(stepAt(steps, 2).js, outAt(outs, 2));
    assert.strictEqual(stepAt(steps, 2).over, undefined);
});

test('child: a skill the root adds later is linked by the root\'s run alone, never in a child that ignores it or one not yet moved', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', before: joinApi },
        { at: 'web', before: (ws, work) => { joinTo('web')(ws, work); assert.ok(workspace.writeWorkspace(path.join(ws, 'web'), (m) => workspace.addIgnore(m, 'skill', OWN_PICK), { env: { CLAUDE_CONFIG_DIR: path.join(work, 'acct') } }).ok); } },
        { at: 'old', before: joinTo('old'), after: (ws) => { const f = stampOf(path.join(ws, 'old')); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^links:.*\n/m, '')); } },
        { at: '.', act: 'update', args: ['--add', `skill ${OWN_PICK}`], after: (ws) => ({
            api: linkOf(path.join(ws, 'api'), 'skills', OWN_PICK), web: lstat(claude(path.join(ws, 'web'), 'skills', OWN_PICK)), old: lstat(claude(path.join(ws, 'old'), 'skills', OWN_PICK)),
            apiLine: lineOf(fs.readFileSync(stampOf(path.join(ws, 'api')), 'utf8'), 'links'), oldLine: lineOf(fs.readFileSync(stampOf(path.join(ws, 'old')), 'utf8'), 'links'),
        }) },
    ], { prepare: (ws) => { gitInit(path.join(ws, 'web')); gitInit(path.join(ws, 'old')); } });
    const got = stepAt(steps, 4);
    assert.ok(got.api && !got.api.includes(`${path.sep}api${path.sep}`), outAt(outs, 4));
    assert.match(present(got.apiLine, 'the api links line'), new RegExp(`skills/${OWN_PICK}=symlink`));
    assert.strictEqual(got.web, null, outAt(outs, 4));
    assert.strictEqual(got.old, null);
    assert.strictEqual(got.oldLine, null, 'no links line is written into a child not yet moved');
    assert.doesNotMatch(outAt(outs, 4), /\bold\b.*link/);
});

const ownStore = (dir: string, kind: string): string[] => { try { return fs.readdirSync(store(dir, kind)).sort(); } catch { return []; } };
const planSkills = (out: string) => (out.split('\n').find((l) => l.startsWith('plan skills:')) || '');

test('child: released by its root\'s uninstall or leaving, it holds each item it linked as its own, linked there', POSIX_ONLY, () =>
{
    const inOwn = (dir: string, name: string) => { const l = linkOf(dir, 'skills', name); return l !== null && fs.existsSync(store(dir, 'skills')) && l.startsWith(fs.realpathSync.native(store(dir, 'skills'))) && fs.existsSync(path.join(l, 'SKILL.md')); };
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', before: joinApi },
        { at: 'web', before: joinTo('web') },
        { at: 'web', act: 'update', args: ['--print-plan'], before: (ws, work) => assert.ok(workspace.applyRole(path.join(ws, 'web'), 'leave:standalone', { env: { CLAUDE_CONFIG_DIR: path.join(work, 'acct') } }).ok),
            after: (ws) => ({ js: inOwn(path.join(ws, 'web'), 'javascript'), own: ownStore(path.join(ws, 'web'), 'skills') }) },
        { at: '.', act: 'uninstall', after: (ws) => ({ js: inOwn(path.join(ws, 'api'), 'javascript'), root: fs.existsSync(store(ws, 'skills', 'javascript')) }) },
        { at: 'api', act: 'update', args: ['--print-plan'] },
    ], { prepare: (ws) => gitInit(path.join(ws, 'web')) });
    assert.ok(stepAt(steps, 3).js, outAt(outs, 3));
    assert.ok(stepAt(steps, 3).own.includes('javascript'));
    assert.match(planSkills(outAt(outs, 3)), /\bjavascript\b/);
    assert.ok(stepAt(steps, 4).js, outAt(outs, 4));
    assert.strictEqual(stepAt(steps, 4).root, false, 'the root\'s store item went with its uninstall');
    assert.match(planSkills(outAt(outs, 5)), /\bjavascript\b/, outAt(outs, 5));
});

test('child: its own uninstall leaves no stack skill in its .claude or its store, and the root\'s store as it was', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: ROOT_TWO, before: joinApi },
        { at: 'api', act: 'uninstall', after: (ws) => ({ claude: (() => { try { return fs.readdirSync(claude(path.join(ws, 'api'), 'skills')); } catch { return []; } })(), own: ownStore(path.join(ws, 'api'), 'skills'), root: ownStore(ws, 'skills') }) },
    ]);
    assert.deepStrictEqual(stepAt(steps, 2).claude, [], outAt(outs, 2));
    assert.deepStrictEqual(stepAt(steps, 2).own, []);
    assert.ok(stepAt(steps, 2).root.includes('javascript') && stepAt(steps, 2).root.includes(OWN_PICK), 'the root still holds its items and the member\'s pick until its own next run');
});

test('child: an add the root\'s own stamp write overwrote is recorded again at the root\'s next run, its file kept', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: ROOT_TWO, before: joinApi, after: (ws) =>
        {
            // The root's run read its members before the add and wrote its stamp after it: neither line names the add.
            const f = stampOf(ws);
            fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^member-picks:.*\n/m, '').replace(new RegExp(`(^library-skills:.*?),?${OWN_PICK}=[0-9a-f]{64}`, 'm'), '$1'));
        } },
        { at: '.', act: 'update', after: (ws) => ({ text: fs.readFileSync(stampOf(ws), 'utf8'), item: fs.existsSync(store(ws, 'skills', `${OWN_PICK}/SKILL.md`)) }) },
    ]);
    assert.ok(stepAt(steps, 2).item, outAt(outs, 2));
    assert.strictEqual(lineOf(stepAt(steps, 2).text, 'member-picks'), `skill/${OWN_PICK}`);
    assert.match(lineIn(stepAt(steps, 2).text, 'library-skills'), new RegExp(`(^|,)${OWN_PICK}=`));
});

test('addToStore: two adds of one item at once leave it once in the store and once on member-picks', POSIX_ONLY, async () =>
{
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'add-two-')));
    try
    {
        fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
        fs.writeFileSync(stampOf(root), 'picked-skills: \nlibrary-skills: \n');
        const script = path.join(root, 'add.js');
        fs.writeFileSync(script, `const ws = require(${JSON.stringify(createRequire(import.meta.url).resolve('./install/workspace.mts'))});
const fs = require('node:fs'); const path = require('node:path');
const copy = (dir) => { fs.mkdirSync(path.join(dir, 'npm')); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); fs.writeFileSync(path.join(dir, 'npm', 'SKILL.md'), process.argv[3]); };
process.stdout.write(ws.addToStore({ root: process.argv[2], kind: 'skills', name: 'npm', copy }));\n`);
        const run = (tag: string) => new Promise<string>((done) =>
        {
            const p = spawn(process.execPath, [script, root, tag]);
            let out = '';
            p.stdout.on('data', (d) => { out += d; });
            p.on('close', () => done(out));
        });
        assert.deepStrictEqual((await Promise.all([run('a'), run('b')])).sort(), ['added', 'present']);
        assert.deepStrictEqual(fs.readdirSync(store(root, 'skills')), ['npm']);
        assert.strictEqual(lineOf(fs.readFileSync(stampOf(root), 'utf8'), 'member-picks'), 'skill/npm');
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('child: on the copy route it links the root\'s agent files and skills, and its own agent pick goes to the root\'s store', POSIX_ONLY, () =>
{
    const SEL = `${KID_SEL}agent evidence-gatherer\n`;
    const { outs, steps } = child([
        { at: '.', sel: SEL, env: COPY },
        { at: 'api', sel: `${SEL}agent wpf-verifier\n`, env: COPY, before: joinApi, after: (ws) =>
        {
            const kid = path.join(ws, 'api');
            const real = (kind: string, name: string) => { const st = lstat(claude(kid, kind, name)); return st && st.isSymbolicLink() ? fs.realpathSync.native(claude(kid, kind, name)) : null; };
            return { eg: real('agents', 'evidence-gatherer'), wpf: real('agents', 'wpf-verifier'), js: real('skills', 'javascript'), kidStore: ownStore(kid, 'agents'), root: fs.readFileSync(stampOf(ws), 'utf8') };
        } },
        { at: 'api', act: 'update', env: COPY },
    ]);
    const got = stepAt(steps, 1);
    const inRoot = (p: string | null) => p !== null &&  !p.includes(`${path.sep}api${path.sep}`) && p.includes(path.join('.alfred', 'stack'));
    assert.ok(inRoot(got.eg) && inRoot(got.wpf) && inRoot(got.js), outAt(outs, 1));
    assert.deepStrictEqual(got.kidStore, []);
    assert.match(lineIn(got.root, 'member-picks'), /^agent\/wpf-verifier,skill\/csharp(,|$)/, 'the seat and the skills it requires');
    assert.match(lineIn(got.root, 'managed-files'), /(^|,)agents\/wpf-verifier\.md=/);
    assert.match(outAt(outs, 2), /workspace: from \.\. - 0 added, 0 dropped/);
});

// Workspace stage 4c: the library rules live in .alfred/stack/rules, where the rule loader sends them from.
const ALWAYS_RULES = ['alfred-interaction', 'alfred-preferences', 'alfred-docs-root', 'alfred-security', 'alfred-quality-gates', 'alfred-navigation', 'markdown-docs'];
const RULE_SEL = `${SELECTION}${ALWAYS_RULES.map((r) => `rule ${r}\n`).join('')}`;
const sourceRule = (name: string) => fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'rules', `${name}.md`), 'utf8');
const ruleNames = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)) : []);
const ruleTree = (repo: string) => Object.fromEntries([...ruleNames(store(repo, 'rules')).map((n) => [`st/${n}`, hashItem(store(repo, 'rules', `${n}.md`))]),
    ...ruleNames(claude(repo, 'rules')).map((n) => [`cl/${n}`, hashItem(claude(repo, 'rules', `${n}.md`))])]);
// The old shape: every stamped rule back in .claude/rules, as an install before this stage left it.
const unmove = (repo: string): void => { fs.mkdirSync(claude(repo, 'rules'), { recursive: true }); for (const n of ruleNames(store(repo, 'rules'))) fs.renameSync(store(repo, 'rules', `${n}.md`), claude(repo, 'rules', `${n}.md`)); };

test('rules: a fresh install writes every library rule to .alfred/stack/rules and a marked copy to .claude/rules; a second run changes nothing', () =>
{
    const { result, steps } = seedRun(['install', 'update', 'update'], RULE_SEL, {
        each: (repo) => ({ tree: ruleTree(repo), stamp: bare(fs.readFileSync(stampOf(repo), 'utf8')) }),
        inspect: (repo) => ({ inStore: ruleNames(store(repo, 'rules')), native: ruleNames(claude(repo, 'rules')), lib: libraryOf(repo),
            root: fs.readFileSync(store(repo, 'rules', 'alfred-docs-root.md'), 'utf8'), rootHash: hashItem(store(repo, 'rules', 'alfred-docs-root.md')),
            always: lineOf(fs.readFileSync(stampOf(repo), 'utf8'), 'installed-always-rules'),
            marked: Object.fromEntries(ruleNames(store(repo, 'rules')).map((n) => [n, fs.readFileSync(claude(repo, 'rules', `${n}.md`), 'utf8')])),
            stored: Object.fromEntries(ruleNames(store(repo, 'rules')).map((n) => [n, fs.readFileSync(store(repo, 'rules', `${n}.md`), 'utf8')])) }),
    });
    for (const n of ALWAYS_RULES) assert.ok(result.inStore.includes(n), `${n} in the store: ${result.inStore}`);
    assert.deepStrictEqual(Object.keys(result.lib.rules).filter((n) => !result.native.includes(n)), [], 'every library rule is a native file too');
    for (const n of Object.keys(result.lib.rules)) assert.strictEqual(result.marked[n], nativeRules.withMarker(present(result.stored[n], `the stored ${n}`)), `${n}: the store text under the marker`);
    assert.match(result.root, /This install's root: `[^`_]+`/);
    assert.strictEqual(result.lib.rules['alfred-docs-root'], result.rootHash, 'the stamp records the stamped docs-root rule');
    for (const n of ALWAYS_RULES.slice(0, 6)) assert.ok(present(result.always, 'the installed-always-rules line').split(',').includes(n), `installed-always-rules lists ${n}: ${result.always}`);
    assert.deepStrictEqual(stepAt(steps, 2), stepAt(steps, 1), 'a second update changes no rule file and no stamp line');
});

test('rules: an update moves the stamped rules, re-copies an edited one as today, and leaves a generated and the user\'s own rule', () =>
{
    const mine = 'my own rule\n';
    const { outs, result } = seedRun(['install', 'update'], RULE_SEL, {
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            unmove(repo);
            fs.appendFileSync(claude(repo, 'rules', 'alfred-security.md'), '\nmy edit\n');
            for (const n of ['mine', 'alfred-awareness']) fs.writeFileSync(claude(repo, 'rules', `${n}.md`), mine);
            return null;
        },
        inspect: (repo) => ({ inStore: ruleNames(store(repo, 'rules')), native: ruleNames(claude(repo, 'rules')),
            interaction: fs.readFileSync(store(repo, 'rules', 'alfred-interaction.md'), 'utf8'),
            kept: ['mine', 'alfred-awareness'].map((n) => fs.readFileSync(claude(repo, 'rules', `${n}.md`), 'utf8')) }),
    });
    assert.match(outAt(outs, 1), /rule moved to the store: alfred-interaction$/m);
    assert.match(outAt(outs, 1), /overwriting a hand-edited copy: rule alfred-security$/m, 'the edited copy is refreshed as an update does today');
    assert.strictEqual(result.interaction, sourceRule('alfred-interaction'));
    for (const n of ALWAYS_RULES) assert.ok(result.inStore.includes(n), n);
    assert.deepStrictEqual(result.native.sort(), ['alfred-awareness', 'alfred-rules', 'mine', ...ALWAYS_RULES].sort(), 'the canary and the picked rules are native too');
    assert.deepStrictEqual(result.kept, [mine, mine]);
});

test('rules: a failed move leaves every rule native this run, the docs-root rule stamped at the hash the stamp records', () =>
{
    const { outs, result } = seedRun(['install', 'update'], RULE_SEL, {
        each: (repo, i) => { if (i === 0) { unmove(repo); fs.rmdirSync(store(repo, 'rules')); fs.writeFileSync(store(repo, 'rules'), 'a file'); } return null; },
        inspect: (repo) => ({ native: ruleNames(claude(repo, 'rules')), lib: libraryOf(repo),
            root: fs.readFileSync(claude(repo, 'rules', 'alfred-docs-root.md'), 'utf8'), rootHash: hashItem(claude(repo, 'rules', 'alfred-docs-root.md')) }),
    });
    assert.match(outAt(outs, 1), / {2}!! rules stay in \.claude this run/);
    for (const n of ALWAYS_RULES) assert.ok(result.native.includes(n), n);
    assert.match(result.root, /This install's root: `[^`_]+`/);
    assert.strictEqual(result.lib.rules['alfred-docs-root'], result.rootHash);
});

test('rules: a fresh install whose store rules path is a file writes the rules to .claude/rules and says so', () =>
{
    const { out, result } = seedRun('install', RULE_SEL, {
        prepare: (repo) => { fs.mkdirSync(path.join(repo, '.alfred', 'stack'), { recursive: true }); fs.writeFileSync(store(repo, 'rules'), 'a file'); },
        inspect: (repo) => ({ native: ruleNames(claude(repo, 'rules')), root: fs.readFileSync(claude(repo, 'rules', 'alfred-docs-root.md'), 'utf8') }),
    });
    assert.match(out, / {2}!! rules stay in \.claude this run/);
    for (const n of ALWAYS_RULES) assert.ok(result.native.includes(n), n);
    assert.match(result.root, /This install's root: `[^`_]+`/);
});

test('rules: a rule held in both folders - the .claude copy at its stamped hash goes, an edited one stays and is named', () =>
{
    const { outs, result } = seedRun(['install', 'update'], RULE_SEL, {
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            fs.mkdirSync(claude(repo, 'rules'), { recursive: true });
            for (const n of ['alfred-interaction', 'alfred-security']) fs.copyFileSync(store(repo, 'rules', `${n}.md`), claude(repo, 'rules', `${n}.md`));
            fs.appendFileSync(claude(repo, 'rules', 'alfred-security.md'), '\nmy edit\n');
            return null;
        },
        inspect: (repo) => ({ native: ruleNames(claude(repo, 'rules')), store: fs.readFileSync(store(repo, 'rules', 'alfred-interaction.md'), 'utf8'),
            edited: fs.readFileSync(claude(repo, 'rules', 'alfred-security.md'), 'utf8'),
            interaction: fs.readFileSync(claude(repo, 'rules', 'alfred-interaction.md'), 'utf8') }),
    });
    assert.strictEqual(result.interaction, nativeRules.withMarker(sourceRule('alfred-interaction')), 'the unedited copy went and the marked native one took its place');
    assert.match(outAt(outs, 1), /rule kept, yours: \.claude\/rules\/alfred-security\.md/, 'the edited one is named as the user\'s');
    assert.deepStrictEqual(result.native.sort(), ['alfred-rules', ...ALWAYS_RULES].sort());
    assert.strictEqual(result.store, sourceRule('alfred-interaction'));
    assert.match(result.edited, /my edit/);
    assert.strictEqual(outAt(outs, 1).split('\n').filter((l) => /!! rule.*alfred-security/.test(l)).length, 1, 'the edited copy is named once');
    assert.doesNotMatch(outAt(outs, 1), /held in \.claude\/rules too/);
});

test('rules: a user\'s unmarked, edited rule file is named once as kept, yours on every update - never also as held twice', () =>
{
    const mine = 'my own security rule\n';
    const { outs, result } = seedRun(['install', 'update', 'update', 'update'], RULE_SEL, {
        each: (repo, i) => { if (i === 0) fs.writeFileSync(claude(repo, 'rules', 'alfred-security.md'), mine); return null; },
        inspect: (repo) => ({ kept: fs.readFileSync(claude(repo, 'rules', 'alfred-security.md'), 'utf8') }),
    });
    assert.strictEqual(result.kept, mine, 'the user\'s text is never replaced');
    for (const out of outs.slice(1))
    {
        assert.strictEqual(out.split('\n').filter((l) => /alfred-security/.test(l) && /!! rule/.test(l)).length, 1, `one line names it: ${out.split('\n').filter((l) => /alfred-security/.test(l)).join(' | ')}`);
        assert.match(out, /!! rule kept, yours: \.claude\/rules\/alfred-security\.md - it has no alfred-code marker/);
        assert.doesNotMatch(out, /held in \.claude\/rules too/);
    }
});

test('rules: an uninstall takes the store rules at their hash, keeps an edited one, and takes the old shape too', () =>
{
    for (const old of [false, true])
    {
        const { result } = seedRun(['install', 'uninstall'], RULE_SEL, {
            each: (repo, i) =>
            {
                if (i !== 0) return null;
                if (old) unmove(repo);
                fs.appendFileSync(old ? claude(repo, 'rules', 'alfred-security.md') : store(repo, 'rules', 'alfred-security.md'), '\nmy edit\n');
                return null;
            },
            inspect: (repo) => ({ inStore: ruleNames(store(repo, 'rules')), native: ruleNames(claude(repo, 'rules')) }),
        });
        assert.deepStrictEqual(old ? result.native : result.inStore, ['alfred-security'], `old shape ${old}`);
        assert.deepStrictEqual(old ? result.inStore : result.native, [], `old shape ${old}`);
    }
});

test('rules: the read-back lists the rules found in the store', () =>
{
    const { outs } = seedRun(['install', 'update'], RULE_SEL, { args: [[], ['--installed-only', '--print-plan']] });
    const plan = (/^plan rules: (.*)$/m.exec(outAt(outs, 1)) || [])[1] || '';
    for (const n of ALWAYS_RULES) assert.ok(plan.split(' ').includes(n), `${n} read back: ${plan}`);
});

test('copy: ruleAt names the store file when it exists, else the .claude/rules one', () =>
{
    const { ruleAt } = require('./install/copy.mts') as typeof import('./install/copy.mts');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rule-at-'));
    try
    {
        assert.strictEqual(ruleAt(root, 'a'), path.join(root, '.claude', 'rules', 'a.md'));
        fs.mkdirSync(store(root, 'rules'), { recursive: true });
        fs.writeFileSync(store(root, 'rules', 'a.md'), 'a');
        assert.strictEqual(ruleAt(root, 'a.md'), store(root, 'rules', 'a.md'));
        assert.strictEqual(ruleAt(root, 'b'), path.join(root, '.claude', 'rules', 'b.md'));
    }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// Workspace stage 4c: a joined child holds no copy of a rule its parent holds; its own rule pick goes to the root's store.
const RULE_PICK = 'csharp-conventions';
const kidRules = (ws: string) =>
{
    const holders: [string, string][] = [['kid', path.join(ws, 'api')], ['root', ws]];
    return { kidStore: ruleNames(store(path.join(ws, 'api'), 'rules')).sort(), kidNative: ruleNames(claude(path.join(ws, 'api'), 'rules')).sort(),
        rootStore: ruleNames(store(ws, 'rules')).sort(), rootNative: ruleNames(claude(ws, 'rules')).sort(),
        texts: Object.fromEntries(holders.map(([who, dir]) => [who, Object.fromEntries(ruleNames(claude(dir, 'rules')).map((n) => [n, fs.readFileSync(claude(dir, 'rules', `${n}.md`), 'utf8')]))])),
        stored: Object.fromEntries(ruleNames(store(ws, 'rules')).map((n) => [n, fs.readFileSync(store(ws, 'rules', `${n}.md`), 'utf8')])),
        root: fs.readFileSync(stampOf(ws), 'utf8'), rootCanary: fs.existsSync(claude(ws, 'rules', 'alfred-rules.md')) };
};
const trackRules = (ws: string): void =>
{
    gitInit(ws);
    fs.writeFileSync(path.join(ws, '.gitignore'), '.claude/*\n!.claude/rules/\n.alfred/\napi/\n');
    fs.mkdirSync(claude(ws, 'rules'), { recursive: true });
    fs.writeFileSync(claude(ws, 'rules', 'team.md'), '# the team rule\n');
    (require('./install/runtime.mts') as typeof import('./install/runtime.mts')).execCommand('git', ['-C', ws, 'add', '-f', '.gitignore', '.claude/rules/team.md']);
    assert.strictEqual((require('./install/links.mts') as typeof import('./install/links.mts')).gitState(claude(ws, 'rules')), 'visible', 'the fixture puts .claude/rules in git\'s view');
};

test('child: a joined child copies no rule its parent holds', POSIX_ONLY, () =>
{
    const { outs, steps } = child([{ at: '.' }, { at: 'api', before: joinApi, after: kidRules }]);
    const got = stepAt(steps, 1);
    assert.ok(got.rootStore.includes('alfred-security') && got.rootStore.includes('alfred-docs-root'), outAt(outs, 0));
    assert.deepStrictEqual(got.kidStore, [], outAt(outs, 1));
    assert.deepStrictEqual(got.kidNative.filter((n) => got.rootStore.includes(n)), [], outAt(outs, 1));
    assert.ok(!got.kidNative.includes('alfred-rules'), 'canary: not written below a stamped root - the root\'s reaches it');
    assert.ok(got.rootCanary, 'the root keeps its canary');
});

test('child: an update writes the root\'s picked rules to .claude/rules with the marker and the child only its own', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}rule ${RULE_PICK}\n`, before: joinApi, after: kidRules },
        { at: '.', act: 'update', after: kidRules },
        { at: 'api', act: 'update', after: kidRules },
    ]);
    const got = stepAt(steps, 3);
    for (const n of ALWAYS_RULES) assert.ok(got.rootNative.includes(n), `${n} native at the root: ${outAt(outs, 2)}`);
    assert.ok(!got.rootNative.includes(RULE_PICK), 'the member\'s pick is not the root\'s');
    assert.deepStrictEqual(got.kidNative, [RULE_PICK], outAt(outs, 3));
    assert.strictEqual(got.texts['kid']?.[RULE_PICK], nativeRules.withMarker(present(got.stored[RULE_PICK], `the stored ${RULE_PICK}`)), 'the child\'s file is the root store\'s text under the marker');
    for (const n of ALWAYS_RULES) assert.strictEqual(got.texts['root']?.[n], nativeRules.withMarker(present(got.stored[n], `the stored ${n}`)), n);
    assert.ok(!/native rules:/.test(outAt(outs, 3)), `the child\'s re-run changes nothing: ${outAt(outs, 3)}`);
});

test('child: a rule its root still holds natively (no store copy) stays the child\'s own', POSIX_ONLY, () =>
{
    // 4c review I2: a child in its own repository is never sent the root's .claude/rules, only a member's store.
    const { outs, steps } = child([{ at: '.' }, { at: 'api', before: (ws, work) =>
    {
        fs.mkdirSync(claude(ws, 'rules'), { recursive: true });
        fs.renameSync(store(ws, 'rules', 'alfred-security.md'), claude(ws, 'rules', 'alfred-security.md'));
        joinApi(ws, work);
    }, after: (ws) =>
    {
        const env = { ALFRED_CODE_WORKSPACE: '1', CLAUDE_CONFIG_DIR: path.join(path.dirname(ws), 'acct') };
        const r = (require('../stack/hooks/rules-session-command.mts') as RulesSessionApi).rulesFor(path.join(ws, 'api'), env);
        return { ...kidRules(ws), sent: [...r.always, ...r.scoped].map((x) => x.name) };
    } }]);
    const got = stepAt(steps, 1);
    assert.ok(got.sent.includes('alfred-security'), `the child's loader sends the rule: ${outAt(outs, 1)}`);
    assert.strictEqual(got.sent.filter((n) => n === 'alfred-interaction').length + got.rootNative.filter((n) => n === 'alfred-interaction').length, 1,
        `the root's rule reaches the child once - natively from the root, never sent too: ${outAt(outs, 1)}`);
});

for (const tracked of [false, true])
{
    test(`child: a library rule only the child picked goes into the ROOT's store${tracked ? ', the root\'s .claude/rules tracked by git' : ''}`, POSIX_ONLY, () =>
    {
        const { outs, steps } = child([
            { at: '.' },
            { at: 'api', sel: `${KID_SEL}rule ${RULE_PICK}\n`, before: (ws, work) => { if (tracked) trackRules(ws); joinApi(ws, work); }, after: kidRules },
            { at: '.', act: 'update', after: kidRules },
        ]);
        const got = stepAt(steps, 1);
        assert.ok(got.rootStore.includes(RULE_PICK), outAt(outs, 1));
        assert.ok(!got.kidStore.includes(RULE_PICK), outAt(outs, 1));
        assert.deepStrictEqual(got.kidNative, [RULE_PICK], 'the child holds its own pick as a marked native file, and none of the root\'s');
        assert.ok(nativeRules.hasMarker(present(got.texts['kid']?.[RULE_PICK], 'the child rule text')));
        assert.ok(!got.rootNative.includes(RULE_PICK), 'a rule only a member picked is not native at the root');
        assert.match(lineIn(got.root, 'member-picks'), new RegExp(`(^|,)rule/${RULE_PICK}(,|$)`));
        assert.match(lineIn(got.root, 'library-rules'), new RegExp(`(^|,)${RULE_PICK}=`));
        assert.ok(stepAt(steps, 2).rootStore.includes(RULE_PICK), `the root's next run keeps the member's rule: ${outAt(outs, 2)}`);
        assert.strictEqual(lineOf(stepAt(steps, 2).root, 'member-picks'), lineOf(got.root, 'member-picks'));
    });
}

test('root: a user\'s edited, unmarked file named like a rule only a member picked is kept and named once as held twice', POSIX_ONLY, () =>
{
    const mine = 'the root\'s own csharp rule\n';
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}rule ${RULE_PICK}\n`, before: joinApi, after: kidRules },
        { at: '.', act: 'update', before: (ws) => fs.writeFileSync(claude(ws, 'rules', `${RULE_PICK}.md`), mine), after: kidRules },
        { at: '.', act: 'update', after: kidRules },
    ]);
    for (const i of [2, 3] as const)
    {
        assert.strictEqual(stepAt(steps, i).texts['root']?.[RULE_PICK], mine, `the file is never touched (run ${i})`);
        assert.ok(stepAt(steps, i).rootStore.includes(RULE_PICK), 'the member\'s pick stays in the root\'s store');
        assert.strictEqual(outAt(outs, i).split('\n').filter((l) => new RegExp(`!! rule.*${RULE_PICK}`).test(l)).length, 1, `one line names it (run ${i}): ${outAt(outs, i).split('\n').filter((l) => l.includes(RULE_PICK)).join(' | ')}`);
        assert.match(outAt(outs, i), new RegExp(`rule ${RULE_PICK} is held in \\.claude/rules too: yours is kept and loads first`));
    }
});

test('child: a locked root leaves the child\'s own rule pick in the child\'s store this run', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', sel: `${KID_SEL}rule ${RULE_PICK}\n`, before: (ws, work) => { joinApi(ws, work); fs.writeFileSync(path.join(ws, '.alfred', 'workspace.lock'), String(process.pid)); },
            after: (ws) => { fs.rmSync(path.join(ws, '.alfred', 'workspace.lock'), { force: true }); return kidRules(ws); } },
    ]);
    assert.match(outAt(outs, 1), new RegExp(`!! store: \\.\\. is locked - rules/${RULE_PICK} is added at the next run`));
    assert.ok(stepAt(steps, 1).kidStore.includes(RULE_PICK), outAt(outs, 1));
    assert.ok(!stepAt(steps, 1).rootStore.includes(RULE_PICK));
});

test('child: an inherited rule copy at its stamped hash is dropped at the update; an edited one moves into the child\'s own store', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', before: joinApi },
        { at: 'api', act: 'update', before: (ws) =>
        {
            // The child laid in the old shape: two inherited copies in .claude/rules, recorded, one edited since.
            const kid = path.join(ws, 'api');
            fs.mkdirSync(claude(kid, 'rules'), { recursive: true });
            const add = ['alfred-security', 'alfred-interaction'].map((n) => { fs.copyFileSync(store(ws, 'rules', `${n}.md`), claude(kid, 'rules', `${n}.md`)); return `${n}=${hashItem(claude(kid, 'rules', `${n}.md`))}`; });
            const text = fs.readFileSync(stampOf(kid), 'utf8');
            fs.writeFileSync(stampOf(kid), /^library-rules:/m.test(text) ? text.replace(/^library-rules: ?(.*)$/m, (l, v) => `library-rules: ${[v, ...add].filter(Boolean).join(',')}`) : `${text}library-rules: ${add.join(',')}\n`);
            fs.appendFileSync(claude(kid, 'rules', 'alfred-interaction.md'), '\nedited here\n');
        }, after: (ws) => ({ ...kidRules(ws), text: fs.readFileSync(store(path.join(ws, 'api'), 'rules', 'alfred-interaction.md'), 'utf8'), rootText: fs.readFileSync(store(ws, 'rules', 'alfred-interaction.md'), 'utf8') }) },
    ]);
    const got = stepAt(steps, 2);
    assert.deepStrictEqual(got.kidStore, ['alfred-interaction'], outAt(outs, 2));
    assert.ok(!got.kidNative.includes('alfred-security') && !got.kidNative.includes('alfred-interaction'), outAt(outs, 2));
    assert.ok(got.text.includes('edited here') && !got.rootText.includes('edited here'));
    assert.match(outAt(outs, 2), /kept: alfred-interaction\.md - .*edited here since/, outAt(outs, 2));
});

test('child: the two rendered rules stay the child\'s own when its docs root differs from the root\'s', POSIX_ONLY, () =>
{
    const { outs, steps } = child([
        { at: '.' },
        { at: 'api', before: (ws, work) =>
        {
            joinApi(ws, work);
            const f = store(ws, 'rules', 'alfred-docs-root.md');
            fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/This install's root: `[^`]*`/, 'This install\'s root: `elsewhere/docs`'));
        }, after: (ws) => ({ ...kidRules(ws), text: fs.readFileSync(store(path.join(ws, 'api'), 'rules', 'alfred-docs-root.md'), 'utf8') }) },
    ]);
    assert.deepStrictEqual(stepAt(steps, 1).kidStore, ['alfred-docs-root', 'alfred-preferences'], outAt(outs, 1));
    assert.ok(!stepAt(steps, 1).text.includes('elsewhere/docs') && /This install's root: `[^`_]+`/.test(stepAt(steps, 1).text), stepAt(steps, 1).text);
});

test('canary: written beside a fresh install as a files row of the ledger, never a rules entry, and the move does not take it', () =>
{
    const { steps } = seedRun(['install', 'update'], RULE_SEL, {
        each: (repo) => ({ text: fs.readFileSync(claude(repo, 'rules', 'alfred-rules.md'), 'utf8'), hash: hashItem(claude(repo, 'rules', 'alfred-rules.md')),
            row: ledgerFiles(repo)['rules/alfred-rules.md'], lib: Object.keys(libraryOf(repo).rules), inStore: ruleNames(store(repo, 'rules')) }),
    });
    for (const got of steps)
    {
        assert.strictEqual(got.text, fs.readFileSync(path.join(import.meta.dirname, '..', 'stack', 'alfred-rules.canary.md'), 'utf8'));
        assert.strictEqual(got.row, got.hash, 'its ledger row holds its hash');
        assert.ok(!got.lib.includes('alfred-rules') && !got.inStore.includes('alfred-rules'), 'never a library rule, never moved');
    }
});

test('canary: not written on a run whose rules stayed in .claude, and an untouched one from an earlier run is removed', () =>
{
    const { result } = seedRun(['install', 'update'], RULE_SEL, {
        each: (repo, i) => { if (i === 0) { unmove(repo); fs.rmdirSync(store(repo, 'rules')); fs.writeFileSync(store(repo, 'rules'), 'a file'); } return null; },
        inspect: (repo) => ({ canary: fs.existsSync(claude(repo, 'rules', 'alfred-rules.md')), row: ledgerFiles(repo)['rules/alfred-rules.md'] }),
    });
    assert.deepStrictEqual(result, { canary: false, row: undefined });
});


// --- Seats leave the core: every picked seat is a store folder and a link, and no Agent deny row is written. ---
const SEAT_PICKS = 'skill markdown-style\nagent evidence-gatherer\nagent security-auditor\n';
const CORE_LISTING = JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.17.0', scope: 'local', enabled: true }]);
const readText = (p: string): string | null => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const jsonOf = (repo: string, name: string): SettingsFile | null => { try { return JSON.parse(fs.readFileSync(path.join(repo, '.claude', name), 'utf8')); } catch { return null; } };
const denyOf = (repo: string, name: string): string[] => (((jsonOf(repo, name) || {}).permissions || {}).deny || []);
const agentDenies = (repo: string): string[] => ['settings.json', 'settings.local.json'].flatMap((name) => denyOf(repo, name).filter((d) => d.startsWith('Agent(')));
const stampText = (repo: string) => fs.readFileSync(stampOf(repo), 'utf8').replace(/^(#.*|action: .*|installed: .*|installed-ms: .*|sha: .*)$/gm, '');
const stampLine = (repo: string, key: string) => ((new RegExp(`^${key}: (.*)$`, 'm').exec(fs.readFileSync(stampOf(repo), 'utf8')) || [])[1] || '');
const seatState = (repo: string, name: string) => ({
    link: lstat(claude(repo, 'agents', name)) && (statOf(claude(repo, 'agents', name)).isSymbolicLink() ? fs.readlinkSync(claude(repo, 'agents', name)) : 'real'),
    stored: fs.existsSync(store(repo, 'agents', `${name}/${name}.md`)),
    flat: lstat(claude(repo, 'agents', `${name}.md`)) && fs.readFileSync(claude(repo, 'agents', `${name}.md`), 'utf8'),
});

test('a fresh install writes no Agent deny', POSIX_ONLY, () =>
{
    const { result } = seedRun('install', SEAT_PICKS, {
        args: ['--scope', 'local'],
        inspect: (repo) => ({ denies: agentDenies(repo), route: stamp.readSeatsRoute(stampOf(repo)), picked: stampLine(repo, 'picked-agents'),
            seats: ['evidence-gatherer', 'security-auditor', 'wpf-verifier'].map((n) => seatState(repo, n)) }),
    });
    assert.deepStrictEqual(result.denies, [], 'no seat is denied: an unpicked seat has no copy');
    assert.strictEqual(result.route, 'library');
    assert.deepStrictEqual(result.picked.split(',').sort(), ['evidence-gatherer', 'security-auditor'], 'bare names, no @alfred-code home');
    assert.deepStrictEqual(result.seats.map((s) => [s.link, s.stored]), [
        ['../../.alfred/stack/agents/evidence-gatherer', true], ['../../.alfred/stack/agents/security-auditor', true], [null, false]]);
});

test('readSeatsRoute reads library back, and a second update over a library stamp changes nothing', POSIX_ONLY, () =>
{
    const { steps } = seedRun(['install', 'update', 'update'], SEAT_PICKS, {
        args: [['--scope', 'local'], ['--installed-only'], ['--installed-only']], plugins: CORE_LISTING,
        each: (repo) => ({ route: stamp.readSeatsRoute(stampOf(repo)), stamp: stampText(repo), tree: tree(repo), local: jsonOf(repo, 'settings.local.json') }),
    });
    const [first, again, third] = [stepAt(steps, 0), stepAt(steps, 1), stepAt(steps, 2)];
    assert.deepStrictEqual([first.route, again.route, third.route], ['library', 'library', 'library']);
    assert.deepStrictEqual([third.stamp, third.tree, third.local], [again.stamp, again.tree, again.local], 'the second update changes nothing');
    assert.deepStrictEqual([again.stamp, again.tree], [first.stamp, first.tree], 'and the first one kept what the install wrote');
});

// A copy-route install as 3.17.0 wrote it: each picked seat a flat `.claude/agents/<name>.md`, recorded in the ledger at its hash.
const planFlatCopyInstall = (repo: string, edited: string): void =>
{
    const links = stamp.readLinks(stampOf(repo)).filter((e) => !e.path.startsWith('agents/'));
    for (const n of ['evidence-gatherer', 'security-auditor'])
    {
        const text = fs.readFileSync(store(repo, 'agents', `${n}/${n}.md`), 'utf8');
        fs.rmSync(store(repo, 'agents', n), { recursive: true });
        fs.unlinkSync(claude(repo, 'agents', n));
        fs.writeFileSync(claude(repo, 'agents', `${n}.md`), n === edited ? `${text}\nMY EDIT\n` : text);
    }
    stamp.markLine(stampOf(repo), 'links', stamp.linksValue(links));
};

const KEPT_EDITED_SEAT = /^==> {3}agent kept: \.claude\/agents\/security-auditor\.md - edited since it was copied from the store, so it is yours$/gm;

for (const [route, updateEnv, seatsRoute] of UPDATE_ROUTES)
test(`an update from a copy-route stamp on the ${route} route moves each copy at its ledger hash into the store and keeps an edited copy as the user\'s`, POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], SEAT_PICKS, {
        env: [COPY, updateEnv, updateEnv], args: [['--scope', 'local'], ['--installed-only'], ['--installed-only']], plugins: CORE_LISTING,
        each: (repo, i) =>
        {
            if (i === 0) { planFlatCopyInstall(repo, 'security-auditor'); return null; }
            return { route: stamp.readSeatsRoute(stampOf(repo)), unedited: seatState(repo, 'evidence-gatherer'), edited: seatState(repo, 'security-auditor'), tree: tree(repo), picked: stampLine(repo, 'picked-agents') };
        },
    });
    const [first, again] = [stepAt(steps, 1), stepAt(steps, 2)];
    assert.strictEqual((outAt(outs, 1).match(KEPT_EDITED_SEAT) || []).length, 1, `the edited flat copy is named once as kept:\n${outAt(outs, 1)}`);
    assert.deepStrictEqual(first.picked.split(',').sort(), ['evidence-gatherer'], 'and it is no pick: the others stay');
    assert.strictEqual(first.route, seatsRoute);
    assert.deepStrictEqual([first.unedited.link, first.unedited.stored, first.unedited.flat], ['../../.alfred/stack/agents/evidence-gatherer', true, null], 'the unedited copy moved into the store as a folder and is linked');
    assert.match(present(first.edited.flat, 'the edited copy'), /MY EDIT/, 'the edited copy stays the user\'s, untouched');
    assert.strictEqual(first.edited.link, null, 'and nothing is linked over it');
    assert.match(outAt(outs, 1), /agent moved to a folder: evidence-gatherer$/m);
    assert.ok(!/agent moved to a folder: security-auditor/.test(outAt(outs, 1)), outAt(outs, 1));
    assert.deepStrictEqual(again.tree, first.tree, 'a second update changes nothing');
});

// A plugin-route install as 3.17.0 wrote it: the core carried every seat, one seat picked, another switched off by a deny row.
const planPluginInstall = (repo: string, { deny = [], ledgerDeny = [], scope = 'local' }: { deny?: string[]; ledgerDeny?: string[]; scope?: string } = {}): void =>
{
    fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
    fs.writeFileSync(stampOf(repo), ['version: 3.17.0', 'sha: b5164e63', `scope: ${scope}`, 'hooks-route: plugin', 'seats-route: plugin',
        'picked-skills: ', 'picked-agents: wpf-implementer@alfred-code', 'library-skills: ', 'library-agents: ', 'library-rules: ',
        ...(ledgerDeny.length ? [`managed-deny: ${ledgerDeny.map((r) => `settings.local.json:${r}`).join(',')}`] : []), ''].join('\n'));
    if (scope === 'local') fs.writeFileSync(path.join(repo, '.gitignore'), '.claude/\n');
    fs.writeFileSync(path.join(repo, '.claude', 'settings.local.json'), `${JSON.stringify({ permissions: { deny } }, null, 2)}\n`);
};

test('an update from a plugin-route stamp keeps every seat that ran and writes it as a linked folder', POSIX_ONLY, () =>
{
    const rows = ['Agent(alfred-code:aspnet-verifier)'];
    const { out, result } = seedRun('update', '', {
        args: ['--installed-only', '--scope', 'local'], plugins: CORE_LISTING, prepare: (repo) => planPluginInstall(repo, { deny: [...rows, 'Bash(rm -rf:*)'], ledgerDeny: rows }),
        inspect: (repo) => ({ ran: seatState(repo, 'wpf-implementer'), denied: seatState(repo, 'aspnet-verifier'), denies: agentDenies(repo), other: denyOf(repo, 'settings.local.json').filter((d) => !d.startsWith('Agent(')),
            route: stamp.readSeatsRoute(stampOf(repo)), picked: stampLine(repo, 'picked-agents') }),
    });
    assert.deepStrictEqual([result.ran.link, result.ran.stored], ['../../.alfred/stack/agents/wpf-implementer', true], out);
    assert.deepStrictEqual([result.denied.link, result.denied.stored, result.denied.flat], [null, false, null], 'the seat the user switched off is absent');
    assert.deepStrictEqual(result.denies, [], 'no Agent deny is left');
    assert.ok(result.other.includes('Bash(rm -rf:*)'), 'the user\'s other rows stay');
    assert.strictEqual(result.route, 'library');
    assert.ok(result.picked.split(',').includes('wpf-implementer') && !result.picked.includes('aspnet-verifier'), `picks = the seats that ran: ${result.picked}`);
    assert.match(out, /settings\.local\.json: agent deny rows removed[^\n]*aspnet-verifier/);
});

test('a deny row naming no shipped or retired seat stays', POSIX_ONLY, () =>
{
    const { result } = seedRun('update', '', {
        args: ['--installed-only', '--scope', 'local'], plugins: CORE_LISTING,
        prepare: (repo) => planPluginInstall(repo, { deny: ['Agent(alfred-code:my-own)', 'Agent(alfred-code:aspnet-verifier)', 'Agent(alfred-code:angular-verifier)', 'Agent(other-plugin:aspnet-verifier)'], ledgerDeny: ['Agent(alfred-code:aspnet-verifier)'] }),
        inspect: (repo) => agentDenies(repo),
    });
    assert.deepStrictEqual(result.sort(), ['Agent(alfred-code:my-own)', 'Agent(other-plugin:aspnet-verifier)'], 'a shipped and a retired seat\'s rows go, ledgered or not; another seat\'s and another plugin\'s stay');
});

test('a user\'s own flat seat file the stamp does not record is kept by an update, not pruned as carried by a plugin', POSIX_ONLY, () =>
{
    const OWN = '---\nname: aspnet-verifier\ndescription: mine\n---\nMY OWN SEAT\n';
    const { out, result } = seedRun('update', '', {
        args: ['--installed-only', '--scope', 'project'], plugins: JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.17.0', scope: 'project', enabled: true }]),
        prepare: (repo) =>
        {
            planPluginInstall(repo, { scope: 'project' });
            fs.mkdirSync(claude(repo, 'agents'), { recursive: true });
            fs.writeFileSync(claude(repo, 'agents', 'aspnet-verifier.md'), OWN);
        },
        inspect: (repo) => ({ mine: readText(claude(repo, 'agents', 'aspnet-verifier.md')), ran: fs.existsSync(claude(repo, 'agents', 'wpf-implementer/wpf-implementer.md')) }),
    });
    assert.strictEqual(result.mine, OWN, `the user's file stays on disk:\n${out}`);
    assert.ok(!/agent pruned[^\n]*aspnet-verifier/.test(out), out);
    assert.ok(result.ran, 'the seat that ran is copied beside it');
});

// A shipped seat's deny row only settings.json holds, at local scope: that run never writes the file, so the row stays - but
// on a library stamp it switches nothing off, so the read-back must not list the seat as left out, and the run says so once.
test('at local scope a seat deny row only settings.json holds is no off-switch on a library stamp, is named once, and the file is left as it was', POSIX_ONLY, () =>
{
    const ROW = 'Agent(alfred-code:aspnet-verifier)';
    const SHARED = `${JSON.stringify({ permissions: { deny: [ROW, 'Bash(rm -rf:*)'] } }, null, 2)}\n`;
    const { outs, steps } = seedRun(['install', 'update', 'update'], SEAT_PICKS, {
        args: [['--scope', 'local'], ['--installed-only', '--scope', 'local'], ['--installed-only', '--scope', 'local', '--print-plan', '--plan-out', 'plan.json']], plugins: CORE_LISTING,
        each: (repo, i) =>
        {
            if (i === 0) { fs.writeFileSync(claude(repo, 'settings.json'), SHARED); return null; }
            return { shared: readText(claude(repo, 'settings.json')), plan: i === 2 ? JSON.parse(present(readText(path.join(repo, 'plan.json')), 'plan.json')) : null, picked: stampLine(repo, 'picked-agents') };
        },
    });
    const [update, plan] = [stepAt(steps, 1), stepAt(steps, 2)];
    assert.strictEqual(update.shared, SHARED, 'a local run never writes settings.json');
    assert.strictEqual((outAt(outs, 1).match(/settings\.json still holds 1 seat deny row\(s\) \(aspnet-verifier\) that do nothing now/g) || []).length, 1, outAt(outs, 1));
    // @ts-expect-error - `plan` here is the run's step, which has no `left_out`: the check always passes; the plan file is `plan.plan`
    assert.ok(!(plan.left_out || []).includes('agent aspnet-verifier'), `the seat is not read as left out: ${JSON.stringify(plan.left_out)}`);
    assert.deepStrictEqual(update.picked.split(',').sort(), ['evidence-gatherer', 'security-auditor'], 'the picks come from the stamp');
});

// The copy route twin of the plugin route's `projectFlatSeat`: a user's flat `.claude/agents/<name>.md` of a seat nothing recorded
// is the seat's definition, so a seat picked through `--add` writes no store folder beside it, records none, and names it once.
test('on the copy route a seat added over the user\'s own flat copy writes no store folder and no record, and says it is kept once', POSIX_ONLY, () =>
{
    const OWN = '---\nname: security-auditor\n---\nMY OWN SEAT\n';
    const { outs, steps } = seedRun(['install', 'update', 'update'], 'skill markdown-style\n', {
        env: [COPY, COPY, COPY], args: [['--scope', 'local'], ['--installed-only', '--scope', 'local', '--add', 'agent security-auditor'], ['--installed-only', '--scope', 'local']], plugins: CORE_LISTING,
        each: (repo, i) =>
        {
            if (i === 0) { fs.mkdirSync(claude(repo, 'agents'), { recursive: true }); fs.writeFileSync(claude(repo, 'agents', 'security-auditor.md'), OWN); return null; }
            return { state: seatState(repo, 'security-auditor'), stampText: stampText(repo), storeAgents: fs.existsSync(store(repo, 'agents')) ? fs.readdirSync(store(repo, 'agents')) : [] };
        },
    });
    const [added, again] = [stepAt(steps, 1), stepAt(steps, 2)];
    assert.strictEqual(added.state.flat, OWN, 'the user\'s file is untouched');
    assert.deepStrictEqual([added.state.stored, added.state.link, added.storeAgents], [false, null, []], 'no store folder, no link');
    assert.doesNotMatch(added.stampText, /^(managed-files|library-agents):.*security-auditor/m, 'and no ledger row or library hash records it');
    assert.strictEqual((outAt(outs, 1).match(/^==> {3}agent kept: \.claude\/agents\/security-auditor\.md - edited since it was copied from the store, so it is yours$/gm) || []).length, 1, outAt(outs, 1));
    assert.deepStrictEqual(again.stampText, added.stampText, 'a second update changes no record');
});
