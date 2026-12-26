// What `/alfred-code:update` (update --installed-only, NO --selection) does to a project's settings files, end to end:
// a hook the user switched off by hand while its copy stayed on disk (F1), and the `{}` an update from an older
// release left in .claude/settings.json (F2). Every case reads the files the run left.
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as rt from '../scripts/install/runtime.mts';
import { seedRun, POSIX_ONLY, updateInstalled, plantSharedInstall } from '../scripts/seed-sandbox.mts';
import { OFF_KEY, BY_KEY, SELECTION, PLUGINS, COPY_ROUTE, TYPED, STACK_OFF, PART, readJson, localFile, sharedFile, hookFile, wiresHook, writeKey, keyAt, hasKey, selectionWiring, bareInstall } from '../scripts/hooks-off-sandbox.mts';
import { KEPT_NO_STAMP_LINE, guardBackLine, sharedOffLine } from '../scripts/install/hooks-off-constants.mts';
import { dropStaleRetired } from '../scripts/install/plugins-command.mts';
import type { SettingsFile } from '../scripts/hooks-off-sandbox.mts';

const require = createRequire(import.meta.url);

interface HookState { off: string[]; local: string; hooks: string[] }
interface HookRun extends HookState { wholeCopy: boolean; partCopy: boolean; wholeWired: boolean; partWired: boolean }
// install/settings.mts has inferred types that do not hold here (a default of `[]` reads as `never[]`): the members this file uses.
interface SettingsApi
{
    dropEmptySharedSettings(input: { file: string; tracked: () => boolean; log?: (message: string) => void; note?: (message: string) => void }): boolean;
    applyMcpDeny(input: { file: string; lift: string[]; log?: (message: string) => void; note?: (message: string) => void }): { added: string[]; lifted: string[] } | null;
    beginRun(): void;
}
type EnvMap = Record<string, string>;
interface SharedRun { out: string; shared: SettingsFile | null; exists: boolean; local: SettingsFile | null }

const WHOLE_HOOK = 'guard-read-whole-file';
const PART_ENTRY = 'guard-ungated-commit:push';

const offList = (repo: string): string[] => String((((readJson(localFile(repo)) || {}).env) || {})[OFF_KEY] || '').split(',').filter(Boolean);

// What the user does by hand: names a hook in the off-list of settings.local.json.
function switchOff(repo: string, ...entries: string[]): void
{
    const data = readJson(localFile(repo)) || {};
    const held = String((data.env || {})[OFF_KEY] || '').split(',').filter(Boolean);
    data.env = { ...(data.env || {}), [OFF_KEY]: [...held, ...entries].join(',') };
    fs.writeFileSync(localFile(repo), `${JSON.stringify(data, null, 2)}\n`);
}

// A copied hook the off-list names whole is read as off, and on every copy route the update drops it as `--drop 'hook <name>'`
// does: its copy goes, its wiring goes, and the off-list keeps the whole name the stored list holds (W5: the full copy route used to
// write the key empty). A part entry leaves its hook picked. Leaving the copy route
// prunes every copy, so only the off-list is asserted there.
const FULL_COPY_ROUTE = { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false', ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' };
const hooksFolder = (repo: string): string[] => fs.readdirSync(path.join(repo, '.claude', 'hooks')).sort();
const stateOf = (repo: string): HookState => ({ off: offList(repo).sort(), local: fs.readFileSync(localFile(repo), 'utf8'), hooks: hooksFolder(repo) });

const ROUTE_CASES: [string, EnvMap, EnvMap, boolean, boolean][] = [
    ['hooks-only copy route (the core stays)', COPY_ROUTE, COPY_ROUTE, true, true],
    ['full copy route', FULL_COPY_ROUTE, FULL_COPY_ROUTE, true, true],
    ['leaving the copy route', COPY_ROUTE, {}, false, true],
];
for (const [label, installEnv, updateEnv, copyRoute, listsWhole] of ROUTE_CASES)
{
    test(`update with no selection, ${label}: a copied hook the off-list names whole is dropped (copy and wiring go), the off-list as the route writes it - a part entry kept`, POSIX_ONLY, () =>
    {
        const { result } = seedRun<{ first: HookRun; again: HookState }>(['install'], SELECTION, { plugins: PLUGINS, env: installEnv, inspect: (repo) =>
        {
            assert.ok(fs.existsSync(hookFile(repo, WHOLE_HOOK)) && fs.existsSync(hookFile(repo, 'guard-ungated-commit')), 'the copy route copies every hook');
            switchOff(repo, WHOLE_HOOK, PART_ENTRY);
            updateInstalled(repo, { env: updateEnv });
            const first = { ...stateOf(repo), wholeCopy: fs.existsSync(hookFile(repo, WHOLE_HOOK)), partCopy: fs.existsSync(hookFile(repo, 'guard-ungated-commit')),
                wholeWired: wiresHook(repo, WHOLE_HOOK), partWired: wiresHook(repo, 'guard-ungated-commit') };
            updateInstalled(repo, { env: updateEnv });
            return { first, again: stateOf(repo) };
        } });
        const { first, again } = result;
        assert.ok(first.off.includes(PART_ENTRY), `the part entry stays in the off-list: ${first.off}`);
        assert.strictEqual(first.off.includes(WHOLE_HOOK), listsWhole, `the off-list keeps the whole hook the user typed: ${first.off}`);
        assert.strictEqual(first.wholeCopy, false, 'the copy of the hook the list names is gone');
        assert.strictEqual(first.wholeWired, false, 'and so is its wiring');
        if (copyRoute)
        {
            assert.strictEqual(first.partCopy, true, 'a part entry leaves its hook picked: its copy stays');
            assert.strictEqual(first.partWired, true, 'and wired');
        }
        assert.deepStrictEqual(again, { off: first.off, local: first.local, hooks: first.hooks }, 'a second update changes nothing');
    });
}

