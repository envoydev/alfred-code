// The mode block and the installer (mode commands v2 stage 3, Task 8; scripts/install/modes.mts): the four mode keys in
// the checkout's own settings.local.json are the user's typed modes. The settings pass leaves them as typed, one
// writeModes call after it refreshes Claude Code's own two keys from them, and uninstall takes the block out. Every case
// reads the files the run left.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import * as layoutModule from '../stack/hooks/layout.mts';
import { jsonNameOf, LIST_KEYS, splitList } from '../stack/hooks/layout-variables.mts';
import { heldFile, heldValues } from './variables-fixture.mts';
import modelWindows from '../stack/hooks/model-windows.json' with { type: 'json' };
import * as rt from '../scripts/install/runtime.mts';
import { endOf, stallOf } from '../stack/skills/mode-output-scoring/scripts/scorecard-effects.mts';
import { seedRun, POSIX_ONLY, releaseExport, skipWithout, stepAt as nth, stepAt } from '../scripts/seed-sandbox.mts';

const require = createRequire(import.meta.url);

// What settings.local.json holds that these tests read.
interface LocalData
{
    env?: Record<string, string>;
    autoCompactEnabled?: boolean;
    modelSettings?: Record<string, { autoCompactWindow?: number }>;
    permissions?: { allow?: string[] };
    [key: string]: unknown;
}
// The stack's CommonJS modules have inferred types that do not hold here: the members this file uses.
interface LayoutApi
{
    MODE_KEYS: readonly string[];
    readDotenv(file: string): { values?: Record<string, string> } | null;
}
const layout = layoutModule as unknown as LayoutApi;

const ROOT = path.join(import.meta.dirname, '..');
const SEL = 'skill markdown-style\n';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '2.0.0', scope: 'local', enabled: true }]);
const MODELS = Object.keys(modelWindows.models);
const COMPACT = 'ALFRED_CODE_AUTO_COMPACT';
const AUTO_RUN = 'ALFRED_CODE_AUTO_RUN';

