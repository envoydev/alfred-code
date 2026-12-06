// Task 5 of the agents route switch: `--seats-route plugin|copy` writes ALFRED_CODE_SKILLS_VIA_PLUGIN into the project's
// settings.local.json at every scope, ledgers it in managed-env, and the key outlives later updates.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as rt from './install/runtime.mts';
import * as stampLib from './install/stamp-command.mts';
import * as placement from './plugin-placement.mts';
import { seedRun, POSIX_ONLY } from './seed-sandbox.mts';
import { putWorkspace } from './workspace-fixture.mts';

// A settings file: the keys this file reads.
interface SettingsFile { env?: Record<string, string>; permissions?: { deny?: string[] } }
// What a run leaves of the route key: its value in settings.local.json, and whether the ledger holds its row.
interface RouteSeen { value: string | undefined; ledgered: boolean }
// install/stamp.js has inferred types that do not hold here (a ledger kind reads as `null`): the members this file uses.
interface Ledger { env: Record<string, Record<string, string> | undefined> | null; files: Record<string, unknown> | null; deny: { file: string; entry: string }[] | null }
interface StampApi
{
    readLedger(file: string): Ledger | null;
    readLibrary(file: string): { agents: Record<string, unknown> } | null;
    readSeatsRoute(file: string): string | null;
}
const { readLedger: readLedgerRaw, readLibrary: readLibraryRaw, readSeatsRoute } = stampLib as unknown as StampApi;
const { CORE } = placement;

// One step's answer of a seeded run, and one step's output: a failure where there is none.
const stepAt = <Step,>(steps: readonly Step[], index: number): Step =>
{
    const step = steps[index];
    assert.ok(step !== undefined, `step ${index} answered`);
    return step;
};
const outAt = (outs: readonly string[], index: number): string => stepAt(outs, index);
// The ledger a stamp holds: a failure where there is none.
const readLedger = (file: string): Ledger =>
{
    const ledger = readLedgerRaw(file);
    assert.ok(ledger !== null, `${file} holds a ledger`);
    return ledger;
};

const KEY = 'ALFRED_CODE_SKILLS_VIA_PLUGIN';
const SELECTION = 'skill csharp\nagent evidence-gatherer\n';
const LOCAL_FILE = 'settings.local.json';
const NO_ROUTE_ENV = { [KEY]: undefined };

const claudeFile = (repo: string, name: string): string => path.join(repo, '.claude', name);
const readJson = (file: string): SettingsFile => JSON.parse(fs.readFileSync(file, 'utf8')) as SettingsFile;
const localEnv = (repo: string): Record<string, string> => readJson(claudeFile(repo, LOCAL_FILE)).env || {};
const ledgerKeys = (repo: string): string[] => Object.keys((readLedger(claudeFile(repo, 'alfred-code.stamp')).env || {})[LOCAL_FILE] || {});
const localEnvOf = (repo: string): Record<string, string> => (fs.existsSync(claudeFile(repo, LOCAL_FILE)) ? localEnv(repo) : {});
const seen = (repo: string): RouteSeen => ({ value: localEnv(repo)[KEY], ledgered: ledgerKeys(repo).includes(KEY) });

const EACH_SCOPE_FILE = 'settings.json';
const OTHER_ENV = { MY_OWN_SETTING: 'kept' };
const accountSettingsFile = (work: string): string => path.join(work, 'acct', EACH_SCOPE_FILE);
const sharedSettingsFile = (repo: string): string => claudeFile(repo, EACH_SCOPE_FILE);
const layOutSettingsWithEnv = (repo: string, work: string): void =>
{
    fs.mkdirSync(path.dirname(accountSettingsFile(work)), { recursive: true });
    fs.mkdirSync(claudeFile(repo, ''), { recursive: true });
    fs.writeFileSync(accountSettingsFile(work), JSON.stringify({ env: { ...OTHER_ENV, ACCOUNT_ONLY: '1' } }, null, 2));
    fs.writeFileSync(sharedSettingsFile(repo), JSON.stringify({ env: { ...OTHER_ENV, SHARED_ONLY: '1' } }, null, 2));
};