// W5: the user's hand-typed `ALFRED_CODE_HOOKS_OFF=docs-session` on the full copy route. The update drops the copy and the wiring
// (the hook is off) and keeps the stored name - it used to write the key empty.
test('update with no selection, full copy route: a hand-typed ALFRED_CODE_HOOKS_OFF=docs-session is kept, the hook stays dropped, a second update changes nothing', POSIX_ONLY, () =>
{
    const { result } = seedRun<{ typed: string[]; wired: boolean; copy: boolean; again: string[] }>(['install'], SELECTION, { plugins: PLUGINS, env: FULL_COPY_ROUTE, inspect: (repo) =>
    {
        const data = readJson(localFile(repo)) || {};
        data.env = { ...(data.env || {}), [OFF_KEY]: 'docs-session' };
        fs.writeFileSync(localFile(repo), `${JSON.stringify(data, null, 2)}\n`);
        updateInstalled(repo, { env: FULL_COPY_ROUTE });
        const typed = offList(repo);
        const wired = wiresHook(repo, 'docs-session');
        const copy = fs.existsSync(hookFile(repo, 'docs-session'));
        updateInstalled(repo, { env: FULL_COPY_ROUTE });
        return { typed, wired, copy, again: offList(repo) };
    } });
    assert.deepStrictEqual(result.typed, ['docs-session'], 'the stored name is kept');
    assert.strictEqual(result.wired, false, 'the hook has no wiring');
    assert.strictEqual(result.copy, false, 'and no copy');
    assert.deepStrictEqual(result.again, ['docs-session'], 'a second update keeps it');
});

test('a fresh install on the hooks copy route with the core on keeps a hand-typed ALFRED_CODE_HOOKS_OFF name', POSIX_ONLY, () =>
{
    const { result } = seedRun<string | undefined>(['install'], SELECTION, { plugins: PLUGINS, env: COPY_ROUTE,
        prepare: (repo) => writeKey(localFile(repo), TYPED), inspect: (repo) => keyAt(localFile(repo)) });
    assert.ok(String(result).split(',').includes(TYPED), `the typed name is still there: '${result}'`);
});

interface Seen { list: string | undefined; record: string | undefined; wired: boolean; text: string }
const selFile = (repo: string): string => path.join(repo, '..', 'sel.txt');
const seen = (repo: string): Seen => ({ list: keyAt(localFile(repo)), record: keyAt(localFile(repo), BY_KEY), wired: fs.existsSync(hookFile(repo, STACK_OFF)), text: fs.readFileSync(localFile(repo), 'utf8') });
// The copy route names a strict subset of a dispatcher's guards after the quoted path in its row's command; a guard folded into
// the dispatcher is on while that row names it (a row that names none runs them all, and is no subset).
const dispatcherRows = (repo: string): string[][] => [...JSON.stringify((readJson(localFile(repo)) || {}).hooks || {}).matchAll(/(?:shell|file)-guards\.js\\"([^"]*)"/g)]
    .map((row) => (row[1] ?? '').trim().split(/\s+/).filter(Boolean));
const dispatcherNames = (repo: string, guard: string): boolean => dispatcherRows(repo).some((row) => row.includes(guard));
// A row that lists guards and leaves this one out: false when no row exists, so 'not named' cannot pass on an absent row.
const dispatcherLeavesOut = (repo: string, guard: string): boolean => dispatcherRows(repo).some((row) => row.length > 0 && !row.includes(guard));
const csv = (value: string | undefined): string[] => String(value ?? '').split(',').filter(Boolean).sort();

