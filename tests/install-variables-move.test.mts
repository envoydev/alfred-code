// The move (workspace roles and variables, T12b - D5, D6, D3's Claude settings; AC7-AC10, AC14's env half, AC23): an
// install writes the stack's variables into `<data root>/.variables`, an update over 2.12.0 moves them there out of the
// settings, and git tracks the file at project and user scope. Every case reads the files the run left; an update over
// an older release runs that release's own installer from a `git archive` of its tag (skipped where the tag is absent).
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as layout from '../stack/hooks/layout.mts';
import { DATA_IGNORE_HEAD, ensureRootIgnore } from '../stack/mcp/data-root.mts';
import environmentJson from '../meta/environment.json' with { type: 'json' };
import migrationsJson from '../meta/migrations.json' with { type: 'json' };
import { envMigrations } from '../scripts/install/env-migrations.mts';
import * as rt from '../scripts/install/runtime.mts';
import * as stamp from '../scripts/install/stamp-command.mts';
import * as variables from '../scripts/install/variables.mts';
import { SKILL_BUDGET_FRACTION, SKILL_BUDGET_KEY } from '../scripts/install/skill-budget-constants.mts';
import { seedRun, POSIX_ONLY, releaseExport, skipWithout, plantOlderRoot, stepAt as itemAt, present, treeHash } from '../scripts/seed-sandbox.mts';
import { readWorkspaceRecord } from './workspace-fixture.mts';
import { heldFile, heldValues } from './variables-fixture.mts';
import { jsonNameOf, LIST_KEYS, splitList } from '../stack/hooks/layout-variables.mts';

// A settings file: the keys this file reads.
interface SettingsFile
{
    env?: Record<string, string>; hooks?: Record<string, { hooks?: { command: string }[] }[]>; permissions?: { deny?: string[] };
    attribution?: unknown; worktree?: unknown; modelSettings?: Record<string, unknown>; autoMemoryEnabled?: boolean; [key: string]: unknown;
}
// meta/environment.json: the rows this file reads.
interface EnvironmentFile { env: { key: string; default?: unknown; seed?: boolean }[] }
const environment: EnvironmentFile = environmentJson;

// A settings file the run must have written, and its env block: a failure where there is none.
const jsonOf = (file: string): SettingsFile => present(json(file), file);
const envBlock = (data: SettingsFile): Record<string, string> => present(data.env, 'the env block');
const ROOT = path.join(import.meta.dirname, '..');
const SEL = 'skill markdown-style\n';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '2.0.0', scope: 'local', enabled: true }]);
const CATALOG = environment.env.map((r) => r.key);
// [key, the stack's old seed, the value it resets to] - the env pass's reseed list
const { reseed: RESEEDS, retired: RETIRED, renames: RENAMES } = envMigrations(migrationsJson);
const SETTINGS_KEYS = ['ALFRED_CODE_HOOKS_OFF'];
// A `seed: false` row (WORKSPACE, FRESH_SESSION_PAYBACK) is never written into a project, so it never moves either.
const UNSEEDED = environment.env.filter((r) => r.seed === false).map((r) => r.key);
const DEFAULTS: Record<string, unknown> = Object.fromEntries(environment.env.map((r) => [r.key, r.default]));
const SEEDED = CATALOG.filter((k) => !SETTINGS_KEYS.includes(k) && !UNSEEDED.includes(k));
const MOVED_LINE = /variables: (\d+) keys moved to \.alfred\/variables\.json - a teammate on 2\.12\.0 or older reads none of them until they update; a downgrade needs them put back in \.claude\/settings\.json by hand/;

// B1 of the 2026-11-03 usage audit: an update moves the stack's own old scoring seeds (meta/migrations.json reseeds);
// every other value an older install holds is carried across unchanged.
// An older release's keys under the names this release renamed them to (3.11.0: scorer -> scoring), then the reseeds.
const renamedKey = (k: string): string =>
{
    const pair: [string, string] = RENAMES.find(([from]) => from === k) || [k, k];
    return pair[1];
};
const reseeded = (env: Record<string, string>, keepModes = false): Record<string, string> =>
{
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(env)) if (!(renamedKey(k) !== k && Object.hasOwn(env, renamedKey(k)))) out[renamedKey(k)] = v;
    for (const [k, bad, to] of RESEEDS) if (out[k] === bad) out[k] = to;
    // a key retired at the stack's own seed (3.11.0: ALFRED_CODE_AUTO_COMPACT=0) reads as its default once it is gone
    for (const [k, when] of RETIRED) if (when != null && out[k] === when && !(keepModes && MODES.includes(k))) out[k] = String(DEFAULTS[k] ?? '');
    return out;
};
// The four modes: never seeded into, moved out of or ledgered in the mode file - a typed value there stays as typed.
const MODES = layout.MODE_KEYS;

const exportOf = releaseExport;
// The steps of an update over `tag`: that release installs, this tree updates.
const over = (tag: string, n: number): { seed: string[]; source: string[] } => ({
    seed: [path.join(exportOf(tag) || ROOT, 'scripts', 'install', 'alfred-code.js'), ...Array(n).fill(path.join(ROOT, 'scripts', 'install', 'alfred-code.js'))],
    source: [exportOf(tag) || ROOT, ...Array(n).fill(ROOT)],
});

const json = (file: string): SettingsFile | null => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) as SettingsFile; } catch { return null; } };
const readOr = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const envIn = (repo: string, name: string): Record<string, string> => ((json(path.join(repo, '.claude', name)) || {}).env || {});
// The path a writer is asked to write (variables.write re-resolves it to the held file) and the planted old-state file.
const varsFile = (repo: string): string => path.join(repo, '.alfred', '.variables');
const dataOf = (repo: string): string => path.join(repo, '.alfred');
// What a run left: the values and the project-relative path of whichever file holds them.
const varsOf = (repo: string): Record<string, string> => heldValues(dataOf(repo));
const heldRel = (repo: string): string => path.relative(repo, heldFile(dataOf(repo))).split(path.sep).join('/');
const heldName = (repo: string): string => path.basename(heldFile(dataOf(repo)));
// The data root's .gitignore line that re-includes the held file, whichever name it has.
const reincludeOf = (name: string): RegExp => new RegExp(`^!/${name.replace('.', '\\.')}$`, 'm');
// A team edit between two runs: the held file's values, changed, written back to that same file in its own format.
const editVars = (repo: string, edit: (values: Record<string, string>) => Record<string, string>): void =>
{
    const file = heldFile(dataOf(repo));
    const next = edit({ ...varsOf(repo) });
    if (!file.endsWith('.json')) { fs.writeFileSync(file, `${Object.entries(next).map(([k, v]) => `${k}=${v}`).join('\n')}\n`); return; }
    fs.writeFileSync(file, `${JSON.stringify(Object.fromEntries(Object.entries(next).map(([k, v]) => [jsonNameOf(k), LIST_KEYS.includes(k) ? splitList(v) : v])), null, 2)}\n`);
};
const ignoredExit = (repo: string, rel: string): number | null => rt.spawnCommand('git', ['check-ignore', '-q', '--', rel], { cwd: repo, stdio: 'ignore' }).status;
const acctEnv = (repo: string): Record<string, string> => ({ CLAUDE_CONFIG_DIR: path.join(path.dirname(repo), 'acct') });
const effective = (repo: string): Record<string, string> => Object.fromEntries(variables.show(repo, { env: acctEnv(repo) }).map((r) => [r.key, String(r.value)]));
const ledgerOf = (repo: string): Partial<stamp.LedgerRead> => stamp.readLedger(path.join(repo, '.claude', 'alfred-code.stamp')) || {};
const settingsName = (scope: string): string => (scope === 'local' ? 'settings.local.json' : 'settings.json');
const catalogIn = (env: Record<string, string>): string[] => Object.keys(env).filter((k) => CATALOG.includes(k)).sort();
// The instrumentation hook's wired command lines, read from both settings files' hooks - an older release wired them in
// settings.json, this one in settings.local.json at every scope (mode v2 stage 2), so an entry left in either counts.
const instrumentCommands = (repo: string): string[] => ['settings.local.json', 'settings.json'].flatMap((name) => Object.values((json(path.join(repo, '.claude', name)) || {}).hooks || {}))
    .flat().flatMap((entry) => entry.hooks || []).map((h) => h.command).filter((c) => /instrument-tool-usage/.test(c));

for (const scope of ['project', 'user', 'local'])
{
    test(`AC7: a fresh install at ${scope} scope writes every moved key but WORKSPACE into .variables, leaves HOOKS_OFF alone in settings, and git ${scope === 'local' ? 'ignores' : 'tracks'} the file`, POSIX_ONLY, () =>
    {
        const { result } = seedRun('install', SEL, {
            plugins: PLUGINS, args: ['--scope', scope],
            inspect: (repo) => ({ vars: varsOf(repo), env: envIn(repo, settingsName(scope)), ignored: ignoredExit(repo, heldRel(repo)), effective: effective(repo) }),
        });
        assert.deepStrictEqual(Object.keys(result.vars).sort(), [...SEEDED].sort());
        assert.strictEqual(result.vars.ALFRED_CODE_SCORING_LEVEL, '80');
        assert.strictEqual(result.env.ALFRED_CODE_DATA_PATH, undefined, 'no path key is written');
        assert.deepStrictEqual(catalogIn(result.env).filter((k) => !SETTINGS_KEYS.includes(k)), [], JSON.stringify(result.env));
        assert.strictEqual(result.ignored, scope === 'local' ? 0 : 1);
        assert.strictEqual(result.effective.ALFRED_CODE_MAXIMUM_RUN_AGENTS, '5');
    });
}