test('install-seats-route: --seats-route copy at local, project and user scope writes the key false into settings.local.json and a managed-env row, and touches neither the account nor the shared settings.json', POSIX_ONLY, () =>
{
    for (const scope of ['local', 'project', 'user'])
    {
        const held: { account: string; shared: string }[] = [];
        const { result } = seedRun('install', SELECTION, {
            env: NO_ROUTE_ENV, args: ['--scope', scope, '--seats-route', 'copy'],
            prepare: (repo, work) =>
            {
                layOutSettingsWithEnv(repo, work);
                held.push({ account: fs.readFileSync(accountSettingsFile(work), 'utf8'), shared: fs.readFileSync(sharedSettingsFile(repo), 'utf8') });
            },
            inspect: (repo) => ({ ...seen(repo), account: fs.readFileSync(accountSettingsFile(path.dirname(repo)), 'utf8'), shared: fs.readFileSync(sharedSettingsFile(repo), 'utf8') }),
        });
        assert.deepEqual({ value: result.value, ledgered: result.ledgered }, { value: 'false', ledgered: true }, `scope ${scope}`);
        const before = held[0];
        assert.ok(before !== undefined, `scope ${scope}: the settings were laid out`);
        assert.equal(result.account, before.account, `scope ${scope}: the account settings.json is byte-identical`);
        assert.equal(result.shared, before.shared, `scope ${scope}: the shared settings.json is byte-identical`);
    }
});

test('install-seats-route: the route key and its row survive three plain updates', POSIX_ONLY, () =>
{
    const { steps } = seedRun(['install', 'update', 'update', 'update'], SELECTION, {
        env: NO_ROUTE_ENV, args: [['--scope', 'project', '--seats-route', 'copy'], ['--scope', 'project'], ['--scope', 'project'], ['--scope', 'project']],
        each: (repo) => seen(repo),
    });
    for (const [i, step] of steps.entries()) assert.deepEqual(step, { value: 'false', ledgered: true }, `after run ${i + 1}`);
});

test('install-seats-route: --seats-route plugin writes true and never removes the key', POSIX_ONLY, () =>
{
    const { steps } = seedRun(['install', 'update', 'update'], SELECTION, {
        env: NO_ROUTE_ENV, args: [['--scope', 'project', '--seats-route', 'copy'], ['--scope', 'project', '--seats-route', 'plugin'], ['--scope', 'project']],
        each: (repo) => seen(repo),
    });
    assert.deepEqual(stepAt(steps, 0), { value: 'false', ledgered: true });
    assert.deepEqual(stepAt(steps, 1), { value: 'true', ledgered: true }, 'plugin is written, not removed');
    assert.deepEqual(stepAt(steps, 2), { value: 'true', ledgered: true }, 'a plain update leaves it');
});

test('install-seats-route: --seats-route copy over a garbage settings.local.json is refused with its line and changes no route', POSIX_ONLY, () =>
{
    const GARBAGE = '{ not json';
    const { out, result } = seedRun('install', SELECTION, {
        env: NO_ROUTE_ENV, args: ['--scope', 'project', '--seats-route', 'copy'],
        prepare: (repo) => { fs.mkdirSync(claudeFile(repo, ''), { recursive: true }); fs.writeFileSync(claudeFile(repo, LOCAL_FILE), GARBAGE); },
        inspect: (repo) => ({ local: fs.readFileSync(claudeFile(repo, LOCAL_FILE), 'utf8'), route: readSeatsRoute(claudeFile(repo, 'alfred-code.stamp')) }),
    });
    assert.ok(out.includes('!! seats route: .claude/settings.local.json is not valid JSON - not switched'), out);
    assert.equal(result.local, GARBAGE, 'the file is untouched');
    assert.equal(result.route, 'library', 'the run took the plugin route: the seat is a library copy, not a copy-route file');
});

const SEATS_LINE = /^==> seats: .*$/m;
const COPY_SEATS = '==> seats: copy route - 1 picked in .claude/agents';

test('install-seats-route: after --seats-route copy, three plain updates stay on the copy route', POSIX_ONLY, () =>
{
    const { steps, outs } = seedRun(['install', 'update', 'update', 'update'], SELECTION, {
        env: NO_ROUTE_ENV, args: [['--scope', 'project', '--seats-route', 'copy'], ['--scope', 'project'], ['--scope', 'project'], ['--scope', 'project']],
        each: (repo) => ({ ...seen(repo), seats: fs.existsSync(claudeFile(repo, 'agents')) ? fs.readdirSync(claudeFile(repo, 'agents')).sort() : [] }),
    });
    for (const [i, step] of steps.entries())
    {
        assert.equal((outAt(outs, i).match(SEATS_LINE) || [])[0], COPY_SEATS, `run ${i + 1}: the seats line names the copy route`);
        assert.deepEqual(step, { value: 'false', ledgered: true, seats: ['evidence-gatherer'] }, `after run ${i + 1}`);
    }
});