const json = (file: string): LocalData | null => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const readOr = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const localFile = (repo: string): string => path.join(repo, '.claude', 'settings.local.json');
const local = (repo: string): LocalData => json(localFile(repo)) || {};
const envIn = (repo: string, name: string): Record<string, string> => ((json(path.join(repo, '.claude', name)) || {}).env || {});
// An older install's file: a `prepare` plants it on purpose, so the run under test starts from the unconverted state.
const oldVarsFile = (repo: string): string => path.join(repo, '.alfred', '.variables');
const dataOf = (repo: string): string => path.join(repo, '.alfred');
// What the run left: the values and the text of whichever file holds them.
const varsOf = (repo: string): Record<string, string> => heldValues(dataOf(repo));
const varsText = (repo: string): string | null => readOr(heldFile(dataOf(repo)));
const ledgerText = (repo: string): string => readOr(path.join(repo, '.claude', 'alfred-code.stamp')) || '';
const modeBlock = (env: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(env).filter(([k]) => layout.MODE_KEYS.includes(k)));
const putLocal = (repo: string, obj: unknown): void => { fs.mkdirSync(path.join(repo, '.claude'), { recursive: true }); fs.writeFileSync(localFile(repo), `${JSON.stringify(obj, null, 2)}\n`); };
const putVars = (repo: string, lines: string[]): void => { fs.mkdirSync(dataOf(repo), { recursive: true }); fs.writeFileSync(oldVarsFile(repo), `${lines.join('\n')}\n`); };
// A team edit between two runs: the held file's values, changed, written back to that same file in its own format.
const editVars = (repo: string, edit: (values: Record<string, string>) => Record<string, string>): void =>
{
    const file = heldFile(dataOf(repo));
    const was = varsOf(repo);
    const next = edit({ ...was });
    fs.mkdirSync(dataOf(repo), { recursive: true });
    if (!file.endsWith('.json'))
    {
        // The raw lines stay as they are (comments, order): a changed key is replaced in place, a gone key's line leaves, a new key is appended.
        const kept = (readOr(file) ?? '').split('\n').filter(Boolean).filter((l) => { const k = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/.exec(l)?.[1]; return !k || !(k in was) || k in next; })
            .map((l) => { const m = /^(\s*(?:export\s+)?)([A-Za-z_]\w*)(\s*=\s*)/.exec(l); return m && m[2]! in next && next[m[2]!] !== was[m[2]!] ? `${m[1]}${m[2]}${m[3]}${next[m[2]!]}` : l; });
        const added = Object.entries(next).filter(([k]) => !(k in was)).map(([k, v]) => `${k}=${v}`);
        fs.writeFileSync(file, `${[...kept, ...added].join('\n')}\n`);
        return;
    }
    const body = Object.fromEntries(Object.entries(next).map(([k, v]) => [jsonNameOf(k), LIST_KEYS.includes(k) ? splitList(v) : v]));
    fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`);
};
const ignoreLocal = (repo: string): void => fs.writeFileSync(path.join(repo, '.gitignore'), '.claude/settings.local.json\n');
const windows = (repo: string) => Object.fromEntries(Object.entries(local(repo).modelSettings || {}).map(([id, v]): [string, number | undefined] => [id, v.autoCompactWindow]).filter(([, v]) => v !== undefined));
const scopeArgs = (scope: string, more: string[] = []): string[] => ['--scope', scope, ...more];

test('editVars keeps a dotenv file\'s comments and line order: a changed key in place, a gone key\'s line out, a new key last', () =>
{
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-editvars-'));
    try
    {
        putVars(repo, ['# team notes', 'ALFRED_CODE_HISTORY=5', 'NOT A LINE', COMPACT + '=1', 'ALFRED_CODE_MEMORY=custom']);
        editVars(repo, (values) => { const { [COMPACT]: _gone, ...rest } = values; return { ...rest, ALFRED_CODE_HISTORY: '7', ALFRED_CODE_SCORING: '1' }; });
        assert.strictEqual(fs.readFileSync(oldVarsFile(repo), 'utf8'), '# team notes\nALFRED_CODE_HISTORY=7\nNOT A LINE\nALFRED_CODE_MEMORY=custom\nALFRED_CODE_SCORING=1\n');
    }
    finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('setAside: the block leaves the env and comes back in place; a 3.10 name is held under its new one; a pass\'s mode key goes', () =>
{
    const { setAside } = require('../scripts/install/modes.mts') as typeof import('../scripts/install/modes.mts');
    const env: Record<string, string> = { A: '1', ALFRED_CODE_SCORER: '0', B: '2', ALFRED_CODE_AUTO_RUN: '1', ALFRED_CODE_AUTO_COMPACT: '1' };
    const data = { env };
    const putBack = setAside(data, 'settings.local.json');
    assert.deepStrictEqual(data.env, { A: '1', B: '2' });
    env.C = '3';
    env.ALFRED_CODE_SCORING_LEVEL = '80';
    const ledger = { C: 'h', ALFRED_CODE_SCORING_LEVEL: 'h' };
    putBack(data, ledger);
    assert.deepStrictEqual(Object.entries(data.env), [['A', '1'], ['ALFRED_CODE_SCORING', '0'], ['B', '2'], ['ALFRED_CODE_AUTO_RUN', '1'],
        ['ALFRED_CODE_AUTO_COMPACT', '1'], ['C', '3']]);
    assert.deepStrictEqual(ledger, { C: 'h' }, 'no ledger row for a mode key');
    // the new name beside the old: the new one is held, the old one goes
    const both = { env: { ALFRED_CODE_SCORER: '0', ALFRED_CODE_SCORING: '1' } };
    setAside(both, 'settings.local.json')(both);
    assert.deepStrictEqual(both.env, { ALFRED_CODE_SCORING: '1' });
    // a reseed of the stack's own old seed is applied in place, and putBack says so; an unchanged block says nothing changed
    const old = { env: { ALFRED_CODE_SCORER: '0', ALFRED_CODE_AUTO_COMPACT: '0' } };
    const seen: string[][] = [];
    const changed = setAside(old, 'settings.local.json', (key, from, value) => { seen.push([key, from]); return key === 'ALFRED_CODE_SCORING' ? '1' : value; })(old);
    assert.strictEqual(changed, true);
    assert.deepStrictEqual(old.env, { ALFRED_CODE_SCORING: '1', ALFRED_CODE_AUTO_COMPACT: '0' });
    assert.deepStrictEqual(seen, [['ALFRED_CODE_SCORING', 'ALFRED_CODE_SCORER'], ['ALFRED_CODE_AUTO_COMPACT', 'ALFRED_CODE_AUTO_COMPACT']]);
    assert.strictEqual(setAside(old, 'settings.local.json')(old), false);
    // another file: nothing set aside
    const shared = { env: { ALFRED_CODE_AUTO_COMPACT: '1' } };
    setAside(shared, 'settings.json')(shared);
    assert.deepStrictEqual(shared.env, { ALFRED_CODE_AUTO_COMPACT: '1' });
    // no env at all, a pass adds one: its mode key goes, the rest stays
    const none: { env?: Record<string, string> } = {};
    const back = setAside(none, 'settings.local.json');
    none.env = { ALFRED_CODE_SCORING: '1', X: 'y' };
    back(none);
    assert.deepStrictEqual(none.env, { X: 'y' });
});

test('setAside: a 3.10 name it renames, or drops beside its new one, counts as a change, so the settings pass writes the file', () =>
{
    const { setAside } = require('../scripts/install/modes.mts') as typeof import('../scripts/install/modes.mts');
    const renamed = { env: { ALFRED_CODE_SCORER_ROUNDS: '5' } };
    assert.strictEqual(setAside(renamed, 'settings.local.json')(renamed), true);
    assert.deepStrictEqual(renamed.env, { ALFRED_CODE_SCORING_ROUNDS: '5' });
    const both = { env: { ALFRED_CODE_SCORER_ROUNDS: '5', ALFRED_CODE_SCORING_ROUNDS: '3' } };
    assert.strictEqual(setAside(both, 'settings.local.json')(both), true);
    assert.deepStrictEqual(both.env, { ALFRED_CODE_SCORING_ROUNDS: '3' });
});

for (const scope of ['local', 'project', 'user'])
{
    test(`a typed mode block survives an install, an update and a re-run at ${scope} scope`, POSIX_ONLY, () =>
    {
        const block = { [AUTO_RUN]: '1', ALFRED_CODE_SCORING: '0', ALFRED_CODE_SCORING_LEVEL: '90' };
        for (const vars of [[], ['ALFRED_CODE_SCORING=1', 'ALFRED_CODE_SCORING_LEVEL=80']])
        {
            const { outs, steps } = seedRun(['install', 'update', 'update'], SEL, {
                plugins: PLUGINS, args: [scopeArgs(scope), scopeArgs(scope, ['--installed-only']), scopeArgs(scope, ['--installed-only'])],
                prepare: (repo: string) => { ignoreLocal(repo); putLocal(repo, { env: { MY_KEY: 'a', ...block } }); if (vars.length) putVars(repo, vars); },
                each: (repo) => ({ block: modeBlock(envIn(repo, 'settings.local.json')), vars: varsOf(repo), text: varsText(repo), local: readOr(localFile(repo)), stamp: ledgerText(repo) }),
            });
            for (const [i, s] of steps.entries()) assert.deepStrictEqual(s.block, block, `step ${i} (${vars.length ? 'team lines' : 'no lines'})\n${outs[i]}`);
            assert.deepStrictEqual(stepAt(steps, 2).vars, stepAt(steps, 1).vars, 'the variables file unchanged by the update');
            assert.strictEqual(stepAt(steps, 2).text, stepAt(steps, 1).text, 'the variables file keeps its bytes through the update');
            if (vars.length) for (const line of vars) assert.strictEqual(stepAt(steps, 2).vars[line.split('=')[0]!], line.split('=')[1], `the team's line stays: ${line}`);
            for (const s of steps) assert.doesNotMatch(s.stamp, /managed-env:[^\n]*settings\.local\.json:ALFRED_CODE_(AUTO_RUN|AUTO_COMPACT|SCORING|SCORING_LEVEL)=/, 'no local-file ledger row names a mode key');
            assert.strictEqual(stepAt(steps, 2).local, stepAt(steps, 1).local, 'a re-run changes the local file in no byte');
        }
    });
}

