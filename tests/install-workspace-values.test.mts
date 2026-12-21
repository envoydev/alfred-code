// install-workspace-values.test.mts - the values a joined child keeps or drops (W1), the hand-switched hook (M6), the
// linked and unlinked answers (F10) and a plain-folder root.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as layoutLib from '../stack/hooks/layout.mts';
import * as rt from '../scripts/install/runtime.mts';
import * as stampLib from '../scripts/install/stamp-command.mts';
import * as variablesLib from '../scripts/install/variables.mts';
import * as wsLib from '../scripts/install/workspace.mts';
import { POSIX_ONLY, outAt, present, stepAt } from '../scripts/seed-sandbox.mts';
import { LEVEL, LOCAL, OFF, ROOT_SEL, acct, at, edit, effectiveOf, envOf, join, json, lineOf, readOr, scenario, setEnv, setVar, stampOf, update, varsOf, asOldFile } from './install-workspace-fixture.mts';
import { heldFile } from './variables-fixture.mts';

// W1: every run that writes a joined child's variables file drops each value equal to the one the chain hands it, ledger rows
// included. A mode key lives in the mode file since mode v2 stage 3, so the equal key here is a plain variable.
const W1_EQ = 'ALFRED_CODE_MAXIMUM_RUN_AGENTS';
const W1_OWN = 'ALFRED_CODE_HISTORY';
const W1_PRUNED = /equal to the workspace's removed/;
// The text of the file a run left, whichever name holds it (null: none).
const heldText = (work: string, rel: string): string | null => readOr(heldFile(path.join(at(work, rel), '.alfred')));
const w1Read = (work: string) => ({
    vars: varsOf(work, 'api'), text: heldText(work, 'api'), effective: effectiveOf(work, 'api'),
    env: lineOf(stampOf(work, 'api'), 'managed-env') || '', root: varsOf(work, '.'),
});
const w1Join = (work: string) => { setVar(work, '.', { [W1_EQ]: '7' }); setVar(work, 'api', { [W1_EQ]: '7', [W1_OWN]: '9' }); join(work, 'api'); return w1Read(work); };

test('a member\'s values read from its variables.json', POSIX_ONLY, () =>
{
    const rootFile = (work: string) => path.join(at(work, '.'), '.alfred', layoutLib.VARIABLES_FILE);
    const r = scenario([{ at: '.' }, { at: 'api', after: (work: string) =>
    {
        fs.writeFileSync(rootFile(work), `${JSON.stringify({ [layoutLib.jsonNameOf(W1_EQ)]: '7' })}\n`);
        join(work, 'api');
        return wsLib.chainValues(at(work, 'api'), { env: acct(work) });
    } }]);
    assert.deepStrictEqual(stepAt(r.steps, 1), { [W1_EQ]: '7' }, 'the chain hands on the variables.json alone, never the .variables beside it');
});

