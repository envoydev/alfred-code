// install-workspace-cascade.test.mts - the plan tree, a cascade through the levels, --rescan and an uninstall at the root and in
// a child.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as layoutLib from '../stack/hooks/layout.mts';
import * as rt from '../scripts/install/runtime.mts';
import * as wsLib from '../scripts/install/workspace.mts';
import { POSIX_ONLY, outAt, stepAt } from '../scripts/seed-sandbox.mts';
import { readWorkspaceValues } from './workspace-fixture.mts';
import { CLI, OWN, ROOT_SEL, X, acct, addKey, at, cli, edit, effectiveOf, excludesOf, hasSkill, join, json, lineOf, readOr, scenario, stampOf, tree, update } from './install-workspace-fixture.mts';

test('plan lists the tree top-down with projected add and drop', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); edit(work, 'web', (m) => wsLib.addIgnore(m, 'skill', X)); } },
        { at: 'api' },
        { at: 'web' },
        update('api'),
        update('web'),
        update('.', { args: ['--add', `skill ${X}`] }),
        cli('plan'),
    ]);
    const out = outAt(r.outs, 6);
    assert.match(out, /^workspace-plan: 3 projects$/m, out);
    const row = (rel: string) => new RegExp(`^project: ${rel.replace('.', '\\.')}\\tscope=project\\tversion=(\\S+)->\\1\\tadd=([^\\t]+)\\tdrop=(\\S+)$`, 'm').exec(out);
    assert.deepStrictEqual([row('.')?.[2], row('.')?.[3]], ['-', '-'], out);
    assert.deepStrictEqual([row('api')?.[2], row('api')?.[3]], [`skill ${X}`, '-'], out);
    assert.deepStrictEqual([row('web')?.[2], row('web')?.[3]], ['-', '-'], 'an ignored item is no projected add');
    assert.ok(out.indexOf('project: .\t') < out.indexOf('project: api\t') && out.indexOf('project: api\t') < out.indexOf('project: web\t'), out);
});

test('cascade: a failed mid-level parent skips its subtree while the sibling updates (AC6)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); } },
        { at: 'api', after: (work: string) => join(work, 'api/tool', { parent: 'api' }) },
        { at: 'api/tool' },
        { at: 'web' },
        update('api'),
        update('api/tool'),
        update('web'),
        update('.', { args: ['--add', `skill ${X}`], after: (work: string) =>
        {
            fs.writeFileSync(path.join(at(work, 'api'), '.claude', 'settings.local.json'), '{ not json');
            return tree(work, 'api/tool');
        } }),
        cli('cascade', { after: (work: string) => ({ tool: tree(work, 'api/tool'), toolX: hasSkill(work, 'api/tool', X), webX: hasSkill(work, 'web', X) }) }),
    ]);
    const out = outAt(r.outs, 8);
    assert.match(out, /^cascade: api\tfailed$/m, out);
    assert.match(out, /^cascade: api\/tool\tskipped$/m, out);
    assert.match(out, /^cascade: web\tupdated$/m, out);
    assert.match(out, /^cascade: done 1 updated, 1 failed, 1 skipped$/m, out);
    assert.strictEqual(stepAt(r.steps, 8).tool, stepAt(r.steps, 7), 'the skipped child kept every file');
    assert.deepStrictEqual([stepAt(r.steps, 8).toolX, stepAt(r.steps, 8).webX], [false, true]);
});

test('cascade: a deleted child is gone and loses its line (AC6)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); } },
        { at: 'api' },
        { at: 'web', after: (work: string) => fs.rmSync(at(work, 'web'), { recursive: true, force: true }) },
        cli('cascade', { after: (work: string) => readWorkspaceValues(at(work)) }),
    ]);
    assert.match(outAt(r.outs, 3), /^cascade: web\tgone$/m, outAt(r.outs, 3));
    assert.match(outAt(r.outs, 3), /^cascade: api\t(updated|unchanged)$/m, outAt(r.outs, 3));
    assert.deepStrictEqual(stepAt(r.steps, 3), { children: ['api'] });
});

test('cascade applies one project\'s answer and no other\'s', POSIX_ONLY, () =>
{
    const answers = (work: string) => path.join(work, 'answers.json');
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); } },
        { at: 'api' },
        { at: 'web' },
        cli('cascade', {
            before: (work: string) => fs.writeFileSync(answers(work), JSON.stringify({ web: ['--add', `skill ${X}`] })),
            args: (work: string) => ['--answers', answers(work)],
            after: (work: string) => ({ web: hasSkill(work, 'web', X), api: hasSkill(work, 'api', X) }),
        }),
    ]);
    // api had no entry, so its run got no --add and took nothing more.
    assert.deepStrictEqual(stepAt(r.steps, 3), { web: true, api: false }, outAt(r.outs, 3));
});

