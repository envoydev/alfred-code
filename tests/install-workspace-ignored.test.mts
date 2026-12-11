// install-workspace-ignored.test.mts - stage 1: the update's one rewrite of the ignore keys, an ignored project, and the
// lines a parent keeps for a set-aside child.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { cleanExport } from '../scripts/clean-export.mts';
import { inherited } from '../scripts/install/links.mts';
import * as rt from '../scripts/install/runtime.mts';
import { compareVersions } from '../scripts/install/source.mts';
import * as stampLib from '../scripts/install/stamp-command.mts';
import * as wsLib from '../scripts/install/workspace.mts';
import { POSIX_ONLY, outAt, present, stepAt, treeHash } from '../scripts/seed-sandbox.mts';
import { readWorkspaceValues } from './workspace-fixture.mts';
import { LOCAL, OWN, ROOT_SEL, X, acct, at, edit, excludesOf, hasSkill, join, json, ledgerRowsOf, lineOf, planStep, plantGen, readOr, ruleGlobs, scenario, setEnv, stampOf, update } from './install-workspace-fixture.mts';

// ------------------------------------------------------------------ stage 1: the update's one rewrite of the ignore keys (Section 7)
// refreshBelow called as the update calls it, on a root holding a stamp and a record; a project below is a folder with a
// stamp naming its release. The launch 0 keeps each project below out of the excludes pass, which is not the subject.
{
    const HOLD = (rel: string, version: string) => `  workspace.json keeps its singular keys: ${rel} is at ${version}`;
    const pluralTree = (t: TestContext, record: unknown) =>
    {
        const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-plural-')));
        t.after(() => fs.rmSync(root, { recursive: true, force: true }));
        const stamp = (rel: string, version: string | null) =>
        {
            const dir = path.join(root, ...rel.split('/').filter(Boolean), '.claude');
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'alfred-code.stamp'), version === null ? 'scope: project\n' : `version: ${version}\nscope: project\n`);
        };
        const file = path.join(root, '.alfred', 'workspace.json');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
        stamp('', '3.11.0');
        const run = (release: string) =>
        {
            const lines: string[] = [];
            wsLib.refreshBelow({ projectRoot: root, env: { ALFRED_CODE_WORKSPACE: '0' }, log: (l) => lines.push(l), release, compare: compareVersions });
            return lines.filter((l) => l.includes('workspace.json'));
        };
        return { root, file, stamp, run, text: () => fs.readFileSync(file, 'utf8'), json: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
    };

    test('Section 7: an update rewrites singular ignore keys once, and a second run changes nothing', (t) =>
    {
        const w = pluralTree(t, { role: 'root', ignore: { rule: ['a'], env: ['E'] } });
        assert.deepStrictEqual(w.run('3.11.0'), []);
        assert.deepStrictEqual(w.json(), { role: 'root', ignore: { rules: ['a'], env: ['E'] } });
        const after = w.text();
        const then = (Date.now() - 60000) / 1000;
        fs.utimesSync(w.file, then, then);
        const mtime = fs.statSync(w.file).mtimeMs;
        assert.deepStrictEqual(w.run('3.11.0'), []);
        assert.strictEqual(w.text(), after);
        assert.strictEqual(fs.statSync(w.file).mtimeMs, mtime, 'the second run does not write the file');
    });

    test('Section 7: the rewrite is held while a project below is stamped by an older release, the line names it, and it is made once that project is updated', (t) =>
    {
        const w = pluralTree(t, { ignore: { rule: ['a'] } });
        const before = w.text();
        w.stamp('below/api', '3.10.0');
        w.stamp('below/bare', null);
        assert.deepStrictEqual(w.run('3.11.0'), [HOLD('below/api', '3.10.0')]);
        assert.strictEqual(w.text(), before, 'held: the file keeps its bytes');
        w.stamp('below/api', '3.11.0');
        assert.deepStrictEqual(w.run('3.11.0'), [], 'a stamp with no version line holds nothing');
        assert.deepStrictEqual(w.json(), { ignore: { rules: ['a'] } });

        // a tree not yet at PLURAL_SINCE compares with its own release, as JSON_SINCE does
        const early = pluralTree(t, { ignore: { hook: ['h'] } });
        early.stamp('kid', '3.9.2');
        assert.deepStrictEqual(early.run('3.10.0'), [HOLD('kid', '3.9.2')]);
        early.stamp('kid', '3.10.0');
        assert.deepStrictEqual(early.run('3.10.0'), []);
        assert.deepStrictEqual(early.json(), { ignore: { hooks: ['h'] } });
    });

    test('Section 7: no release (an install run), a plural file and a file with no ignore keys are left alone', (t) =>
    {
        const leftAlone: [unknown, string][] = [
            [{ ignore: { rule: ['a'] } }, ''],
            [{ ignore: { rules: ['a'] } }, '3.11.0'],
            [{ role: 'root' }, '3.11.0'],
            [{ ignore: { env: ['E'] } }, '3.11.0'],
        ];
        for (const [record, release] of leftAlone)
        {
            const w = pluralTree(t, record);
            w.stamp('below/api', '3.10.0');
            const before = w.text();
            assert.deepStrictEqual(w.run(release), [], JSON.stringify(record));
            assert.strictEqual(w.text(), before, JSON.stringify(record));
        }
    });
}