test('an untyped 0 from before this release stays as it is, with no Claude Code key beside it', POSIX_ONLY, () =>
{
    for (const vars of [[], ['ALFRED_CODE_AUTO_COMPACT=1']])
    {
        const { outs, steps } = seedRun(['install', 'update', 'update'], SEL, {
            plugins: PLUGINS, args: [scopeArgs('local'), scopeArgs('local', ['--installed-only']), scopeArgs('local', ['--installed-only'])],
            prepare: (repo) => { ignoreLocal(repo); putLocal(repo, { env: { [COMPACT]: '0' } }); if (vars.length) putVars(repo, vars); },
            each: (repo) => ({ env: envIn(repo, 'settings.local.json'), data: local(repo), text: readOr(localFile(repo)) }),
        });
        for (const s of steps.slice(1))
        {
            assert.strictEqual(s.env[COMPACT], '0', nth(outs, 1));
            assert.ok(!Object.hasOwn(s.data, 'autoCompactEnabled') && !Object.hasOwn(s.data, 'modelSettings'), JSON.stringify(s.data));
        }
        assert.strictEqual(stepAt(steps, 2).text, stepAt(steps, 1).text, 'a re-run leaves the bytes');
    }
});

test('the migration: a .variables 0 leaves, a 1 stays, the mode file\'s 0 stays', POSIX_ONLY, () =>
{
    const migrated: [string, boolean][] = [['ALFRED_CODE_AUTO_COMPACT=0', false], ['ALFRED_CODE_AUTO_COMPACT=1', true]];
    for (const [line, kept] of migrated)
    {
        const { outs, result } = seedRun(['install', 'update'], SEL, {
            plugins: PLUGINS, args: [scopeArgs('project'), scopeArgs('project', ['--installed-only'])],
            prepare: (repo) => { ignoreLocal(repo); putLocal(repo, { env: { [COMPACT]: '0' } }); },
            each: (repo, i) => { if (i === 0) editVars(repo, (values) => ({ ...values, [COMPACT]: line.split('=')[1]! })); return null; },
            inspect: (repo) => ({ vars: varsOf(repo), env: envIn(repo, 'settings.local.json') }),
        });
        assert.strictEqual(Object.hasOwn(result.vars, COMPACT), kept, `${line}\n${nth(outs, 1)}`);
        assert.strictEqual(result.env[COMPACT], '0', 'the mode file keeps its 0');
    }
});

