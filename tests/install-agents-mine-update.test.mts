// One developer's own agents value across an update from a real 3.28.0 install: the 3.28.0 installer runs from its own release
// export, then this tree's `update --installed-only`, as /alfred-code:update does. Each run is a child process the sandbox waits for.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { releaseExport, scrubStackEnv, seedRun, skipWithout } from '../scripts/seed-sandbox.mts';
import { hasMarker } from '../scripts/install/native-rules.mts';

const ROOT = path.join(import.meta.dirname, '..');
const SEL = 'skill markdown-style\nrule markdown-docs\n';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.28.0', scope: 'project', enabled: true }]);
const installerOf = (dir: string): string => path.join(dir, 'scripts', 'install', 'alfred-code.js');
// Step 0 installs with the release's own installer and source; each later step is this tree's update, with `more[i]` added.
const over = (scope: string, more: string[][]) =>
{
    const old = releaseExport('v3.28.0') ?? ROOT;
    return {
        plugins: PLUGINS, seed: [installerOf(old), ...more.map(() => installerOf(ROOT))], source: [old, ...more.map(() => ROOT)],
        args: [['--scope', scope], ...more.map((flags) => ['--scope', scope, '--installed-only', ...flags])],
    };
};

const LOCAL = '.claude/settings.local.json';
const TEAM_JSON = '.alfred/variables.json';
const KEY = 'ALFRED_CODE_AGENTS';
const read = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const git = (repo: string, ...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
const commit = (repo: string, rel: string): void =>
{
    git(repo, 'add', '-f', '--', rel);
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'team variables');
};
const excludeFile = (repo: string): string => path.join(repo, '.git', 'info', 'exclude');
const exclude = (repo: string, line: string): void => fs.appendFileSync(excludeFile(repo), `\n${line}\n`);
const ignored = (repo: string, rel: string): number | null => spawnSync('git', ['check-ignore', '-q', '--', rel], { cwd: repo }).status;
const localEnv = (repo: string): Record<string, string> => (JSON.parse(read(path.join(repo, LOCAL)) ?? '{}') as { env?: Record<string, string> }).env ?? {};
// The developer's hand edit: the one key added to the file's env, git ignoring the file.
const handSet = (repo: string, value: string): void =>
{
    const file = path.join(repo, LOCAL);
    const data = JSON.parse(read(file) ?? '{}') as { env?: Record<string, string> };
    fs.writeFileSync(file, `${JSON.stringify({ ...data, env: { ...data.env, [KEY]: value } }, null, 2)}\n`);
    exclude(repo, LOCAL);
};
// The rule copies the stack wrote for Claude Code, by their marker line.
const nativeCopies = (repo: string): string[] =>
{
    const dir = path.join(repo, '.claude', 'rules');
    return (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((name) => hasMarker(read(path.join(dir, name)) ?? ''));
};
// A walk's script as the walk runs it, in the sandbox's account.
const walk = (repo: string, script: string, args: string[]): string =>
{
    const work = path.dirname(repo);
    const env = scrubStackEnv({ ...process.env, HOME: work, CLAUDE_CONFIG_DIR: path.join(work, 'acct') });
    const got = spawnSync(process.execPath, [path.join(ROOT, 'scripts', script), ...args], { cwd: repo, env, encoding: 'utf8' });
    assert.strictEqual(got.status, 0, `${script}: ${got.stderr}`);
    return got.stdout;
};
const preflightAgents = (repo: string): string[] =>
{
    const compare = path.join(path.dirname(repo), 'compare.json');
    fs.writeFileSync(compare, '{"files":[]}');
    return walk(repo, 'update-preflight.js', ['--snapshot', ROOT, '--root', repo, '--fixture', compare]).split('\n').filter((l) => /^(agents|team):/.test(l));
};
const shownAgents = (repo: string): string[] => walk(repo, 'variables.js', ['agents', '--root', repo]).split('\n').filter((l) => /^(agents|team):/.test(l));

test('v3.28.0: a team project with a hand-set value - the update keeps it, serves it, and the preflight names it', skipWithout('v3.28.0'), () =>
{
    const { steps, outs } = seedRun(['install', 'update'], SEL, { ...over('local', [[]]),
        each: (repo, i) =>
        {
            if (i === 0)
            {
                commit(repo, '.alfred/.variables');
                handSet(repo, 'cursor');
            }
            return {
                team: read(path.join(repo, '.alfred', '.variables')), mine: localEnv(repo)[KEY], native: nativeCopies(repo),
                changed: git(repo, 'status', '--porcelain', '--untracked-files=no'), agents: i === 0 ? [] : preflightAgents(repo),
            };
        } });
    const before = steps[0]!;
    const after = steps[1]!;
    assert.ok(before.native.length > 0, 'the 3.28.0 install wrote rule copies for Claude Code');
    assert.strictEqual(after.mine, 'cursor', outs[1]);
    assert.deepStrictEqual(after.native, [], outs[1]);
    assert.strictEqual(after.agents.length, 1, after.agents.join('\n'));
    assert.match(String(after.agents[0]), /^agents: .*yours cursor\)$/);
    assert.strictEqual(after.changed, '', outs[1]);
    assert.strictEqual(after.team, before.team);
});

