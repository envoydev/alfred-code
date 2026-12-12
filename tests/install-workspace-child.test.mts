// install-workspace-child.test.mts - a child project under a stamped root installs and updates against the root's set: the
// excludes, the delta, the env pass-down and a 2.12.0 tree moved forward. The tree is `work/ws` (a plain folder) with
// `ws/api` and `ws/web` as git repos and `ws/api/tool` as a git repo inside `api`.
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import * as layoutLib from '../stack/hooks/layout.mts';
import migrationsJson from '../meta/migrations.json' with { type: 'json' };
import { envMigrations } from '../scripts/install/env-migrations.mts';
import * as rt from '../scripts/install/runtime.mts';
import { memberRow } from '../scripts/install/settings.mts';
import * as variablesLib from '../scripts/install/variables.mts';
import * as wsLib from '../scripts/install/workspace.mts';
import { POSIX_ONLY, releaseExport, skipWithout, outAt, present, stepAt, treeHash } from '../scripts/seed-sandbox.mts';
import { readWorkspaceValues } from './workspace-fixture.mts';
import { LEVEL, LOCAL, OFF, OWN, ROOT_SEL, SC, X, acct, at, cli, edit, effectiveOf, envOf, excludesOf, hasSkill, join, json, ledgerRowsOf, lineOf, plantGen, readOr, ruleGlobs, scenario, setEnv, setVar, stampOf, update, varsOf, type Step } from './install-workspace-fixture.mts';

const require = createRequire(import.meta.url);
// The workspace library of the v2.12.0 export, which the 2.12.0 cases load by path: the members they call.
interface OlderWorkspaceApi
{
    writeWorkspace(projectRoot: string, change: (record: Record<string, unknown>) => unknown, options: { env: Record<string, string> }): { ok: boolean };
    setParent(record: unknown, parent: string): unknown;
    addChild(record: unknown, child: string): unknown;
}
const NUDGE = 'ALFRED_CODE_CORRECTION_NUDGE';
// [key, the stack's old seed, the value it resets to] - the env pass's reseed list (meta/migrations.json): an update moves
// the stack's own old seeds (U16's idle wait, B1's scoring pair), and every other value an older install holds stays.
const RESEEDS = envMigrations(migrationsJson).reseed;
const reseeded = (env: Record<string, unknown>) => { const out = { ...env }; for (const [k, bad, to] of RESEEDS) if (out[k] === bad) out[k] = to; return out; };
// The seed and the source of an older release's export, as a step takes them; none where this checkout lacks its tag.
const olderRelease = (old: string | null): Pick<Step<unknown>, 'seed' | 'source'> => (old === null ? {} : { seed: path.join(old, 'scripts', 'install', 'alfred-code.js'), source: old });

test('a child install writes its excludes and keeps the root\'s set (AC1)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); plantGen(work, '.'); } },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: (work: string) => ({
            want: ruleGlobs(work, '.'), excludes: excludesOf(work, 'api'), own: lineOf(stampOf(work, 'api'), 'own-picks'),
            js: hasSkill(work, 'api', 'javascript'), npm: hasSkill(work, 'api', OWN),
        }) },
    ]);
    const got = stepAt(r.steps, 1);
    assert.ok(got.want.length > 0, 'the root holds a generated rule');
    for (const g of got.want) assert.ok(got.excludes.includes(g), `no exclude for ${g}:\n${got.excludes.join('\n')}`);
    assert.strictEqual(got.own, `skill/${OWN}`, outAt(r.outs, 1));
    assert.ok(got.js && got.npm);
});