test('--auto-compact on: the mode file holds 1, autoCompactEnabled true and the windows; the variables file holds 1', POSIX_ONLY, () =>
{
    const { outs, result } = seedRun(['install'], SEL, {
        plugins: PLUGINS, args: scopeArgs('project', ['--auto-compact', 'on']), prepare: ignoreLocal,
        inspect: (repo) => ({ env: envIn(repo, 'settings.local.json'), data: local(repo), wins: windows(repo), vars: varsOf(repo) }),
    });
    assert.strictEqual(result.env[COMPACT], '1', nth(outs, 0));
    assert.strictEqual(result.data.autoCompactEnabled, true);
    assert.ok(Object.keys(result.wins).length > 0 && Object.keys(result.wins).every((id) => MODELS.includes(id)), JSON.stringify(result.wins));
    assert.strictEqual(result.vars[COMPACT], '1');
    assert.match(nth(outs, 0), /modes: \d+ window rows, autoCompactEnabled true/);
});

test('--auto-compact off: the key and both Claude Code keys leave the mode file, the .variables line leaves, the next update copies nothing', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('project', ['--auto-compact', 'on']), scopeArgs('project', ['--installed-only', '--auto-compact', 'off']), scopeArgs('project', ['--installed-only'])],
        prepare: ignoreLocal,
        each: (repo) => ({ env: envIn(repo, 'settings.local.json'), data: local(repo), vars: varsOf(repo) }),
    });
    assert.strictEqual(stepAt(steps, 0).env[COMPACT], '1');
    for (const s of steps.slice(1))
    {
        assert.ok(!Object.hasOwn(s.env, COMPACT), `${JSON.stringify(s.env)}\n${nth(outs, 1)}`);
        assert.ok(!Object.hasOwn(s.data, 'autoCompactEnabled') && !Object.hasOwn(s.data, 'modelSettings'), JSON.stringify(s.data));
        assert.ok(!Object.hasOwn(s.vars, COMPACT), JSON.stringify(s.vars));
    }
});

test('--auto-compact off at local scope over a tracked .variables holding 1: refused, no byte changes', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('local'), scopeArgs('local', ['--installed-only', '--auto-compact', 'off'])],
        prepare: (repo) => { ignoreLocal(repo); putVars(repo, ['ALFRED_CODE_AUTO_COMPACT=1']); rt.execCommand('git', ['-C', repo, 'add', '-f', '.alfred/.variables']); },
        each: (repo) => ({ vars: varsText(repo), local: readOr(localFile(repo)) }),
    });
    assert.match(nth(outs, 1), /!! variables: ALFRED_CODE_AUTO_COMPACT - \.variables is tracked here/, nth(outs, 1));
    assert.strictEqual(stepAt(steps, 1).vars, stepAt(steps, 0).vars);
    assert.strictEqual(stepAt(steps, 1).local, stepAt(steps, 0).local, 'the mode file is left as it is');
});

test('the team\'s 1 is copied into the mode file once; then the mode file is the switch', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('project'), ...Array.from({ length: 3 }, () => scopeArgs('project', ['--installed-only']))],
        prepare: ignoreLocal,
        each: (repo, i) =>
        {
            if (i === 0) editVars(repo, (values) => ({ ...values, [COMPACT]: '1' }));
            if (i === 1) editVars(repo, (values) => Object.fromEntries(Object.entries(values).filter(([k]) => k !== COMPACT)));
            return { env: envIn(repo, 'settings.local.json'), data: local(repo), text: readOr(localFile(repo)) };
        },
    });
    assert.strictEqual(stepAt(steps, 1).env[COMPACT], '1', nth(outs, 1));
    assert.strictEqual(stepAt(steps, 1).data.autoCompactEnabled, true);
    assert.ok(Object.keys(stepAt(steps, 1).data.modelSettings || {}).length > 0);
    assert.strictEqual(stepAt(steps, 2).text, stepAt(steps, 1).text, 'the line gone from .variables: the mode file keeps its three');
    assert.strictEqual(stepAt(steps, 3).text, stepAt(steps, 2).text, 'and a re-run');
    // a mode-file 0 over the team's 1 is the user's
    const { result } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('project'), scopeArgs('project', ['--installed-only'])],
        prepare: (repo) => { ignoreLocal(repo); putLocal(repo, { env: { [COMPACT]: '0' } }); },
        each: (repo, i) => { if (i === 0) editVars(repo, () => ({ [COMPACT]: '1' })); return null; },
        inspect: (repo) => ({ env: envIn(repo, 'settings.local.json'), data: local(repo) }),
    });
    assert.strictEqual(result.env[COMPACT], '0');
    assert.ok(!Object.hasOwn(result.data, 'autoCompactEnabled'));
});