test('a no-selection first install keeps a typed name', POSIX_ONLY, () =>
{
    const run = bareInstall((repo) => writeKey(localFile(repo), TYPED), COPY_ROUTE);
    assert.ok(csv(run.local).includes(TYPED), `the typed name is kept: '${run.local}'`);
    assert.ok(run.out.includes(KEPT_NO_STAMP_LINE), run.out);
});

test('a selection that wires a hook the stack named off turns it back on and keeps the typed name', POSIX_ONLY, () =>
{
    const { steps } = seedRun<null, Seen & { dispatched: boolean; leftOut: boolean }>(['install', 'install'], selectionWiring(SELECTION, [STACK_OFF, TYPED]), { plugins: PLUGINS, env: COPY_ROUTE,
        prepare: (repo) => writeKey(localFile(repo), TYPED),
        each: (repo, step) =>
        {
            const now = { ...seen(repo), dispatched: dispatcherNames(repo, STACK_OFF), leftOut: dispatcherLeavesOut(repo, STACK_OFF) };
            if (step === 0) fs.writeFileSync(selFile(repo), selectionWiring(SELECTION, [TYPED]));
            return now;
        } });
    assert.deepStrictEqual(csv(steps[0]?.list), [STACK_OFF, TYPED].sort());
    assert.strictEqual(steps[0]?.record, STACK_OFF);
    assert.strictEqual(steps[0]?.wired, false, 'the hook the stack named off is not wired');
    assert.strictEqual(steps[1]?.list, TYPED);
    assert.strictEqual(steps[1]?.record, '');
    assert.strictEqual(steps[1]?.wired, true, 'the hook the stack named off is wired again');
    assert.strictEqual(steps[0]?.dispatched, false, 'the dispatcher row does not name the hook the stack named off');
    assert.strictEqual(steps[0]?.leftOut, true, 'a dispatcher row exists and leaves the hook the stack named off out');
    assert.strictEqual(steps[1]?.dispatched, true, 'the dispatcher row names it again, as the folded guard it is');
});

test('three runs in a row change nothing', POSIX_ONLY, () =>
{
    const { steps } = seedRun<null, Seen>(['install', 'install', 'install'], selectionWiring(SELECTION, [STACK_OFF, TYPED]), { plugins: PLUGINS, env: COPY_ROUTE,
        prepare: (repo) => writeKey(localFile(repo), TYPED), each: seen });
    assert.strictEqual(steps[1]?.text, steps[0]?.text, 'the second run changes nothing');
    assert.strictEqual(steps[2]?.text, steps[0]?.text, 'the third run changes nothing');
    assert.ok(csv(steps[2]?.list).includes(TYPED));
    assert.strictEqual(steps[2]?.record, STACK_OFF, 'the record is still there after the third run');
});

test('a hook whose copy W5 dropped stays off after its name leaves settings.json, until --add \'hook <name>\' wires it and drops it from the list and the record', POSIX_ONLY, () =>
{
    const { result } = seedRun<Seen[]>(['install'], SELECTION, { plugins: PLUGINS, env: COPY_ROUTE, inspect: (repo) =>
    {
        const runs: Seen[] = [];
        const update = (args: string[] = []): void => { updateInstalled(repo, { env: COPY_ROUTE, args }); runs.push(seen(repo)); };
        writeKey(sharedFile(repo), STACK_OFF);
        update();
        update();
        const shared = readJson(sharedFile(repo)) || {};
        delete (shared.env || {})[OFF_KEY];
        fs.writeFileSync(sharedFile(repo), `${JSON.stringify(shared, null, 2)}\n`);
        update();
        update(['--add', `hook ${STACK_OFF}`]);
        return runs;
    } });
    assert.strictEqual(result[1]?.wired, false, 'the copy is dropped');
    assert.strictEqual(result[1]?.list, STACK_OFF);
    assert.strictEqual(result[1]?.record, STACK_OFF);
    assert.strictEqual(result[2]?.list, STACK_OFF, 'it stays off after the name leaves settings.json');
    assert.strictEqual(result[2]?.record, STACK_OFF);
    assert.strictEqual(result[3]?.wired, true, 'the --add wires it');
    assert.strictEqual(result[3]?.list, '');
    assert.strictEqual(result[3]?.record, undefined);
});

test('a selection with hook lines un-types only the hooks it wires', POSIX_ONLY, () =>
{
    const { result } = seedRun<Seen>(['install'], selectionWiring(SELECTION, [STACK_OFF]), { plugins: PLUGINS, env: COPY_ROUTE,
        prepare: (repo) => writeKey(localFile(repo), [TYPED, STACK_OFF, PART].join(',')), inspect: seen });
    assert.deepStrictEqual(csv(result.list), [STACK_OFF, PART].sort());
    assert.ok(!csv(result.record).includes(STACK_OFF) && !csv(result.record).includes(PART), `the record holds neither: '${result.record}'`);
});