test('a mid-level parent with an unknown workspace key still cascades', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        // the file's text is the subject: an unknown key beside the known ones
        { at: 'api', after: (work: string) => { join(work, 'api/tool', { parent: 'api' }); addKey(work, 'api', 'frobnicate', 'x'); } },
        { at: 'api/tool' },
        update('api'),
        update('api/tool'),
        update('.', { args: ['--add', `skill ${X}`] }),
        cli('cascade', { after: (work: string) => hasSkill(work, 'api/tool', X) }),
    ]);
    assert.match(outAt(r.outs, 6), /^cascade: api\tupdated$/m, outAt(r.outs, 6));
    assert.match(outAt(r.outs, 6), /^cascade: api\/tool\tupdated$/m, outAt(r.outs, 6));
    assert.strictEqual(stepAt(r.steps, 6), true);
});

test('--rescan lists a stamped project with no parent line (AC13)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => join(work, 'api') },
        { at: 'api' },
        { at: 'web' },
        cli('plan', { args: ['--rescan'] }),
    ]);
    assert.match(outAt(r.outs, 3), /^rescan: web$/m, outAt(r.outs, 3));
    assert.doesNotMatch(outAt(r.outs, 3), /^rescan: api$/m);
    assert.match(outAt(r.outs, 3), /^workspace-plan: 2 projects$/m, 'a rescan row is an offer, not a project of the cascade');
});

// ------------------------------------------------------------------ uninstall (plan Task 14)

const KEY = 'instructionFiles';
const accountKey = (work: string): unknown => json(path.join(work, 'acct', 'settings.json'))?.pluginConfigs?.['cc-plugin-agents-md@builtin']?.options?.[KEY];
// D5's yes in each named child, and the account file listing them, as Claude Code keeps it.
function applyAccount(work: string, rels: string[], accountText?: string | null): void
{
    const roots = rels.flatMap((rel: string) => ['--root', at(work, rel)]);
    rt.execCommand(process.execPath, [CLI, 'account-instructions', ...roots, '--apply'], { env: { ...process.env, ...acct(work) }, encoding: 'utf8' });
    fs.writeFileSync(path.join(work, 'acct', '.claude.json'), accountText ?? JSON.stringify({ projects: Object.fromEntries(rels.map((rel: string) => [at(work, rel), {}])) }));
}

test('uninstall at ws: each child keeps every item, its parent line is gone, the grandchild is untouched (AC10)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); } },
        { at: 'api', sel: `${ROOT_SEL}skill ${OWN}\n`, after: (work: string) => join(work, 'api/tool', { parent: 'api' }) },
        { at: 'api/tool' },
        { at: 'web', after: (work: string) => ({ tool: tree(work, 'api/tool'), vars: readOr(path.join(at(work), '.alfred', '.variables')), apiReads: effectiveOf(work, 'api').ALFRED_CODE_DOCS_VERSIONING }) },
        { at: '.', act: 'uninstall', after: (work: string) => ({
            apiVars: readOr(path.join(at(work, 'api'), '.alfred', '.variables')),
            api: readWorkspaceValues(at(work, 'api')), web: readWorkspaceValues(at(work, 'web')),
            root: readWorkspaceValues(at(work)), own: lineOf(stampOf(work, 'api'), 'own-picks'),
            skills: [hasSkill(work, 'api', 'javascript'), hasSkill(work, 'api', OWN), hasSkill(work, 'web', 'javascript')],
            tool: tree(work, 'api/tool'), rootStamp: fs.existsSync(path.join(at(work), '.claude', 'alfred-code.stamp')),
        }) },
        update('api', { after: (work: string) => ({ excludes: excludesOf(work, 'api'), skills: [hasSkill(work, 'api', 'javascript'), hasSkill(work, 'api', OWN)] }) }),
    ]);
    const got = stepAt(r.steps, 4);
    assert.strictEqual(got.rootStamp, false, outAt(r.outs, 4));
    assert.deepStrictEqual(got.api, { children: ['tool'] }, outAt(r.outs, 4));
    assert.deepStrictEqual(got.web, {});
    assert.ok(!(got.root || {}).children, `the root still lists a child: ${JSON.stringify(got.root)}`);
    assert.strictEqual(got.own, null, 'a released child reads as standalone: every pick its own');
    assert.deepStrictEqual(got.skills, [true, true, true]);
    assert.strictEqual(got.tool, stepAt(r.steps, 3).tool, 'the grandchild kept every file');
    // D5: the root's values reach api through its own file now - its seeds included, read before the settings pass took
    // them (an empty value reads as unset, the default before and after)
    const pairs = (text: string | null | undefined) => Object.fromEntries((text || '').split('\n').filter((l) => /^ALFRED_CODE_\w+=/.test(l)).map((l): [string, string] => { const [key = '', value = ''] = l.split(/=(.*)/s); return [key, value]; }));
    const rootVars = pairs(stepAt(r.steps, 3).vars);
    assert.ok(Object.keys(rootVars).length, `the root seeded no .variables:\n${stepAt(r.steps, 3).vars}`);
    const apiVars = pairs(got.apiVars);
    // The child holds no seed of the docs mode under a valued root (D3), so leaving writes the value it read through the chain.
    assert.ok(stepAt(r.steps, 3).apiReads !== undefined, 'api read a docs versioning before the uninstall');
    assert.strictEqual(apiVars.ALFRED_CODE_DOCS_VERSIONING, stepAt(r.steps, 3).apiReads, `api keeps the docs versioning it read:\n${got.apiVars}`);
    for (const [key, value] of Object.entries(rootVars)) if (!layoutLib.MEMBER_NEVER.has(key) && !layoutLib.CHAIN_PRUNE_NEVER.has(key) && value !== '') assert.strictEqual(apiVars[key], value, `${key} in api after the root's uninstall:\n${got.apiVars}\n${outAt(r.outs, 4)}`);
    assert.match(outAt(r.outs, 4), /workspace: released api - /);
    assert.match(outAt(r.outs, 4), /workspace: released web - /);
    // the next update of a released child removes its stale excludes, and keeps every item
    assert.deepStrictEqual(stepAt(r.steps, 5).excludes, [], outAt(r.outs, 5));
    assert.deepStrictEqual(stepAt(r.steps, 5).skills, [true, true]);
});