// Mode v2 stage 2, Task 2: a settings.local.json the repository owns gets no workspace row of the stack's.
const gitIn = (work: string, rel: string, ...a: string[]) => rt.execCommand('git', ['-C', at(work, rel), ...a]);
test('a child whose settings.local.json git tracks gets no workspace row, keeps its own picks, and gets the rows once the file is untracked', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); plantGen(work, '.'); } },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`,
            before: (work: string) => { fs.mkdirSync(path.dirname(LOCAL(work, 'api')), { recursive: true }); fs.writeFileSync(LOCAL(work, 'api'), '{}\n'); gitIn(work, 'api', 'add', '-f', '.claude/settings.local.json'); },
            after: (work: string) => ({ bytes: readOr(LOCAL(work, 'api')), excludes: excludesOf(work, 'api'), rows: ledgerRowsOf(work, 'api', 'claudeMdExcludes'), own: lineOf(stampOf(work, 'api'), 'own-picks') }) },
        update('api', { before: (work: string) => gitIn(work, 'api', 'rm', '-q', '-f', '--cached','.claude/settings.local.json'),
            after: (work: string) => ({ want: ruleGlobs(work, '.'), excludes: excludesOf(work, 'api'), rows: ledgerRowsOf(work, 'api', 'claudeMdExcludes') }) }),
    ]);
    const [held, freed] = [stepAt(r.steps, 1), stepAt(r.steps, 2)];
    assert.strictEqual(held.bytes, '{}\n', outAt(r.outs, 1));
    assert.deepStrictEqual(held.excludes, []);
    assert.deepStrictEqual(held.rows, []);
    assert.strictEqual(held.own, `skill/${OWN}`);
    assert.ok(outAt(r.outs, 1).includes('!! settings: .claude/settings.local.json is tracked by git - git rm --cached it'), outAt(r.outs, 1));
    assert.ok(freed.want.length > 0, 'the root holds a generated rule');
    for (const g of freed.want) assert.ok(freed.excludes.includes(g), `no exclude for ${g}\n${outAt(r.outs, 2)}`);
    for (const g of freed.want) assert.ok(freed.rows.includes(memberRow('claudeMdExcludes', g)), `no ledger row for ${g}`);
});

test('a tracked settings.local.json keeps the workspace rows the last run recorded', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); plantGen(work, '.'); } },
        { at: 'api', after: (work: string) => { gitIn(work, 'api', 'add', '-f', '.claude/settings.local.json'); return { bytes: readOr(LOCAL(work, 'api')), rows: ledgerRowsOf(work, 'api', 'claudeMdExcludes'), want: ruleGlobs(work, '.') }; } },
        update('api', { before: (work: string) => plantGen(work, '.', 'alfred-architecture'),
            after: (work: string) => ({ bytes: readOr(LOCAL(work, 'api')), excludes: excludesOf(work, 'api'), rows: ledgerRowsOf(work, 'api', 'claudeMdExcludes'), want: ruleGlobs(work, '.') }) }),
    ]);
    const [first, after] = [stepAt(r.steps, 1), stepAt(r.steps, 2)];
    assert.ok(first.rows.length > 0, 'setup: the install recorded no exclude row');
    assert.strictEqual(after.bytes, first.bytes, outAt(r.outs, 2));
    assert.ok(after.want.length > first.want.length, 'setup: the root gained no second generated rule');
    assert.ok(after.want.some((g) => !after.excludes.includes(g)), 'the new rule\'s glob stays out of a tracked file');
    assert.deepStrictEqual(after.rows, first.rows);
});

test('the root adds X: an update in each child adds X, except one with ignore skill X (AC3)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); edit(work, 'web', (m) => wsLib.addIgnore(m, 'skill', X)); } },
        { at: 'api' },
        { at: 'web' },
        // The first update brings in what the root's always rules require (a fixed point), so the next delta is X alone.
        update('api'),
        update('web'),
        update('.', { args: ['--add', `skill ${X}`] }),
        update('api', { after: (work: string) => hasSkill(work, 'api', X) }),
        update('web', { after: (work: string) => hasSkill(work, 'web', X) }),
    ]);
    assert.strictEqual(stepAt(r.steps, 6), true, outAt(r.outs, 6));
    assert.match(outAt(r.outs, 6), /==> {3}workspace: from \.\. - 1 added, 0 dropped/);
    assert.strictEqual(stepAt(r.steps, 7), false, outAt(r.outs, 7));
    assert.match(outAt(r.outs, 7), /==> {3}workspace: from \.\. - 0 added, 0 dropped/);
});

test('the root drops X: the child loses X unless own (AC4)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); } },
        { at: 'api' },
        { at: 'web', sel: `${ROOT_SEL}skill ${X}\n`, after: (work: string) => lineOf(stampOf(work, 'web'), 'own-picks') },
        update('.', { args: ['--add', `skill ${X}`] }),
        update('api', { after: (work: string) => hasSkill(work, 'api', X) }),
        update('.', { args: ['--drop', `skill ${X}`] }),
        update('api', { after: (work: string) => hasSkill(work, 'api', X) }),
        update('web', { after: (work: string) => [hasSkill(work, 'web', X), lineOf(stampOf(work, 'web'), 'own-picks')] }),
    ]);
    assert.strictEqual(stepAt(r.steps, 2), `skill/${X}`, 'X picked where the root lacks it is the child\'s own');
    assert.strictEqual(stepAt(r.steps, 4), true, outAt(r.outs, 4));
    assert.strictEqual(stepAt(r.steps, 6), false, outAt(r.outs, 6));
    assert.deepStrictEqual(stepAt(r.steps, 7), [true, `skill/${X}`], outAt(r.outs, 7));
});

test('a second update changes no file in any project (AC5)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n` },
        update('.'),
        update('api', { after: (work: string) => treeHash(at(work)) }),
        update('.'),
        update('api', { after: (work: string) => treeHash(at(work)) }),
    ]);
    assert.strictEqual(stepAt(r.steps, 5), stepAt(r.steps, 3), 'the second update changed a file');
});