test('AC7: git-hygiene\'s own /.alfred/ line becomes /.alfred/* plus the variables re-include, and the file is tracked', POSIX_ONLY, () =>
{
    // A fresh install over the stack's own line: nothing stands yet, so the line covers the file the writer makes.
    const { result } = seedRun('install', SEL, {
        plugins: PLUGINS, args: ['--scope', 'project'],
        prepare: (repo) => fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local\n/.alfred/\n'),
        inspect: (repo) => ({ ignore: readOr(path.join(repo, '.gitignore')), vars: varsOf(repo), ignored: ignoredExit(repo, `.alfred/${layout.variablesName(path.join(repo, '.alfred'))}`), other: ignoredExit(repo, '.alfred/state/x') }),
    });
    assert.ok((result.ignore ?? '').split('\n').includes(`!/.alfred/${variables.FILE}`), result.ignore ?? undefined);
    assert.strictEqual(result.ignored, 1);
    assert.strictEqual(result.other, 0, 'the rest of the data root stays ignored');
    assert.deepStrictEqual(Object.keys(result.vars).sort(), [...SEEDED].sort(), 'the values are in the file, not pushed to settings.local.json');
});

// The fixture as it was written before the conversion step (an empty .variables), and its one-comment-line twin: both convert, and the backup keeps the text.
for (const [label, planted] of [['an empty .variables', ''], ['a .variables holding one comment line', '# the team\'s variables\n']] as const)
{
    test(`AC7 (old state): over ${label} that stands, the install converts it, keeps .variables.bak and leaves variables.json's re-include alone`, POSIX_ONLY, () =>
    {
        const { result } = seedRun('install', SEL, {
            plugins: PLUGINS, args: ['--scope', 'project'],
            prepare: (repo) =>
            {
                fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local\n/.alfred/\n');
                fs.mkdirSync(path.join(repo, '.alfred'), { recursive: true });
                fs.writeFileSync(path.join(repo, '.alfred', '.variables'), planted);
            },
            inspect: (repo) => ({ ignore: readOr(path.join(repo, '.gitignore')), vars: varsOf(repo), ignored: ignoredExit(repo, '.alfred/variables.json'), other: ignoredExit(repo, '.alfred/state/x'), held: heldName(repo),
                old: readOr(path.join(repo, '.alfred', '.variables')), bak: readOr(path.join(repo, '.alfred', '.variables.bak')) }),
        });
        // The conversion runs before the variables step: the old file goes to its backup (its text kept), the seeds land in variables.json.
        assert.strictEqual(result.held, 'variables.json');
        assert.strictEqual(result.old, null, 'the old file moved');
        assert.strictEqual(result.bak, planted);
        assert.strictEqual(result.vars.ALFRED_CODE_SCORING_LEVEL, '80', 'the seeds were written into variables.json');
        assert.strictEqual(result.ignore, 'node_modules/\n# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local\n/.alfred/*\n!/.alfred/variables.json\n', 'the old re-include goes with the old file');
        assert.strictEqual(result.ignored, 1);
        assert.strictEqual(result.other, 0, 'the rest of the data root stays ignored');
        assert.deepStrictEqual(Object.keys(result.vars).sort(), [...SEEDED].sort());
    });
}

// Mode v2 stage 2: the stack's file is settings.local.json at project scope too, so the kept keys sit there.
test('AC7: the user\'s own .alfred/ line keeps the keys in settings.local.json and names .gitignore:<n>', POSIX_ONLY, () =>
{
    const { out, result } = seedRun('install', SEL, {
        plugins: PLUGINS, args: ['--scope', 'project'],
        prepare: (repo) => fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.alfred/\n'),
        inspect: (repo) => ({ vars: fs.existsSync(heldFile(dataOf(repo))) ? varsOf(repo) : null, env: envIn(repo, 'settings.local.json'), shared: envIn(repo, 'settings.json') }),
    });
    assert.ok(!result.vars || !Object.keys(result.vars).length, `a key went into an ignored .variables: ${JSON.stringify(result.vars)}`);
    for (const key of SEEDED.filter((k) => !MODES.includes(k))) assert.ok(Object.hasOwn(result.env, key), `${key} was not seeded into settings.local.json`);
    for (const key of MODES) assert.ok(!Object.hasOwn(result.env, key), `${key} was seeded into the mode file`);
    assert.deepStrictEqual(catalogIn(result.shared), [], 'no stack key in settings.json');
    assert.match(out, /!! variables: \.alfred\/variables\.json is ignored by \.gitignore:2 - the keys are kept in settings\.local\.json; ignore \/\.alfred\/\* and re-include !\/\.alfred\/variables\.json, then update/, out);
});

// A decision the run takes for a moved key (`--docs-versioning`, `--memory`, `--auto-compact`) lands in variables.json, and its
// line names that file - a line naming settings.json sent the reader to a file that no longer holds the key.
test('an update\'s --docs-versioning and --memory lines name variables.json, where the values land', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, args: [[], ['--installed-only', '--docs-versioning', 'local', '--memory', 'custom']],
        each: (repo) => ({ vars: varsOf(repo), env: envIn(repo, 'settings.json') }),
    });
    assert.match(itemAt(outs, 1), /^==> {3}variables\.json env: ALFRED_CODE_DOCS_VERSIONING 'git' -> 'local' \(--docs-versioning\)$/m, itemAt(outs, 1));
    assert.match(itemAt(outs, 1), /^==> {3}variables\.json env: ALFRED_CODE_MEMORY '[a-z]+' -> 'custom'/m, itemAt(outs, 1));
    assert.doesNotMatch(itemAt(outs, 1), /settings\.json env: ALFRED_CODE_(DOCS_VERSIONING|MEMORY)\b/);
    assert.strictEqual(itemAt(steps, 1).vars.ALFRED_CODE_DOCS_VERSIONING, 'local');
    assert.strictEqual(itemAt(steps, 1).vars.ALFRED_CODE_MEMORY, 'custom');
    assert.ok(!Object.hasOwn(itemAt(steps, 1).env, 'ALFRED_CODE_DOCS_VERSIONING') && !Object.hasOwn(itemAt(steps, 1).env, 'ALFRED_CODE_MEMORY'));
});

// AC17: the guard key never moves (D7) - a fresh install over a settings file that holds it, and an update over v2.12.0.
// Mode v2 stage 2: the off-list's home is settings.local.json at every scope; an older release's sat in settings.json.
const OFF = 'ALFRED_CODE_HOOKS_OFF';
const putOff = (repo: string, name = 'settings.local.json'): void =>
{
    const f = path.join(repo, '.claude', name);
    const data = json(f) || {};
    data.env = { ...(data.env || {}), [OFF]: 'docs-session:gate' };
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `${JSON.stringify(data, null, 2)}\n`);
};
test('AC17: HOOKS_OFF is in settings.local.json after a fresh install, never in .variables', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install'], SEL, { plugins: PLUGINS, prepare: (repo) => putOff(repo), each: (repo) => ({ env: envIn(repo, 'settings.local.json'), vars: varsOf(repo) }) });
    assert.strictEqual(itemAt(steps, 0).env[OFF], 'docs-session:gate', itemAt(outs, 0));
    assert.ok(Object.keys(itemAt(steps, 0).vars).length > 0 && !Object.hasOwn(itemAt(steps, 0).vars, OFF), JSON.stringify(itemAt(steps, 0).vars));
});

// The user's off-list an older release left in settings.json is changed since its ledger hash, so it stays there; the
// local file, which Claude Code and the hook loader read over settings.json, must not shadow it with the stack's seed.
test('AC17: HOOKS_OFF the user set in settings.json under v2.12.0 stays in effect after the update, never in .variables', skipWithout('v2.12.0'), () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, ...over('v2.12.0', 1), args: [[], ['--installed-only']],
        each: (repo, i) => { if (i === 0) putOff(repo, 'settings.json'); return { env: envIn(repo, 'settings.json'), local: envIn(repo, 'settings.local.json'), vars: varsOf(repo) }; },
    });
    assert.strictEqual(itemAt(steps, 1).env[OFF], 'docs-session:gate', itemAt(outs, 1));
    const effectiveOff = Object.hasOwn(itemAt(steps, 1).local, OFF) ? itemAt(steps, 1).local[OFF] : itemAt(steps, 1).env[OFF];
    assert.strictEqual(effectiveOff, 'docs-session:gate', `the local file shadows the user's off-list: ${JSON.stringify(itemAt(steps, 1).local)}\n${itemAt(outs, 1)}`);
    assert.ok(Object.keys(itemAt(steps, 1).vars).length > 0 && !Object.hasOwn(itemAt(steps, 1).vars, OFF), JSON.stringify(itemAt(steps, 1).vars));
});