test('install-seats-route: a ledgered false holds against a session that still carries the old value in its env', POSIX_ONLY, () =>
{
    const { outs } = seedRun(['install', 'update'], SELECTION, {
        env: [NO_ROUTE_ENV, { [KEY]: 'true' }], args: [['--scope', 'project', '--seats-route', 'copy'], ['--scope', 'project']],
    });
    assert.equal((outAt(outs, 1).match(SEATS_LINE) || [])[0], COPY_SEATS, outAt(outs, 1));
});

test('install-seats-route: a hand-set value with no flag stays and gets no managed-env row', POSIX_ONLY, () =>
{
    const { result, out } = seedRun('install', SELECTION, {
        env: NO_ROUTE_ENV, args: ['--scope', 'project'],
        prepare: (repo) => { fs.mkdirSync(claudeFile(repo, ''), { recursive: true }); fs.writeFileSync(claudeFile(repo, LOCAL_FILE), JSON.stringify({ env: { [KEY]: 'false' } })); },
        inspect: (repo) => seen(repo),
    });
    assert.deepEqual(result, { value: 'false', ledgered: false });
    assert.match(out, /seats: 1 picked, copied per project and linked/, 'an unledgered local value is not the stack\'s, so the run takes the plugin route');
});

test('install-seats-route: a hand-set value with the flag is overwritten and ledgered', POSIX_ONLY, () =>
{
    const { result } = seedRun('install', SELECTION, {
        env: NO_ROUTE_ENV, args: ['--scope', 'project', '--seats-route', 'copy'],
        prepare: (repo) => { fs.mkdirSync(claudeFile(repo, ''), { recursive: true }); fs.writeFileSync(claudeFile(repo, LOCAL_FILE), JSON.stringify({ env: { [KEY]: 'true' } })); },
        inspect: (repo) => seen(repo),
    });
    assert.deepEqual(result, { value: 'false', ledgered: true });
});

test('install-seats-route: --seats-route copy beside a settings.json that sets the key changes nothing and names the file', POSIX_ONLY, () =>
{
    const { result, out } = seedRun('install', SELECTION, {
        env: NO_ROUTE_ENV, args: ['--scope', 'project', '--seats-route', 'copy'],
        prepare: (repo) => { fs.mkdirSync(claudeFile(repo, ''), { recursive: true }); fs.writeFileSync(claudeFile(repo, 'settings.json'), JSON.stringify({ env: { [KEY]: 'true' } })); },
        inspect: (repo) => seen(repo),
    });
    assert.ok(out.includes(`!! seats route: settings.json sets ${KEY}=true for everyone - change it there`), out);
    assert.deepEqual(result, { value: undefined, ledgered: false });
});

// The switch itself: no detection code, only the deny and the records each run writes on its own route's line.
const LISTING = JSON.stringify(['alfred-code', 'alfred-navigation', 'alfred-documentation', 'alfred-memory']
    .map((name) => ({ id: `${name}@envoydev`, version: '2.0.0', scope: 'project', enabled: true })));
const SEAT = 'aspnet-implementer';
const SWITCH_SKILL = 'csharp';
const PICKED = `skill markdown-style\nskill ${SWITCH_SKILL}\nagent ${SEAT}\n`;
const EDIT = '\nhand-edited line\n';
const PROJECT = ['--scope', 'project'];
const ROUTE = { copy: [...PROJECT, '--seats-route', 'copy'], plugin: [...PROJECT, '--seats-route', 'plugin'], plain: PROJECT };
const seatPath = (repo: string): string => claudeFile(repo, path.join('agents', SEAT, `${SEAT}.md`));
const skillPath = (repo: string): string => claudeFile(repo, path.join('skills', SWITCH_SKILL, 'SKILL.md'));
const stampPath = (repo: string): string => claudeFile(repo, 'alfred-code.stamp');
const seatRecord = (repo: string): unknown =>
{
    const { files } = readLedger(stampPath(repo));
    assert.ok(files !== null, 'the ledger holds files');
    const library = readLibraryRaw(stampPath(repo));
    assert.ok(library !== null, 'the stamp holds a library');
    return files[`agents/${SEAT}.md`] || library.agents[SEAT] || null;
};
const seatDeny = (repo: string): string[] => ((readJson(claudeFile(repo, LOCAL_FILE)).permissions || {}).deny || []).filter((d) => d.startsWith('Agent(')).sort();
const switchRun = <Result = null, Step = null>(actions: string | string[], selection: string, args: string[][], each: (repo: string, step: number) => Step, extra: { prepare?: (repo: string, work: string) => void; inspect?: (repo: string) => Result } = {}) =>
    seedRun<Result, Step>(actions, selection, { plugins: LISTING, env: NO_ROUTE_ENV, args, each, ...extra });