test('the user\'s own exclude entry, settings key and .mcp.json server survive install, update and uninstall (AC11)', POSIX_ONLY, () =>
{
    const mine = (work: string) =>
    {
        const local = json(path.join(at(work, 'api'), '.claude', 'settings.local.json')) || {};
        return {
            own: (local.claudeMdExcludes || []).includes('/my/own/**'), key: local.myKey === 1,
            server: Boolean(((json(path.join(at(work, 'api'), '.mcp.json')) || {}).mcpServers || {}).mine),
            stack: ruleGlobs(work, '.').filter((g) => (local.claudeMdExcludes || []).includes(g)).length,
        };
    };
    const r = scenario([
        { at: '.', after: (work: string) =>
        {
            join(work, 'api');
            plantGen(work, '.');
            fs.mkdirSync(path.join(at(work, 'api'), '.claude'), { recursive: true });
            fs.writeFileSync(path.join(at(work, 'api'), '.claude', 'settings.local.json'), JSON.stringify({ claudeMdExcludes: ['/my/own/**'], myKey: 1 }));
            fs.writeFileSync(path.join(at(work, 'api'), '.mcp.json'), JSON.stringify({ mcpServers: { mine: { command: 'mine' } } }));
        } },
        { at: 'api', after: mine },
        update('api', { after: mine }),
        { at: 'api', act: 'uninstall', after: mine },
    ]);
    for (const i of [1, 2, 3] as const) assert.ok(stepAt(r.steps, i).own && stepAt(r.steps, i).key && stepAt(r.steps, i).server, `run ${i}: ${JSON.stringify(stepAt(r.steps, i))}\n${outAt(r.outs, i)}`);
    assert.ok(stepAt(r.steps, 1).stack > 0 && stepAt(r.steps, 2).stack > 0);
    assert.strictEqual(stepAt(r.steps, 3).stack, 0, `uninstall left the stack's excludes:\n${outAt(r.outs, 3)}`);
});

test('env: the root\'s ALFRED_CODE_SCORING=1 reaches a local-scope child through the chain; configure\'s value stays; ignore env seeds the default (D5)', POSIX_ONLY, () =>
{
    const local = ['--scope', 'local'];
    const read = (rel: string) => (work: string) => [effectiveOf(work, rel)[SC], varsOf(work, rel)[SC]];
    const r = scenario([
        { at: '.', after: (work: string) => { setVar(work, '.', { [SC]: '1' }); join(work, 'api'); join(work, 'web'); } },
        { at: 'api', args: local, after: read('api') },
        { at: 'web', args: local, after: (work: string) => { setVar(work, 'web', { [SC]: '0' }); edit(work, 'api', (m) => wsLib.addIgnore(m, 'env', SC)); } },
        update('web', { args: local, after: read('web') }),
        update('api', { args: local, after: read('api') }),
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 1), ['1', undefined], `read through the chain, never copied: ${outAt(r.outs, 1)}`);
    assert.deepStrictEqual(stepAt(r.steps, 3), ['0', '0'], outAt(r.outs, 3));
    // the ignore env key takes the catalog default (seeded on since B1 of the 2026-11-03 usage audit), not the chain's 1
    const catalog: { env: { key: string; default: string }[] } = JSON.parse(fs.readFileSync(new URL('../meta/environment.json', import.meta.url), 'utf8'));
    const seed = present(catalog.env.find((row) => row.key === SC), `the catalog row of ${SC}`).default;
    assert.deepStrictEqual(stepAt(r.steps, 4), [seed, seed], outAt(r.outs, 4));
});

