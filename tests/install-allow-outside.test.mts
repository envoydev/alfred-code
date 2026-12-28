// install-allow-outside.test.mts - an update over a real v3.28.0 install, for the AllowWriteOutside key (update-command rule: the change names a READER of the old state).
// The 3.28.0 install keeps the env list a user put in settings.local.json; this tree's guard still reads it, merges the key in only where git does not track variables.json,
// reads a 3.28.0 `.variables` line as no key, and a second update leaves the key as written. The 3.28.0 tree is one `git archive` (releaseExport); no tag, no run.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite, scrubbed, testGitEnv, verdictOf } from '../scripts/hook-test-env.mts';
import { runHook } from '../scripts/hook-inprocess.mts';
import { releaseExport, seedRun, skipWithout } from '../scripts/seed-sandbox.mts';
import { envRows } from '../scripts/variables-env.mts';
import { ALLOW_OUTSIDE_ENV, ALLOW_OUTSIDE_KEY, ALLOW_OUTSIDE_TRACKED_NOTE } from '../stack/hooks/layout.mts';
isolateHookSuite({ ownTmp: true });

const ROOT = path.join(import.meta.dirname, '..');
const SEL = 'skill markdown-style\n';
const ENV_KEY = 'ALFRED_CODE_ALLOW_WRITE_OUTSIDE';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.28.0', scope: 'project', enabled: true }]);
const installerOf = (dir: string): string => path.join(dir, 'scripts', 'install', 'alfred-code.js');
// The `over(scope)` shape of install-variables-convert.test.mts: the 3.28.0 install from its own export, then `updates` runs of this tree's installer.
const over = (scope: string, updates: number, tag = 'v3.28.0') =>
{
    const old = releaseExport(tag) ?? ROOT;
    return {
        plugins: PLUGINS, seed: [installerOf(old), ...Array<string>(updates).fill(installerOf(ROOT))], source: [old, ...Array<string>(updates).fill(ROOT)],
        args: [['--scope', scope], ...Array.from({ length: updates }, () => ['--scope', scope, '--installed-only'])],
    };
};

const readOr = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const settingsOf = (repo: string): string => path.join(repo, '.claude', 'settings.local.json');
const variablesOf = (repo: string): string => path.join(repo, '.alfred', 'variables.json');
// The two sibling folders of the repo, inside the sandbox's own folder.
const siblings = (repo: string) => ({ sibA: path.join(path.dirname(repo), 'sibA'), sibB: path.join(path.dirname(repo), 'sibB') });
const git = (repo: string, ...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', env: testGitEnv() });
const ignoredExit = (repo: string, rel: string): number | null => git(repo, 'check-ignore', '-q', '--', rel).status;
const keyOf = (repo: string): unknown => (JSON.parse(readOr(variablesOf(repo)) ?? '{}') as Record<string, unknown>)[ALLOW_OUTSIDE_KEY];

// One Write of `<dir>/x` through this tree's cross-project guard, as Claude Code runs it: the project is the repo, and the settings env reaches the hook.
function verdict(repo: string, dir: string, listed: string | null): string | number
{
    const work = path.dirname(repo);
    const env: NodeJS.ProcessEnv = { ...scrubbed(), HOME: work, USERPROFILE: work, CLAUDE_PROJECT_DIR: repo };
    for (const name of ['CLAUDE_CONFIG_DIR', 'CLAUDE_PLUGIN_ROOT', ENV_KEY]) delete env[name];
    if (listed !== null) env[ENV_KEY] = listed;
    const payload = { cwd: repo, session_id: 'allow-outside', hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(dir, 'x'), content: 'x\n' } };
    return verdictOf(runHook('guard-cross-project-write.js', payload, { env, cwd: repo }));
}
// The key's row in the env view (status and validate), as this tree reads the project.
function viewOf(repo: string)
{
    const work = path.dirname(repo);
    return envRows({ root: repo, catalog: path.join(ROOT, 'meta', 'environment.json'), migrations: path.join(ROOT, 'meta', 'migrations.json'), env: { HOME: work, CLAUDE_CONFIG_DIR: path.join(work, 'acct') } });
}
const rowOf = (repo: string): { state: string; detail: string; value: string } | undefined => viewOf(repo).rows.find((row) => row.key === ALLOW_OUTSIDE_KEY);