for (const scope of ['local', 'project', 'user'])
{
    test(`no seed of either key at ${scope} scope`, POSIX_ONLY, () =>
    {
        const { result, out } = seedRun(['install'], SEL, {
            plugins: PLUGINS, args: scopeArgs(scope), prepare: ignoreLocal,
            inspect: (repo) => ({ vars: varsOf(repo), local: envIn(repo, 'settings.local.json'), shared: envIn(repo, 'settings.json') }),
        });
        for (const where of ['vars', 'local', 'shared'] as const) for (const key of [COMPACT, AUTO_RUN])
            assert.ok(!Object.hasOwn(result[where], key), `${key} in ${where}\n${out}`);
    });
}

test('a tracked mode file: the run goes on, one !! modes line, the file unchanged', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('project'), scopeArgs('project', ['--installed-only'])],
        each: (repo, i) =>
        {
            if (i === 0)
            {
                const d = local(repo);
                d.env = { ...(d.env || {}), [COMPACT]: '1' };
                putLocal(repo, d);
                rt.execCommand('git', ['-C', repo, 'add', '-f', '.claude/settings.local.json']);
            }
            return { text: readOr(localFile(repo)), data: local(repo) };
        },
    });
    assert.match(nth(outs, 1), /!! modes: not written - git tracks the file/, nth(outs, 1));
    assert.ok(!Object.hasOwn(stepAt(steps, 1).data, 'autoCompactEnabled'), 'no Claude Code key written');
});

test('--print-plan creates and changes no mode file', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('project'), scopeArgs('project', ['--installed-only', '--print-plan'])],
        prepare: ignoreLocal,
        each: (repo, i) => { if (i === 0) { const d = local(repo); d.env = { ...(d.env || {}), [COMPACT]: '1' }; putLocal(repo, d); } return null; },
        inspect: (repo) => local(repo),
    });
    assert.ok(!Object.hasOwn(result, 'autoCompactEnabled') && !Object.hasOwn(result, 'modelSettings'), JSON.stringify(result));
});

test('a hand-set 1 in the mode file: the run writes true and the windows; a hand-set 0 neither', POSIX_ONLY, () =>
{
    const handSet: [string, boolean | undefined][] = [['1', true], ['0', undefined]];
    for (const [value, want] of handSet)
    {
        const { result, out } = seedRun(['install'], SEL, {
            plugins: '[]', args: scopeArgs('local'),
            prepare: (repo) => { ignoreLocal(repo); putLocal(repo, { env: { [COMPACT]: value } }); },
            inspect: (repo) => ({ data: local(repo), wins: windows(repo) }),
        });
        assert.strictEqual(result.data.autoCompactEnabled, want, `${value}\n${out}`);
        assert.strictEqual(Object.keys(result.wins).length > 0, want === true, JSON.stringify(result.wins));
    }
});

test('the root project refreshes the mode file; a same-repository child leaves it byte-identical', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'install'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('local'), scopeArgs('local')], cwds: ['repo', 'repo/app'],
        prepare: (repo) => { ignoreLocal(repo); putLocal(repo, { env: { [COMPACT]: '1' } }); fs.mkdirSync(path.join(repo, 'app')); },
        each: (repo) => ({ text: readOr(localFile(repo)), data: local(repo) }),
    });
    assert.strictEqual(stepAt(steps, 0).data.autoCompactEnabled, true, nth(outs, 0));
    assert.strictEqual(stepAt(steps, 1).text, stepAt(steps, 0).text, `the child's run leaves the top file\n${nth(outs, 1)}`);
});