test('a fresh install with nothing typed writes the empty value and no record', POSIX_ONLY, () =>
{
    const { result } = seedRun<{ value: string | undefined; record: boolean }>(['install'], SELECTION, { plugins: PLUGINS, env: COPY_ROUTE,
        inspect: (repo) => ({ value: keyAt(localFile(repo)), record: hasKey(localFile(repo), BY_KEY) }) });
    assert.strictEqual(result.value, '');
    assert.strictEqual(result.record, false);
});

test('the plugin route seeds and answers as before', POSIX_ONLY, () =>
{
    const kept = seedRun<Seen>(['install'], SELECTION, { plugins: PLUGINS, env: {}, prepare: (repo) => writeKey(localFile(repo), TYPED), inspect: seen }).result;
    assert.strictEqual(kept.list, TYPED);
    assert.strictEqual(kept.record, undefined);
    const answered = seedRun<Seen>(['install'], selectionWiring(SELECTION, [STACK_OFF]), { plugins: PLUGINS, env: {}, inspect: seen }).result;
    assert.strictEqual(answered.list, STACK_OFF);
    assert.strictEqual(answered.record, undefined);
});

const GUARD = 'guard-secret-value';
const stampOf = (repo: string): string => path.join(repo, '.claude', 'alfred-code.stamp');
// The install record of an older stamp: its managed-* lines, which `readLedger` reads, are gone.
const stripLedger = (repo: string): void => fs.writeFileSync(stampOf(repo), fs.readFileSync(stampOf(repo), 'utf8').split('\n').filter((line) => !line.startsWith('managed-')).join('\n'));
const effective = (repo: string): string[] => csv(hasKey(localFile(repo), OFF_KEY) ? keyAt(localFile(repo)) : keyAt(sharedFile(repo)));

test('a protective guard typed in settings.json with no stamp stays as typed on the second run, and the second run changes nothing', POSIX_ONLY, () =>
{
    const { steps } = seedRun<null, { text: string; shared: string; list: string[] }>(['install', 'install'], SELECTION, { plugins: PLUGINS, env: COPY_ROUTE,
        prepare: (repo) => writeKey(sharedFile(repo), `${GUARD},${TYPED}`),
        each: (repo) => ({ text: fs.readFileSync(localFile(repo), 'utf8'), shared: fs.readFileSync(sharedFile(repo), 'utf8'), list: effective(repo) }) });
    for (const step of steps) assert.deepStrictEqual(step?.list, [GUARD, TYPED].sort(), 'the value applies as typed');
    assert.strictEqual(steps[1]?.text, steps[0]?.text, 'the second run changes nothing');
    assert.strictEqual(steps[1]?.shared, steps[0]?.shared);
});

test('a settings.json value over a stamp with no install record applies as typed on both updates', POSIX_ONLY, () =>
{
    const { result } = seedRun<string[][]>(['install'], SELECTION, { plugins: PLUGINS, env: COPY_ROUTE, prepare: (repo) => writeKey(sharedFile(repo), `${GUARD},${TYPED}`), inspect: (repo) =>
    {
        stripLedger(repo);
        const lists: string[][] = [];
        for (let run = 0; run < 2; run++) { updateInstalled(repo, { env: COPY_ROUTE }); lists.push(effective(repo)); }
        return lists;
    } });
    assert.deepStrictEqual(result, [[GUARD, TYPED].sort(), [GUARD, TYPED].sort()]);
});

test('with no install record, a local empty value over a settings.json name keeps the name off, with the same list, through two updates', POSIX_ONLY, () =>
{
    const { result } = seedRun<string[][]>(['install'], SELECTION, { plugins: PLUGINS, env: COPY_ROUTE, inspect: (repo) =>
    {
        fs.rmSync(stampOf(repo));
        // Removing the hooks engine copy as well as the stamp is what makes this run read as having no install record: with the copy kept, the run takes the no-stamp row instead.
        fs.rmSync(hookFile(repo, 'docs'), { force: true });
        writeKey(localFile(repo), '');
        writeKey(sharedFile(repo), TYPED);
        const lists: string[][] = [];
        for (let update = 0; update < 2; update++) { updateInstalled(repo, { env: COPY_ROUTE }); lists.push(effective(repo)); }
        return lists;
    } });
    assert.deepStrictEqual(result, [[TYPED], [TYPED]], 'the hook name is off in the effective list after both updates, the same list both times');
});