for (const scope of ['project', 'user', 'local'])
{
    test(`AC8: an update over a v2.12.0 export at ${scope} scope keeps every effective value, carries each ledger row to variables.json at its hash, and a second update changes no file`, skipWithout('v2.12.0'), () =>
    {
        const file = settingsName(scope);
        const { outs, steps } = seedRun(['install', 'update', 'update'], SEL, {
            plugins: PLUGINS, ...over('v2.12.0', 2),
            args: [['--scope', scope], ['--scope', scope, '--installed-only'], ['--scope', scope, '--installed-only']],
            each: (repo) => ({
                effective: effective(repo), env: envIn(repo, file), vars: varsOf(repo), ledger: ledgerOf(repo).env || {},
                tree: treeHash(repo), ignored: ignoredExit(repo, heldRel(repo)), held: heldName(repo), dataIgnore: readOr(path.join(repo, '.alfred', '.gitignore')),
                shared: json(path.join(repo, '.claude', 'settings.json')), local: json(path.join(repo, '.claude', 'settings.local.json')),
            }),
        });
        const before = itemAt(steps, 0);
        const after = itemAt(steps, 1);
        const again = itemAt(steps, 2);
        if (scope !== 'local')
        {
            // Mode v2 stage 2: v2.12.0 wrote the stack's rows into settings.json; the update moves them to settings.local.json,
            // and settings.json keeps only the user's (the export wrote none). the update drops the seat deny rows (a seat is a copy now).
            const isSeatRow = (r: string): boolean => /^Agent\(alfred-code:/.test(r);    // a seat is a copy now: the update takes the rows out, it does not move them
            const afterLocal = present(after.local, 'settings.local.json after the update');
            const beforeShared = present(before.shared, 'settings.json before the update');
            assert.deepStrictEqual(after.shared || {}, {}, `a stack row stayed in settings.json: ${JSON.stringify(after.shared)}`);
            assert.strictEqual(envBlock(afterLocal)[OFF], envBlock(beforeShared)[OFF], 'the off-list moved to settings.local.json');
            assert.deepStrictEqual(present(afterLocal.permissions, 'permissions').deny, present(present(beforeShared.permissions, 'permissions').deny, 'deny rows').filter((r) => !isSeatRow(r)));
            assert.deepStrictEqual([afterLocal.attribution, afterLocal.worktree], [beforeShared.attribution, beforeShared.worktree]);
            assert.ok(Object.hasOwn(after.ledger['settings.local.json'] || {}, OFF), 'the off-list\'s ledger row names settings.local.json');
        }
        assert.deepStrictEqual(after.effective, reseeded(before.effective, scope === 'local'), itemAt(outs, 1));   // a mode in the mode file stays as it is
        assert.deepStrictEqual([after.effective.ALFRED_CODE_SCORING, after.effective.ALFRED_CODE_SCORING_OUTPUTS], ['1', 'designer-plan'], 'the old scoring seeds moved');
        // at local scope the mode file is the stack's file: its mode keys stay there, as v2.12.0 left them (its old SCORER 0 seed reset)
        const stays = (k: string): boolean => scope === 'local' && MODES.includes(renamedKey(k));
        assert.deepStrictEqual(catalogIn(after.env).filter((k) => !SETTINGS_KEYS.includes(k) && !stays(k)), [], JSON.stringify(after.env));
        const want = reseeded(before.env);
        for (const key of SEEDED.filter((k) => !stays(k))) assert.strictEqual(after.vars[key], want[key], `${key} did not move unchanged`);
        for (const key of SEEDED.filter(stays)) assert.strictEqual(after.env[key], want[key], `${key} did not stay in the mode file as v2.12.0 left it`);
        const moved = Object.entries(before.ledger[file] || {}).filter(([k]) => SEEDED.includes(renamedKey(k)) && !stays(k));
        assert.ok(moved.length > 0, 'v2.12.0 ledgered its seeds');
        for (const [key, hash] of moved)
        {
            const now = renamedKey(key);
            assert.strictEqual((after.ledger[layout.VARIABLES_LEDGER] || {})[now], want[now] === before.env[key] ? hash : stamp.valueHash(want[now]), `${key}'s ledger row did not follow it`);
        }
        for (const [key] of moved) assert.ok(!Object.hasOwn(after.ledger[file] || {}, key), `${key} is still ledgered under ${file}`);
        assert.strictEqual(after.ignored, scope === 'local' ? 0 : 1);
        const dataIgnore = present(after.dataIgnore, 'the data root\'s .gitignore');
        if (scope !== 'local') assert.match(dataIgnore, reincludeOf(after.held), `the data root's own file re-includes ${after.held}`);
        else assert.doesNotMatch(dataIgnore, /^!.*variables/m, 'a local-scope run never adds a re-include of the variables file');
        assert.strictEqual(again.tree, after.tree, 'the second update changed a file');
        // The close line: once, at project and user scope, on the run that moved.
        if (scope === 'local') assert.doesNotMatch(itemAt(outs, 1), MOVED_LINE);
        else assert.strictEqual(Number((MOVED_LINE.exec(itemAt(outs, 1)) || [])[1]), moved.length, itemAt(outs, 1));
        assert.doesNotMatch(itemAt(outs, 2), MOVED_LINE, 'nothing moved, so no line');
    });
}

// Mode v2 stage 2: the stack's file is settings.local.json at project scope too, so the rows settings.json held move there
// unchanged and settings.json keeps none of them.
test('AC8: an update over a v2.12.0 export whose own .gitignore line .alfred/ ignores the data root moves settings.json\'s rows unchanged to settings.local.json and names .gitignore:<n>', skipWithout('v2.12.0'), () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, ...over('v2.12.0', 1),
        args: [['--scope', 'project'], ['--scope', 'project', '--installed-only']],
        prepare: (repo) => fs.writeFileSync(path.join(repo, '.gitignore'), '.alfred/\n'),
        each: (repo) => ({ settings: readOr(path.join(repo, '.claude', 'settings.json')), local: readOr(path.join(repo, '.claude', 'settings.local.json')), vars: fs.existsSync(heldFile(dataOf(repo))) }),
    });
    // unchanged but for the renamed scoring keys, the two old scoring seeds the update moves (B1) and a key retired whatever its value
    // (complexity stage 1 B9: v2.12.0 seeded ALFRED_CODE_FORGE_WATCH)
    const beforeText = present(itemAt(steps, 0).settings, 'settings.json before the update');
    const before = JSON.parse(beforeText) as SettingsFile;
    before.env = reseeded(envBlock(before));
    const raw = envBlock(JSON.parse(beforeText) as SettingsFile);
    for (const [key, onlyWhen] of RETIRED) if (onlyWhen == null || raw[key] === onlyWhen) delete before.env[key];
    // and the modes: a stack seed of one is never carried into the mode file (it equals the default the loader reads)
    for (const key of MODES) delete before.env[key];
    // and the skill listing budget this release adds to an older install
    before[SKILL_BUDGET_KEY] = SKILL_BUDGET_FRACTION;
    // and the seat deny rows: a seat is a copy now, so the update takes them out
    const beforePermissions = present(before.permissions, 'permissions');
    beforePermissions.deny = present(beforePermissions.deny, 'deny rows').filter((r) => !/^Agent\(alfred-code:/.test(r));
    // the move writes the rows in its own order, so the top-level and env keys are compared in order of name; the layout byte for byte
    const byName = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
    const sorted = (o: SettingsFile): Record<string, unknown> => byName({ ...o, env: byName(envBlock(o)) });
    const localText = present(itemAt(steps, 1).local, 'settings.local.json after the update');
    const after = JSON.parse(localText) as SettingsFile;
    assert.strictEqual(localText, `${JSON.stringify(after, null, 2)}\n`, 'the layout');
    assert.strictEqual(JSON.stringify(sorted(after), null, 2), JSON.stringify(sorted(before), null, 2), itemAt(outs, 1));
    assert.deepStrictEqual(JSON.parse(itemAt(steps, 1).settings || '{}'), {}, 'settings.json keeps none of the stack\'s rows');
    assert.strictEqual(itemAt(steps, 1).vars, false, 'a .variables was written under an ignored data root');
    assert.match(itemAt(outs, 1), /!! variables: \.alfred\/variables\.json is ignored by \.gitignore:1 - the keys are kept in settings\.local\.json/, itemAt(outs, 1));
    assert.doesNotMatch(itemAt(outs, 1), MOVED_LINE);
});

// Mode v2 stage 2 (Ruling 12): at project scope a variable in settings.local.json is this machine's override and never
// moves, and settings.json is no longer the stack's file - so the move, and its gate, run on the local file at local scope.
test('the one-way gate: a value .variables cannot hold keeps its settings.local.json key at local scope and prints one !! line', POSIX_ONLY, () =>
{
    const KEY = 'ALFRED_CODE_SCORING_OUTPUTS';
    const { outs, result } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'local'], ['--scope', 'local', '--installed-only']],
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            variables.write(varsFile(repo), { [KEY]: null });
            const f = path.join(repo, '.claude', 'settings.local.json');
            const data = jsonOf(f);
            envBlock(data)[KEY] = 'plan\ndesign';
            fs.writeFileSync(f, `${JSON.stringify(data, null, 2)}\n`);
            return null;
        },
        inspect: (repo) => ({ env: envIn(repo, 'settings.local.json'), vars: varsOf(repo), text: readOr(heldFile(dataOf(repo))) }),
    });
    assert.strictEqual(result.env[KEY], 'plan\ndesign');
    assert.ok(!Object.hasOwn(result.vars, KEY));
    assert.doesNotMatch(present(result.text, 'the variables file'), /(^|")design("|$)/m, 'half a value reached the file');
    assert.strictEqual((itemAt(outs, 1).match(/!! variables:/g) || []).length, 1, itemAt(outs, 1));
    assert.match(itemAt(outs, 1), new RegExp(`!! variables: ${KEY} [^\\n]*kept in settings\\.local\\.json`), itemAt(outs, 1));
});

test('AC9: an update over a v2.10.0 export applies the renames, then moves, and writes no workspace file', skipWithout('v2.10.0'), () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, ...over('v2.10.0', 1),
        args: [['--scope', 'project'], ['--scope', 'project', '--installed-only']],
        each: (repo) => ({ env: envIn(repo, 'settings.json'), vars: varsOf(repo), effective: effective(repo), ws: readWorkspaceRecord(repo).state !== 'absent' }),
    });
    const after = itemAt(steps, 1);
    assert.deepStrictEqual(Object.keys(after.env).filter((k) => k.startsWith('ALFRED_CODE_') && !SETTINGS_KEYS.includes(k)), [], itemAt(outs, 1));
    for (const key of SEEDED) assert.ok(Object.hasOwn(after.vars, key), `${key} is not in .variables`);
    assert.ok(Object.keys(after.vars).every((k) => CATALOG.includes(k)), `an old name reached .variables: ${Object.keys(after.vars).join(',')}`);
    assert.strictEqual(after.ws, false);
});