test('W1: an update in a joined child drops every value equal to the workspace\'s in that run, rows included, and the re-run changes nothing', POSIX_ONLY, () =>
{
    const r = scenario([{ at: '.' }, { at: 'api', after: w1Join }, update('api', { after: w1Read }), update('api', { after: w1Read })]);
    const [before, first, again] = [stepAt(r.steps, 1), stepAt(r.steps, 2), stepAt(r.steps, 3)];
    assert.ok(Object.keys(before.vars).length > 2, `the standalone child held its seeds: ${before.text}`);
    const equal = Object.keys(first.vars).filter((k) => !layoutLib.MEMBER_NEVER.has(k) && !layoutLib.CHAIN_PRUNE_NEVER.has(k) && first.root[k] === first.vars[k]);
    assert.deepStrictEqual(equal, [], `no value equal to the root's is left: ${first.text}\n${outAt(r.outs, 2)}`);
    assert.ok(!Object.hasOwn(first.vars, W1_EQ), String(first.text));
    assert.strictEqual(first.vars[W1_OWN], '9');
    const rows = [...first.env.matchAll(/variables\.json:([A-Z0-9_]+)=/g)].map((m) => present(m[1], 'a variables.json row'));
    assert.ok([...before.env.matchAll(/variables\.json:([A-Z0-9_]+)=/g)].length > 2, `the standalone child's seeds were ledgered under variables.json, so the row check can fail: ${before.env}`);
    assert.deepStrictEqual(rows.filter((k) => !Object.hasOwn(first.vars, k)), [], `no row for a key the file no longer holds: ${first.env}`);
    // The standalone's own docs seed (git) is the stack's, not an answer: the remover takes it out and the root's value is read (D3).
    assert.ok(!Object.hasOwn(first.vars, 'ALFRED_CODE_DOCS_VERSIONING'), String(first.text));
    assert.deepStrictEqual(first.effective, { ...before.effective, ALFRED_CODE_DOCS_VERSIONING: first.root.ALFRED_CODE_DOCS_VERSIONING }, outAt(r.outs, 2));
    assert.match(outAt(r.outs, 2), new RegExp(`^==>\\s+workspace: \\d+ values equal to the workspace's removed from \\.alfred\\/variables\\.json \\(.*${W1_EQ}.*\\) - \\d+ kept as this project's own`, 'm'), outAt(r.outs, 2));
    assert.deepStrictEqual([again.text, again.env], [first.text, first.env], outAt(r.outs, 3));
    assert.ok(!W1_PRUNED.test(outAt(r.outs, 3)), outAt(r.outs, 3));
});

test('W1: nothing is pruned by --print-plan, with the switch at 0 or by an uninstall', POSIX_ONLY, () =>
{
    const tail = [
        update('api', { args: (work: string) => ['--print-plan', '--plan-out', path.join(work, 'plan.json')], after: w1Read }),
        update('api', { env: { ALFRED_CODE_WORKSPACE: '0' }, after: w1Read }),
        { at: 'api', act: 'uninstall', after: w1Read },
    ];
    tail.forEach((step, i) =>
    {
        const r = scenario([{ at: '.' }, { at: 'api', after: w1Join }, step]);
        if (i < 2) assert.strictEqual(stepAt(r.steps, 2).text, stepAt(r.steps, 1).text, `step ${i}: ${outAt(r.outs, 2)}`);
        assert.ok(!W1_PRUNED.test(outAt(r.outs, 2)), `step ${i}: ${outAt(r.outs, 2)}`);
    });
});