test('with no install record an update wires a protective guard back on and keeps the other typed names, and says so', POSIX_ONLY, () =>
{
    const { result } = seedRun<{ out: string; seen: Seen; guardCopy: boolean; guardWired: boolean; typedWired: boolean }>(['install'], SELECTION, { plugins: PLUGINS, env: COPY_ROUTE, inspect: (repo) =>
    {
        writeKey(localFile(repo), `guard-web-command,${TYPED}`);
        stripLedger(repo);
        const out = updateInstalled(repo, { env: COPY_ROUTE });
        return { out, seen: seen(repo), guardCopy: fs.existsSync(hookFile(repo, 'guard-web-command')), guardWired: wiresHook(repo, 'guard-web-command'), typedWired: fs.existsSync(hookFile(repo, TYPED)) };
    } });
    assert.ok(result.guardCopy && result.guardWired, 'the guard copy stays and is wired');
    assert.ok(!csv(result.seen.list).includes('guard-web-command'), `the list does not name the guard: '${result.seen.list}'`);
    assert.ok(csv(result.seen.list).includes(TYPED), `the list keeps the other typed name: '${result.seen.list}'`);
    assert.strictEqual(result.typedWired, false, 'the other typed hook stays off');
    assert.ok(result.out.includes(guardBackLine('guard-web-command')), result.out);
});

test('an update --add \'hook <name>\' turns on a hook typed off in settings.local.json, and the next update keeps it on', POSIX_ONLY, () =>
{
    const { result } = seedRun<Seen[]>(['install'], SELECTION, { plugins: PLUGINS, env: COPY_ROUTE, prepare: (repo) => writeKey(localFile(repo), TYPED), inspect: (repo) =>
    {
        const runs: Seen[] = [];
        const typedCopy = (): boolean => fs.existsSync(hookFile(repo, TYPED));
        const update = (args: string[] = []): void => { updateInstalled(repo, { env: COPY_ROUTE, args }); runs.push({ ...seen(repo), wired: typedCopy() }); };
        update();
        update(['--add', `hook ${TYPED}`]);
        update();
        return runs;
    } });
    assert.strictEqual(result[0]?.wired, false, 'the first update drops the hook the list names');
    assert.strictEqual(result[1]?.wired, true, 'the --add turns it on');
    assert.ok(!csv(result[1]?.list).includes(TYPED), `the list no longer names it: '${result[1]?.list}'`);
    assert.ok(!csv(result[1]?.record).includes(TYPED));
    assert.strictEqual(result[2]?.wired, true, 'the next update keeps it on');
    assert.ok(!csv(result[2]?.list).includes(TYPED));
});

test('a local empty value the user typed over a settings.json list stays as their shadow on every update', POSIX_ONLY, () =>
{
    const { result } = seedRun<{ lists: (string | undefined)[]; texts: string[]; copies: boolean[] }>(['install'], SELECTION, { plugins: PLUGINS, env: COPY_ROUTE, prepare: (repo) => writeKey(sharedFile(repo), TYPED), inspect: (repo) =>
    {
        writeKey(localFile(repo), '');
        const run = { lists: [] as (string | undefined)[], texts: [] as string[], copies: [] as boolean[] };
        for (let update = 0; update < 2; update++)
        {
            updateInstalled(repo, { env: COPY_ROUTE });
            run.lists.push(keyAt(localFile(repo)));
            run.texts.push(fs.readFileSync(localFile(repo), 'utf8'));
            run.copies.push(fs.existsSync(hookFile(repo, TYPED)));
        }
        return run;
    } });
    assert.deepStrictEqual(result.lists, ['', ''], 'the local empty value shadows settings.json on both updates');
    assert.deepStrictEqual(result.copies, [true, true], 'the hook runs on both');
    assert.strictEqual(result.texts[1], result.texts[0], 'the second update changes nothing');
});

test('an update --add \'hook <name>\' on a name typed in settings.json says it stays off and where it lives', POSIX_ONLY, () =>
{
    const { result } = seedRun<string>(['install'], SELECTION, { plugins: PLUGINS, env: COPY_ROUTE, prepare: (repo) => writeKey(sharedFile(repo), TYPED), inspect: (repo) =>
    {
        updateInstalled(repo, { env: COPY_ROUTE });
        return updateInstalled(repo, { env: COPY_ROUTE, args: ['--add', `hook ${TYPED}`] });
    } });
    assert.ok(result.includes(sharedOffLine(TYPED)), result);
});