test('uninstall takes the block and its Claude Code keys out, and keeps the rest', POSIX_ONLY, () =>
{
    const keepModel = 'not-a-catalog-model';
    const { outs, steps } = seedRun(['install', 'uninstall'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('local', ['--auto-compact', 'on']), scopeArgs('local')],
        prepare: (repo) => { ignoreLocal(repo); putLocal(repo, { permissions: { allow: ['Bash(ls)'] }, env: { MY_KEY: 'a', [AUTO_RUN]: '1', ALFRED_CODE_SCORING: '0' }, modelSettings: { [keepModel]: { autoCompactWindow: 300000 } } }); },
        each: (repo) => local(repo),
    });
    const after = stepAt(steps, 1);
    assert.ok(stepAt(steps, 0).autoCompactEnabled === true, nth(outs, 0));
    for (const key of layout.MODE_KEYS) assert.ok(!Object.hasOwn(after.env || {}, key), `${key}\n${nth(outs, 1)}`);
    assert.strictEqual((after.env || {}).MY_KEY, 'a');
    assert.deepStrictEqual(after.permissions && after.permissions.allow, ['Bash(ls)']);
    assert.ok(!Object.hasOwn(after, 'autoCompactEnabled'));
    assert.deepStrictEqual(Object.keys(after.modelSettings || {}), [keepModel]);
    // without the compact key the user's own autoCompactEnabled stays
    const { steps: s2 } = seedRun(['install', 'uninstall'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('local'), scopeArgs('local')],
        prepare: (repo) => { ignoreLocal(repo); putLocal(repo, { autoCompactEnabled: false, env: { [AUTO_RUN]: '1' } }); },
        each: (repo) => local(repo),
    });
    assert.strictEqual(stepAt(s2, 1).autoCompactEnabled, false);
});

test('the order: an older local install\'s ledgered windows give way to the ones writeModes writes', skipWithout('v3.10.0'), () =>
{
    const exp = releaseExport('v3.10.0');
    assert.ok(exp !== null, 'the v3.10.0 export is there');
    const { outs, steps } = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, seed: [path.join(exp, 'scripts', 'install', 'alfred-code.js'), path.join(ROOT, 'scripts', 'install', 'alfred-code.js')], source: [exp, ROOT],
        args: [scopeArgs('local', ['--auto-compact', 'on']), scopeArgs('local', ['--installed-only'])], prepare: ignoreLocal,
        each: (repo) => ({ wins: windows(repo), ledger: ledgerText(repo), data: local(repo) }),
    });
    assert.ok(Object.keys(stepAt(steps, 0).wins).length > 0, nth(outs, 0));
    assert.ok(Object.keys(stepAt(steps, 1).wins).length > 0, nth(outs, 1));
    assert.strictEqual(stepAt(steps, 1).data.autoCompactEnabled, true);
    assert.doesNotMatch(stepAt(steps, 1).ledger, /modelSettings\./, 'no window row left in the ledger');
});