// W3 Task 3: the canary is seeded where no stamped folder above sends this project rules - an ignored project is cut off
// from every one above it, so it seeds its own; an unmarked standalone project below a root still seeds none (pinned).
test('canary: an ignored project below a root seeds its own; an unmarked standalone one below a root seeds none', POSIX_ONLY, () =>
{
    const canary = (work: string, rel: string) => fs.existsSync(path.join(at(work, rel), '.claude', 'rules', 'alfred-rules.md'));
    const r = scenario([
        { at: '.', after: (work: string) =>
        {
            edit(work, '.', (m) => wsLib.addIgnoredChild(wsLib.setRole(m, 'root'), 'web'));
            for (const rel of ['web', 'api']) fs.writeFileSync(path.join(at(work, rel), '.gitignore'), '.claude/\n.alfred/\n');
            return { root: canary(work, '.') };
        } },
        { at: 'web', after: (work: string) => ({ web: canary(work, 'web') }) },
        { at: 'api', after: (work: string) => ({ api: canary(work, 'api') }) },
    ]);
    assert.strictEqual(stepAt(r.steps, 0).root, true, outAt(r.outs, 0));
    assert.strictEqual(stepAt(r.steps, 1).web, true, outAt(r.outs, 1));
    assert.strictEqual(stepAt(r.steps, 2).api, false, outAt(r.outs, 2));
});

// W3 Task 4: D16's wide rows. `legacy` is a plain folder between the root and the ignored project `legacy/app`.
const putMcpAt = (work: string, rel: string, names: string[]) => fs.writeFileSync(path.join(at(work, rel), '.mcp.json'),
    `${JSON.stringify({ mcpServers: Object.fromEntries(names.map((n) => [n, { command: 'node', args: [`${n}.js`] }])) }, null, 2)}\n`);
const appTree = (work: string) => { fs.mkdirSync(at(work, 'legacy/app'), { recursive: true }); rt.execCommand('git', ['init', '-q', at(work, 'legacy/app')]); };
const HAND_ROW = '/my/own/**';