test('install then two updates with a typed value in each file change nothing after the first update', POSIX_ONLY, () =>
{
    const { result } = seedRun<{ texts: string[]; list: string[] }>(['install'], SELECTION, { plugins: PLUGINS, env: COPY_ROUTE, prepare: (repo) =>
    {
        writeKey(localFile(repo), TYPED);
        writeKey(sharedFile(repo), PART);
    }, inspect: (repo) =>
    {
        const texts: string[] = [];
        for (let run = 0; run < 2; run++) { updateInstalled(repo, { env: COPY_ROUTE }); texts.push(fs.readFileSync(localFile(repo), 'utf8')); }
        return { texts, list: effective(repo) };
    } });
    assert.strictEqual(result.texts[1], result.texts[0], 'the second update changes nothing');
    assert.deepStrictEqual(result.list.filter((name) => name === TYPED || name === PART).sort(), [PART, TYPED].sort());
});

// F2: an update from an older release moves the stack's rows out of settings.json and leaves it holding `{}`.
function updateOverSharedInstall({ prepareAfterInstall = () => {}, track = false }: { prepareAfterInstall?: (repo: string) => void; track?: boolean } = {}): SharedRun
{
    return seedRun(['install'], SELECTION, { plugins: PLUGINS, inspect: (repo) =>
    {
        plantSharedInstall(repo);
        prepareAfterInstall(repo);
        if (track) { rt.execCommand('git', ['add', '-f', '.claude/settings.json'], { cwd: repo }); }
        const out = updateInstalled(repo);
        return { out, shared: readJson(sharedFile(repo)), exists: fs.existsSync(sharedFile(repo)), local: readJson(localFile(repo)) };
    } }).result;
}

test('update over a settings.json install: the emptied settings.json is removed and the log says so', POSIX_ONLY, () =>
{
    const r = updateOverSharedInstall();
    assert.strictEqual(r.exists, false, '.claude/settings.json held nothing and is gone');
    assert.ok(r.out.includes('settings.json removed - it held nothing'), r.out);
    assert.ok(r.local && r.local.env, 'the rows moved to settings.local.json');
});

test('update over a settings.json install: a key of the user\'s own keeps settings.json', POSIX_ONLY, () =>
{
    const r = updateOverSharedInstall({ prepareAfterInstall: (repo) =>
    {
        const data = readJson(sharedFile(repo));
        fs.writeFileSync(sharedFile(repo), JSON.stringify({ ...data, permissions: { allow: ['Bash(ls)'] } }, null, 2));
    } });
    assert.deepStrictEqual(r.shared, { permissions: { allow: ['Bash(ls)'] } });
    assert.ok(!r.out.includes('settings.json removed'), r.out);
});

// A dotfiles folder can hold the file: the link is the person's, whatever the file behind it holds.
test('update over a settings.json install behind a link: the emptied file stays, the link too, and one line says so', POSIX_ONLY, () =>
{
    let target = '';
    const r = updateOverSharedInstall({ prepareAfterInstall: (repo) =>
    {
        target = path.join(repo, 'dotfiles-settings.json');
        fs.renameSync(sharedFile(repo), target);
        fs.symlinkSync(target, sharedFile(repo));
    } });
    assert.strictEqual(r.exists, true, 'the link is there and leads to its file');
    assert.deepStrictEqual(r.shared, {}, 'the stack\'s rows left the file behind it');
    assert.strictEqual(r.out.split('\n').filter((line) => line.includes('settings.json: kept - it holds nothing, but it is a link')).length, 1, r.out);
    assert.ok(!r.out.includes('settings.json removed'), r.out);
});

test('update with a git-tracked settings.json of {} the run did not change: it stays, and one line names it', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install'], SELECTION, { plugins: PLUGINS, inspect: (repo) =>
    {
        fs.writeFileSync(sharedFile(repo), '{}\n');
        rt.execCommand('git', ['add', '-f', '.claude/settings.json'], { cwd: repo });
        const out = updateInstalled(repo);
        return { out, exists: fs.existsSync(sharedFile(repo)), text: fs.readFileSync(sharedFile(repo), 'utf8') };
    } });
    assert.strictEqual(result.exists, true);
    assert.strictEqual(result.text, '{}\n', 'the file is as the user committed it');
    assert.ok(/settings\.json: kept - it holds nothing, but git tracks it/.test(result.out), result.out);
});

test('update with an untracked settings.json of {} the run did not change: it is removed', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install'], SELECTION, { plugins: PLUGINS, inspect: (repo) =>
    {
        fs.writeFileSync(sharedFile(repo), '{}\n');
        const out = updateInstalled(repo);
        return { out, exists: fs.existsSync(sharedFile(repo)) };
    } });
    assert.strictEqual(result.exists, false);
    assert.ok(result.out.includes('settings.json removed - it held nothing'), result.out);
});