// 3.12: the file is the team's, so a local-scope run never writes it - each equal key is named instead, once per run.
test('W1: a local-scope run leaves a variables file git tracks as it is and names each value equal to the workspace\'s', POSIX_ONLY, () =>
{
    const git = (work: string, ...a: string[]) => rt.execCommand('git', ['-C', at(work, 'api'), '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a]);
    const status = (work: string) => String(git(work, 'status', '--porcelain', '--untracked-files=all') || '');
    const r = scenario([
        { at: '.' },
        { at: 'api', after: (work: string) => { w1Join(work); git(work, 'add', '-f', path.relative(at(work, 'api'), heldFile(path.join(at(work, 'api'), '.alfred'))).split(path.sep).join('/')); git(work, 'commit', '-q', '-m', 'own'); return { ...w1Read(work), status: status(work) }; } },
        update('api', { args: ['--scope', 'local'], after: (work: string) => ({ ...w1Read(work), status: status(work) }) }),
    ]);
    const [before, after] = [stepAt(r.steps, 1), stepAt(r.steps, 2)];
    assert.strictEqual(before.vars[W1_EQ], '7', String(before.text));
    assert.strictEqual(after.text, before.text, outAt(r.outs, 2));
    assert.ok(!/variables/.test(after.status), after.status);
    assert.ok(!W1_PRUNED.test(outAt(r.outs, 2)), outAt(r.outs, 2));
    assert.match(outAt(r.outs, 2), new RegExp(`^==>\\s+workspace: \\d+ values? equal to the workspace's stay in \\.alfred\\/variables\\.json \\(.*${W1_EQ}.*\\) - git tracks it, so this run leaves the team's file as it is`, 'm'), outAt(r.outs, 2));
    assert.ok(!new RegExp(`stay in .*${W1_OWN}`).test(outAt(r.outs, 2)), outAt(r.outs, 2));
});

test('W1 at local scope: an untracked variables file is trimmed, each key named, and the re-run changes nothing', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', args: ['--scope', 'local'] },
        { at: 'api', args: ['--scope', 'local'], after: w1Join },
        update('api', { after: w1Read }),
        update('api', { after: w1Read }),
    ]);
    const [before, first, again] = [stepAt(r.steps, 1), stepAt(r.steps, 2), stepAt(r.steps, 3)];
    assert.strictEqual(before.vars[W1_EQ], '7', String(before.text));
    assert.ok(!Object.hasOwn(first.vars, W1_EQ), `${first.text}\n${outAt(r.outs, 2)}`);
    assert.strictEqual(first.vars[W1_OWN], '9');
    assert.deepStrictEqual(first.effective, before.effective, outAt(r.outs, 2));
    assert.match(outAt(r.outs, 2), new RegExp(`workspace: \\d+ values equal to the workspace's removed from \\.alfred\\/variables\\.json \\(.*${W1_EQ}.*\\)`), outAt(r.outs, 2));
    assert.deepStrictEqual([again.text, again.env], [first.text, first.env], outAt(r.outs, 3));
    assert.ok(!W1_PRUNED.test(outAt(r.outs, 3)), outAt(r.outs, 3));
});
const offOf = (work: string, rel: string) => { const l = envOf(work, rel, 'settings.local.json'); return Object.hasOwn(l, OFF) ? l[OFF] : envOf(work, rel)[OFF]; };
const handOff = (work: string) => setEnv(work, 'api', 'settings.local.json', { [OFF]: 'docs-session,preferences-session:host' });
test('M6: an update of a joined child keeps a whole hook its off-list names by hand, a part entry too, and the re-run changes nothing', POSIX_ONLY, () =>
{
    const read = (work: string) => ({ off: offOf(work, 'api'), stamp: stampOf(work, 'api') });
    const r = scenario([{ at: '.' }, { at: 'api', after: (work: string) => { join(work, 'api'); } }, update('api', { before: handOff, after: read }), update('api', { after: read })]);
    const [first, again] = [stepAt(r.steps, 2), stepAt(r.steps, 3)];
    assert.deepStrictEqual(String(first.off).split(',').sort(), ['docs-session', 'preferences-session:host'], outAt(r.outs, 2));
    assert.match(outAt(r.outs, 2), /workspace: hook docs-session stays off here - this project's ALFRED_CODE_HOOKS_OFF names it/, outAt(r.outs, 2));
    assert.ok(!/^picked-hooks:.*\bdocs-session\b/m.test(first.stamp), first.stamp);
    assert.strictEqual(again.off, first.off, outAt(r.outs, 3));
});

test('M6: a walk answer that turns the hand-switched hook on (--add hook) takes it out of the off-list', POSIX_ONLY, () =>
{
    const r = scenario([{ at: '.' }, { at: 'api', after: (work: string) => { join(work, 'api'); } },
        update('api', { before: handOff, args: ['--add', 'hook docs-session'], after: (work: string) => offOf(work, 'api') })]);
    assert.deepStrictEqual(String(stepAt(r.steps, 2)).split(',').filter(Boolean), ['preferences-session:host'], outAt(r.outs, 2));
});

// With no install record on the hooks copy route, the merge turns a protective guard in the child's local off-list back on, so the
// workspace filter reads the guard as on too: the parent's `hook` add stands and the copy is wired.
const GUARD = 'guard-web-command';
const COPY_HOOKS = { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' };
test('M6: a protective guard in a joined child\'s off-list, with no install record, is wired back on and no stays-off-here line names it', POSIX_ONLY, () =>
{
    const stamp = (work: string) => path.join(at(work, 'api'), '.claude', 'alfred-code.stamp');
    const noRecord = (work: string) =>
    {
        fs.writeFileSync(stamp(work), readOr(stamp(work), '').split('\n').filter((line) => !line.startsWith('managed-')).join('\n'));
        fs.rmSync(path.join(at(work, 'api'), '.claude', 'hooks', `${GUARD}.js`));
        setEnv(work, 'api', 'settings.local.json', { [OFF]: `${GUARD},docs-session` });
    };
    const read = (work: string) => ({ off: offOf(work, 'api'), copy: fs.existsSync(path.join(at(work, 'api'), '.claude', 'hooks', `${GUARD}.js`)),
        wired: JSON.stringify(json(LOCAL(work, 'api'))?.hooks ?? {}).includes(`/.claude/hooks/${GUARD}.js`) });
    const r = scenario([{ at: '.', env: COPY_HOOKS, sel: `${ROOT_SEL}hook ${GUARD}\n` }, { at: 'api', env: COPY_HOOKS, after: (work: string) => { join(work, 'api'); } },
        update('api', { env: COPY_HOOKS, before: noRecord, after: read })]);
    const got = stepAt(r.steps, 2);
    assert.ok(!String(got.off).split(',').includes(GUARD), `the off-list no longer names the guard: ${got.off}\n${outAt(r.outs, 2)}`);
    assert.ok(got.copy && got.wired, `the guard's copy is wired: ${JSON.stringify(got)}\n${outAt(r.outs, 2)}`);
    assert.doesNotMatch(outAt(r.outs, 2), new RegExp(`hook ${GUARD} stays off here`), outAt(r.outs, 2));
});

// F10 (the 2026-10-28 workspace run): a child joined BEFORE its install, given the value its workspace already hands it,
// wrote an own copy - frozen against a later change at the root. It writes nothing now; a different answer is its own.
const AC = 'ALFRED_CODE_AUTO_COMPACT';
const childRun = (flagArgs: string[], before: (work: string) => unknown = () => {}) => scenario([
    { at: '.', after: (work: string) => { before(work); join(work, 'api'); } },
    { at: 'api', args: flagArgs, after: (work: string) => ({ vars: varsOf(work, 'api'), env: envOf(work, 'api'), root: varsOf(work, '.') }) },
]);
const NOT_JOINED = /ignored - this project is not a joined child/;

test('F10: a linked child given the inherited value writes nothing', POSIX_ONLY, () =>
{
    const r = childRun(['--auto-compact', 'on'], (work: string) => variablesLib.write(path.join(at(work, '.'), '.alfred', '.variables'), { [AC]: '1' }));
    const got = stepAt(r.steps, 1);
    assert.strictEqual(got.root[AC], '1', 'the root holds the value');
    assert.ok(!Object.hasOwn(got.vars, AC), `no own copy in .variables: ${JSON.stringify(got.vars)}\n${outAt(r.outs, 1)}`);
    assert.ok(!Object.hasOwn(got.env, AC), 'none in settings.json');
    assert.match(outAt(r.outs, 1), /ALFRED_CODE_AUTO_COMPACT '1' comes from the workspace - nothing written \(the --auto-compact answer equals it\)/);
    assert.doesNotMatch(outAt(r.outs, 1), NOT_JOINED);
});

test('F10: a linked child given another value writes it as its own', POSIX_ONLY, () =>
{
    const r = childRun(['--auto-compact', 'on']);
    assert.strictEqual(stepAt(r.steps, 1).vars[AC], '1', outAt(r.outs, 1));
    assert.doesNotMatch(outAt(r.outs, 1), /comes from the workspace - nothing written/);
    assert.doesNotMatch(outAt(r.outs, 1), NOT_JOINED);
});

test('F10: --auto-compact off writes nothing where no member sets the key (mode commands v2: off takes the key out)', POSIX_ONLY, () =>
{
    const r = childRun(['--auto-compact', 'off']);
    const got = stepAt(r.steps, 1);
    assert.ok(!Object.hasOwn(got.root, AC), 'the root holds no value - nothing seeds it');
    assert.ok(!Object.hasOwn(got.vars, AC), `${JSON.stringify(got.vars)}\n${outAt(r.outs, 1)}`);
    assert.match(outAt(r.outs, 1), /ALFRED_CODE_AUTO_COMPACT absent, unchanged \(--auto-compact off\)/);
});

test('F10: an unlinked child with a parent line writes its answer', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.' },
        { at: 'api', args: ['--auto-compact', 'on'], before: (work: string) => edit(work, 'api', (m) => wsLib.setParent(m, '..')), after: (work: string) => ({ vars: varsOf(work, 'api') }) },
    ]);
    assert.strictEqual(stepAt(r.steps, 1).vars[AC], '1', outAt(r.outs, 1));
    assert.doesNotMatch(outAt(r.outs, 1), /comes from the workspace - nothing written/);
});