// Mode v2 stage 2 (the AC24 ruling): a value typed in settings.json stays there, unledgered, and still applies - the stack's
// old-name row the update carries to settings.local.json (ALFRED_CODE_SCORER_LEVEL at its hash) must not outrank it.
test('AC10: a hand-typed value stays in settings.json and applies, a non-catalog key stays, the settings.local.json keys stay in place and win', skipWithout('v2.12.0'), () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, ...over('v2.12.0', 1),
        args: [['--scope', 'project'], ['--scope', 'project', '--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                const f = path.join(repo, '.claude', 'settings.json');
                const data = jsonOf(f);
                Object.assign(envBlock(data), { ALFRED_CODE_SCORING_LEVEL: '95', ALFRED_CODE_ALLOW_WRITE_OUTSIDE: '/elsewhere/repo' });
                fs.writeFileSync(f, `${JSON.stringify(data, null, 2)}\n`);
                fs.writeFileSync(path.join(repo, '.claude', 'settings.local.json'), `${JSON.stringify({ env: { ALFRED_CODE_TURN_CHECK: '1', ALFRED_CODE_HISTORY: envBlock(data).ALFRED_CODE_HISTORY } }, null, 2)}\n`);
                return null;
            }
            return { env: envIn(repo, 'settings.json'), local: envIn(repo, 'settings.local.json'), vars: varsOf(repo), ledger: ledgerOf(repo).env || {}, effective: effective(repo) };
        },
    });
    const got = present(itemAt(steps, 1), 'the update\'s read-back');
    assert.strictEqual(got.effective.ALFRED_CODE_SCORING_LEVEL, '95', itemAt(outs, 1));
    assert.strictEqual(got.env.ALFRED_CODE_SCORING_LEVEL, '95', 'the typed value left settings.json');
    assert.ok(!Object.hasOwn(got.vars, 'ALFRED_CODE_SCORING_LEVEL') && !Object.hasOwn(got.local, 'ALFRED_CODE_SCORING_LEVEL'), 'a copy shadows the typed value');
    assert.ok(!Object.hasOwn(got.ledger[layout.VARIABLES_LEDGER] || {}, 'ALFRED_CODE_SCORING_LEVEL'), 'a hand-typed value was ledgered as the stack\'s');
    assert.strictEqual(got.env.ALFRED_CODE_ALLOW_WRITE_OUTSIDE, '/elsewhere/repo', 'a non-catalog key left settings.json');
    assert.ok(!Object.hasOwn(got.vars, 'ALFRED_CODE_ALLOW_WRITE_OUTSIDE'));
    // Ruling 12: the local file's variables are this machine's overrides and stay in place, the equal one too; the off-list is
    // the stack's row there now.
    assert.deepStrictEqual(Object.keys(got.local).sort(), ['ALFRED_CODE_HISTORY', 'ALFRED_CODE_HOOKS_OFF', 'ALFRED_CODE_TURN_CHECK'], JSON.stringify(got.local));
    assert.strictEqual(got.local.ALFRED_CODE_TURN_CHECK, '1');
    assert.strictEqual(got.local.ALFRED_CODE_HISTORY, got.effective.ALFRED_CODE_HISTORY, 'the equal copy changed value');
    assert.strictEqual(got.effective.ALFRED_CODE_TURN_CHECK, '1');
    // Task 4's ruling (keepOwn hands moveVariables no held keys): an override left in place is no move, so no line names it.
    assert.doesNotMatch(itemAt(outs, 1), /variables: ALFRED_CODE_TURN_CHECK set in/, itemAt(outs, 1));
});

test('AC10: a local-scope run leaves a tracked settings.json byte-identical and seeds none of its keys', POSIX_ONLY, () =>
{
    const team = `${JSON.stringify({ env: { ALFRED_CODE_SCORING_LEVEL: '90', ALFRED_CODE_HISTORY: '5' } }, null, 2)}\n`;
    const { result } = seedRun('install', SEL, {
        plugins: PLUGINS, args: ['--scope', 'local'],
        prepare: (repo) =>
        {
            fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
            fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), team);
            rt.execCommand('git', ['add', '.claude/settings.json'], { cwd: repo, stdio: 'ignore' });
        },
        inspect: (repo) => ({ shared: readOr(path.join(repo, '.claude', 'settings.json')), vars: varsOf(repo), effective: effective(repo) }),
    });
    assert.strictEqual(result.shared, team);
    assert.ok(!Object.hasOwn(result.vars, 'ALFRED_CODE_SCORING_LEVEL') && !Object.hasOwn(result.vars, 'ALFRED_CODE_HISTORY'), JSON.stringify(result.vars));
    assert.strictEqual(result.effective.ALFRED_CODE_SCORING_LEVEL, '90');
});

test('AC16 (installer half): a local-scope run over a tracked variables.json writes nothing there and names a differing flag', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'project'], ['--scope', 'local', '--installed-only', '--memory', 'custom']],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                rt.execCommand('git', ['add', '-f', heldRel(repo)], { cwd: repo, stdio: 'ignore' });
                return readOr(heldFile(dataOf(repo)));
            }
            return { text: readOr(heldFile(dataOf(repo))), local: envIn(repo, 'settings.local.json') };
        },
    });
    const first = itemAt(steps, 0);
    const second = itemAt(steps, 1);
    assert.ok(typeof second === 'object' && second !== null, 'the update read .variables and the local settings');
    assert.strictEqual(second.text, first, itemAt(outs, 1));
    assert.ok(!Object.hasOwn(second.local, 'ALFRED_CODE_MEMORY'), JSON.stringify(second.local));
    assert.match(itemAt(outs, 1), /!! variables: ALFRED_CODE_MEMORY - variables\.json is tracked here; change it with the team \(no variables\.json\.local yet\)/, itemAt(outs, 1));
});

for (const scope of ['project', 'local'])
{
    test(`AC23: at ${scope} scope AUTO_COMPACT=1 and MEMORY=custom keep the windows and autoMemoryEnabled false; the mode file is the switch from then on`, skipWithout('v2.12.0'), () =>
    {
        // Mode v2 stage 2: v2.12.0 wrote these rows into settings.json at project scope; from the update on they sit in
        // settings.local.json at every scope, and settings.json keeps none of them.
        const fileAt = (i: number): string => (scope === 'local' || i > 0 ? 'settings.local.json' : 'settings.json');
        const claudeOwn = (repo: string, file: string): string =>
        {
            const data = json(path.join(repo, '.claude', file)) || {};
            return JSON.stringify({ modelSettings: data.modelSettings, autoMemoryEnabled: data.autoMemoryEnabled });
        };
        const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], SEL, {
            plugins: PLUGINS, ...over('v2.12.0', 3),
            args: [['--scope', scope, '--auto-compact', 'on', '--memory', 'custom'], ['--scope', scope, '--installed-only'], ['--scope', scope, '--installed-only'], ['--scope', scope, '--installed-only']],
            each: (repo, i) =>
            {
                const got = { own: claudeOwn(repo, fileAt(i)), shared: claudeOwn(repo, 'settings.json'), settingsRows: (ledgerOf(repo).settings || {})[fileAt(i)] || {}, tree: treeHash(repo) };
                if (i === 2) variables.write(varsFile(repo), { ALFRED_CODE_AUTO_COMPACT: '0' });
                return got;
            },
        });
        const before = itemAt(steps, 0);
        const after = itemAt(steps, 1);
        const again = itemAt(steps, 2);
        const off = itemAt(steps, 3);
        assert.ok(/autoCompactWindow/.test(before.own) && /"autoMemoryEnabled":false/.test(before.own), before.own);
        // Mode commands v2: the windows are writeModes's now (the team's 1 copied into the mode file once), never ledgered
        const windows = (own: string): string => JSON.stringify(JSON.parse(own).modelSettings);
        // each window v2.12.0 wrote is kept as it was; a model the table gained since (claude-fable-5-2) gets its own row beside them
        const windowsNamedIn = (own: string, from: string): string => JSON.stringify(Object.fromEntries(Object.keys((JSON.parse(from) as SettingsFile).modelSettings ?? {})
            .map((id) => [id, ((JSON.parse(own) as SettingsFile).modelSettings ?? {})[id]])));
        assert.strictEqual(windowsNamedIn(after.own, before.own), windows(before.own), itemAt(outs, 1));
        assert.match(after.own, /"autoMemoryEnabled":false/);
        const noWindows = (rows: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(rows).filter(([k]) => !k.startsWith('modelSettings.')));
        assert.deepStrictEqual(after.settingsRows, { ...noWindows(before.settingsRows), [SKILL_BUDGET_KEY]: stamp.valueHash(JSON.stringify(SKILL_BUDGET_FRACTION)) });
        if (scope !== 'local') assert.strictEqual(after.shared, '{}', 'settings.json keeps no window or memory row');
        assert.strictEqual(again.tree, after.tree, 'the second update changed a file');
        // a 0 in .variables no longer moves them: the mode file's own 1 is the switch (/alfred-code:mode:auto-compact off)
        assert.strictEqual(windows(off.own), windows(after.own), itemAt(outs, 3));
        assert.match(off.own, /"autoMemoryEnabled":false/);
    });
}

test('the copy route wires instrumentation with no shell gate', POSIX_ONLY, () =>
{
    const { result } = seedRun('install', `${SEL}hook instrument-tool-usage\n`, {
        plugins: PLUGINS, args: ['--scope', 'project'], env: { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' },
        inspect: (repo) => instrumentCommands(repo),
    });
    assert.ok(result.length > 0, 'the copy route wired no instrumentation hook');
    for (const c of result) assert.doesNotMatch(c, /\[ .*\] \|\|/, c);
});

test('AC19: instrumentation on the copy route logs with ALFRED_CODE_INSTRUMENT=1 in .variables, and not at 0', POSIX_ONLY, () =>
{
    const { result } = seedRun('install', `${SEL}hook instrument-tool-usage\n`, {
        plugins: PLUGINS, args: ['--scope', 'project'], env: { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' },
        inspect: (repo) =>
        {
            const command = present(instrumentCommands(repo)[0], 'the instrumentation hook the copy route wired');
            const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ALFRED_CODE_')));
            const fire = (session: string): boolean =>
            {
                rt.spawnCommand('sh', ['-c', command], { cwd: repo, input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: session, tool_name: 'Read', tool_input: { file_path: 'a.txt' } }), encoding: 'utf8', env: { ...env, CLAUDE_PROJECT_DIR: repo, ...acctEnv(repo) } });
                return fs.existsSync(path.join(repo, '.alfred', 'statistics', 'tools-usage', `${session}.jsonl`));
            };
            const seeded = varsOf(repo).ALFRED_CODE_INSTRUMENT;
            const off = fire('off-run');
            variables.write(varsFile(repo), { ALFRED_CODE_INSTRUMENT: '1' });
            return { command, seeded, off, on: fire('on-run') };
        },
    });
    assert.ok(result.command, 'the copy route wired no instrumentation hook');
    assert.strictEqual(result.seeded, '0', 'seeded off in .variables');
    assert.strictEqual(result.off, false, 'no row while .variables holds 0');
    assert.strictEqual(result.on, true, 'a row once .variables holds 1');
});