test('update over an unparseable settings.json: it stays untouched', POSIX_ONLY, () =>
{
    const { result } = seedRun(['install'], SELECTION, { plugins: PLUGINS, inspect: (repo) =>
    {
        fs.writeFileSync(sharedFile(repo), '{ not json');
        const out = updateInstalled(repo);
        return { out, text: fs.existsSync(sharedFile(repo)) ? fs.readFileSync(sharedFile(repo), 'utf8') : null };
    } });
    assert.strictEqual(result.text, '{ not json');
});

// A settings.json this run cannot remove (a read-only folder) is named, never fatal: the installer is fail-soft.
test('dropEmptySharedSettings: a file that cannot be removed is named in a note and the run goes on', POSIX_ONLY, (t) =>
{
    if (process.getuid && process.getuid() === 0) { t.skip('root removes a file from a read-only folder'); return; }
    const settings = require('../scripts/install/settings.mts') as SettingsApi;
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-shared-'));
    const file = path.join(folder, 'settings.json');
    fs.writeFileSync(file, '{}\n');
    fs.chmodSync(folder, 0o555);
    try
    {
        const notes: string[] = [];
        assert.strictEqual(settings.dropEmptySharedSettings({ file, tracked: () => false, log: () => {}, note: (m: string) => { notes.push(m); } }), false);
        assert.ok(fs.existsSync(file), 'the file stays');
        assert.ok(notes.length === 1 && notes[0]?.includes('settings.json'), notes.join('\n'));
    }
    finally { fs.chmodSync(folder, 0o755); fs.rmSync(folder, { recursive: true, force: true }); }
});

// WRITTEN is the run's own record: a second run in the same process (a test calling main twice) starts with none.
test('dropEmptySharedSettings: a write of an earlier run in the same process is not this run\'s change', () =>
{
    const settings = require('../scripts/install/settings.mts') as SettingsApi;
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-shared-'));
    const file = path.join(folder, 'settings.json');
    try
    {
        fs.writeFileSync(file, JSON.stringify({ deniedMcpServers: [{ serverName: 'x' }] }));
        settings.applyMcpDeny({ file, lift: ['x'] });
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {}, 'the run itself left the {}');
        assert.strictEqual(settings.dropEmptySharedSettings({ file, tracked: () => true }), true, 'a tracked {} this run wrote goes');
        settings.beginRun();
        fs.writeFileSync(file, '{}\n');
        assert.strictEqual(settings.dropEmptySharedSettings({ file, tracked: () => true }), false, 'a tracked {} the next run did not write stays');
        assert.ok(fs.existsSync(file));
    }
    finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

// A teammate committed a settings.json that held only the key of a plugin the stack has retired since.
test('dropStaleRetired: a tracked settings.json it empties is this run\'s change, so the end-of-run check removes it', () =>
{
    const settings = require('../scripts/install/settings.mts') as SettingsApi;
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'empty-shared-'));
    const file = path.join(folder, 'settings.json');
    try
    {
        settings.beginRun();
        fs.writeFileSync(file, JSON.stringify({ enabledPlugins: { 'alfred-navigation@envoydev': true } }));
        const retiredRows = [{ name: 'alfred-navigation', retiredIn: '2.10.1', addBack: 'claude mcp add-json --scope project alfred-navigation {}' }];
        assert.deepStrictEqual(dropStaleRetired({ rows: [], retiredRows, market: 'envoydev', claudeDir: folder }), ['alfred-navigation@envoydev']);
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {}, 'the run itself left the {}');
        assert.strictEqual(settings.dropEmptySharedSettings({ file, tracked: () => true }), true, 'a tracked {} this run wrote goes');
        assert.ok(!fs.existsSync(file));
    }
    finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

const RETIRED_KEY = 'alfred-navigation@envoydev';
const RETIRED_ROWS = [{ name: 'alfred-navigation', retiredIn: '2.10.1', addBack: 'claude mcp add-json --scope project alfred-navigation {}' }];
const READ_ONLY = { skip: process.platform === 'win32' || process.getuid?.() === 0 };

// The settings folder of one case: settings.json holding `data`, and what the calls said.
function settingsCase(data: unknown, run: (at: { folder: string; file: string; logs: string[]; notes: string[]; said: { log: (m: string) => void; note: (m: string) => void } }) => void): void
{
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-write-'));
    const file = path.join(folder, 'settings.json');
    const logs: string[] = [];
    const notes: string[] = [];
    try
    {
        fs.writeFileSync(file, JSON.stringify(data));
        run({ folder, file, logs, notes, said: { log: (m) => { logs.push(m); }, note: (m) => { notes.push(m); } } });
    }
    finally { fs.rmSync(folder, { recursive: true, force: true }); }
}