test('F10: a linked child given --memory default writes nothing', POSIX_ONLY, () =>
{
    const r = childRun(['--memory', 'default']);
    const got = stepAt(r.steps, 1);
    assert.ok(!Object.hasOwn(got.vars, 'ALFRED_CODE_MEMORY'), `${JSON.stringify(got.vars)}\n${outAt(r.outs, 1)}`);
    assert.match(outAt(r.outs, 1), /ALFRED_CODE_MEMORY 'default' comes from the workspace - nothing written \(the --memory answer equals it\)/);
    assert.doesNotMatch(outAt(r.outs, 1), NOT_JOINED);
});

// D4 step 5 for Claude Code's own settings: a child whose AUTO_COMPACT and MEMORY come from the root writes the rows a
// project holding them itself would - else its hooks run compact / custom memory while Claude Code does neither.
test('a child reading AUTO_COMPACT=1 and MEMORY=custom from its root gets the autoCompactWindow rows and autoMemoryEnabled false', POSIX_ONLY, () =>
{
    // Mode v2 stage 2: the stack's rows sit in settings.local.json at project scope too.
    const settingsOf = (work: string, rel: string) => json(path.join(at(work, rel), '.claude', 'settings.local.json')) || {};
    const r = scenario([
        { at: '.', after: (work: string) => { setVar(work, '.', { ALFRED_CODE_AUTO_COMPACT: '1', ALFRED_CODE_MEMORY: 'custom' }); join(work, 'api'); } },
        { at: 'api', after: (work: string) => ({ api: settingsOf(work, 'api'), from: layoutLib.variablesOf(at(work, 'api'), { env: acct(work) }).from }) },
        update('api', { after: (work: string) => ({ api: settingsOf(work, 'api') }) }),
    ]);
    const got = stepAt(r.steps, 1);
    // mode commands v2: the root's 1 is copied into the child's own mode file once, which writes its windows (modes.mts refresh)
    assert.deepStrictEqual([got.from.ALFRED_CODE_AUTO_COMPACT, got.from.ALFRED_CODE_MEMORY], ['settings.local.json', '..'], 'the mode in its own file, memory from the root');
    const rows = Object.values(got.api.modelSettings || {}).filter((e) => e && e.autoCompactWindow !== undefined);
    assert.ok(rows.length > 0, `no autoCompactWindow row in the child: ${JSON.stringify(got.api.modelSettings)}\n${outAt(r.outs, 1)}`);
    assert.strictEqual(got.api.autoMemoryEnabled, false, outAt(r.outs, 1));
    assert.deepStrictEqual(stepAt(r.steps, 2).api.modelSettings, got.api.modelSettings, 'an update keeps them');
    assert.strictEqual(stepAt(r.steps, 2).api.autoMemoryEnabled, false);
});