// The scoring end and stall (2026-12-13) are mode keys: typed by the user, never seeded, kept through an update, taken out by uninstall.
const END = 'ALFRED_CODE_SCORING_END';
const STALL = 'ALFRED_CODE_SCORING_STALL';
test('the scoring end and stall are mode keys, and an install seeds neither', POSIX_ONLY, () =>
{
    assert.ok(layout.MODE_KEYS.includes(END) && layout.MODE_KEYS.includes(STALL));
    const { out, result } = seedRun(['install'], SEL, { plugins: PLUGINS, args: scopeArgs('local'), prepare: ignoreLocal, inspect: (repo) => ({ env: local(repo).env || {}, vars: varsOf(repo) }) });
    for (const key of [END, STALL]) assert.ok(!Object.hasOwn(result.env, key) && !Object.hasOwn(result.vars, key), `${key} is not seeded\n${out}`);
});
test('an update keeps both keys as typed, and a second run changes nothing', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'update', 'update'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('local'), scopeArgs('local', ['--installed-only']), scopeArgs('local', ['--installed-only'])],
        prepare: (repo) => { ignoreLocal(repo); putLocal(repo, { env: { MY_KEY: 'a', ALFRED_CODE_SCORING: '1', ALFRED_CODE_SCORING_LEVEL: '90', [END]: 'level', [STALL]: '4' } }); },
        each: (repo) => ({ text: readOr(localFile(repo)), env: local(repo).env || {} }),
    });
    for (const n of [0, 1, 2]) assert.deepStrictEqual(pick(stepAt(steps, n).env, [END, STALL, 'MY_KEY']), { [END]: 'level', [STALL]: '4', MY_KEY: 'a' }, nth(outs, n));
    assert.strictEqual(stepAt(steps, 2).text, stepAt(steps, 1).text, 'a re-run is byte-identical');
});
// T2 M6: the real upgrade. A 3.25.2 install holds the six old mode keys and never END or STALL; the update must leave them
// absent (they read as rounds and 3 through the script's own reader), and a value the user types afterwards must survive the next update.
const OLD_SIX = { ALFRED_CODE_AUTO_RUN: '0', ALFRED_CODE_AUTO_COMPACT: '0', ALFRED_CODE_SCORING: '1', ALFRED_CODE_SCORING_LEVEL: '90', ALFRED_CODE_SCORING_ROUNDS: '4', ALFRED_CODE_GUARD_LEVEL: 'high' };
test('an update over a 3.25.2 install with the six old keys adds neither new key, reads rounds and 3, and keeps a typed pair through the next update', skipWithout('v3.25.2'), () =>
{
    const exp = releaseExport('v3.25.2');
    assert.ok(exp !== null, 'the v3.25.2 export is there');
    const oldInstaller = path.join(exp, 'scripts', 'install', 'alfred-code.js');
    const newInstaller = path.join(ROOT, 'scripts', 'install', 'alfred-code.js');
    const { outs, steps } = seedRun(['install', 'update', 'update'], SEL, {
        plugins: PLUGINS, seed: [oldInstaller, newInstaller, newInstaller], source: [exp, ROOT, ROOT],
        args: [scopeArgs('local'), scopeArgs('local', ['--installed-only']), scopeArgs('local', ['--installed-only'])],
        prepare: (repo) => { ignoreLocal(repo); putLocal(repo, { env: { MY_KEY: 'a', ...OLD_SIX } }); },
        each: (repo, n) =>
        {
            const env = local(repo).env || {};
            const read = { env, end: endOf(undefined, {}, repo), stall: stallOf(undefined, {}, repo) };
            // the user types the pair between the first and the second update
            if (n === 1) putLocal(repo, { ...local(repo), env: { ...env, [END]: 'level', [STALL]: '4' } });
            return read;
        },
    });
    const six = (env: Record<string, string>) => Object.fromEntries(Object.keys(OLD_SIX).map((k) => [k, env[k]]));
    for (const n of [0, 1]) assert.deepStrictEqual(six(stepAt(steps, n).env), OLD_SIX, `the six old keys stay as typed, step ${n}\n${nth(outs, n)}`);
    for (const n of [0, 1])
    {
        assert.deepStrictEqual(pick(stepAt(steps, n).env, [END, STALL]), {}, `step ${n}: the old install and its update add neither key\n${nth(outs, n)}`);
        assert.deepStrictEqual([stepAt(steps, n).end, stepAt(steps, n).stall], ['rounds', 3], `step ${n}: absent keys read rounds and 3`);
    }
    const last = stepAt(steps, 2);
    assert.deepStrictEqual(pick(last.env, [END, STALL, 'MY_KEY']), { [END]: 'level', [STALL]: '4', MY_KEY: 'a' }, `a typed pair survives the next update\n${nth(outs, 2)}`);
    assert.deepStrictEqual([last.end, last.stall], ['level', 4], 'and reads as typed');
});
test('uninstall takes both keys out and keeps the user\'s own', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'uninstall'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('local'), scopeArgs('local')],
        prepare: (repo) => { ignoreLocal(repo); putLocal(repo, { env: { MY_KEY: 'a', ALFRED_CODE_SCORING: '1', [END]: 'level', [STALL]: '4' } }); },
        each: (repo) => local(repo),
    });
    const after = stepAt(steps, 1);
    for (const key of [END, STALL]) assert.ok(!Object.hasOwn(after.env || {}, key), `${key}\n${nth(outs, 1)}`);
    assert.strictEqual((after.env || {}).MY_KEY, 'a');
});
const pick = (o: Record<string, string>, keys: string[]): Record<string, string> => Object.fromEntries(keys.filter((k) => Object.hasOwn(o, k)).map((k) => [k, o[k] as string]));