// AC14's env half, Review Focus 7: a 2.12.0 tree with the switch at 1 - the root and a local-scope child installed by that
// release, the child holding the root's values as copies and one key of its own - updated by this tree, root first.
test('a 2.12.0 tree with the switch at 1: own-env keys land in the child\'s file, copies leave its settings, the own-env line goes, HOOKS_OFF keeps only the child\'s entries, every effective value unchanged but the release\'s reseeds, and the parent\'s guard-ungated-commit:push still stands down there (AC14)', skipWithout('v2.12.0'), () =>
{
    const old = releaseExport('v2.12.0');
    const oldWs: OlderWorkspaceApi | null = old === null ? null : require(path.join(old, 'scripts', 'install', 'workspace.js'));
    const OLD = olderRelease(old);
    // v2.12.0 writes and records the names 3.11.0 renamed: its side of the scenario spells them
    const [OLD_SC, OLD_LEVEL] = ['ALFRED_CODE_SCORER', 'ALFRED_CODE_SCORER_LEVEL'];
    const OFF = 'ALFRED_CODE_HOOKS_OFF';
    const on = (work: string) => ({ ...acct(work) });
    const api = (work: string) => ({
        effective: Object.fromEntries(variablesLib.show(at(work, 'api'), { env: on(work) }).map((r) => [r.key, r.value])),
        local: envOf(work, 'api', 'settings.local.json'),
        vars: (layoutLib.readDotenv(path.join(at(work, 'api'), '.alfred', '.variables')) || {}).values || {},
        ownEnv: lineOf(stampOf(work, 'api'), 'own-env'),
        off: layoutLib.hooksOffOf(at(work, 'api'), { env: on(work) }).split(',').filter(Boolean).sort(),
    });
    const local = ['--scope', 'local'];
    const r = scenario([
        { at: '.', ...OLD, after: (work: string) =>
        {
            setEnv(work, '.', 'settings.json', { [OLD_SC]: '1', [OFF]: 'guard-ungated-commit:push' });
            const olderWs = present(oldWs, 'the v2.12.0 workspace library');
            assert.ok(olderWs.writeWorkspace(at(work, 'api'), (m) => olderWs.setParent(m, '..'), { env: acct(work) }).ok);
            assert.ok(olderWs.writeWorkspace(at(work), (m) => olderWs.addChild(m, 'api'), { env: acct(work) }).ok);
        } },
        { at: 'api', ...OLD, args: local, after: (work: string) => setEnv(work, 'api', 'settings.local.json', { [OLD_LEVEL]: '95', [OFF]: 'guard-ungated-commit:push,docs-session:gate' }) },
        { at: 'api', ...OLD, act: 'update', args: [...local, '--installed-only'], after: api },
        update('.'),
        update('api', { args: local, after: api }),
    ]);
    const [before, after] = [stepAt(r.steps, 2), stepAt(r.steps, 4)];
    assert.strictEqual(before.local[OLD_SC], '1', `v2.12.0 copied the root's value: ${outAt(r.outs, 1)}`);
    assert.strictEqual(before.local[OFF], 'guard-ungated-commit:push,docs-session:gate', outAt(r.outs, 2));
    assert.ok(present(before.ownEnv, 'the own-env line').split(',').includes(OLD_LEVEL), `v2.12.0 recorded the child's own value: ${before.ownEnv}`);
    assert.deepStrictEqual(after.effective, reseeded(before.effective), outAt(r.outs, 4));
    // mode commands v2 stage 3: the scoring keys are modes - each stays in the child's own settings.local.json under its new
    // name (the mode file's block), never moved into .variables
    assert.deepStrictEqual([after.local[LEVEL], after.local[SC]], ['95', '1'], `the modes stay in the mode file: ${JSON.stringify(after.local)}\n${outAt(r.outs, 4)}`);
    assert.ok(!Object.hasOwn(after.vars, LEVEL) && !Object.hasOwn(after.vars, SC), `no mode in .variables: ${JSON.stringify(after.vars)}`);
    // a mode the child's own settings.local.json holds stays there as v2.12.0 left it (mode commands v2: the mode file's block)
    assert.deepStrictEqual(Object.keys(after.local).filter((k) => k.startsWith('ALFRED_CODE_') && k !== OFF && !layoutLib.MODE_KEYS.includes(k)), [], JSON.stringify(after.local));
    assert.strictEqual(after.ownEnv, null, 'the own-env line went');
    assert.strictEqual(after.local[OFF], 'docs-session:gate', 'HOOKS_OFF keeps only the child\'s own entries');
    assert.deepStrictEqual(after.off, ['docs-session:gate', 'guard-ungated-commit:push'], 'the root\'s part entry still reaches the child');
});