// AC19: on by default, and a launch 0 still freezes - the child reads a chain of one and an install there removes nothing.
test('AC19: a launch 0 in ws/api reads a chain of one and an install there removes nothing', POSIX_ONLY, () =>
{
    // Each project's workspace file text and its variables (null where it holds no variables file).
    const files = (work: string) => ['.', 'api'].flatMap((rel: string) => [readOr(path.join(at(work, rel), '.alfred', 'workspace')), fs.existsSync(heldFile(path.join(at(work, rel), '.alfred'))) ? varsOf(work, rel) : null]);
    const r = scenario([
        { at: '.', env: { ALFRED_CODE_WORKSPACE: '' }, after: (work: string) => { setVar(work, '.', { [LEVEL]: '90' }); join(work, 'api'); } },
        { at: 'api', env: { ALFRED_CODE_WORKSPACE: '' }, after: (work: string) => ({ files: files(work), from: layoutLib.variablesOf(at(work, 'api'), { env: { CLAUDE_CONFIG_DIR: acct(work).CLAUDE_CONFIG_DIR } }).from[LEVEL] }) },
        { at: 'api', env: { ALFRED_CODE_WORKSPACE: '0' }, after: (work: string) => ({ files: files(work), from: layoutLib.variablesOf(at(work, 'api'), { env: { CLAUDE_CONFIG_DIR: acct(work).CLAUDE_CONFIG_DIR, ALFRED_CODE_WORKSPACE: '0' } }).from[LEVEL] }) },
    ]);
    assert.strictEqual(stepAt(r.steps, 1).from, '..', `unset is on: the child reads the root's value through the chain: ${outAt(r.outs, 1)}`);
    assert.notStrictEqual(stepAt(r.steps, 2).from, '..', 'a launch 0 reads a chain of one');
    // These cases are about a child under a VALUED root: the root is a repository, so it seeds `git`, which the child inherits (no line). A plain-folder root seeds none (only a chosen value chains).
    // At 0 the chain is empty, so the child seeds its docs versioning as a standalone would (D3: no chain value, as before); nothing else moves.
    const seeded = [...stepAt(r.steps, 1).files];
    seeded[3] = { ALFRED_CODE_DOCS_VERSIONING: 'git' };
    assert.strictEqual(stepAt(r.steps, 1).files[3], null, 'a child under a valued root seeds no versioning line');
    assert.deepStrictEqual(stepAt(r.steps, 2).files, seeded, `the workspace files are unchanged, nothing is removed, the docs versioning seeded: ${outAt(r.outs, 2)}`);
});

