// install-workspace-refresh.test.mts - refreshBelow (2026-11-10, spec section 4), and the workspace record that a run finds
// garbled or a fixed root.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as layoutLib from '../stack/hooks/layout.mts';
import * as rt from '../scripts/install/runtime.mts';
import { memberRow } from '../scripts/install/settings.mts';
import * as stampLib from '../scripts/install/stamp-command.mts';
import { POSIX_ONLY, plantOlderRoot, outAt, present, stepAt, treeHash } from '../scripts/seed-sandbox.mts';
import { putWorkspace, readWorkspaceValues } from './workspace-fixture.mts';
import { heldFile, heldValues } from './variables-fixture.mts';
import { OWN, ROOT_SEL, X, acct, at, envOf, excludesOf, hasSkill, join, json, lineOf, planStep, plantGen, readOr, ruleGlobs, scenario, setEnv, stampOf, tree, update } from './install-workspace-fixture.mts';

// ------------------------------------------------------------------ refreshBelow (2026-11-10, spec section 4)
// The user's report: a child session loaded the root's rules twice. Each project's own run writes excludes for every
// stamped folder above it, so the duplicates came only from a child installed before its root, or a rule the root added
// later - until that child's own next run. The root's install or update now brings that write forward for every stamped
// project below, against each project's OWN ledger.
{
    const settingsOf = (work: string, rel: string) => readOr(path.join(at(work, rel), '.claude', 'settings.local.json'));
    const claudeHash = (work: string, rel: string) => treeHash(path.join(at(work, rel), '.claude'));
    const ledgerRows = (work: string, rel: string) => (lineOf(stampOf(work, rel), 'managed-settings') || '').split(',').filter(Boolean);
    const HAND = '/somewhere/else/CLAUDE.md';
    const NEW_RULE = 'rule sql-conventions';
    const created = (out: string) => (out.match(/!! settings\.local\.json: created/g) || []).length;

    test('refreshBelow: children installed first get the root\'s excludes, a new root rule, a re-run and the child\'s own update (spec 4)', POSIX_ONLY, () =>
    {
        const keep: { api?: string; tool?: string; plan?: string } = {};
        const r = scenario([
            { at: 'api/tool' },
            { at: 'api' },
            { at: 'web', before: (work: string) => fs.writeFileSync(path.join(at(work, 'web'), '.gitignore'), '.claude/settings.local.json\n') },
            { at: '.', before: (work: string) =>
            {
                const f = path.join(at(work, 'api'), '.claude', 'settings.local.json');
                const data = json(f) || {};
                data.claudeMdExcludes = [...(data.claudeMdExcludes || []), HAND];
                fs.writeFileSync(f, `${JSON.stringify(data, null, 2)}\n`);
                plantGen(work, '.');
            }, after: (work: string) => ({
                want: ruleGlobs(work, '.'), api: excludesOf(work, 'api'), tool: excludesOf(work, 'api/tool'), web: excludesOf(work, 'web'),
                rows: ledgerRows(work, 'api'),
            }) },
            update('.', { args: ['--add', NEW_RULE], before: (work: string) => plantGen(work, '.', 'alfred-architecture'), after: (work: string) => { keep.api = claudeHash(work, 'api'); keep.tool = claudeHash(work, 'api/tool'); return { want: ruleGlobs(work, '.'), api: excludesOf(work, 'api') }; } }),
            update('.', { after: (work: string) => ({ api: claudeHash(work, 'api') === keep.api, tool: claudeHash(work, 'api/tool') === keep.tool }) }),
            update('api', { after: (work: string) => ({ api: excludesOf(work, 'api'), rows: ledgerRows(work, 'api') }) }),
            update('.', { before: (work: string) => { keep.plan = claudeHash(work, 'api'); }, args: (work: string) => ['--print-plan', '--plan-out', path.join(work, 'plan.json')],
                after: (work: string) => ({ api: claudeHash(work, 'api') === keep.plan }) }),
        ], { rootRepo: false });
        const root = stepAt(r.steps, 3);
        assert.ok(root.want.length > 0, 'the root holds a generated rule');
        const listed: [string, string[]][] = [['api', root.api], ['api/tool', root.tool], ['web', root.web]];
        for (const [rel, list] of listed)
            for (const g of root.want) assert.ok(list.includes(g), `${rel}: no exclude for ${g}\n${outAt(r.outs, 3)}`);
        assert.ok(root.api.includes(HAND), 'the hand-added member is kept');
        const glob = () => `settings.local.json:claudeMdExcludes[`;
        assert.ok(root.rows.some((row) => row.startsWith(glob())), 'the child\'s stamp ledgers the rows');
        assert.strictEqual(root.rows.filter((row) => row.startsWith(glob())).length, root.api.length - 1, 'every stack member ledgered, the hand one not');
        assert.match(outAt(r.outs, 3), /workspace: api - excludes refreshed \(\d+ rules\)/);
        assert.match(outAt(r.outs, 3), /workspace: api\/tool - excludes refreshed \(\d+ rules\)/);
        assert.match(outAt(r.outs, 1), /workspace: tool - excludes refreshed/, 'api is a root over tool too');
        assert.strictEqual(created(outAt(r.outs, 1)), 1, 'api\'s install made tool\'s file, in a repo that does not ignore it');
        assert.strictEqual(created(outAt(r.outs, 3)), 0, 'the root made only web\'s file, and web ignores it (api\'s was there already)');
        assert.strictEqual(stepAt(r.steps, 3).web.length > 0, true, 'web got the file');
        const added = stepAt(r.steps, 4);
        assert.ok(added.want.length > root.want.length, `the update added a rule\n${outAt(r.outs, 4)}`);
        for (const g of added.want) assert.ok(added.api.includes(g), `the new rule's glob reached the child: ${g}\n${outAt(r.outs, 4)}`);
        assert.deepStrictEqual(stepAt(r.steps, 5), { api: true, tool: true }, 'a re-run changes no byte below');
        assert.match(outAt(r.outs, 5), /workspace: api - excludes current/);
        const own = stepAt(r.steps, 6);
        assert.strictEqual(new Set(own.api).size, own.api.length, 'no duplicate member after the child\'s own update');
        assert.deepStrictEqual([...own.api].sort(), [...added.api].sort(), 'the child\'s own update keeps the same set');
        assert.doesNotMatch(outAt(r.outs, 6), /!!/, outAt(r.outs, 6));
        assert.strictEqual(stepAt(r.steps, 7).api, true, '--print-plan writes nothing below');
    });

    test('refreshBelow: a switched-off child, a locked one, a garbage settings file and a garbage workspace record are left as they are (spec 4)', POSIX_ONLY, () =>
    {
        const keep: Record<string, string> = {};
        const lock = (work: string) => path.join(at(work, 'web'), '.alfred', 'workspace.lock');
        const rels = ['api', 'web', 'api/tool', 'cli'];
        const r = scenario([
            { at: 'api/tool' },
            { at: 'api' },
            { at: 'web' },
            { at: 'cli' },
            { at: '.', before: (work: string) =>
            {
                setEnv(work, 'api', 'settings.local.json', { ALFRED_CODE_WORKSPACE: '0' });
                fs.mkdirSync(path.dirname(lock(work)), { recursive: true });
                fs.writeFileSync(lock(work), '');
                fs.writeFileSync(path.join(at(work, 'api/tool'), '.claude', 'settings.local.json'), '{ not json');
                // review I5: a child whose own workspace.json is garbage - its ignores cannot be read, so nothing is written there
                fs.mkdirSync(path.join(at(work, 'cli'), '.alfred'), { recursive: true });
                fs.writeFileSync(path.join(at(work, 'cli'), '.alfred', 'workspace.json'), '{');
                for (const rel of rels) keep[rel] = claudeHash(work, rel);
            }, after: (work: string) =>
            {
                fs.rmSync(lock(work), { force: true });
                return Object.fromEntries(rels.map((rel: string) => [rel, claudeHash(work, rel) === keep[rel]]));
            } },
        ], { prepare: (work: string) => { fs.mkdirSync(at(work, 'cli'), { recursive: true }); rt.execCommand('git', ['init', '-q', at(work, 'cli')]); } });
        assert.deepStrictEqual(stepAt(r.steps, 4), { api: true, web: true, 'api/tool': true, cli: true }, outAt(r.outs, 4));
        assert.match(outAt(r.outs, 4), /!! workspace: web is locked/);
        assert.match(outAt(r.outs, 4), /!! .*api\/tool/, 'the unreadable settings file is named');
        assert.doesNotMatch(outAt(r.outs, 4), /workspace: api - excludes/, 'the switched-off child is not touched');
        assert.ok(outAt(r.outs, 4).includes(GARBAGE_LINE('cli/.alfred/workspace.json')), outAt(r.outs, 4));
        assert.doesNotMatch(outAt(r.outs, 4), /workspace: cli - excludes/, 'the garbage child is not touched');
    });

    test('refreshBelow: a stamp that cannot be written leaves the child\'s settings as they were (spec 4)', { ...POSIX_ONLY, skip: POSIX_ONLY.skip || (process.getuid?.() === 0 && 'root writes through the mode bits') }, () =>
    {
        // Mode v2 stage 2: the child's own install wrote the stack's rows into settings.local.json at project scope, so the
        // file exists before the root's run - the rows refreshBelow added are taken out again and the bytes come back.
        const stampFile = (work: string) => path.join(at(work, 'api'), '.claude', 'alfred-code.stamp');
        let before: string | null = null;
        const r = scenario([
            { at: 'api' },
            { at: '.', before: (work: string) => { before = settingsOf(work, 'api'); fs.chmodSync(stampFile(work), 0o444); }, after: (work: string) =>
            {
                fs.chmodSync(stampFile(work), 0o644);
                return { settings: settingsOf(work, 'api'), rows: ledgerRows(work, 'api').filter((row) => row.includes('claudeMdExcludes')).length };
            } },
        ]);
        assert.ok(before !== null, 'setup: the child\'s install wrote settings.local.json');
        assert.strictEqual(stepAt(r.steps, 1).settings, before, 'the child\'s settings.local.json is as it was');
        assert.strictEqual(stepAt(r.steps, 1).rows, 0);
        assert.match(outAt(r.outs, 1), /!! workspace: api/);
    });

    test('refreshBelow: every other ledger row comes back byte for byte (spec 4)', POSIX_ONLY, () =>
    {
        const deny = 'Edit(//elsewhere/**)';
        const dir = '/elsewhere';
        const extra = [`settings.json:modelSettings.claude-opus-5-5.autoCompactWindow=${'a'.repeat(64)}`,
            `settings.local.json:${memberRow('permissions.deny', deny).replace(/\[(.*)\]$/, '[$1]')}=${memberRow('permissions.deny', deny).slice(-65, -1)}`,
            `settings.local.json:${memberRow('permissions.additionalDirectories', dir)}=${memberRow('permissions.additionalDirectories', dir).slice(-65, -1)}`];
        const r = scenario([
            { at: 'api' },
            { at: '.', before: (work: string) =>
            {
                const f = path.join(at(work, 'api'), '.claude', 'settings.local.json');
                fs.writeFileSync(f, `${JSON.stringify({ permissions: { deny: [deny], additionalDirectories: [dir] } }, null, 2)}\n`);
                const s = path.join(at(work, 'api'), '.claude', 'alfred-code.stamp');
                const line = lineOf(stampOf(work, 'api'), 'managed-settings') || '';
                stampLib.markLine(s, 'managed-settings', [line, ...extra].filter(Boolean).join(','));
            }, after: (work: string) => ({ rows: ledgerRows(work, 'api') }) },
        ]);
        for (const row of extra) assert.ok(stepAt(r.steps, 1).rows.includes(row), `kept: ${row}\n${stepAt(r.steps, 1).rows.join('\n')}`);
        assert.ok(stepAt(r.steps, 1).rows.some((row) => row.startsWith('settings.local.json:claudeMdExcludes[')), outAt(r.outs, 1));
    });
}