test('an ignored project\'s run writes the wide rows and drops the ancestor rows', POSIX_ONLY, () =>
{
    const read = (work: string) => ({
        local: json(LOCAL(work, 'legacy/app')) || {}, bytes: readOr(LOCAL(work, 'legacy/app')),
        stamp: stampOf(work, 'legacy/app').replace(/^installed(-ms)?: .*$/gm, ''),
        ex: ledgerRowsOf(work, 'legacy/app', 'claudeMdExcludes'), mcp: ledgerRowsOf(work, 'legacy/app', 'disabledMcpjsonServers'),
        dirs: ledgerRowsOf(work, 'legacy/app', 'permissions.additionalDirectories'), deny: ledgerRowsOf(work, 'legacy/app', 'permissions.deny'),
        want: wsLib.excludeGlobs(['legacy', '.'].flatMap((rel: string) => wsLib.WIDE.map((n) => path.join(fs.realpathSync.native(at(work, rel)), ...n.split('/').filter(Boolean)) + (n.endsWith('/') ? path.sep : ''))), process.platform),
    });
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'legacy/app'); plantGen(work, '.'); putMcpAt(work, '.', ['rootsrv', 'both']); } },
        { at: 'legacy/app', before: (work: string) => putMcpAt(work, 'legacy/app', ['both']), after: read },
        update('legacy/app', { before: (work: string) =>
        {
            edit(work, '.', (m) => wsLib.addIgnoredChild(m, 'legacy/app'));
            const data = present(json(LOCAL(work, 'legacy/app')), 'the local settings');
            data.claudeMdExcludes = [...(data.claudeMdExcludes || []), HAND_ROW];
            fs.writeFileSync(LOCAL(work, 'legacy/app'), `${JSON.stringify(data, null, 2)}\n`);
        }, after: read }),
        update('legacy/app', { after: read }),
    ], { prepare: appTree, account: true });
    const [joined, cut, again] = [stepAt(r.steps, 1), stepAt(r.steps, 2), stepAt(r.steps, 3)];
    assert.ok(joined.dirs.length > 0 && joined.deny.length > 0, `the joined child held ancestor rows first:\n${outAt(r.outs, 1)}`);
    assert.strictEqual(cut.want.length, 12);
    const cutExcludes = present(cut.local.claudeMdExcludes, 'the local excludes');
    assert.deepStrictEqual(cutExcludes.filter((g) => g !== HAND_ROW).sort(), [...cut.want].sort(), outAt(r.outs, 2));
    assert.ok(cutExcludes.includes(HAND_ROW), 'the hand-added row stays');
    assert.strictEqual(cutExcludes.filter((g) => g !== HAND_ROW && /\/\*\*$/.test(g) && /\[rR\]\[uU\]\[lL\]\[eE\]\[sS\]\/\*\*$|rules\/\*\*$/.test(g)).length, 2, 'two rules folders, each as <path>/**');
    assert.strictEqual(cut.ex.length, 12, cut.ex.join('\n'));
    assert.deepStrictEqual(cut.local.disabledMcpjsonServers, ['rootsrv']);
    assert.strictEqual(cut.mcp.length, 1);
    assert.deepStrictEqual([cut.dirs, cut.deny], [[], []], 'no docs-root or memory row for an ancestor');
    assert.strictEqual(((cut.local.permissions || {}).additionalDirectories || []).length, 0);
    assert.deepStrictEqual([again.bytes, again.stamp], [cut.bytes, cut.stamp], 'a second update changes no byte');
});

test('an unmarked joined child and an unmarked standalone project write today\'s rows and no server row', POSIX_ONLY, () =>
{
    // The rows as <BASE> computes them: F3's for every stamped folder above, nothing for a server nobody ignores.
    const base = (work: string, rel: string) =>
    {
        const self = fs.realpathSync.native(at(work, rel));
        const anc = wsLib.stampedAncestors(self, { env: acct(work) });
        return [...new Set(wsLib.excludeGlobs(anc.flatMap((root, i) => wsLib.ancestorExcludes(root, { childIgnores: [], nearer: [self, ...anc.slice(0, i)] })), process.platform))].sort();
    };
    const read = (rel: string) => (work: string) => ({ local: json(LOCAL(work, rel)) || {}, base: base(work, rel) });
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); plantGen(work, '.'); putMcpAt(work, '.', ['rootsrv']); fs.writeFileSync(path.join(at(work, 'web'), '.gitignore'), '.claude/\n.alfred/\n'); } },
        { at: 'api', after: read('api') },
        { at: 'web', after: read('web') },
    ], { account: true });
    for (const [i, rel] of [[1, 'api'], [2, 'web']] as const)
    {
        const got = stepAt(r.steps, i);
        assert.ok(got.base.length > 0, rel);
        assert.deepStrictEqual([...(got.local.claudeMdExcludes || [])].sort(), got.base, `${rel}:\n${outAt(r.outs, i)}`);
        assert.strictEqual(got.local.disabledMcpjsonServers, undefined, rel);
    }
});