// A project outside any git repository seeds no docs versioning (only a chosen value chains): a plain-folder root hands its
// git children nothing, so their `.claude` stays visible and no `.cursor` is made.
const DV = 'ALFRED_CODE_DOCS_VERSIONING';
const kidAgentFolders = (work: string) =>
{
    const dir = at(work, 'api');
    const skill = (() => { try { return fs.lstatSync(path.join(dir, '.claude', 'skills', 'javascript')); } catch { return null; } })();
    return { gitignore: readOr(path.join(dir, '.claude', '.gitignore')), cursor: fs.existsSync(path.join(dir, '.cursor')), copy: skill !== null && skill.isDirectory() && !skill.isSymbolicLink(), vars: varsOf(work, 'api')[DV] };
};
const seedRow = (work: string) => lineOf(stampOf(work, '.'), 'managed-env') || '';
// What an older release left in a plain-folder root: the seed in `.variables` (this tree's install writes variables.json, so the file
// is turned into the dotenv one an older install held) and its ledger row at the seed's hash.
const plantRootSeed = (work: string) =>
{
    const vars = asOldFile(work, '.');
    fs.writeFileSync(vars, `${readOr(vars, '')}${DV}=local\n`);
    const stamp = path.join(at(work), '.claude', 'alfred-code.stamp');
    fs.writeFileSync(stamp, fs.readFileSync(stamp, 'utf8').replace(/^managed-env: ?(.*)$/m, (_, rest) => `managed-env: ${rest ? `${rest},` : ''}.variables:${DV}=${stampLib.valueHash('local')}`));
};

test('plain-folder root: it seeds no docs versioning, and its git child keeps .claude visible and makes no .cursor', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); return { vars: varsOf(work, '.')[DV], row: seedRow(work) }; } },
        { at: 'api', after: kidAgentFolders },
        update('api', { after: kidAgentFolders }),
    ], { rootRepo: false });
    assert.strictEqual(stepAt(r.steps, 0).vars, undefined, outAt(r.outs, 0));
    assert.ok(!stepAt(r.steps, 0).row.includes(`.variables:${DV}`), stepAt(r.steps, 0).row);
    for (const i of [1, 2]) assert.deepStrictEqual(stepAt(r.steps, i), { gitignore: null, cursor: false, copy: true, vars: stepAt(r.steps, i).vars }, outAt(r.outs, i));
});