test('the switch to copy and back refreshes an edited picked seat with the overwrite line, as it does a skill', POSIX_ONLY, () =>
{
    const held: { recorded?: unknown; fresh?: string } = {};
    const { outs, result } = switchRun(['install', 'update', 'update'], PICKED, [ROUTE.plugin, ROUTE.copy, ROUTE.plugin],
        (repo, i) =>
        {
            if (i === 0) held.fresh = fs.readFileSync(seatPath(repo), 'utf8');
            if (i === 1) { held.recorded = seatRecord(repo); fs.appendFileSync(seatPath(repo), EDIT); }
        }, { inspect: (repo) => ({ text: fs.readFileSync(seatPath(repo), 'utf8'), route: readSeatsRoute(stampPath(repo)) }) });
    assert.ok(held.recorded, 'the copy route recorded the seat');
    assert.ok(outAt(outs, 2).includes(`  overwriting a hand-edited copy: agent ${SEAT}`), outAt(outs, 2));
    assert.deepEqual(result, { text: held.fresh, route: 'library' }, 'the switch back takes the stack text');
});

test('an edited core seat unpicked on the plugin route survives a switch to copy and back', POSIX_ONLY, () =>
{
    const held: { recorded?: unknown; edited?: string } = {};
    const seen: { text: string | false; record: unknown }[] = [];
    const { outs } = switchRun(['install', 'update', 'update', 'update'], PICKED, [ROUTE.copy, ROUTE.plugin, ROUTE.copy, ROUTE.plugin], (repo, i) =>
    {
        if (i === 0)
        {
            held.recorded = seatRecord(repo);
            fs.appendFileSync(seatPath(repo), EDIT);
            held.edited = fs.readFileSync(seatPath(repo), 'utf8');
            fs.writeFileSync(path.join(repo, '..', 'sel.txt'), `skill markdown-style\nskill ${SWITCH_SKILL}\n`);
        }
        else seen.push({ text: fs.existsSync(seatPath(repo)) && fs.readFileSync(seatPath(repo), 'utf8'), record: seatRecord(repo) });
    });
    assert.ok(held.recorded, 'the copy route recorded the seat');
    for (const [i, run] of seen.entries()) assert.deepEqual(run, { text: held.edited, record: held.recorded }, `after run ${i + 2}`);
    assert.match(outAt(outs, 1), new RegExp(`agent kept: ${SEAT}\\.md - edited in the project since the stack copied it`), 'the unpick on the plugin route names the kept seat');
});

test('the switch writes no deny row on either route, and the seat is a copy on both', POSIX_ONLY, () =>
{
    const { steps } = switchRun(['install', 'update', 'update'], PICKED, [ROUTE.plugin, ROUTE.copy, ROUTE.plugin],
        (repo) => ({ deny: seatDeny(repo), copied: fs.existsSync(seatPath(repo)) }));
    for (const [i, step] of steps.entries()) assert.deepEqual(step, { deny: [], copied: true }, `after run ${i + 1}`);
});

test('to copy and back with an edited picked library skill: the switch back refreshes it with the overwrite line', POSIX_ONLY, () =>
{
    const held: { fresh?: string } = {};
    const { outs, result } = switchRun(['install', 'update', 'update'], PICKED, [ROUTE.plugin, ROUTE.copy, ROUTE.plugin], (repo, i) =>
    {
        if (i === 0) held.fresh = fs.readFileSync(skillPath(repo), 'utf8');
        if (i === 1) fs.appendFileSync(skillPath(repo), EDIT);
    }, { inspect: (repo) => fs.readFileSync(skillPath(repo), 'utf8') });
    assert.ok(outAt(outs, 2).includes(`  overwriting a hand-edited copy: skill ${SWITCH_SKILL}`), outAt(outs, 2));
    assert.equal(result, held.fresh, 'the switch back refreshes the skill to the stack text');
});