// W3 Task 6: a project the root marks by hand releases itself at its own next update.
const markApi = (work: string) => edit(work, '.', (m) => wsLib.addIgnoredChild(m, 'api'));
const joinedApi = { at: '.', after: (work: string) => { join(work, 'api'); plantGen(work, '.'); fs.writeFileSync(path.join(at(work, 'api'), '.gitignore'), '.claude/\n.alfred/\n'); } };
const apiState = (work: string) =>
{
    const store = path.join(at(work, 'api'), '.alfred', 'stack');
    const stampFile = path.join(at(work, 'api'), '.claude', 'alfred-code.stamp');
    return {
        rec: readOr(path.join(at(work, 'api'), '.alfred', 'workspace.json')),
        stamp: stampOf(work, 'api').replace(/^installed(-ms)?: .*$/gm, ''),
        local: readOr(LOCAL(work, 'api')),
        store: fs.existsSync(store) ? treeHash(store) : '',
        links: lineOf(stampOf(work, 'api'), 'links'),
        inherited: inherited(at(work, 'api'), stampLib.readLinks(stampFile)).length,
        canary: fs.existsSync(path.join(at(work, 'api'), '.claude', 'rules', 'alfred-rules.md')),
        rulesRow: wsLib.excludeGlobs([`${path.join(fs.realpathSync.native(at(work)), '.claude', 'rules')}${path.sep}`], process.platform)[0],
    };
};

test('an ignored project releases itself at its own update', POSIX_ONLY, () =>
{
    const r = scenario([joinedApi, { at: 'api', after: apiState }, update('api', { before: markApi, after: apiState }), update('api', { after: apiState })]);
    const [joined, cut, again] = [stepAt(r.steps, 1), stepAt(r.steps, 2), stepAt(r.steps, 3)];
    assert.ok(joined.links && joined.inherited > 0, `the joined child linked from above first:\n${outAt(r.outs, 1)}`);
    assert.strictEqual(JSON.parse(present(cut.rec, 'the file text')).parent, undefined, outAt(r.outs, 2));
    for (const key of ['own-picks', 'own-env', 'workspace-mcp']) assert.strictEqual(lineOf(cut.stamp, key), null, key);
    assert.strictEqual(cut.inherited, 0, 'each link is the project\'s own now');
    assert.match(outAt(r.outs, 2), /workspace: \.\. ignores this project - /);
    assert.match(outAt(r.outs, 2), /workspace: released api - /);
    assert.ok(JSON.parse(present(cut.local, 'the file text')).claudeMdExcludes.includes(cut.rulesRow), outAt(r.outs, 2));
    assert.strictEqual(cut.canary, true);
    assert.doesNotMatch(outAt(r.outs, 3), /ignores this project|released api/);
    assert.deepStrictEqual([again.rec, again.stamp, again.local, again.store], [cut.rec, cut.stamp, cut.local, cut.store], 'a second update changes no byte');
});

test('--print-plan releases nothing', POSIX_ONLY, () =>
{
    const r = scenario([joinedApi, { at: 'api', after: apiState },
        update('api', { before: markApi, args: (work: string) => ['--print-plan', '--plan-out', path.join(work, 'plan.json')], after: apiState })]);
    const [before, after] = [stepAt(r.steps, 1), stepAt(r.steps, 2)];
    assert.deepStrictEqual([after.rec, after.stamp, after.store], [before.rec, before.stamp, before.store], outAt(r.outs, 2));
});

test('a release that cannot finish freezes the workspace part', POSIX_ONLY, () =>
{
    const lock = (work: string) => path.join(at(work, 'api'), '.alfred', 'workspace.lock');
    const r = scenario([joinedApi, { at: 'api', after: apiState },
        update('api', { before: (work: string) => { markApi(work); fs.writeFileSync(lock(work), 'held\n'); }, after: (work: string) => { const s = apiState(work); fs.unlinkSync(lock(work)); return s; } }),
        update('api', { after: apiState })]);
    const [before, held, freed] = [stepAt(r.steps, 1), stepAt(r.steps, 2), stepAt(r.steps, 3)];
    assert.match(outAt(r.outs, 2), /api could not be released \(.*\) - the next update retries/);
    assert.strictEqual(JSON.parse(present(held.rec, 'the file text')).parent, '..', 'the parent is still recorded');
    assert.strictEqual(held.links, before.links, 'no link was replaced');
    assert.strictEqual(r.codes[2], 0);
    assert.strictEqual(JSON.parse(present(freed.rec, 'the file text')).parent, undefined, outAt(r.outs, 3));
});