test('v3.28.0: a project-scope install whose variables.json another rule ignores, with a hand-set value - the update keeps it, the preflight and the walk stay', skipWithout('v3.28.0'), () =>
{
    const { steps, outs } = seedRun(['install', 'update'], SEL, { ...over('project', [[]]),
        each: (repo, i) =>
        {
            if (i === 0)
            {
                exclude(repo, '.alfred/');
                handSet(repo, 'cursor');
                return null;
            }
            return { mine: localEnv(repo)[KEY], ignored: ignored(repo, TEAM_JSON), json: read(path.join(repo, TEAM_JSON)), preflight: preflightAgents(repo), shown: shownAgents(repo) };
        } });
    const after = steps[1]!;
    // Under an ignored variables.json the update converts nothing: the 3.28.0 `.variables` stays the held file.
    assert.strictEqual(after.ignored, 0, 'git ignores variables.json');
    assert.strictEqual(after.json, null, outs[1]);
    assert.strictEqual(after.mine, 'cursor', outs[1]);
    assert.strictEqual(after.preflight.length, 1, after.preflight.join('\n'));
    assert.match(String(after.preflight[0]), /^agents: cursor \(saved\)$/);
    assert.strictEqual(after.shown.length, 1, after.shown.join('\n'));
    assert.doesNotMatch(String(after.shown[0]), /yours/);
});

test('v3.28.0: the value an update wrote under an ignored variables.json shows as yours once the team commits the file, and --agents-mine team removes it', skipWithout('v3.28.0'), () =>
{
    // Step 1 writes the value while the folder is ignored. The rule then goes, step 2 makes variables.json (nothing could before), the
    // team commits it, step 3 runs in what is now a team project, and step 4 takes the value back.
    const { steps, outs } = seedRun(['install', 'update', 'update', 'update', 'update'], SEL, { ...over('project', [['--agents', 'cursor'], [], [], ['--agents-mine', 'team']]),
        each: (repo, i) =>
        {
            if (i === 0)
            {
                exclude(repo, '.alfred/');
                exclude(repo, LOCAL);
                return null;
            }
            const state = { mine: localEnv(repo)[KEY], json: read(path.join(repo, TEAM_JSON)), shown: shownAgents(repo) };
            if (i === 1) fs.writeFileSync(excludeFile(repo), String(read(excludeFile(repo))).replace('\n.alfred/\n', '\n'));
            if (i === 2) commit(repo, TEAM_JSON);
            return state;
        } });
    const written = steps[1]!;
    const converted = steps[2]!;
    const joined = steps[3]!;
    const removed = steps[4]!;
    assert.strictEqual(written.mine, 'cursor', outs[1]);
    assert.strictEqual(written.json, null, outs[1]);
    assert.strictEqual(converted.mine, 'cursor', outs[2]);
    assert.ok(converted.json !== null && !converted.json.includes('"Agents"'), String(converted.json));
    assert.strictEqual(joined.shown[0], 'agents: cursor (yours, .claude/settings.local.json)', joined.shown.join('\n'));
    assert.strictEqual(joined.shown[1], 'team: absent - read as claude,cursor', joined.shown.join('\n'));
    assert.strictEqual(joined.mine, 'cursor', outs[3]);
    assert.strictEqual(removed.mine, undefined, outs[4]);
    assert.strictEqual(removed.json, converted.json, 'the team file is unchanged');
});