interface Step
{
    planted?: string; settings?: string | null; keyBefore?: unknown; ignored?: number | null;
    plain?: Array<string | number>; merged?: Array<string | number>; committed?: Array<string | number>; row?: ReturnType<typeof rowOf>; keyAfter?: unknown; sibB?: string;
}

for (const scope of ['local', 'project'])
{
    test(`update over v3.28.0: the env list still opens, the key merges in where the file is untracked, and a second update keeps the key (${scope} scope)`, skipWithout('v3.28.0'), () =>
    {
        const tracked = scope === 'project';
        const { steps, outs } = seedRun<null, Step>(['install', 'update', 'update'], SEL, {
            ...over(scope, 2),
            each: (repo, step): Step =>
            {
                const { sibA, sibB } = siblings(repo);
                if (step === 0)
                {
                    // The old state a user kept: the env list in the settings file, and two folders beside the repo.
                    fs.mkdirSync(sibA);
                    fs.mkdirSync(sibB);
                    const file = settingsOf(repo);
                    const held = JSON.parse(readOr(file) ?? '{}') as { env?: Record<string, string> };
                    held.env = { ...(held.env ?? {}), [ENV_KEY]: sibA };
                    fs.mkdirSync(path.dirname(file), { recursive: true });
                    fs.writeFileSync(file, `${JSON.stringify(held, null, 2)}\n`);
                    return { planted: fs.readFileSync(file, 'utf8') };
                }
                if (step === 1)
                {
                    const settings = readOr(settingsOf(repo));
                    const keyBefore = keyOf(repo);
                    const ignored = ignoredExit(repo, '.alfred/variables.json');
                    const plain = [verdict(repo, sibA, sibA), verdict(repo, sibB, sibA)];
                    // The key, added by a rewrite through JSON.parse as a user's editor would leave it.
                    const data = JSON.parse(fs.readFileSync(variablesOf(repo), 'utf8')) as Record<string, unknown>;
                    data[ALLOW_OUTSIDE_KEY] = [sibB];
                    fs.writeFileSync(variablesOf(repo), `${JSON.stringify(data, null, 2)}\n`);
                    const merged = [verdict(repo, sibA, sibA), verdict(repo, sibB, sibA)];
                    if (!tracked) return { settings, keyBefore, ignored, plain, merged, row: rowOf(repo) };
                    // The team's file: committed, so git tracks it.
                    assert.strictEqual(git(repo, 'add', '--', '.alfred/variables.json').status, 0, 'the project-scope file is not git-ignored');
                    assert.strictEqual(git(repo, 'commit', '-q', '-m', 'the team file', '--', '.alfred/variables.json').status, 0);
                    return { settings, keyBefore, ignored, plain, merged, committed: [verdict(repo, sibA, sibA), verdict(repo, sibB, sibA)], row: rowOf(repo) };
                }
                return { sibB, settings: readOr(settingsOf(repo)), keyAfter: keyOf(repo), [tracked ? 'committed' : 'merged']: [verdict(repo, sibA, sibA), verdict(repo, sibB, sibA)], row: rowOf(repo) };
            },
        });
        const [planted, first, second] = steps as [Step, Step, Step];
        const { settings: onFirst } = first;
        assert.strictEqual(onFirst, planted.planted, `the settings file is byte for byte as planted\n${outs[1]}`);
        assert.strictEqual(first.keyBefore, undefined, 'the 3.28.0 conversion wrote variables.json with no AllowWriteOutside');
        assert.strictEqual(first.ignored, tracked ? 1 : 0, `variables.json is ${tracked ? 'not ' : ''}git-ignored at ${scope} scope`);
        assert.deepStrictEqual(first.plain, [0, 'ask'], 'the env list opens sibA and sibB still asks');
        assert.deepStrictEqual(first.merged, [0, 0], 'an untracked variables.json merges its key in: sibA from the env, sibB from the key');
        if (tracked)
        {
            assert.deepStrictEqual(first.committed, [0, 'ask'], 'a committed variables.json opens nothing: sibB asks, the env list still opens sibA');
            assert.deepStrictEqual([first.row?.state, first.row?.detail], ['invalid', ALLOW_OUTSIDE_TRACKED_NOTE], 'the env view says the key is ignored');
        }
        else assert.deepStrictEqual([first.row?.state, first.row?.detail], ['other', ''], 'the env view lists the key as in use');
        // The second update: the writer keeps a key outside the catalog, and the verdicts hold.
        assert.deepStrictEqual(second.keyAfter, [second.sibB], 'the key is still [sibB], as written');
        assert.strictEqual(second.settings, planted.planted, 'the settings file is still as planted');
        assert.deepStrictEqual(tracked ? second.committed : second.merged, tracked ? [0, 'ask'] : [0, 0], `the verdicts of step 1 hold after the second update (${outs[2]})`);
        assert.deepStrictEqual([second.row?.state, second.row?.detail], tracked ? ['invalid', ALLOW_OUTSIDE_TRACKED_NOTE] : ['other', ''], 'the env view after the second update');
    });
}