test('the switch at 0, and a same-repository entry, release nothing', POSIX_ONLY, () =>
{
    const off = scenario([joinedApi, { at: 'api' },
        update('api', { before: (work: string) => { markApi(work); setEnv(work, 'api', 'settings.local.json', { ALFRED_CODE_WORKSPACE: '0' }); }, after: apiState })]);
    assert.strictEqual(JSON.parse(present(stepAt(off.steps, 2).rec, 'the file text')).parent, '..', outAt(off.outs, 2));
    assert.doesNotMatch(outAt(off.outs, 2), /released api|ignores this project/);
    assert.ok(!(JSON.parse(present(stepAt(off.steps, 2).local, 'the file text')).claudeMdExcludes || []).includes(stepAt(off.steps, 2).rulesRow));
    const lib = (work: string) => path.join(at(work), 'lib');
    const same = scenario([
        { at: '.', after: (work: string) => { fs.mkdirSync(lib(work), { recursive: true }); } },
        { at: 'lib', after: (work: string) => { edit(work, '.', (m) => wsLib.addIgnoredChild(wsLib.setRole(m, 'root'), 'lib')); } },
        update('lib', { after: (work: string) => ({ local: json(path.join(lib(work), '.claude', 'settings.local.json')) || {}, rec: readOr(path.join(lib(work), '.alfred', 'workspace.json')) }) }),
    ], { prepare: (work: string) => rt.execCommand('git', ['init', '-q', at(work)]) });
    assert.ok(!(stepAt(same.steps, 2).local.claudeMdExcludes || []).some((g) => /\/\*\*$/.test(g)), outAt(same.outs, 2));
    assert.doesNotMatch(outAt(same.outs, 2), /released lib|ignores this project/);
});

// The keep, child side (workspace-child-stacks, Task 5): the root's `keptFor` entry for a child is read as one more inherited
// set whatever the child's state, and a root's run adds no link to a set-aside child.
const LOCAL_ARGS = ['--scope', 'local'];   // a local install is where the store and its links exist
const Y = OWN;   // a second skill outside the closure of the root's always rules
const keepFor = (rel: string, lines: string[], { setAside = true } = {}) => (work: string) => edit(work, '.', (m) =>
{
    m.includeAsked = [rel];
    if (!setAside) m.includedChildren = [rel];
    m.keptFor = { [rel]: lines };
});
const keptState = (work: string) => ({ x: hasSkill(work, 'api', X), y: hasSkill(work, 'api', Y), record: readWorkspaceValues(at(work, 'api')) });

test('child: a line its parent kept for it is inherited, and its own ignore wins', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${X}\nskill ${Y}\n`, after: (work: string) => { join(work, 'api'); edit(work, 'api', (m) => wsLib.addIgnore(m, 'skill', Y)); } },
        { at: 'api', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${X}\n`, after: keptState },
        update('.', { before: keepFor('api', [`skill ${X}`, `skill ${Y}`]), args: ['--drop', `skill ${X}`, '--drop', `skill ${Y}`], after: (work: string) => ({ store: fs.existsSync(path.join(at(work), '.alfred', 'stack', 'skills', X)) }) }),
        update('api', { after: keptState }),
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 1), { x: true, y: false, record: stepAt(r.steps, 1).record }, outAt(r.outs, 1));
    assert.strictEqual(stepAt(r.steps, 2).store, true, outAt(r.outs, 2));
    assert.strictEqual(stepAt(r.steps, 3).x, true, outAt(r.outs, 3));
    assert.strictEqual(stepAt(r.steps, 3).y, false, 'its own ignore wins over the parent\'s keep');
    assert.deepStrictEqual(stepAt(r.steps, 3).record, stepAt(r.steps, 1).record, 'its ignores are unchanged');
});