const ROSTER_FILE = path.join('.alfred', 'docs', 'awareness', 'AGENTS-AWARENESS.md');
const UNPICKED_SEAT = 'evidence-gatherer';
const ROSTER_HEAD = '# This project\'s capabilities\n\n## Orchestration skills\n\n## Subagent seats\n';
const rosterPath = (repo: string): string => path.join(repo, ROSTER_FILE);
const layOutRoster = (repo: string, seats: string[]): void =>
{
    fs.mkdirSync(path.dirname(rosterPath(repo)), { recursive: true });
    fs.writeFileSync(rosterPath(repo), `${ROSTER_HEAD}${seats.join(', ')}\n\n## MCP routing\n`);
};
const rosterSeats = (repo: string): string[] =>
{
    const lines = fs.readFileSync(rosterPath(repo), 'utf8').split('\n');
    const seats = lines[lines.indexOf('## Subagent seats') + 1];
    assert.ok(seats !== undefined, 'the roster lists its seats');
    return seats.split(', ');
};

test('after the switch to copy the roster names every seat bare, and after the switch back it stays bare', POSIX_ONLY, () =>
{
    const { steps } = switchRun(['install', 'update', 'update', 'update'], PICKED, [ROUTE.plugin, ROUTE.copy, ROUTE.plugin, ROUTE.plain],
        (repo, i) =>
        {
            if (i === 0) layOutRoster(repo, [`${CORE}:${SEAT}`, `${CORE}:${UNPICKED_SEAT}`]);
            return i === 0 ? null : { roster: rosterSeats(repo), copied: fs.existsSync(seatPath(repo)) };
        });
    const bareCopy = { roster: [SEAT, UNPICKED_SEAT], copied: true };
    assert.deepEqual(stepAt(steps, 1), bareCopy, 'copy: every seat is bare - the plugin carries none');
    assert.deepEqual(stepAt(steps, 2), bareCopy, 'plugin again: the seat is still a copy, so it is still named bare');
    assert.deepEqual(stepAt(steps, 3), bareCopy, 'a plain update changes nothing');
});

// A project that moves from the plugin route to the full copy route keeps the roster it had: a prefixed seat name in it
// resolves to nothing there, so the copy route's update re-spells it bare as well.
test('a full copy-route update over a prefixed roster re-spells it bare, and a second run changes nothing', POSIX_ONLY, () =>
{
    const FULL_COPY = { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false', ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' };
    const { steps } = seedRun(['install', 'update', 'update'], PICKED, {
        plugins: '[]', env: FULL_COPY, args: [PROJECT, PROJECT, PROJECT],
        each: (repo, i) =>
        {
            if (i === 0) layOutRoster(repo, [`${CORE}:${SEAT}`, `${CORE}:${UNPICKED_SEAT}`, 'house-wpf:wpf-implementer']);
            return i === 0 ? null : rosterSeats(repo);
        },
    });
    assert.deepEqual(stepAt(steps, 1), [SEAT, UNPICKED_SEAT, 'house-wpf:wpf-implementer'], 'copy route: the core-prefixed names are bare, another plugin\'s keeps its prefix');
    assert.deepEqual(stepAt(steps, 2), stepAt(steps, 1), 'a re-run changes nothing');
});

// A workspace: the top's deny leaves a member-held seat out and a store record follows the route, so a switch of one project
// would list that seat twice - the flag is refused on the top and on a member, and nothing changes.
const WORKSPACE_REFUSAL = "!! seats route: a workspace's seats route is its top's and members' together - not switched here";
const MEMBER = 'api';
const WORKSPACE_ENV = { ...NO_ROUTE_ENV, ALFRED_CODE_WORKSPACE: '1' };
const TIME_LINE = /^installed(-ms)?: .*$/gm;
const layOutWorkspace = (repo: string): void =>
{
    const member = path.join(repo, MEMBER);
    fs.mkdirSync(member);
    rt.execCommand('git', ['init', '-q', member]);
    putWorkspace(repo, { children: [MEMBER] });
    putWorkspace(member, { parent: '..' });
};
// Every file under the top with its size and hash, `.git/` left out and the stamps' two run times blanked.
function hashTree(dir: string): string
{
    const rows: string[] = [];
    const walk = (folder: string): void =>
    {
        for (const entry of fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)))
        {
            const file = path.join(folder, entry.name);
            if (entry.name === '.git') continue;
            if (entry.isDirectory()) { walk(file); continue; }
            if (entry.isSymbolicLink()) { rows.push(`${path.relative(dir, file)} -> ${fs.readlinkSync(file)}`); continue; }
            const body = entry.name === 'alfred-code.stamp' ? Buffer.from(fs.readFileSync(file, 'utf8').replace(TIME_LINE, '')) : fs.readFileSync(file);
            rows.push(`${path.relative(dir, file)} ${body.length} ${crypto.createHash('sha256').update(body).digest('hex')}`);
        }
    };
    walk(dir);
    return rows.join('\n');
}