// D5's leave (AC15): every value the child read through the chain is written into its own file first, so nothing
// changes; with the parent's stamp gone there is no chain to read, the keys that go to the defaults are named, and the
// next update seeds them as a standalone's.
test('AC15: leaving keeps every effective value; with ws deleted the child is seeded as standalone and names the keys that went to defaults', POSIX_ONLY, () =>
{
    const read = (work: string) => ({ effective: effectiveOf(work, 'api'), vars: varsOf(work, 'api'), from: layoutLib.variablesOf(at(work, 'api'), { env: acct(work) }).from, ws: readWorkspaceValues(at(work, 'api')) });
    const r = scenario([
        { at: '.', after: (work: string) => { setVar(work, '.', { [LEVEL]: '90' }); join(work, 'api'); } },
        { at: 'api', after: read },
        cli('role', { at: 'api', args: ['--answer', 'leave:standalone'], after: read }),
    ]);
    const [before, after] = [stepAt(r.steps, 1), stepAt(r.steps, 2)];
    assert.strictEqual(before.effective[LEVEL], '90', outAt(r.outs, 1));
    assert.strictEqual(before.from[LEVEL], '..', 'read through the chain before the leave');
    assert.deepStrictEqual(after.effective, before.effective, outAt(r.outs, 2));
    assert.strictEqual(after.vars[LEVEL], '90', 'the root\'s value now sits in the child\'s own file');
    assert.ok(!Object.values(after.from).includes('..'), JSON.stringify(after.from));
    assert.deepStrictEqual(after.ws, { role: 'standalone', above: '..' });

    const gone = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', after: (work: string) => { fs.rmSync(path.join(at(work), '.claude', 'alfred-code.stamp')); return varsOf(work, 'api'); } },
        cli('role', { at: 'api', args: ['--when', 'update'] }),
        cli('role', { at: 'api', args: ['--answer', 'leave:standalone'], after: read }),
        update('api', { after: read }),
    ]);
    const held = Object.keys(stepAt(gone.steps, 1));
    assert.match(outAt(gone.outs, 2), /^ask: Become standalone \(Recommended\)\tleave:standalone$/m, outAt(gone.outs, 2));
    const named = /^workspace: \.\. is gone - (\d+) values read the stack's defaults here now \(([A-Z0-9_, ]+)\); the next update seeds them$/m.exec(outAt(gone.outs, 3));
    assert.ok(named, outAt(gone.outs, 3));
    const defaults = present(named[2], 'the default names').split(', ');
    assert.strictEqual(Number(named[1]), defaults.length);
    assert.ok(defaults.length > 0 && defaults.every((k) => !held.includes(k)), `${held} / ${defaults}`);
    // A child under a valued root holds no seed of the docs versioning (D3), so with the root gone it reads the default and the next update seeds it.
    assert.ok(defaults.includes('ALFRED_CODE_DOCS_VERSIONING') && !held.includes('ALFRED_CODE_DOCS_VERSIONING') && !defaults.includes('ALFRED_CODE_WORKSPACE'));
    assert.deepStrictEqual(stepAt(gone.steps, 3).ws, { role: 'standalone', above: 'none' });
    const seeded = stepAt(gone.steps, 4).vars;
    const fresh = Object.keys(seeded).filter((k) => !held.includes(k));
    assert.ok(fresh.length > 0 && fresh.every((k) => defaults.includes(k)), `the update seeded the named keys: ${fresh}`);
    assert.ok(!Object.values(stepAt(gone.steps, 4).from).includes('..'));
});