test('an update over a v2.12.0 copy-route install replaces the gated instrumentation entry with one ungated entry, and a second update changes nothing', skipWithout('v2.12.0'), () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], `${SEL}hook instrument-tool-usage\n`, {
        plugins: PLUGINS, ...over('v2.12.0', 2), env: { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' },
        args: [['--scope', 'project'], ['--scope', 'project', '--installed-only'], ['--scope', 'project', '--installed-only']],
        each: (repo) => ({ commands: instrumentCommands(repo), tree: treeHash(repo) }),
    });
    assert.ok(itemAt(steps, 0).commands.some((c) => /\|\|/.test(c)), `v2.12.0 wired no gated entry: ${itemAt(steps, 0).commands.join('\n')}`);
    assert.strictEqual(itemAt(steps, 1).commands.length, itemAt(steps, 0).commands.length, itemAt(outs, 1));
    for (const c of itemAt(steps, 1).commands) assert.doesNotMatch(c, /\[ .*\] \|\|/, c);
    assert.strictEqual(itemAt(steps, 2).tree, itemAt(steps, 1).tree);
});

test('a move off local adds !/.variables and the file is then tracked; an update at local scope never adds it', POSIX_ONLY, () =>
{
    const { steps } = seedRun(['install', 'update', 'update'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'local'], ['--scope', 'local', '--installed-only'], ['--scope', 'project', '--installed-only']],
        each: (repo) => ({ dataIgnore: readOr(path.join(repo, '.alfred', '.gitignore')), ignored: ignoredExit(repo, heldRel(repo)), held: heldName(repo), vars: varsOf(repo) }),
    });
    for (const i of [0, 1]) { assert.doesNotMatch(present(itemAt(steps, i).dataIgnore, 'the data ignore'), /^!.*variables/m); assert.strictEqual(itemAt(steps, i).ignored, 0); }
    assert.match(present(itemAt(steps, 2).dataIgnore, 'the data ignore'), reincludeOf(itemAt(steps, 2).held));
    assert.strictEqual(itemAt(steps, 2).ignored, 1);
    assert.deepStrictEqual(Object.keys(itemAt(steps, 2).vars).sort(), [...SEEDED].sort());
});

// T12c (AC22): copy.mts reads the docs mode through the loader, so the ignore step sees the value this run just wrote into
// .variables - at local scope too, where a project's docs are kept out of git only when the flag says so.
const DOCS_SHAPES: [string, string, RegExp][] = [['project', 'git', /the docs under it are committed \(ALFRED_CODE_DOCS_VERSIONING=git\)/], ['local', 'local', /the docs under it are too \(ALFRED_CODE_DOCS_VERSIONING=local\)/]];
for (const [scope, mode, shape] of DOCS_SHAPES)
{
    test(`a fresh install with --docs-versioning ${mode} writes the ${mode}-shaped data ignore (${scope} scope)`, POSIX_ONLY, () =>
    {
        const { result } = seedRun<{ ignore: string | null; vars: Record<string, string> }>('install', SEL, {
            plugins: PLUGINS, args: ['--scope', scope, '--docs-versioning', mode],
            inspect: (repo) => ({ ignore: readOr(path.join(repo, '.alfred', '.gitignore')), vars: varsOf(repo) }),
        });
        assert.strictEqual(result.vars.ALFRED_CODE_DOCS_VERSIONING, mode);
        assert.match(present(result.ignore, 'the data ignore'), shape);
    });
}

test('ensureRootIgnore writes no !/.variables', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'root-ignore-'));
    try
    {
        assert.strictEqual(ensureRootIgnore({ projectDir: dir, root: '.alfred', env: { CLAUDE_CONFIG_DIR: path.join(dir, 'acct') } }), 'written');
        assert.doesNotMatch(fs.readFileSync(path.join(dir, '.alfred', '.gitignore'), 'utf8'), /^!.*variables/m);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Mode v2 stage 2 (Task 7): the stack's file is settings.local.json at every scope, so a set the ignored data root turns
// away lands there - settings.json is never written - with one write, an override the file held changed in the same call.
test('a configure set where the user\'s .alfred/ line ignores the data root writes settings.local.json and names .gitignore:<n>', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'set-ignored-'));
    try
    {
        rt.execCommand('git', ['init', '-q', dir]);
        fs.writeFileSync(path.join(dir, '.gitignore'), 'dist/\n.alfred/\n');
        fs.mkdirSync(path.join(dir, '.claude'));
        const team = '{\n  "env": {\n    "TEAM": "1"\n  }\n}\n';
        fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), team);
        fs.writeFileSync(path.join(dir, '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_HISTORY: '5' } }));
        const lines: string[] = [];
        const got = variables.set(dir, ['ALFRED_CODE_SCORING_LEVEL=90', 'ALFRED_CODE_HISTORY=7'], { scope: 'project', env: { CLAUDE_CONFIG_DIR: path.join(dir, 'acct') }, log: (l) => lines.push(l) });
        assert.deepStrictEqual([got.toSettings, got.toLocal, got.written], [['ALFRED_CODE_SCORING_LEVEL'], ['ALFRED_CODE_HISTORY'], []]);
        assert.deepStrictEqual(envIn(dir, 'settings.local.json'), { ALFRED_CODE_HISTORY: '7', ALFRED_CODE_SCORING_LEVEL: '90' }, 'one write lost the other');
        assert.strictEqual(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8'), team);
        assert.ok(!fs.existsSync(heldFile(dataOf(dir))));
        assert.ok(lines.some((l) => /!! variables: \.alfred\/variables\.json is ignored by \.gitignore:2 - the keys are kept in settings\.local\.json/.test(l)), lines.join('\n'));
        assert.ok(lines.includes('variables: ALFRED_CODE_SCORING_LEVEL written to .claude/settings.local.json'), lines.join('\n'));
        fs.writeFileSync(path.join(dir, '.claude', 'settings.local.json'), '{ nope');
        assert.throws(() => variables.set(dir, ['ALFRED_CODE_SCORING_LEVEL=95'], { scope: 'project', env: { CLAUDE_CONFIG_DIR: path.join(dir, 'acct') }, log: () => {} }),
            /\.claude\/settings\.local\.json cannot be read - fix it, then run the set again/);
        assert.strictEqual(fs.readFileSync(path.join(dir, '.claude', 'settings.local.json'), 'utf8'), '{ nope');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('variables.ignoreVerdict: a data-root .gitignore the user wrote is not the stack\'s own, so the keys stay in settings.local.json', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdict-own-'));
    try
    {
        rt.execCommand('git', ['init', '-q', dir]);
        fs.mkdirSync(path.join(dir, '.alfred'));
        // ensureDataIgnore keeps a file without the stack's head as it is, so nothing re-includes .variables there.
        fs.writeFileSync(path.join(dir, '.alfred', '.gitignore'), '*\n');
        assert.deepStrictEqual(variables.ignoreVerdict(dir, '.alfred'), { ignored: true, source: '.alfred/.gitignore', line: 1, own: false });
        assert.match(variables.ignoredLine('.alfred', variables.ignoreVerdict(dir, '.alfred')), /add !\/variables\.json to \.alfred\/\.gitignore/, 'the hint names the file that ignores it');
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('variables.ignoreVerdict reads -q for the verdict and -v only for the rule\'s name', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdict-'));
    try
    {
        rt.execCommand('git', ['init', '-q', dir]);
        fs.mkdirSync(path.join(dir, '.alfred'));
        fs.writeFileSync(path.join(dir, '.alfred', '.gitignore'), `${DATA_IGNORE_HEAD}\n/*\n!/.gitignore\n`);
        assert.deepStrictEqual(variables.ignoreVerdict(dir, '.alfred'), { ignored: true, source: '.alfred/.gitignore', line: 2, own: true }, 'the data root\'s own file, which the run re-includes');
        fs.writeFileSync(path.join(dir, '.alfred', '.gitignore'), '# alfred\n/*\n!/.gitignore\n!/variables.json\n');
        assert.deepStrictEqual(variables.ignoreVerdict(dir, '.alfred'), { ignored: false });
        // The old name's re-include does not free the file a write makes next, and does free an unconverted .variables that stands.
        fs.writeFileSync(path.join(dir, '.alfred', '.gitignore'), '# alfred\n/*\n!/.gitignore\n!/.variables\n');
        assert.deepStrictEqual(variables.ignoreVerdict(dir, '.alfred'), { ignored: true, source: '.alfred/.gitignore', line: 2, own: false }, 'no .variables stands: the verdict is variables.json\'s');
        fs.writeFileSync(path.join(dir, '.alfred', '.variables'), '');
        assert.deepStrictEqual(variables.ignoreVerdict(dir, '.alfred'), { ignored: false }, 'an unconverted .variables stands: the verdict is its');
        fs.rmSync(path.join(dir, '.alfred', '.variables'));
        fs.writeFileSync(path.join(dir, '.alfred', '.gitignore'), '# alfred\n/*\n!/.gitignore\n!/variables.json\n');
        fs.writeFileSync(path.join(dir, '.gitignore'), 'x\n.alfred/\n');
        assert.deepStrictEqual(variables.ignoreVerdict(dir, '.alfred'), { ignored: true, source: '.gitignore', line: 2, own: false });
        fs.writeFileSync(path.join(dir, '.gitignore'), 'x\n');
        fs.mkdirSync(path.join(dir, 'sub', '.alfred'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'sub', '.alfred', '.gitignore'), `${DATA_IGNORE_HEAD}\n/*\n`);
        assert.deepStrictEqual(variables.ignoreVerdict(path.join(dir, 'sub'), '.alfred'), { ignored: true, source: 'sub/.alfred/.gitignore', line: 2, own: true }, 'a project below the repository top');
        const none = fs.mkdtempSync(path.join(os.tmpdir(), 'verdict-nogit-'));
        try { assert.deepStrictEqual(variables.ignoreVerdict(none, '.alfred'), { ignored: false }); }
        finally { fs.rmSync(none, { recursive: true, force: true }); }
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the one-time move of an older data root carries .variables to .alfred with its values; a re-run changes nothing', POSIX_ONLY, () =>
{
    const update = ['--scope', 'project', '--installed-only'];
    const level = (repo: string, rel: string): string | undefined => heldValues(path.join(repo, ...rel.split('/'))).ALFRED_CODE_SCORING_LEVEL;
    const { outs, steps } = seedRun(['install', 'update', 'update'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'project'], update, update],
        each: (repo, i) =>
        {
            if (i === 0) { variables.set(repo, ['ALFRED_CODE_SCORING_LEVEL=95'], { env: acctEnv(repo), log: () => {} }); plantOlderRoot(repo, '.data'); }
            return { old: level(repo, '.data'), now: level(repo, '.alfred'), effective: effective(repo).ALFRED_CODE_SCORING_LEVEL, tree: treeHash(repo) };
        },
    });
    assert.deepStrictEqual([itemAt(steps, 0).old, itemAt(steps, 0).now, itemAt(steps, 0).effective], ['95', undefined, '95'], 'before the move the older root is read');
    assert.deepStrictEqual([itemAt(steps, 1).old, itemAt(steps, 1).now, itemAt(steps, 1).effective], [undefined, '95', '95'], itemAt(outs, 1));
    assert.match(itemAt(outs, 1), /data root: moved \.data to \.alfred/);
    assert.strictEqual(itemAt(steps, 2).tree, itemAt(steps, 1).tree, 'a re-run changed a file');
});

test('at local scope a key typed into settings.local.json after the move goes into .variables with its value - the value the loader read', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'local'], ['--scope', 'local', '--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                const file = path.join(repo, '.claude', 'settings.local.json');
                const data = jsonOf(file);
                envBlock(data).ALFRED_CODE_HISTORY = '7';
                fs.writeFileSync(file, JSON.stringify(data, null, 2));
            }
            return { effective: effective(repo).ALFRED_CODE_HISTORY, file: varsOf(repo).ALFRED_CODE_HISTORY, local: envIn(repo, 'settings.local.json').ALFRED_CODE_HISTORY };
        },
    });
    assert.strictEqual(itemAt(steps, 0).effective, '7', 'settings.local.json reads over .variables (D4 step 2)');
    assert.deepStrictEqual(itemAt(steps, 1), { effective: '7', file: '7', local: undefined }, itemAt(outs, 1));
});