for (const scope of ['local', 'project'])
{
    test(`update over v3.28.0: a hand-written .variables line for the env name is never moved into the key (${scope} scope)`, skipWithout('v3.28.0'), () =>
    {
        const { steps, outs } = seedRun<null, { old?: string | null; keyAfter?: unknown; json?: string | null; verdict?: string | number; sibB?: string; notes?: string[] }>(['install', 'update'], SEL, {
            ...over(scope, 1),
            each: (repo, step) =>
            {
                const { sibB } = siblings(repo);
                if (step === 0)
                {
                    fs.mkdirSync(sibB);
                    const old = path.join(repo, '.alfred', '.variables');
                    fs.writeFileSync(old, `${readOr(old) ?? ''}${ENV_KEY}=${sibB}\n`);
                    return { old: readOr(old) };
                }
                return { sibB, notes: viewOf(repo).notes, json: readOr(variablesOf(repo)), keyAfter: keyOf(repo), verdict: verdict(repo, sibB, null) };
            },
        });
        assert.ok(steps[0]?.old?.includes(`${ENV_KEY}=`), 'the 3.28.0 file holds the hand-written line');
        const after = steps[1];
        assert.ok(after?.json !== null && after?.json !== undefined, `the update wrote variables.json\n${outs[1]}`);
        assert.strictEqual(after.keyAfter, undefined, 'variables.json holds no AllowWriteOutside');
        // The conversion keeps the line as the user wrote it, under the env name, which the reader never reads (the status note says so).
        const kept = JSON.parse(after.json) as Record<string, unknown>;
        assert.strictEqual(Object.keys(kept).some((name) => name.toLowerCase() === ALLOW_OUTSIDE_KEY.toLowerCase()), false, 'no key spelled as AllowWriteOutside, in any case');
        assert.strictEqual(kept[ALLOW_OUTSIDE_ENV], after.sibB, 'the env-named key is kept with the folder the old line named');
        // layout-variables.mts fileNotes: `!! variables: <key> in <file label> is not read - list the folders as "AllowWriteOutside": [...]`.
        const note = after.notes?.find((line) => line.startsWith(`!! variables: ${ALLOW_OUTSIDE_ENV} in `));
        assert.ok(note?.endsWith(` is not read - list the folders as "${ALLOW_OUTSIDE_KEY}": [...]`), `the env view names the env-named key as not read: ${JSON.stringify(after.notes)}`);
        assert.strictEqual(after.verdict, 'ask', 'the guard asks for the folder the old line named');
    });
}