test('uninstall in a child removes its child line from the parent and its excludes (AC9)', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); join(work, 'web'); fs.writeFileSync(path.join(at(work), 'CLAUDE.md'), '# team\n'); } },
        { at: 'api' },
        { at: 'web', after: (work: string): [unknown, number] => { applyAccount(work, ['api', 'web']); return [accountKey(work), excludesOf(work, 'api').length]; } },
        { at: 'api', act: 'uninstall', after: (work: string) => ({ root: readWorkspaceValues(at(work)), excludes: excludesOf(work, 'api'), key: accountKey(work), parent: readWorkspaceValues(at(work, 'api')) }) },
        { at: 'web', act: 'uninstall', after: (work: string) => ({ root: readWorkspaceValues(at(work)), key: accountKey(work) }) },
    ]);
    assert.deepStrictEqual(stepAt(r.steps, 2), ['claude-md-and-agents-md', stepAt(r.steps, 2)[1]]);
    assert.ok(stepAt(r.steps, 2)[1] > 0, 'the child held excludes before');
    const first = stepAt(r.steps, 3);
    assert.deepStrictEqual(first.root, { children: ['web'] }, outAt(r.outs, 3));
    assert.deepStrictEqual(first.excludes, [], outAt(r.outs, 3));
    assert.ok(!(first.parent || {}).parent, outAt(r.outs, 3));
    assert.strictEqual(first.key, 'claude-md-and-agents-md', 'another child still records the key');
    assert.match(outAt(r.outs, 3), /instructionFiles key kept - 1 other project still records it: .*\/ws\/web/, outAt(r.outs, 3));
    assert.deepStrictEqual(stepAt(r.steps, 4).root, {}, outAt(r.outs, 4));
    assert.strictEqual(stepAt(r.steps, 4).key, undefined, outAt(r.outs, 4));
    assert.match(outAt(r.outs, 4), /instructionFiles key removed - no other project records it/, outAt(r.outs, 4));
});

test('uninstall in a child with the account file unreadable keeps the account key and prints the remove command', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); fs.writeFileSync(path.join(at(work), 'CLAUDE.md'), '# team\n'); } },
        { at: 'api', after: (work: string) => applyAccount(work, ['api'], '{ not json') },
        { at: 'api', act: 'uninstall', after: (work: string) => accountKey(work) },
    ]);
    assert.strictEqual(stepAt(r.steps, 2), 'claude-md-and-agents-md', outAt(r.outs, 2));
    assert.match(outAt(r.outs, 2), /!! workspace: the account's instructionFiles key kept - .*\.claude\.json could not be read.*account-instructions --root \S+ --remove --hash [0-9a-f]{64}/, outAt(r.outs, 2));
    assert.doesNotMatch(outAt(r.outs, 2), /stamp kept/, 'the unread account file does not hold the uninstall back');
});