test('a move off local keeps the user\'s own .variables values local: they go to settings.local.json, the seeds stay for the team (R78)', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'local'], ['--scope', 'project', '--installed-only'], ['--scope', 'project', '--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                variables.set(repo, ['ALFRED_CODE_HISTORY=7'], { env: acctEnv(repo), log: () => {} });
                // A 3.28 stamp names the variables rows `.variables:`: the leave-local pass reads the seeds' hashes through the old label.
                const stampFile = path.join(repo, '.claude', 'alfred-code.stamp');
                const text = fs.readFileSync(stampFile, 'utf8');
                assert.ok(text.includes(`${layout.VARIABLES_LEDGER}:ALFRED_CODE_`), 'the local install ledgers the variables rows under the new label');
                fs.writeFileSync(stampFile, text.replaceAll(`${layout.VARIABLES_LEDGER}:ALFRED_CODE_`, `${layout.OLD_VARIABLES_LEDGER}:ALFRED_CODE_`));
            }
            return { effective: effective(repo).ALFRED_CODE_HISTORY, file: varsOf(repo).ALFRED_CODE_HISTORY, local: envIn(repo, 'settings.local.json').ALFRED_CODE_HISTORY, seed: varsOf(repo).ALFRED_CODE_SCORING_LEVEL, localSeed: envIn(repo, 'settings.local.json').ALFRED_CODE_SCORING_LEVEL, tree: treeHash(repo) };
        },
    });
    assert.deepStrictEqual([itemAt(steps, 0).effective, itemAt(steps, 0).file], ['7', '7']);
    assert.strictEqual(itemAt(steps, 1).effective, '7', itemAt(outs, 1));
    assert.strictEqual(itemAt(steps, 1).local, '7', 'the user\'s value stays this machine\'s own');
    assert.notStrictEqual(itemAt(steps, 1).file, '7', 'a personal value reached the file the team tracks');
    assert.strictEqual(itemAt(steps, 1).seed, '80', 'the seeds stay in the file');
    assert.strictEqual(itemAt(steps, 1).localSeed, undefined, 'a seed the old-label ledger rows name is the stack\'s: it is not lifted into the local file');
    assert.match(itemAt(outs, 1), /ALFRED_CODE_HISTORY/);
    assert.doesNotMatch(itemAt(outs, 1), /HISTORY[^\n]*\b7\b/, 'a kept value reached the log');
    assert.strictEqual(itemAt(steps, 2).tree, itemAt(steps, 1).tree, 'a re-run changed a file');
});

test('uninstall removes the stack\'s variables.json rows at their recorded hash and keeps a value the user changed', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'uninstall'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'project'], ['--scope', 'project']],
        each: (repo, i) =>
        {
            if (i === 0) variables.set(repo, ['ALFRED_CODE_HISTORY=7'], { env: acctEnv(repo), log: () => {} });
            return fs.existsSync(heldFile(dataOf(repo))) ? varsOf(repo) : null;
        },
    });
    assert.strictEqual(present(itemAt(steps, 0), '.variables after the install').ALFRED_CODE_SCORING_LEVEL, '80');
    assert.deepStrictEqual(itemAt(steps, 1), { ALFRED_CODE_HISTORY: '7' }, itemAt(outs, 1));
    assert.match(itemAt(outs, 1), /variables\.json env: ALFRED_CODE_HISTORY kept - changed since the stack wrote it, so it is yours \(1 chars\)/);
});

test('uninstall removes a seeded value recorded under the old ledger label and keeps a value the user changed', POSIX_ONLY, () =>
{
    // A 3.28 stamp names the variables rows `.variables:`; the install above wrote them under the new label, so the stamp is re-labelled in between.
    const { outs, steps } = seedRun(['install', 'uninstall'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'project'], ['--scope', 'project']],
        each: (repo, i) =>
        {
            if (i !== 0) return fs.existsSync(heldFile(dataOf(repo))) ? varsOf(repo) : null;
            const stampFile = path.join(repo, '.claude', 'alfred-code.stamp');
            const text = fs.readFileSync(stampFile, 'utf8');
            assert.ok(text.includes(`${layout.VARIABLES_LEDGER}:ALFRED_CODE_`), 'the install ledgers the variables rows under the new label');
            fs.writeFileSync(stampFile, text.replaceAll(`${layout.VARIABLES_LEDGER}:ALFRED_CODE_`, `${layout.OLD_VARIABLES_LEDGER}:ALFRED_CODE_`));
            variables.set(repo, ['ALFRED_CODE_HISTORY=7'], { env: acctEnv(repo), log: () => {} });
            return varsOf(repo);
        },
    });
    assert.strictEqual(present(itemAt(steps, 0), '.variables after the install').ALFRED_CODE_SCORING_LEVEL, '80');
    assert.deepStrictEqual(itemAt(steps, 1), { ALFRED_CODE_HISTORY: '7' }, itemAt(outs, 1));
});

// ---------- the burn-down of 2026-11-04 (R097, R098, R169) ----------
// R097: the move run wrote <new root>/state/lsp-coverage.json while the old root still sat on disk, so the next update
// rewrote it - the whole tree, state files included, is equal from the run after the move.
test('the one-time move of an older data root leaves the whole tree identical on the next update', POSIX_ONLY, () =>
{
    const update = ['--scope', 'project', '--installed-only'];
    const { outs, steps } = seedRun(['install', 'update', 'update'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'project'], update, update],
        each: (repo, i) => { if (i === 0) plantOlderRoot(repo, '.data'); return treeHash(repo); },
    });
    assert.strictEqual(itemAt(steps, 2), itemAt(steps, 1), itemAt(outs, 2));
});

// R098: a .variables another run holds locked kept every key in the settings file - a fresh install seeded all of them
// into settings.json. Now only the keys the settings file already held stay; the rest wait for the next run.
// Mode v2 stage 2: the stack's settings file is settings.local.json at project scope too, so the lock tests read that one.
// The lock is the one of the file the installer writes (a fresh project writes variables.json): a lock under another name would hold no run.
const lockOf = (repo: string): string => `${variables.fileOf(repo, { env: acctEnv(repo) })}.lock`;
const holdLock = (repo: string): void => { fs.mkdirSync(dataOf(repo), { recursive: true }); fs.writeFileSync(lockOf(repo), String(process.pid)); };
test('a locked variables.json during the move writes no seed into settings.local.json, and the next run seeds it', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'project'], ['--scope', 'project', '--installed-only']],
        prepare: holdLock,
        each: (repo, i) =>
        {
            const got = { env: catalogIn(envIn(repo, 'settings.local.json')), vars: Object.keys(varsOf(repo)).sort() };
            if (i === 0) fs.rmSync(lockOf(repo), { force: true });
            return got;
        },
    });
    assert.deepStrictEqual(itemAt(steps, 0).env, [...SETTINGS_KEYS].sort(), itemAt(outs, 0));
    assert.match(itemAt(outs, 0), /!! variables: \.alfred\/variables\.json is locked by another run/);
    assert.deepStrictEqual(itemAt(steps, 1).vars, [...SEEDED].sort(), itemAt(outs, 1));
    assert.deepStrictEqual(itemAt(steps, 1).env, [...SETTINGS_KEYS].sort());
});