test('plain-folder root: an older root\'s stack seed leaves on update, and the child is still not hidden', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { plantRootSeed(work); return { vars: varsOf(work, '.')[DV], row: seedRow(work) }; } },
        update('.', { after: (work: string) => { join(work, 'api'); return { vars: varsOf(work, '.')[DV], row: seedRow(work) }; } }),
        { at: 'api' },
        update('api', { after: kidAgentFolders }),
    ], { rootRepo: false });
    assert.strictEqual(stepAt(r.steps, 0).vars, 'local', 'setup: the older root\'s seed is there');
    assert.ok(stepAt(r.steps, 0).row.includes(`.variables:${DV}=`), stepAt(r.steps, 0).row);
    assert.strictEqual(stepAt(r.steps, 1).vars, undefined, outAt(r.outs, 1));
    assert.ok(!stepAt(r.steps, 1).row.includes(`.variables:${DV}`), stepAt(r.steps, 1).row);
    // The update converts the planted .variables first, so the seed leaves variables.json - and its ledger row moved with it.
    assert.match(outAt(r.outs, 1), /removed from \.alfred\/variables\.json - the stack's seed; a folder outside any git repository seeds none/);
    assert.ok(!stepAt(r.steps, 1).row.includes(`variables.json:${DV}`), stepAt(r.steps, 1).row);
    assert.deepStrictEqual({ ...stepAt(r.steps, 3), vars: null }, { gitignore: null, cursor: false, copy: true, vars: null }, outAt(r.outs, 3));
});

test('plain-folder root: a child run before its older root updates takes no stale seed, keeps its own seed and files, and is told to update the root', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { plantRootSeed(work); join(work, 'api'); } },
        { at: 'api', after: kidAgentFolders },
        update('api', { after: kidAgentFolders }),
        update('.', { after: (work: string) => varsOf(work, '.')[DV] }),
        update('api', { after: kidAgentFolders }),
    ], { rootRepo: false });
    for (const i of [1, 2]) assert.deepStrictEqual(stepAt(r.steps, i), { gitignore: null, cursor: false, copy: true, vars: 'git' }, `the child keeps its own seed and its files: ${outAt(r.outs, i)}`);
    assert.match(outAt(r.outs, 1), /workspace: .* update \.\. first/, outAt(r.outs, 1));
    assert.strictEqual(r.steps[3], undefined, `the root's own run removes the seed: ${outAt(r.outs, 3)}`);
    assert.deepStrictEqual(stepAt(r.steps, 4), { gitignore: null, cursor: false, copy: true, vars: stepAt(r.steps, 4).vars }, outAt(r.outs, 4));
    assert.doesNotMatch(outAt(r.outs, 4), /update \.\. first/, outAt(r.outs, 4));
});

test('plain-folder root: a value the user typed local still hands it on, and the child hides .claude and .cursor', POSIX_ONLY, () =>
{
    const r = scenario([
        { at: '.', after: (work: string) => { join(work, 'api'); setVar(work, '.', { [DV]: 'local' }); } },
        update('.', { after: (work: string) => varsOf(work, '.')[DV] }),
        { at: 'api', after: (work: string) => ({ ...kidAgentFolders(work), cursorFile: readOr(path.join(at(work, 'api'), '.cursor', '.gitignore')) }) },
    ], { rootRepo: false });
    assert.strictEqual(stepAt(r.steps, 1), 'local', 'the typed value stays at the root');
    assert.match(present(stepAt(r.steps, 2).gitignore, 'the .claude/.gitignore'), /versioning local - nothing under \.claude is committed/, outAt(r.outs, 2));
    assert.match(present(stepAt(r.steps, 2).cursorFile, 'the .cursor file'), /versioning local - nothing under \.cursor is committed/);
    assert.strictEqual(stepAt(r.steps, 2).vars, undefined, 'the child holds no line of its own');
});