// Agent targets, Task 6: with Claude Code left out the refresh writes nothing, and the tuning an earlier run wrote is named once.
const stampLine = (repo: string, key: string): string => ledgerText(repo).split('\n').find((l) => l.startsWith(`${key}:`)) || '';
// A project root whose settings.local.json holds `data`. `git init` makes the folder its own repository, so the mode file
// resolves to the folder itself whatever TMPDIR is (ownsModeFile true). Each folder is recorded and removed by the case's `t.after`.
const made: string[] = [];
const withLocal = (data: unknown): string =>
{
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'tuning-left-'));
    made.push(repo);
    rt.execCommand('git', ['init', '-q', repo]);
    putLocal(repo, data);
    return repo;
};
test('modes: with Claude Code left out the refresh writes nothing and names the tuning once', POSIX_ONLY, () =>
{
    const r = seedRun(['install', 'update', 'update'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('project', ['--auto-compact', 'on']), scopeArgs('project', ['--installed-only', '--agents', 'cursor']), scopeArgs('project', ['--installed-only'])],
        prepare: ignoreLocal, each: (repo) => ({ local: readOr(localFile(repo)) || '', told: stampLine(repo, 'told-tracked') }),
    });
    const steps = r.steps as { local: string; told: string }[];
    assert.strictEqual(JSON.parse(stepAt(steps, 0).local).autoCompactEnabled, true);
    assert.strictEqual(stepAt(steps, 1).local, stepAt(steps, 0).local, 'byte-identical');
    assert.match(nth(r.outs, 1), /^ {2}modes: Claude Code is not served here \(ALFRED_CODE_AGENTS\) - autoCompactEnabled and \d+ autoCompactWindow rows in \.claude\/settings\.local\.json stay as they are/m);
    assert.match(stepAt(steps, 1).told, /\btuning-left:claude\b/);
    assert.doesNotMatch(nth(r.outs, 2), /modes: Claude Code is not served/);
    assert.match(stepAt(steps, 2).told, /\btuning-left:claude\b/, 'the entry persists');
    assert.strictEqual(stepAt(steps, 2).local, stepAt(steps, 0).local);
});
test('modes: adding Claude Code back refreshes as today and drops the told entry', POSIX_ONLY, () =>
{
    const r = seedRun(['install', 'update', 'update'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('project', ['--auto-compact', 'on']), scopeArgs('project', ['--installed-only', '--agents', 'cursor']),
            // Before the third run one window row is taken out of the file, so the refresh has a row to write back.
            (repo: string) =>
            {
                const data = local(repo);
                const rows = Object.keys(data.modelSettings || {});
                delete (data.modelSettings as Record<string, unknown>)[rows[0] as string];
                putLocal(repo, data);
                return scopeArgs('project', ['--installed-only', '--agents', 'claude,cursor']);
            }],
        prepare: ignoreLocal, each: (repo) => ({ told: stampLine(repo, 'told-tracked'), rows: Object.keys(local(repo).modelSettings || {}).length }),
    });
    const steps = r.steps as { told: string; rows: number }[];
    assert.match(stepAt(steps, 1).told, /tuning-left:claude/);
    assert.doesNotMatch(stepAt(steps, 2).told, /tuning-left:claude/);
    assert.ok(stepAt(steps, 0).rows > 0, 'the first run wrote window rows');
    assert.strictEqual(stepAt(steps, 2).rows, stepAt(steps, 0).rows, 'the refresh wrote the removed row back');
    assert.match(nth(r.outs, 2), new RegExp(`^==> {3}modes: ${stepAt(steps, 0).rows} window rows, autoCompactEnabled`, 'm'));
});
test('modes: with Claude Code left out and no tuning keys there is nothing to name', POSIX_ONLY, () =>
{
    const r = seedRun(['install', 'update'], SEL, {
        plugins: PLUGINS, args: [scopeArgs('project', ['--agents', 'cursor']), scopeArgs('project', ['--installed-only'])],
        prepare: ignoreLocal, each: (repo) => ({ told: stampLine(repo, 'told-tracked') }),
    });
    for (const out of r.outs) assert.doesNotMatch(out, /modes: Claude Code is not served/);
    assert.doesNotMatch((stepAt(r.steps as { told: string }[], 1)).told, /tuning-left/);
});
test('tuningLeftLine: none, enabled only, windows only, both', (t) =>
{
    t.after(() => { for (const repo of made.splice(0)) fs.rmSync(repo, { recursive: true, force: true }); });
    const { tuningLeftLine, ownsModeFile } = require('../scripts/install/modes.mts') as typeof import('../scripts/install/modes.mts');
    assert.ok(ownsModeFile(withLocal({})), 'the folder is its own repository, so the mode file is its own whatever TMPDIR is');
    assert.strictEqual(tuningLeftLine(withLocal({})), null);
    assert.strictEqual(tuningLeftLine(withLocal({ env: { MY_KEY: 'a' }, modelSettings: { a: { other: 1 } } })), null);
    assert.match(String(tuningLeftLine(withLocal({ autoCompactEnabled: true }))), / - autoCompactEnabled in /);
    assert.match(String(tuningLeftLine(withLocal({ modelSettings: { a: { autoCompactWindow: 1 }, b: { autoCompactWindow: 2 } } }))), / - 2 autoCompactWindow rows in /);
    assert.match(String(tuningLeftLine(withLocal({ autoCompactEnabled: false, modelSettings: { a: { autoCompactWindow: 1 } } }))), / - autoCompactEnabled and 1 autoCompactWindow rows in /);
    assert.strictEqual(tuningLeftLine(path.join(os.tmpdir(), 'no-such-project-for-tuning-left')), null);
});