test('dropStaleRetired: a key of the user\'s own beside the retired one stays, and the file with it', () => settingsCase({ enabledPlugins: { [RETIRED_KEY]: true, 'mine@elsewhere': true } }, ({ folder, file, said }) =>
{
    const settings = require('../scripts/install/settings.mts') as SettingsApi;
    assert.deepStrictEqual(dropStaleRetired({ rows: [], retiredRows: RETIRED_ROWS, market: 'envoydev', claudeDir: folder, ...said }), [RETIRED_KEY]);
    assert.strictEqual(settings.dropEmptySharedSettings({ file, tracked: () => false }), false);
    assert.deepStrictEqual(readJson(file), { enabledPlugins: { 'mine@elsewhere': true } });
}));

test('dropStaleRetired: a read-only settings.json keeps the key, one line says so, and the next run removes it', READ_ONLY, () => settingsCase({ enabledPlugins: { [RETIRED_KEY]: true } }, ({ folder, file, logs, notes, said }) =>
{
    const drop = () => dropStaleRetired({ rows: [], retiredRows: RETIRED_ROWS, market: 'envoydev', claudeDir: folder, ...said });
    fs.chmodSync(file, 0o444);
    assert.deepStrictEqual(drop(), []);
    assert.deepStrictEqual(readJson(file), { enabledPlugins: { [RETIRED_KEY]: true } });
    assert.deepStrictEqual(logs, [], 'nothing is said to be removed');
    assert.strictEqual(notes.length, 1);
    assert.match(notes[0] ?? '', /^settings\.json: enabledPlugins entry alfred-navigation@envoydev could not be removed \(.+\) - make the file writable; the next run tries again$/);
    fs.chmodSync(file, 0o644);
    assert.deepStrictEqual(drop(), [RETIRED_KEY]);
    assert.deepStrictEqual(readJson(file), {});
}));

test('applyMcpDeny: a read-only settings.json keeps its row, one line says so, and the answer is null', READ_ONLY, () => settingsCase({ deniedMcpServers: [{ serverName: 'x' }] }, ({ file, logs, notes, said }) =>
{
    const settings = require('../scripts/install/settings.mts') as SettingsApi;
    fs.chmodSync(file, 0o444);
    assert.strictEqual(settings.applyMcpDeny({ file, lift: ['x'], ...said }), null);
    assert.deepStrictEqual([logs, notes.length], [[], 1]);
    assert.match(notes[0] ?? '', /deniedMcpServers could not be changed .+ the next run tries again$/);
    fs.chmodSync(file, 0o644);
    assert.deepStrictEqual(settings.applyMcpDeny({ file, lift: ['x'], ...said }), { added: [], lifted: ['x'] });
}));

// Every step of the update that takes the stack's rows out of the shared file meets the closed file in one run.
test('update over a read-only settings.json: the run ends, each step names the file once, and the next update moves the rows', READ_ONLY, () =>
{
    const { result } = seedRun(['install'], SELECTION, { plugins: PLUGINS, inspect: (repo) =>
    {
        plantSharedInstall(repo);
        const held = { ...readJson(sharedFile(repo)), enabledPlugins: { [RETIRED_KEY]: true }, enabledMcpjsonServers: ['alfred-navigation'] };
        fs.writeFileSync(sharedFile(repo), JSON.stringify(held, null, 2), { mode: 0o444 });
        fs.chmodSync(sharedFile(repo), 0o444);
        const first = updateInstalled(repo);
        const kept = readJson(sharedFile(repo));
        const stamp = fs.readFileSync(stampOf(repo), 'utf8');
        fs.chmodSync(sharedFile(repo), 0o644);
        const second = updateInstalled(repo);
        return { first, second, held, kept, stamp, exists: fs.existsSync(sharedFile(repo)), local: readJson(localFile(repo)) };
    } });
    const { first, second } = result;
    assert.deepStrictEqual(result.kept, result.held, 'the closed file is as it was');
    for (const words of ['enabledPlugins entry', 'the stack\'s rows could not be moved', 'the stack\'s stale rows could not be removed'])
        assert.strictEqual(first.split('\n').filter((line) => line.includes('!! settings.json: ') && line.includes(words)).length, 1, `${words}\n${first}`);
    assert.ok(!/settings\.json: (?:hook wiring|dropped|the stack's stale rows removed)/.test(first), first);
    assert.match(result.stamp, /^managed-env:.*settings\.json:/m, 'the ledger keeps the rows the file still holds');
    assert.ok(second.includes('settings.json removed - it held nothing'), second);
    assert.strictEqual(result.exists, false);
    assert.ok(result.local?.env, 'the rows stand in settings.local.json');
});