// AC24: a 2.12.0 standalone below a 3.0.0 root joins - at update by the Recommended answer, and through configure - and
// D5's prune leaves it its typed value and DOCS_VERSIONING only; leaving writes the root's value back into its file.
test('AC24: a 2.12.0 standalone joined at update and through configure reads SCORING_LEVEL=90 from ws, keeps its typed CORRECTION_NUDGE=inject, holds no other seeded key, keeps DOCS_VERSIONING; leaving writes SCORING_LEVEL=90 back', skipWithout('v2.12.0'), () =>
{
    const old = releaseExport('v2.12.0');
    const OLD = olderRelease(old);
    const read = (work: string) => ({ effective: effectiveOf(work, 'api'), vars: varsOf(work, 'api'), from: layoutLib.variablesOf(at(work, 'api'), { env: acct(work) }).from, settings: envOf(work, 'api') });
    for (const when of ['update', 'configure'])
    {
        const pick = (work: string) =>
        {
            const ask = present(wsLib.roleAsk(at(work, 'api'), { env: acct(work), when }), 'the role ask');
            const i = when === 'update' ? 0 : ask.options.findIndex((label) => label.startsWith('Join ..'));
            assert.ok(i >= 0, JSON.stringify(ask));
            if (when === 'update') assert.deepStrictEqual([ask.case, ask.options[0]], ['never', 'Join .. (ws) (Recommended)']);
            return ['--answer', present(ask.answers[i], 'the answer of the pick')];
        };
        const r = scenario([
            { at: '.', ...OLD },
            { at: 'api', ...OLD, after: (work: string) => setEnv(work, 'api', 'settings.json', { [NUDGE]: 'inject' }) },
            update('.', { after: (work: string) => setVar(work, '.', { [LEVEL]: '90' }) }),
            update('api', { after: read }),
            cli('role', { at: 'api', args: pick, after: read }),
            cli('role', { at: 'api', args: ['--answer', 'leave:standalone'], after: read }),
        ]);
        const [joined, left] = [stepAt(r.steps, 4), stepAt(r.steps, 5)];
        assert.ok(stepAt(r.steps, 3).vars.ALFRED_CODE_DOCS_VERSIONING !== undefined, `${when}: the 2.12.0 seeds moved into the file: ${outAt(r.outs, 3)}`);
        assert.strictEqual(joined.effective[LEVEL], '90', `${when}: ${outAt(r.outs, 4)}`);
        assert.strictEqual(joined.from[LEVEL], '..', when);
        // Mode v2 stage 2: a row changed since the stack wrote it stays in settings.json (the move to settings.local.json
        // takes only rows at their ledger hash), so the typed value is kept there, and still read over the chain.
        assert.deepStrictEqual(Object.keys(joined.vars).sort(), ['ALFRED_CODE_DOCS_VERSIONING'], `${when}: ${JSON.stringify(joined.vars)}`);
        assert.strictEqual(joined.settings[NUDGE], 'inject', `${when}: the typed value stays in settings.json`);
        assert.strictEqual(joined.effective[NUDGE], 'inject', `${when}: the typed value is still the one read`);
        // the join's prune reads .variables alone, so the typed value settings.json keeps is not counted there
        assert.match(outAt(r.outs, 4), /^workspace: \d+ stack seeds and values equal to the workspace's removed from \.alfred\/\.variables \(.*\) - 1 kept as this project's own \(ALFRED_CODE_DOCS_VERSIONING\)$/m, outAt(r.outs, 4));
        assert.strictEqual(left.vars[LEVEL], '90', `${when}: leaving wrote the root's value back: ${outAt(r.outs, 5)}`);
        assert.deepStrictEqual(left.effective, joined.effective, when);
    }
});