test('install-seats-route: --seats-route on a workspace top or member prints the refusal and changes no file', POSIX_ONLY, () =>
{
    const flagged = [...PROJECT, '--seats-route', 'copy'];
    const { outs, steps } = seedRun(['install', 'install', 'update', 'update', 'update', 'update'], SELECTION, {
        env: WORKSPACE_ENV, prepare: layOutWorkspace, each: (repo) => hashTree(repo),
        cwds: ['repo', `repo/${MEMBER}`, 'repo', `repo/${MEMBER}`, 'repo', `repo/${MEMBER}`],
        args: [PROJECT, PROJECT, PROJECT, PROJECT, flagged, flagged],
    });
    assert.ok(!outs.slice(0, 4).some((o) => o.includes(WORKSPACE_REFUSAL)), 'no refusal without the flag');
    assert.ok(outAt(outs, 4).includes(WORKSPACE_REFUSAL), `top: ${outAt(outs, 4)}`);
    assert.ok(outAt(outs, 5).includes(WORKSPACE_REFUSAL), `member: ${outAt(outs, 5)}`);
    assert.equal(stepAt(steps, 4), stepAt(steps, 3), 'the flag on the top changed a file');
    assert.equal(stepAt(steps, 5), stepAt(steps, 3), 'the flag on the member changed a file');
});

test('install-seats-route: a standalone project (no record, no links) takes --seats-route and is not refused', POSIX_ONLY, () =>
{
    const { out, result } = seedRun('install', SELECTION, {
        env: WORKSPACE_ENV, args: [...PROJECT, '--seats-route', 'copy'], inspect: (repo) => seen(repo),
    });
    assert.ok(!out.includes(WORKSPACE_REFUSAL), out);
    assert.deepEqual(result, { value: 'false', ledgered: true });
});

test('install-seats-route: a first install of a joined child with --seats-route is refused like a later run', POSIX_ONLY, () =>
{
    const { outs, steps } = seedRun(['install', 'install'], SELECTION, {
        env: WORKSPACE_ENV, prepare: layOutWorkspace, cwds: ['repo', `repo/${MEMBER}`],
        args: [PROJECT, [...PROJECT, '--seats-route', 'copy']],
        each: (repo, i) => (i === 1 ? localEnvOf(path.join(repo, MEMBER)) : null),
    });
    assert.ok(outAt(outs, 1).includes(WORKSPACE_REFUSAL), outAt(outs, 1));
    const memberEnv = stepAt(steps, 1);
    assert.ok(memberEnv !== null, 'the member was read');
    assert.equal(memberEnv[KEY], undefined, 'no route key written');
});

test('a hand-written row for a shipped seat is taken out by the first run, whichever route it takes, and the ledger holds no seat row', POSIX_ONLY, () =>
{
    const HAND_ROW = `Agent(${CORE}:${UNPICKED_SEAT})`;
    const denyOf = (repo: string): { file: string; entry: string }[] =>
    {
        const { deny } = readLedger(stampPath(repo));
        assert.ok(deny !== null, 'the ledger holds deny rows');
        return deny;
    };
    const { steps } = switchRun(['install', 'update', 'update'], PICKED, [ROUTE.plugin, ROUTE.copy, ROUTE.plugin],
        (repo) => ({ ledger: [...denyOf(repo)].sort(), file: seatDeny(repo) }),
        { prepare: (repo) => { fs.mkdirSync(claudeFile(repo, ''), { recursive: true }); fs.writeFileSync(claudeFile(repo, LOCAL_FILE), JSON.stringify({ permissions: { deny: [HAND_ROW] } })); } });
    for (const [i, step] of steps.entries()) assert.deepEqual(step, { ledger: stepAt(steps, 0).ledger.filter((d) => !/Agent\(/.test(String(d))), file: [] }, `after run ${i + 1}`);
});