test('child: a set-aside child included again keeps reading its kept lines', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${X}\n`, after: (work: string) => join(work, 'api') },
        { at: 'api', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${X}\n` },
        update('.', { before: keepFor('api', [`skill ${X}`]), args: ['--drop', `skill ${X}`] }),
        update('api', { before: keepFor('api', [`skill ${X}`], { setAside: false }), after: keptState }),
    ]);
    assert.strictEqual(stepAt(r.steps, 3).x, true, outAt(r.outs, 3));
});

test('child: a kept plugin line joins the child\'s inherited set', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', args: LOCAL_ARGS, after: (work: string) => { join(work, 'api'); keepFor('api', ['plugin typescript-lsp'])(work); } },
        { at: 'api', args: LOCAL_ARGS },
        planStep('good.json'),
        update('api', { args: (work: string) => ['--print-plan', '--parent-plan', path.join(work, 'good.json')] }),
    ]);
    const plan = outAt(r.outs, 3).split('\n').find((l) => l.includes('plan plugins:')) || '';
    assert.match(plan, /\btypescript-lsp\b/, outAt(r.outs, 3));
});

test('child: a kept line is read through the manifest - renamed to its new name, a retired one dropped and named', POSIX_ONLY, () =>
{
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'keep-child-source-'));
    try
    {
        cleanExport(path.join(import.meta.dirname, '..'), source);
        const file = path.join(source, 'meta', 'stack-manifest.json');
        const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
        manifest.renamed.skills = { ...manifest.renamed.skills, [`${X}-old`]: X };
        manifest.retired.skills = [...manifest.retired.skills, `${X}-gone`];
        fs.writeFileSync(file, JSON.stringify(manifest, null, 2));
        const r = scenario([
            { at: '.', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${X}\n`, after: (work: string) => { join(work, 'api'); keepFor('api', [`skill ${X}-old`, `skill ${X}-gone`])(work); } },
            { at: 'api', args: LOCAL_ARGS, source, sel: `${ROOT_SEL}skill ${X}\n` },
            update('api', { source, after: keptState }),
        ]);
        assert.match(outAt(r.outs, 1), new RegExp(`kept line skill ${X}-old read as skill ${X}$`, 'm'));
        assert.match(outAt(r.outs, 1), new RegExp(`kept line skill ${X}-gone dropped: retired$`, 'm'));
        assert.strictEqual(stepAt(r.steps, 2).x, true, outAt(r.outs, 2));
    }
    finally { fs.rmSync(source, { recursive: true, force: true }); }
});

test('refreshBelow adds no link to a set-aside child and removes its link to a dropped copy, and its excludes are written', POSIX_ONLY, () =>
{
    const links = (work: string) => ({ js: hasSkill(work, 'api', 'javascript'), x: hasSkill(work, 'api', X), y: hasSkill(work, 'api', Y) });
    const r = scenario([
        { at: '.', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${Y}\n`, after: (work: string) => { join(work, 'api'); plantGen(work, '.'); } },
        { at: 'api', args: LOCAL_ARGS, sel: `${ROOT_SEL}skill ${Y}\n`, after: links },
        update('.', {
            before: (work: string) => { keepFor('api', [])(work); edit(work, 'api', (m) => wsLib.addIgnore(m, 'skill', Y)); plantGen(work, '.', 'alfred-architecture'); },
            args: ['--add', `skill ${X}`, '--drop', `skill ${Y}`],
            after: (work: string) => ({ ...links(work), want: ruleGlobs(work, '.'), excludes: excludesOf(work, 'api') }),
        }),
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 1), { js: true, x: false, y: true }, outAt(r.outs, 1));
    const got = stepAt(r.steps, 2);
    assert.deepStrictEqual([got.js, got.x, got.y], [true, false, false], outAt(r.outs, 2));
    assert.ok(got.want.length > 0, 'the root holds a generated rule');
    for (const g of got.want) assert.ok(got.excludes.includes(g), `no exclude for ${g}`);
});