// ------------------------------------------------------------------ workspace.json: the conversion and a garbage record

const jsonAt = (work: string, rel: string) => path.join(at(work, rel), '.alfred', 'workspace.json');
const oldAt = (work: string, rel: string) => path.join(at(work, rel), '.alfred', 'workspace');
// The record made garbage by hand: the old file gone, workspace.json no valid JSON.
const garble = (work: string, rel: string) => { fs.rmSync(oldAt(work, rel), { force: true }); fs.mkdirSync(path.dirname(jsonAt(work, rel)), { recursive: true }); fs.writeFileSync(jsonAt(work, rel), '{"children": ["api"],'); };
const GARBAGE_LINE = (rel: string) => `!! workspace: ${rel} is not valid JSON - fix it by hand; the workspace pass neither reads nor writes it until then`;

test('install converts an old file before the workspace pass, and --print-plan does not', POSIX_ONLY, () =>
{
    const r = scenario([
        // the old file's text is the subject: a comment the conversion names - the workspace pass, reading it after, names nothing
        { at: '.', after: (work: string) => { putWorkspace(at(work), { children: ['api'] }, { legacy: true }); fs.mkdirSync(path.dirname(oldAt(work, 'api')), { recursive: true }); fs.writeFileSync(oldAt(work, 'api'), 'parent ..\n# hand note\n'); } },
        { at: 'api', after: (work: string) => ({ json: fs.existsSync(jsonAt(work, 'api')), old: fs.existsSync(oldAt(work, 'api')), members: layoutLib.workspaceChain(fs.realpathSync.native(at(work, 'api')), { env: acct(work) }).members.length }) },
        { ...planStep('plan.json'), after: (work: string) => ({ json: fs.existsSync(jsonAt(work, '.')), old: fs.existsSync(oldAt(work, '.')) }) },
        update('.', { after: (work: string) => ({ json: fs.existsSync(jsonAt(work, '.')), old: fs.existsSync(oldAt(work, '.')), values: readWorkspaceValues(at(work)) }) }),
    ]);
    const line = 'workspace: .alfred/workspace converted to workspace.json - restart any session open in this project since before this run';
    assert.deepStrictEqual(stepAt(r.steps, 1), { json: true, old: false, members: 1 }, outAt(r.outs, 1));
    assert.ok(outAt(r.outs, 1).includes("workspace: .alfred/workspace converted to workspace.json (comment '# hand note' not carried into workspace.json) - restart any session open in this project since before this run"), outAt(r.outs, 1));
    assert.doesNotMatch(outAt(r.outs, 1), /!! workspace: \.alfred\/workspace(\.json)?: comment/, 'the workspace pass read the converted record');
    assert.deepStrictEqual(stepAt(r.steps, 2), { json: false, old: true }, outAt(r.outs, 2));
    assert.ok(!outAt(r.outs, 2).includes('converted to workspace.json'), outAt(r.outs, 2));
    assert.deepStrictEqual(stepAt(r.steps, 3), { json: true, old: false, values: { children: ['api'] } }, outAt(r.outs, 3));
    assert.ok(outAt(r.outs, 3).includes(line), outAt(r.outs, 3));
});