test('an update under the same lock keeps the keys settings.local.json already held', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'project'], ['--scope', 'project', '--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                const file = path.join(repo, '.claude', 'settings.local.json');
                const s = jsonOf(file);
                envBlock(s).ALFRED_CODE_HISTORY = '7';
                fs.writeFileSync(file, JSON.stringify(s, null, 2));
                // held in settings.local.json alone, as the key's one home in this test
                editVars(repo, (values) => Object.fromEntries(Object.entries(values).filter(([k]) => k !== 'ALFRED_CODE_HISTORY')));
                holdLock(repo);
            }
            return { env: envIn(repo, 'settings.local.json'), vars: varsOf(repo) };
        },
    });
    assert.strictEqual(itemAt(steps, 1).env.ALFRED_CODE_HISTORY, '7', itemAt(outs, 1));
    assert.deepStrictEqual(catalogIn(itemAt(steps, 1).env), [...SETTINGS_KEYS, 'ALFRED_CODE_HISTORY'].sort(), 'no seed from .variables lands in settings.local.json');
    assert.deepStrictEqual(itemAt(steps, 1).vars, itemAt(steps, 0).vars, '.variables untouched');
});

// R169: the uninstall's kept line named the data root but not a .variables still holding the user's own values.
test('uninstall names a variables.json still holding the user\'s keys', POSIX_ONLY, () =>
{
    const { outs } = seedRun(['install', 'uninstall'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'project'], ['--scope', 'project']],
        each: (repo, i) => { if (i === 0) variables.set(repo, ['ALFRED_CODE_HISTORY=7'], { env: acctEnv(repo), log: () => {} }); return null; },
    });
    assert.match(itemAt(outs, 1), /\.alfred\/variables\.json \(1 of your keys - nothing reads them once the stack is gone\)/, itemAt(outs, 1));
});

// O11 (two side-agent notes, 2026-11-04): a value typed into settings.json that .variables outranks (D4) was deleted by
// the next update and counted as moved; a warning alone still lost it. It stays where it was typed - it changes nothing a
// reader sees, since .variables wins - the line names both lengths (never a value) on every update until it is settled,
// it is no move, and no ledger row claims it.
// Mode v2 stage 2 (Task 4's ruling): settings.json is not the stack's file any more, so a value typed there is left byte
// for byte and the O11 '!! ... kept as typed ... outranks' line is gone with the put-back it fed; this test keeps the rest.
test('a settings.json value .variables outranks is left as typed, never counted as moved, and no ledger row claims it', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'project'], ['--scope', 'project', '--installed-only'], ['--scope', 'project', '--installed-only']],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                const file = path.join(repo, '.claude', 'settings.json');
                const s = json(file) || {};
                s.env = { ...(s.env || {}), ALFRED_CODE_HISTORY: '17' };
                fs.mkdirSync(path.dirname(file), { recursive: true });
                fs.writeFileSync(file, JSON.stringify(s, null, 2));
            }
            return { env: envIn(repo, 'settings.json'), vars: varsOf(repo), ledger: ledgerOf(repo).env || {} };
        },
    });
    for (const i of [1, 2])
    {
        assert.strictEqual(itemAt(steps, i).vars.ALFRED_CODE_HISTORY, itemAt(steps, 0).vars.ALFRED_CODE_HISTORY, `update ${i}: .variables keeps the value every reader used`);
        assert.strictEqual(itemAt(steps, i).env.ALFRED_CODE_HISTORY, '17', `update ${i}: the typed value stays in settings.json`);
        assert.ok(!Object.hasOwn(itemAt(steps, i).ledger['settings.json'] || {}, 'ALFRED_CODE_HISTORY'), `update ${i}: no ledger row claims the typed value`);
        assert.ok(!Object.hasOwn(itemAt(steps, i).ledger['settings.local.json'] || {}, 'ALFRED_CODE_HISTORY'), `update ${i}: no ledger row claims the typed value`);
        assert.doesNotMatch(itemAt(outs, i), /kept as typed/, `update ${i}: the removed O11 line`);
        assert.doesNotMatch(itemAt(outs, i), MOVED_LINE, `update ${i}: a kept value is no move`);
    }
});

// Final review I1: the kept value went back at the END of env (deleted by the move, then re-added), so the first update
// rewrote a settings.json whose only change was the key order. The env keeps its order and the file its bytes.
test('a value .variables outranks keeps its place between the user\'s own keys: settings.json is byte-identical after an update', POSIX_ONLY, () =>
{
    let typed = '';
    const { steps } = seedRun(['install', 'update', 'update'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'project'], ['--scope', 'project', '--installed-only'], ['--scope', 'project', '--installed-only']],
        each: (repo, i) =>
        {
            // Mode v2 stage 2: the install writes no settings.json, so the user's typed keys start the file.
            const file = path.join(repo, '.claude', 'settings.json');
            if (i === 0)
            {
                const s = json(file) || {};
                s.env = { USER_FIRST: 'a', ALFRED_CODE_HISTORY: '17', ...(s.env || {}), USER_LAST: 'z' };
                fs.mkdirSync(path.dirname(file), { recursive: true });
                typed = JSON.stringify(s, null, 2);
                fs.writeFileSync(file, typed);
            }
            return fs.readFileSync(file, 'utf8');
        },
    });
    assert.ok(/"ALFRED_CODE_HISTORY": "17"/.test(typed) && typed.indexOf('USER_FIRST') < typed.indexOf('ALFRED_CODE_HISTORY'));
    assert.strictEqual(itemAt(steps, 1), typed, 'the first update leaves settings.json byte-identical');
    assert.strictEqual(itemAt(steps, 2), typed, 'and so does the second');
});

// Task 19 matrix M9: an update over a malformed variables.json says what is wrong with it in one sentence - the file, the line and column, and that nothing
// was changed - never 'not writable'. The file stays byte for byte, the run still writes its other layers, and no line claims a seed or a move that did not happen.
for (const scope of ['project', 'local'])
{
    test(`a malformed variables.json is named with its line and column by the install pass at ${scope} scope, left byte for byte, with no seeded line`, POSIX_ONLY, () =>
    {
        const bad = '{ "Agents": [ "claude", }';
        const { outs, steps, codes } = seedRun(['install', 'update'], SEL, {
            plugins: PLUGINS, args: [['--scope', scope], ['--scope', scope, '--installed-only']],
            each: (repo, i) =>
            {
                const file = path.join(repo, '.alfred', 'variables.json');
                if (i === 0) fs.writeFileSync(file, bad);
                return { text: fs.readFileSync(file, 'utf8'), stamp: fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8') };
            },
        });
        const out = itemAt(outs, 1);
        assert.strictEqual(itemAt(codes, 1), 0);
        assert.strictEqual(itemAt(steps, 1).text, bad, 'variables.json is byte for byte what the user wrote');
        assert.match(out, /^ *(==> +)?!! variables: \.alfred\/variables\.json is not valid JSON \(line 1, column 25\) - fix it; the file is left as it is and \d+ key\(s\) wait for the next update\.$/m, out);
        assert.doesNotMatch(out, /variables\.json is not writable|nothing was written|nothing moved|nothing was changed/, out);
        assert.doesNotMatch(out, /variables\.json env:/, `no seeded or moved line for a file that was not written:\n${out}`);
        assert.match(itemAt(steps, 1).stamp, /^action: update$/m, 'the other layers are written');
    });
}

// An unreadable variables.json cannot be written either: its one line names the file and the reason, and no seeded line follows.
test('an unreadable variables.json draws one line and no seeded line', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () =>
{
    const { outs, steps, codes } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'project'], ['--scope', 'project', '--installed-only']],
        each: (repo, i) =>
        {
            const file = path.join(repo, '.alfred', 'variables.json');
            if (i === 0) fs.chmodSync(file, 0o000);
            const text = i === 0 ? '' : (fs.chmodSync(file, 0o600), fs.readFileSync(file, 'utf8'));
            return { text };
        },
    });
    const out = itemAt(outs, 1);
    assert.strictEqual(itemAt(codes, 1), 0);
    assert.match(out, /!! variables: \.alfred\/variables\.json cannot be read/, out);
    assert.doesNotMatch(out, /variables\.json env:/, `no seeded or moved line for a file that was not written:\n${out}`);
    assert.ok(itemAt(steps, 1).text.includes('"History"'), 'the file is the one the install wrote');
});

