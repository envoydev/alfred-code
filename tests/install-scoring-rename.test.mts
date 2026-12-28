// 3.11.0's scoring rename (mode v2 stage 1): what an update migrates - the dead session state under the old names, the
// four variables in every file that holds them, the skill override and the seat deny, and a tracked .variables a
// local-scope run must not write.
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { variablesOf } from '../stack/hooks/layout.mts';
import { seedRun, POSIX_ONLY, outAt, stepAt } from '../scripts/seed-sandbox.mts';
import { heldFile, heldValues } from './variables-fixture.mts';

// What a JSON file read from disk holds: the shape is the file's, not the type's.
type Json = ReturnType<typeof JSON.parse>;
// What the `each` callbacks answer at the second step: the loader's values and the three files' texts, the two settings files, the tracked file's bytes.
interface Held { values: Record<string, string | undefined>; texts: string[] }
interface Settings { shared: Json; local: Json }
interface Tracked { bytes: Buffer; localEnv: Json; value: string | undefined }

const SEL = 'skill markdown-style\n';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '2.0.0', scope: 'local', enabled: true }]);
const SESSIONS = (repo: string): string => path.join(repo, '.alfred', 'state', 'sessions');
const GONE = ['SCORER-s1', 'SCORER-HELD-s1', 'SCORER-NOTED-s1', '.alfred-sweep-SCORER-', 'scorer'];
const KEPT = ['SCORER_s1', 'SCORING-s1', 'scoring', 'scorer-notes', 'scorers', 'scorer.bak', 'xSCORER-s1', 'AUTO-RUN-s1'];
const readJson = (file: string): Json => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
const writeJson = (file: string, v: unknown): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(v, null, 2)}\n`); };
const OLD = /ALFRED_CODE_SCORER/;
// The file an older install held: this tree's install writes variables.json, so the case turns it into the dotenv .variables of 3.28.0
// and earlier (the same values but the scoring keys, then `extra` lines) - the old state the update must carry on reading. Returns its path.
const asOldInstall = (repo: string, extra: string): string =>
{
    const dir = path.join(repo, '.alfred');
    const values = Object.entries(heldValues(dir)).filter(([key]) => !/^ALFRED_CODE_SCOR(?:ING|ER)_(?:LEVEL|OUTPUTS)$/.test(key));
    fs.rmSync(heldFile(dir));
    const old = path.join(dir, '.variables');
    fs.writeFileSync(old, `${values.map(([key, value]) => `${key}=${value}`).join('\n')}\n${extra}`);
    return old;
};

test('an update removes the session state written under the old names, and nothing beside it', POSIX_ONLY, () =>
{
    const { outs, result } = seedRun(['install', 'update', 'update'], SEL, {
        plugins: PLUGINS,
        each: (repo, i) =>
        {
            if (i !== 0) return null;
            fs.mkdirSync(path.join(SESSIONS(repo), 'scorer', 's1'), { recursive: true });
            fs.writeFileSync(path.join(SESSIONS(repo), 'scorer', 's1', 'draft.md'), '# draft');
            fs.mkdirSync(path.join(SESSIONS(repo), 'scoring', 's1'), { recursive: true });
            for (const n of [...GONE, ...KEPT]) if (!fs.existsSync(path.join(SESSIONS(repo), n))) fs.writeFileSync(path.join(SESSIONS(repo), n), 'on\n');
            return null;
        },
        inspect: (repo) => fs.readdirSync(SESSIONS(repo)),
    });
    for (const n of GONE) assert.ok(!result.includes(n), `${n} is gone`);
    for (const n of KEPT) assert.ok(result.includes(n), `${n} stays`);
    assert.match(outAt(outs, 1), /state: scoring session entries from before the rename removed: 5/);
    assert.doesNotMatch(outAt(outs, 2), /from before the rename/, 'a second update finds nothing');
});

test('the removal takes a link, never its target, and a sessions path that is a file stops nothing', POSIX_ONLY, () =>
{
    let target = '';
    const { outs, result } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS,
        prepare: (_repo, work) => { target = path.join(work, 'kept'); fs.mkdirSync(target); fs.writeFileSync(path.join(target, 'keep.md'), 'keep'); },
        each: (repo, i) => { if (i === 0) { fs.mkdirSync(SESSIONS(repo), { recursive: true }); fs.symlinkSync(target, path.join(SESSIONS(repo), 'scorer')); } return null; },
        inspect: (repo) => ({ link: fs.existsSync(path.join(SESSIONS(repo), 'scorer')) || isLink(path.join(SESSIONS(repo), 'scorer')), kept: fs.readFileSync(path.join(target, 'keep.md'), 'utf8') }),
    });
    assert.deepStrictEqual(result, { link: false, kept: 'keep' });
    assert.match(outAt(outs, 1), /removed: 1/);

    const second = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS,
        each: (repo, i) =>
        {
            if (i === 0) { fs.rmSync(SESSIONS(repo), { recursive: true, force: true }); fs.mkdirSync(path.dirname(SESSIONS(repo)), { recursive: true }); fs.writeFileSync(SESSIONS(repo), 'not a folder\n'); }
            return null;
        },
        inspect: (repo) => fs.readFileSync(SESSIONS(repo), 'utf8'),
    });
    assert.deepStrictEqual(second.codes, [0, 0]);
    assert.strictEqual(second.result, 'not a folder\n');
    assert.doesNotMatch(outAt(second.outs, 1), /from before the rename/);
});
const isLink = (p: string): boolean => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

test('a project with no state folder logs nothing', POSIX_ONLY, () =>
{
    const { outs } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS,
        each: (repo, i) => { if (i === 0) fs.rmSync(path.join(repo, '.alfred', 'state'), { recursive: true, force: true }); return null; },
    });
    assert.doesNotMatch(outAt(outs, 1), /from before the rename/);
});

// Characterization: the existing rename passes, driven by the four rename rows of meta/migrations.json.
test('an update renames the four variables in every file that holds them', POSIX_ONLY, () =>
{
    const { steps } = seedRun<null, Held | null>(['install', 'update'], SEL, {
        plugins: PLUGINS,
        each: (repo, i) =>
        {
            const vars = path.join(repo, '.alfred', '.variables');
            const local = path.join(repo, '.claude', 'settings.local.json');
            const shared = path.join(repo, '.claude', 'settings.json');
            if (i === 0)
            {
                // as an older install holds them: no new key in the file this tree's install seeded, so none shadows a planted old one
                asOldInstall(repo, 'ALFRED_CODE_SCORER_LEVEL=90\n');
                const l = readJson(local); l.env = { ...(l.env || {}), ALFRED_CODE_SCORER_ROUNDS: '5' }; writeJson(local, l);
                const s = readJson(shared); s.env = { ...(s.env || {}), ALFRED_CODE_SCORER_OUTPUTS: 'root-cause' }; writeJson(shared, s);
                return null;
            }
            const env = { CLAUDE_CONFIG_DIR: path.join(repo, '..', 'acct') };
            return {
                values: variablesOf(repo, { env, layers: 'files' }).values,
                texts: [vars, local, shared].map((f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '')),
            };
        },
    });
    const after = stepAt(steps, 1);
    assert.ok(after !== null, 'step 1 answered');
    assert.strictEqual(after.values.ALFRED_CODE_SCORING_LEVEL, '90');
    assert.strictEqual(after.values.ALFRED_CODE_SCORING_ROUNDS, '5');
    assert.strictEqual(after.values.ALFRED_CODE_SCORING_OUTPUTS, 'root-cause');
    for (const t of after.texts) assert.doesNotMatch(t, OLD, t);
});

test('skillOverrides follow, and the seat deny a renamed seat left goes', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun<null, Settings | null>(['install', 'update'], SEL, {
        plugins: PLUGINS,
        each: (repo, i) =>
        {
            const shared = path.join(repo, '.claude', 'settings.json');
            if (i === 0)
            {
                const s = readJson(shared);
                s.skillOverrides = { ...(s.skillOverrides || {}), 'mode-output-scorer': 'off', 'markdown-style': 'off' };   // legacy
                s.permissions = { ...(s.permissions || {}) };
                s.permissions.deny = [...(s.permissions.deny || []).filter((r: string) => !/output-scor/.test(r)), 'Agent(alfred-code:output-scorer)'];   // legacy
                writeJson(shared, s);
                return null;
            }
            return { shared: readJson(shared), local: readJson(path.join(repo, '.claude', 'settings.local.json')) };
        },
    });
    // The skillOverrides key is re-keyed where it sits (Ruling 14); the run's seat denies land in settings.local.json at
    // every scope since mode v2 stage 2.
    const step = stepAt(steps, 1);
    assert.ok(step !== null, 'step 1 answered');
    const { shared: s, local } = step;
    assert.strictEqual(s.skillOverrides['mode-output-scoring'], 'off', outAt(outs, 1));
    assert.strictEqual(s.skillOverrides['markdown-style'], 'off');
    assert.ok(!Object.hasOwn(s.skillOverrides, 'mode-output-scorer'));   // legacy
    for (const file of [s, local]) assert.ok(!((file.permissions || {}).deny || []).some((r: string) => /^Agent\(alfred-code:output-scor/.test(r)), JSON.stringify(file.permissions));   // legacy and new spelling: no seat row
});

test('a local-scope update over a tracked .variables leaves the file alone', POSIX_ONLY, () =>
{
    const git = (repo: string, ...a: string[]): Buffer => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: repo, stdio: 'pipe' });
    const { steps } = seedRun<null, Buffer | Tracked>(['install', 'update'], SEL, {
        plugins: PLUGINS,
        args: [['--scope', 'project'], ['--scope', 'local']],
        each: (repo, i) =>
        {
            const vars = path.join(repo, '.alfred', '.variables');
            const local = path.join(repo, '.claude', 'settings.local.json');
            if (i === 0)
            {
                asOldInstall(repo, 'ALFRED_CODE_SCORER_LEVEL=90\n');
                git(repo, 'add', '-f', '--', vars);
                git(repo, 'commit', '-qm', 'vars');
                return fs.readFileSync(vars);
            }
            return { bytes: fs.readFileSync(vars), localEnv: readJson(local).env || {},
                value: variablesOf(repo, { env: { CLAUDE_CONFIG_DIR: path.join(repo, '..', 'acct') } }).values.ALFRED_CODE_SCORING_LEVEL };
        },
    });
    const [before, after] = steps;
    assert.ok(Buffer.isBuffer(before), 'step 0 answered the file');
    assert.ok(after !== undefined && !Buffer.isBuffer(after), 'step 1 answered');
    assert.ok(after.bytes.equals(before), 'the tracked file is byte-identical');
    assert.ok(!Object.hasOwn(after.localEnv, 'ALFRED_CODE_SCORING_LEVEL'), JSON.stringify(after.localEnv));
    assert.strictEqual(after.value, '90');
});