test('the run\'s own garbage record freezes the workspace part of an update', POSIX_ONLY, () =>
{
    const snap = (work: string) => ({
        env: envOf(work, 'api'), vars: fs.existsSync(heldFile(path.join(at(work, 'api'), '.alfred'))) ? heldValues(path.join(at(work, 'api'), '.alfred')) : null,
        own: lineOf(stampOf(work, 'api'), 'own-picks'), ownEnv: lineOf(stampOf(work, 'api'), 'own-env'), x: hasSkill(work, 'api', X),
    });
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n` },
        update('.', { args: ['--add', `skill ${X}`], after: (work: string) => { const s = snap(work); garble(work, 'api'); return s; } }),
        update('api', { after: (work: string) => ({ ...snap(work), json: readOr(jsonAt(work, 'api')) }) }),
    ]);
    const before = stepAt(r.steps, 2);
    const after = stepAt(r.steps, 3);
    assert.strictEqual(after.json, '{"children": ["api"],', 'the garbage record is left byte for byte');
    assert.strictEqual(after.x, false, `nothing inherited is added:\n${outAt(r.outs, 3)}`);
    assert.deepStrictEqual(after.env, before.env, outAt(r.outs, 3));
    // A frozen workspace reads no chain, so the child seeds its docs versioning as a standalone would (D3); the file held no line before.
    assert.strictEqual(before.vars, null);
    assert.deepStrictEqual(after.vars, { ALFRED_CODE_DOCS_VERSIONING: 'git' }, outAt(r.outs, 3));
    assert.strictEqual(after.own, before.own, outAt(r.outs, 3));
    assert.strictEqual(after.ownEnv, before.ownEnv, outAt(r.outs, 3));
    assert.strictEqual(outAt(r.outs, 3).split('\n').filter((l) => l.replace(/^==>\s*/, '').trim() === GARBAGE_LINE('.alfred/workspace.json')).length, 1, outAt(r.outs, 3));
    assert.doesNotMatch(outAt(r.outs, 3), /workspace: from \.\. - /);
});

test('uninstall refuses before any change over a garbage workspace record', POSIX_ONLY, () =>
{
    const refusal = (rel: string) => `error: ${rel} is not valid JSON - the workspace links it records cannot be released; nothing was removed - fix it by hand, then run uninstall again`;
    const snapOf = (work: string) => `${tree(work, '.')}\n${tree(work, 'api')}`;
    const fix = (work: string, rel: string) => { fs.rmSync(jsonAt(work, rel), { force: true }); putWorkspace(at(work, rel), rel === '.' ? { children: ['api'] } : { parent: '..' }, { legacy: false }); };
    const garbageCases: [string, string, string][] = [['.', '.', '.alfred/workspace.json'], ['api', '.', '../.alfred/workspace.json'], ['.', 'api', 'api/.alfred/workspace.json']];
    for (const [where, garbled, named] of garbageCases)
    {
        const label = `uninstall in ${where} over ${garbled}'s garbage record`;
        const r = scenario([
            { at: '.', after: (work: string) => join(work, 'api') },
            { at: 'api', after: (work: string) => { garble(work, garbled); return snapOf(work); } },
            { at: where, act: 'uninstall', after: (work: string) => { const s = snapOf(work); fix(work, garbled); return s; } },
            { at: where, act: 'uninstall', after: (work: string) => ({ root: readWorkspaceValues(at(work)), api: readWorkspaceValues(at(work, 'api')) }) },
        ], { failOk: true });
        assert.strictEqual(r.codes[2], 1, `${label}:\n${outAt(r.outs, 2)}`);
        const refused = present(r.errs[2], 'the refusal on stderr');
        assert.ok(refused.includes(refusal(named)), `${label}:\n${refused}`);
        assert.strictEqual(stepAt(r.steps, 2), stepAt(r.steps, 1), `${label}: a file changed`);
        // fixed by hand, the next uninstall releases the child
        assert.strictEqual(r.codes[3], 0, `${label}:\n${outAt(r.outs, 3)}${r.errs[3]}`);
        assert.ok(!(stepAt(r.steps, 3).api || {}).parent, `${label}: api still names its parent\n${outAt(r.outs, 3)}`);
        assert.ok(!(stepAt(r.steps, 3).root || {}).children, `${label}: the root still lists api\n${outAt(r.outs, 3)}`);
    }
});

// ------------------------------------------------------------------ the fixed root (2026-11-11)
// A parent an older release left on a custom root R: its folder, the key and the stamp's line name R until its own next
// run moves it. A child's run reads the parent where it is and writes nothing under the parent's `.alfred`.
test('fixed root: a child\'s run reads its parent\'s unmoved folder', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { plantOlderRoot(at(work)); join(work, 'api'); } },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: (work: string) => ({
            own: lineOf(stampOf(work, 'api'), 'own-picks'), js: hasSkill(work, 'api', 'javascript'),
            record: fs.existsSync(path.join(at(work), 'var', 'data', 'workspace.json')), alfred: fs.existsSync(path.join(at(work), '.alfred')),
        }) },
    ]);
    const got = stepAt(r.steps, 1);
    assert.strictEqual(got.own, `skill/${OWN}`, outAt(r.outs, 1));
    assert.ok(got.js, 'the parent\'s set reached the child');
    assert.ok(got.record, 'the parent\'s record stays under R');
    assert.strictEqual(got.alfred, false, 'nothing is written under the parent\'s .alfred');
});