// AC24 in the update walk's own order: the role answer runs BEFORE the installer call, so the 2.12.0 seeds are still in
// settings.json when the project joins - the move must drop them as the join's prune would, never carry them in as its own.
test('AC24: answered before the update moves its values, a 2.12.0 standalone still holds only its typed key, and its docs seed leaves', skipWithout('v2.12.0'), () =>
{
    const old = releaseExport('v2.12.0');
    const OLD = olderRelease(old);
    const read = (work: string) => ({ effective: effectiveOf(work, 'api'), vars: varsOf(work, 'api'), from: layoutLib.variablesOf(at(work, 'api'), { env: acct(work) }).from, settings: readOr(path.join(at(work, 'api'), '.claude', 'settings.json')), local: envOf(work, 'api', 'settings.local.json'), stamp: stampOf(work, 'api') });
    const r = scenario([
        { at: '.', ...OLD },
        { at: 'api', ...OLD, after: (work: string) => setEnv(work, 'api', 'settings.json', { [NUDGE]: 'inject' }) },
        update('.', { after: (work: string) => setVar(work, '.', { [LEVEL]: '90' }) }),
        cli('role', { at: 'api', args: ['--answer', 'join:..'] }),
        update('api', { after: read }),
        update('api', { after: read }),
    ]);
    const [joined, again] = [stepAt(r.steps, 4), stepAt(r.steps, 5)];
    assert.strictEqual(joined.effective[LEVEL], '90', outAt(r.outs, 4));
    assert.strictEqual(joined.from[LEVEL], '..');
    // Mode v2 stage 2: the 2.12 seeds at their ledger hash move to settings.local.json, where the prune drops them; the typed
    // value is a row changed since the stack wrote it, so it stays in settings.json and is still the one read.
    // The update after the join runs the remover (D3): the 2.12 child's own docs seed is no answer and the root answers it, so it leaves too.
    assert.deepStrictEqual(Object.keys(joined.vars).sort(), [], `${JSON.stringify(joined.vars)}\n${outAt(r.outs, 4)}`);
    assert.strictEqual(joined.effective[NUDGE], 'inject');
    const left = Object.keys(JSON.parse(present(joined.settings, 'the child settings.json')).env || {}).filter((k) => layoutLib.VARIABLE_KEYS.includes(k));
    assert.deepStrictEqual(left, [NUDGE], 'no stack value left in settings.json, only the typed one');
    assert.deepStrictEqual(Object.keys(joined.local).filter((k) => layoutLib.VARIABLE_KEYS.includes(k)), [], 'no stack value in settings.local.json');
    // the file held the 2.12 name: the prune drops it as written, before the rename pass   // legacy
    assert.match(outAt(r.outs, 4), /settings\.local\.json env: ALFRED_CODE_SCORER_LEVEL removed - a stack seed, so the workspace's value reaches this project/);   // legacy
    assert.deepStrictEqual(again.vars, joined.vars, `a second update changes nothing: ${outAt(r.outs, 5)}`);
    assert.ok(!/^join-prune:/m.test(joined.stamp), 'the run consumed the join-prune line');
});

// The spec's Migration: a 2.12.0 child registered while the switch was off (2.12's init joined unasked; no own-env line)
// is a project 'with the switch never set' - its update moves every value into its own .variables, nothing pruned.
test('a 2.12.0 child registered with the switch off keeps every value through the update - no join prune without a join', skipWithout('v2.12.0'), () =>
{
    const old = releaseExport('v2.12.0');
    const OLD = olderRelease(old);
    const r = scenario([
        { at: '.', ...OLD },
        { at: 'api', ...OLD, args: ['--auto-compact', 'on'], after: (work: string) => join(work, 'api') },
        update('.', { after: (work: string) => setVar(work, '.', { [LEVEL]: '90' }) }),
        update('api', { after: (work: string) => ({ effective: effectiveOf(work, 'api'), vars: varsOf(work, 'api'), stamp: readOr(path.join(at(work, 'api'), '.claude', 'alfred-code.stamp')) }) }),
    ]);
    const got = stepAt(r.steps, 3);
    assert.ok(!/^own-env:/m.test(present(got.stamp, 'the child stamp')), 'a dormant 2.12 child has no own-env line');
    assert.strictEqual(got.vars[LEVEL], '80', `its own seed moved, not pruned: ${JSON.stringify(got.vars)}\n${outAt(r.outs, 3)}`);
    assert.strictEqual(got.vars.ALFRED_CODE_AUTO_COMPACT, '1', 'its init answer moved');
    assert.strictEqual(got.effective[LEVEL], '80');
    assert.ok(!/a stack seed, so the workspace's value reaches this project/.test(outAt(r.outs, 3)), outAt(r.outs, 3));
});