// Task 19 fix round 3. A variables.json the user broke by hand and then fixed must come back exactly as it was: the update over the broken file writes nothing, keeps no
// stack default in settings.local.json (which outranks the own file, so the next update would move it over the user's value), and keeps the stamp's variables.json rows.
const stampRowsOf = (stamp: string, key: string): string[] => (stamp.split('\n').find((l) => l.startsWith(`${key}: `)) ?? '').slice(key.length + 2).split(',').filter(Boolean);
for (const scope of ['local', 'project'])
{
    test(`a variables.json broken by hand, then fixed, keeps the user's value and the stamp's rows at ${scope} scope`, POSIX_ONLY, () =>
    {
        let good = '';
        const { steps, outs } = seedRun(['install', 'update', 'update'], SEL, {
            plugins: PLUGINS, args: [['--scope', scope], ['--scope', scope, '--installed-only'], ['--scope', scope, '--installed-only']],
            each: (repo, i) =>
            {
                const file = path.join(repo, '.alfred', 'variables.json');
                if (i === 0)
                {
                    const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
                    data.History = '9';
                    good = `${JSON.stringify(data, null, 2)}\n`;
                    fs.writeFileSync(file, good.replace('"History": "9"', '"History": "9",,'));
                }
                if (i === 1) fs.writeFileSync(file, good);
                const local = json(path.join(repo, '.claude', 'settings.local.json')) as SettingsFile | null;
                return { vars: fs.readFileSync(file, 'utf8'), env: local?.env ?? {}, rows: stampRowsOf(fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8'), 'managed-env').sort() };
            },
        });
        const [fresh, broken, fixed] = steps as { vars: string, env: Record<string, string>, rows: string[] }[];
        assert.ok(fresh!.rows.filter((r) => r.startsWith('variables.json:')).length > 5, 'the install ledgers its rows under variables.json');
        assert.deepStrictEqual(Object.keys(broken!.env).filter((k) => k !== 'ALFRED_CODE_HOOKS_OFF'), [], `no stack default is kept in settings.local.json while variables.json is broken: ${JSON.stringify(broken!.env)}`);
        assert.deepStrictEqual(broken!.rows, fresh!.rows, 'the stamp keeps its variables.json rows while the file cannot be read');
        // The user's own History=9 is no stack seed any more (its row held the seed's hash), so the run after the fix lets that one row go, as it would with no break at all.
        assert.deepStrictEqual(fixed!.rows, fresh!.rows.filter((r) => !r.startsWith('variables.json:ALFRED_CODE_HISTORY=')), 'and after the fix every row but the user\'s own value stays');
        assert.strictEqual((JSON.parse(fixed!.vars) as Record<string, string>).History, '9', `the user's History survives: ${itemAt(outs, 2)}`);
        assert.deepStrictEqual(Object.keys(fixed!.env).filter((k) => k !== 'ALFRED_CODE_HOOKS_OFF'), [], 'and no default shadows it');
        assert.match(itemAt(outs, 1), /not valid JSON \(line \d+, column \d+\)/);
    });
}

// Task 19 fix round 3: the lines that name variables.json are held until the write is known, and a write that happened prints them where they always stood -
// the seeded rows first, the hook switch-off row last (as before the hold, 3.28.0 and the commit before it).
for (const scope of ['project', 'local'])
{
    test(`a fresh install at ${scope} scope prints its env lines in the order they always had`, POSIX_ONLY, () =>
    {
        const { out } = seedRun('install', SEL, { plugins: PLUGINS, args: ['--scope', scope] });
        const lines = out.split('\n').filter((l) => / env: /.test(l)).map((l) => l.replace(/^==> +/, '').trim());
        const seeded = ['ALFRED_CODE_INSTRUMENT seeded (0)', 'ALFRED_CODE_CORRECTION_NUDGE seeded (log)', 'ALFRED_CODE_TURN_CHECK seeded (0)', 'ALFRED_CODE_SCORING seeded (1)',
            'ALFRED_CODE_SCORING_LEVEL seeded (80)', 'ALFRED_CODE_SCORING_OUTPUTS seeded (designer-plan)', 'ALFRED_CODE_SCORING_ROUNDS seeded (3)', 'ALFRED_CODE_HISTORY seeded (3)',
            'ALFRED_CODE_CONTEXT_WINDOW_FOR_1M seeded (400000)', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_300K seeded (280000)', 'ALFRED_CODE_CONTEXT_WINDOW_FOR_200K seeded (180000)',
            'ALFRED_CODE_CONTEXT_WINDOW_DEFAULT seeded (180000)', 'ALFRED_CODE_MAXIMUM_RUN_AGENTS seeded (5)', 'ALFRED_CODE_MEMORY seeded (default)',
            'ALFRED_CODE_FRESH_SESSION_AFTER_HOURS seeded (cache)', `ALFRED_CODE_DOCS_VERSIONING seeded (${scope === 'local' ? 'local' : 'git'})`].map((l) => `variables.json env: ${l}`);
        assert.deepStrictEqual(lines.slice(0, -1), seeded, lines.join('\n'));
        assert.strictEqual(lines[lines.length - 1], 'settings.local.json env: ALFRED_CODE_HOOKS_OFF seeded (empty - every hook runs)');
    });
}

// Task 19 fix round 4. A variables.json the user cannot read for a while (a permission change, a sync tool holding it) is the malformed file's twin: the update over it writes
// nothing, keeps no stack default in settings.local.json and keeps the stamp's rows, so the value the user set is there again once the file reads.
const ROOTLESS = { skip: process.platform === 'win32' || process.getuid?.() === 0 };
for (const scope of ['local', 'project'])
{
    test(`a variables.json that cannot be read, then can, keeps the user's value and the stamp's rows at ${scope} scope`, ROOTLESS, () =>
    {
        const stats: { env: Record<string, string>, rows: string[] }[] = [];
        let after = '';
        const { outs } = seedRun(['install', 'update', 'update'], SEL, {
            plugins: PLUGINS, args: [['--scope', scope], ['--scope', scope, '--installed-only'], ['--scope', scope, '--installed-only']],
            each: (repo, i) =>
            {
                const file = path.join(repo, '.alfred', 'variables.json');
                const local = json(path.join(repo, '.claude', 'settings.local.json')) as SettingsFile | null;
                stats.push({ env: local?.env ?? {}, rows: stampRowsOf(fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8'), 'managed-env').sort() });
                if (i === 0)
                {
                    const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
                    data.History = '9';
                    fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
                    fs.chmodSync(file, 0o000);
                }
                if (i === 1) fs.chmodSync(file, 0o600);
                if (i === 2) after = fs.readFileSync(file, 'utf8');
                return null;
            },
        });
        const [fresh, unreadable, fixed] = stats;
        const out = itemAt(outs, 1);
        assert.match(out, /!! variables: \.alfred\/variables\.json cannot be read - fix it; the file is left as it is and \d+ key\(s\) wait for the next update\./, out);
        assert.doesNotMatch(out, /not writable|variables\.json env:/, out);
        assert.deepStrictEqual(Object.keys(unreadable!.env).filter((k) => k !== 'ALFRED_CODE_HOOKS_OFF'), [], `no stack default is kept in settings.local.json while variables.json cannot be read: ${JSON.stringify(unreadable!.env)}`);
        assert.deepStrictEqual(unreadable!.rows, fresh!.rows, 'the stamp keeps its variables.json rows');
        assert.deepStrictEqual(fixed!.rows, fresh!.rows.filter((r) => !r.startsWith('variables.json:ALFRED_CODE_HISTORY=')), 'and after it reads again every row but the user\'s own value stays');
        assert.strictEqual((JSON.parse(after) as Record<string, string>).History, '9', `the user's History survives: ${itemAt(outs, 2)}`);
        assert.deepStrictEqual(Object.keys(fixed!.env).filter((k) => k !== 'ALFRED_CODE_HOOKS_OFF'), [], 'and no default shadows it');
    });
}

// A value the user changed is the user's, and it lives in variables.json: the ledger's line names that file, not settings.local.json.
test('the ledger line for a key the user changed names variables.json, where the value lives', POSIX_ONLY, () =>
{
    const { outs } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, args: [['--scope', 'project'], ['--scope', 'project', '--installed-only']],
        each: (repo, i) =>
        {
            const file = path.join(repo, '.alfred', 'variables.json');
            if (i === 0) { const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>; data.History = '9'; fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`); }
            return null;
        },
    });
    const out = itemAt(outs, 1);
    assert.match(out, /^ *(==> +)?variables\.json env: ALFRED_CODE_HISTORY changed since the stack wrote it - yours from here on, kept \(1 chars\)$/m, out);
    assert.doesNotMatch(out, /settings\.local\.json env: ALFRED_CODE_HISTORY changed/, out);
});

// The ledger's 'changed since the stack wrote it' line names the file the value ends in. A value of two lines cannot be held by
// variables.json, so it stays in settings.local.json and the line names that file; a one-line value the user changed moves, and
// the line names variables.json.
const CHANGED_LINE = (file: string): RegExp => new RegExp(`^ *(==> +)?${file.replaceAll('.', '\\.')} env: ALFRED_CODE_HISTORY changed since the stack wrote it - yours from here on, kept \\(\\d+ chars\\)$`, 'm');
for (const { value, home, other } of [{ value: '9\n9', home: 'settings.local.json', other: 'variables.json' }, { value: '9', home: 'variables.json', other: 'settings.local.json' }])
{
    test(`the ledger line for a changed value names the file it ends in: ${JSON.stringify(value)} is in ${home}`, POSIX_ONLY, () =>
    {
        const { outs, steps } = seedRun(['install', 'update'], SEL, {
            plugins: PLUGINS, args: [['--scope', 'local'], ['--scope', 'local', '--installed-only']],
            each: (repo, i) =>
            {
                if (i === 0)
                {
                    const file = path.join(repo, '.claude', 'settings.local.json');
                    const data = (json(file) || {}) as SettingsFile;
                    data.env = { ...(data.env || {}), ALFRED_CODE_HISTORY: value };
                    fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
                }
                return i === 1 ? { local: envIn(repo, 'settings.local.json').ALFRED_CODE_HISTORY ?? null, held: varsOf(repo).ALFRED_CODE_HISTORY ?? null } : null;
            },
        });
        const out = itemAt(outs, 1);
        const after = itemAt(steps, 1) as { local: string | null, held: string | null };
        assert.strictEqual(home === 'settings.local.json' ? after.local : after.held, value, `the value is in ${home}: ${JSON.stringify(after)}`);
        assert.match(out, CHANGED_LINE(home), out);
        assert.doesNotMatch(out, CHANGED_LINE(other), out);
    });
}

// An uninstall over a variables.json it cannot read leaves the file and says why, once, in the run's output.
test('uninstall over an unreadable variables.json says the stack\'s keys stayed because it cannot be read', { skip: process.platform === 'win32' || (process.getuid && process.getuid() === 0) }, () =>
{
    let file = '';
    try
    {
        const { outs, steps } = seedRun(['install', 'uninstall'], SEL, {
            plugins: PLUGINS, args: [['--scope', 'project'], ['--scope', 'project']],
            each: (repo, i) =>
            {
                file = heldFile(dataOf(repo));
                if (i === 0) { fs.chmodSync(file, 0o000); return null; }
                fs.chmodSync(file, 0o600);
                return fs.readFileSync(file, 'utf8');
            },
        });
        const out = itemAt(outs, 1);
        assert.strictEqual(out.split('\n').filter((l) => /variables\.json cannot be read - the stack's keys stay in it/.test(l)).length, 1, out);
        assert.match(String(itemAt(steps, 1)), /"ScoringLevel": "80"/, 'the keys stayed in the file');
    }
    finally { try { fs.chmodSync(file, 0o600); } catch { /* the sandbox is gone */ } }
});
