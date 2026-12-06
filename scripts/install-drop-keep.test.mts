// Configure's unpick (`update --installed-only --drop '<kind> <name>'`) deletes only a copy the stack still owns: a skill or
// seat copy edited since its record, or a project's own seat file, is kept and named, and its record survives the run.
import test from 'node:test';
import type { TestOptions } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as seedSandbox from './seed-sandbox.mts';
import * as stamp from './install/stamp-command.mts';
import * as library from './install/library.mts';

// seed-sandbox.mts's inferred types do not hold here (a default of `() => null` reads as the only shape): the members this file uses.
interface SeedRunOptions<Result, Step>
{
    args?: unknown; env?: Record<string, string | undefined>; plugins?: string; prepare?: (repo: string) => unknown;
    each?: (repo: string, step: number) => Step; inspect?: (repo: string) => Result;
}
interface SeedSandbox
{
    seedRun<Result = null, Step = null>(action: string | string[], selection: string, options?: SeedRunOptions<Result, Step>): { result: Result; out: string; outs: string[]; steps: Step[] };
    POSIX_ONLY: TestOptions;
}
const { seedRun, POSIX_ONLY } = seedSandbox as unknown as SeedSandbox;
const { readLedger, readLibrary, readPicked } = stamp;
const { hashItem } = library;

// One step's output of a seeded run, or its answer: a failure where the run has no such step, or the step answered nothing.
const outAt = (outs: readonly string[], index: number): string =>
{
    const out = outs[index];
    assert.ok(out !== undefined, `step ${index} printed`);
    return out;
};
const stepAt = <Step,>(steps: readonly (Step | null | undefined)[], index: number): Step =>
{
    const step = steps[index];
    assert.ok(step !== undefined && step !== null, `step ${index} answered`);
    return step;
};
// A value the case needs: a failure where it is missing.
const present = <Value,>(value: Value | null | undefined, what = 'the value'): Value =>
{
    assert.ok(value !== null && value !== undefined, `${what} is there`);
    return value;
};
// What a stamp's lines record for the two copies, and the state of both on disk.
interface Records { skill: string | null; seat: string | null }
interface CopyState { skill: string | null; seat: string | null; records: Records }
interface Picked { skills: string[]; agents: string[] }
interface Route { env: Record<string, string>; plugins: string | undefined }

const SKILL = 'csharp';
const OTHER_SKILL = 'markdown-style';
const SEAT = 'evidence-gatherer';
const SELECTION = `skill ${SKILL}\nskill ${OTHER_SKILL}\nagent ${SEAT}\n`;
const EDIT = '\nhand-edited line\n';
const SCOPE = ['--scope', 'project'];
const INSTALLED = [...SCOPE, '--installed-only'];
const DROP_BOTH = [...INSTALLED, '--drop', `skill ${SKILL}`, '--drop', `agent ${SEAT}`];
const ROUTES: Record<'copy' | 'plugin', Route> = {
    copy: { env: { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' }, plugins: undefined },
    plugin: { env: {}, plugins: JSON.stringify(['alfred-code', 'alfred-navigation', 'alfred-documentation', 'alfred-memory']
        .map((name) => ({ id: `${name}@envoydev`, version: '2.0.0', scope: 'project', enabled: true }))) },
};
const SOURCE_AGENTS = path.join(import.meta.dirname, '..', 'stack', 'agents');

const stampOf = (repo: string): string => path.join(repo, '.claude', 'alfred-code.stamp');
const skillFile = (repo: string): string => path.join(repo, '.claude', 'skills', SKILL, 'SKILL.md');
const seatFile = (repo: string): string => path.join(repo, '.claude', 'agents', SEAT, `${SEAT}.md`);
const append = (file: string): void => fs.appendFileSync(file, EDIT);
const keptSkillLine = `  skill kept: ${SKILL} - edited in the project since the stack copied it, so it is yours - delete it to drop it`;
const keptSeatLine = `  agent kept: ${SEAT}.md - edited in the project since the stack copied it, so it is yours`;
const KEPT_ONLY = `skill ${OTHER_SKILL}\n`;

// What the stamp records for the two copies, on either line.
function recordsOf(repo: string): Records
{
    const copies = (readLibrary(stampOf(repo)) || {}) as { skills?: Record<string, string>; agents?: Record<string, string> };
    const rows = (present(readLedger(stampOf(repo)), 'the stamp holds a ledger').files || {}) as Record<string, string>;
    return { skill: (copies.skills || {})[SKILL] || rows[`skills/${SKILL}`] || null, seat: (copies.agents || {})[SEAT] || rows[`agents/${SEAT}.md`] || null };
}
const stateOf = (repo: string): CopyState => ({
    skill: fs.existsSync(skillFile(repo)) ? fs.readFileSync(skillFile(repo), 'utf8') : null,
    seat: fs.existsSync(seatFile(repo)) ? fs.readFileSync(seatFile(repo), 'utf8') : null,
    records: recordsOf(repo),
});

// The plugin route copies no seat of its own: lay an older release's library copy down so the drop has one to meet.
function plantSeat(repo: string): void
{
    fs.mkdirSync(path.dirname(seatFile(repo)), { recursive: true });
    fs.copyFileSync(path.join(SOURCE_AGENTS, `${SEAT}.md`), seatFile(repo));
    const text = fs.readFileSync(stampOf(repo), 'utf8').replace(/\n*$/, '\n');
    const line = `library-agents: ${SEAT}=${hashItem(seatFile(repo))}`;
    fs.writeFileSync(stampOf(repo), /^library-agents:/m.test(text) ? text.replace(/^library-agents:.*$/m, line) : `${text}${line}\n`);
}

function dropRun(route: keyof typeof ROUTES, { edit }: { edit: boolean })
{
    const { env, plugins } = ROUTES[route];
    let before: CopyState | undefined;
    const { outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
        env, args: [SCOPE, DROP_BOTH, SCOPE], ...(plugins ? { plugins } : {}),
        each: (repo, i) =>
        {
            if (i === 1) fs.writeFileSync(path.join(repo, '..', 'sel.txt'), KEPT_ONLY);
            if (i === 0)
            {
                if (route === 'plugin') plantSeat(repo);
                if (edit) { append(skillFile(repo)); append(seatFile(repo)); }
                before = stateOf(repo);
            }
            return stateOf(repo);
        },
    });
    return { outs, steps, before: present(before, 'the state before the drop') };
}

for (const route of Object.keys(ROUTES) as (keyof typeof ROUTES)[])
{
    test(`drop-keep, ${route} route: an edited skill and seat copy dropped through configure are kept, named, and keep their record`, POSIX_ONLY, () =>
    {
        const { outs, steps, before } = dropRun(route, { edit: true });
        assert.equal(outAt(outs, 1).split(keptSkillLine).length - 1, 1, `the skill is named once: ${outAt(outs, 1)}`);
        assert.ok(outAt(outs, 1).includes(keptSeatLine), outAt(outs, 1));
        assert.doesNotMatch(outAt(outs, 1), /(skill|agent) removed \(dropped\)/);
        for (const [i, step] of steps.slice(1).entries())
        {
            assert.equal(step.skill, before.skill, `run ${i + 2}: the skill copy is unchanged`);
            assert.equal(step.seat, before.seat, `run ${i + 2}: the seat copy is unchanged`);
            assert.deepEqual(step.records, before.records, `run ${i + 2}: both records survive in the stamp`);
        }
        assert.ok(before.records.skill && before.records.seat, 'the records exist');
    });

    test(`drop-keep, ${route} route: an unedited copy dropped the same way is still removed`, POSIX_ONLY, () =>
    {
        const { outs, steps } = dropRun(route, { edit: false });
        assert.ok(outAt(outs, 1).includes(`  skill removed (dropped): ${SKILL}`), outAt(outs, 1));
        assert.ok(outAt(outs, 1).includes(`  agent removed (dropped): ${SEAT}`), outAt(outs, 1));
        assert.equal(stepAt(steps, 1).skill, null);
        assert.equal(stepAt(steps, 1).seat, null);
    });

    test(`drop-keep, ${route} route: a project's own seat file named like a core seat is kept when dropped`, POSIX_ONLY, () =>
    {
        const { env, plugins } = ROUTES[route];
        const OWN = '---\nname: evidence-gatherer\ndescription: mine\n---\nmy own seat\n';
        const { out, result } = seedRun(['install', 'update'], `skill ${SKILL}\n`, {
            env, args: [SCOPE, DROP_BOTH], ...(plugins ? { plugins } : {}),
            each: (repo, i) => { if (i === 0) { fs.mkdirSync(path.dirname(seatFile(repo)), { recursive: true }); fs.writeFileSync(seatFile(repo), OWN); } },
            inspect: (repo) => (fs.existsSync(seatFile(repo)) ? fs.readFileSync(seatFile(repo), 'utf8') : null),
        });
        assert.equal(result, OWN, 'the own seat file is untouched');
        assert.match(out, new RegExp(`!! agent kept: ${SEAT}\\.md - a project seat of that name the stamp does not record`));
        assert.doesNotMatch(out, /agent removed \(dropped\)/);
    });
}

// After a drop keeps an edited copy, a bare `update --installed-only` (every update and configure call) must not read the
// copy back off the disk as a pick: the stamp tells the two apart - the record survives and the name left the picks lines.
const DENY_ROW = `Agent(alfred-code:${SEAT})`;
const nameOf = (entry: string): string => entry.split('@')[0] ?? entry;
const pickedNames = (repo: string): Picked => { const picked = (readPicked(stampOf(repo)) || { skills: [], agents: [] }) as Picked; return { skills: picked.skills.map(nameOf), agents: picked.agents.map(nameOf) }; };
const denyRows = (repo: string): string[] => { const file = path.join(repo, '.claude', 'settings.local.json'); return fs.existsSync(file) ? ((JSON.parse(fs.readFileSync(file, 'utf8')) as { permissions?: { deny?: string[] } }).permissions || {}).deny || [] : []; };

for (const route of Object.keys(ROUTES) as (keyof typeof ROUTES)[])
{
    test(`drop-keep, ${route} route: two bare update --installed-only runs after a drop keep the edited copies and re-pick nothing`, POSIX_ONLY, () =>
    {
        const { env, plugins } = ROUTES[route];
        let edited: CopyState | undefined;
        const { outs, steps } = seedRun(['install', 'update', 'update', 'update'], SELECTION, {
            env, args: [SCOPE, DROP_BOTH, INSTALLED, INSTALLED], ...(plugins ? { plugins } : {}),
            each: (repo, i) =>
            {
                if (i === 0)
                {
                    if (route === 'plugin') plantSeat(repo);
                    append(skillFile(repo));
                    append(seatFile(repo));
                    edited = stateOf(repo);
                    return null;
                }
                return { ...stateOf(repo), picked: pickedNames(repo), deny: denyRows(repo) };
            },
        });
        for (const i of [1, 2, 3])
        {
            assert.equal(stepAt(steps, i).skill, present(edited).skill, `run ${i + 1}: the skill copy is the edited text`);
            assert.equal(stepAt(steps, i).seat, present(edited).seat, `run ${i + 1}: the seat copy is the edited text`);
            assert.ok(!stepAt(steps, i).picked.skills.includes(SKILL) && !stepAt(steps, i).picked.agents.includes(SEAT), `run ${i + 1}: neither name is picked again`);
            assert.doesNotMatch(outAt(outs, i), /overwriting a hand-edited copy/, `run ${i + 1}`);
            assert.doesNotMatch(outAt(outs, i), /agent allowed again/, `run ${i + 1}`);
            if (route === 'plugin') assert.ok(!stepAt(steps, i).deny.includes(DENY_ROW), `run ${i + 1}: no deny row is written for the unpick`);
        }
    });

    test(`drop-keep, ${route} route: --add re-picks a kept copy with the overwrite line`, POSIX_ONLY, () =>
    {
        const { env, plugins } = ROUTES[route];
        const { outs, steps } = seedRun(['install', 'update', 'update'], SELECTION, {
            env, args: [SCOPE, DROP_BOTH, [...INSTALLED, '--add', `skill ${SKILL}`]], ...(plugins ? { plugins } : {}),
            each: (repo, i) => { if (i === 0) append(skillFile(repo)); return i === 0 ? null : { ...stateOf(repo), picked: pickedNames(repo) }; },
        });
        assert.ok(outAt(outs, 2).includes(`  overwriting a hand-edited copy: skill ${SKILL}`), outAt(outs, 2));
        assert.ok(stepAt(steps, 2).picked.skills.includes(SKILL), 'picked again');
    });
}

test('drop-keep: a stamp with no picks line still adopts a copy on disk as a pick', POSIX_ONLY, () =>
{
    const { steps } = seedRun(['install', 'update'], SELECTION, {
        env: ROUTES.copy.env, args: [SCOPE, INSTALLED],
        each: (repo, i) =>
        {
            if (i !== 0) return pickedNames(repo);
            const text = fs.readFileSync(stampOf(repo), 'utf8').replace(/^picked-(skills|agents):.*\n?/gm, '');
            fs.writeFileSync(stampOf(repo), text);
            return null;
        },
    });
    assert.ok(stepAt(steps, 1).skills.includes(SKILL) && stepAt(steps, 1).agents.includes(SEAT), 'adopted from the disk');
});

// A copy under a name a release renamed: the stamp's picks line holds the OLD name, which the read-back maps to the new one.
interface Rename
{
    old: string; now: string; oldPath(repo: string, name: string): string; file(repo: string, name: string): string;
    oldFile?: (repo: string, name: string) => string; pickLine: string; pick(name: string): string;
}
const RENAMES: Record<'skill' | 'agent', Rename> = {
    skill: { old: 'create-ticket', now: 'habits-create-ticket', oldPath: (repo: string, name: string) => path.join(repo, '.claude', 'skills', name), file: (repo: string, name: string) => path.join(repo, '.claude', 'skills', name, 'SKILL.md'), pickLine: 'picked-skills', pick: (name: string) => `skill ${name}\n` }, // legacy: the old name is the point of the case
    agent: { old: 'ci-failure-diagnoser', now: 'issue-diagnoser-ci', oldPath: (repo: string, name: string) => path.join(repo, '.claude', 'agents', `${name}.md`), file: (repo: string, name: string) => path.join(repo, '.claude', 'agents', name, `${name}.md`), oldFile: (repo: string, name: string) => path.join(repo, '.claude', 'agents', `${name}.md`), pickLine: 'picked-agents', pick: (name: string) => `agent ${name}\n` }, // legacy: the old name is the point of the case
};
const setStampLine = (repo: string, key: string, value: string): void =>
{
    const text = fs.readFileSync(stampOf(repo), 'utf8').replace(/\n*$/, '\n');
    const line = `${key}: ${value}`;
    fs.writeFileSync(stampOf(repo), new RegExp(`^${key}:.*$`, 'm').test(text) ? text.replace(new RegExp(`^${key}:.*$`, 'm'), line) : `${text}${line}\n`);
};

for (const kind of Object.keys(RENAMES) as (keyof typeof RENAMES)[])
{
    for (const route of Object.keys(ROUTES) as (keyof typeof ROUTES)[])
    {
        test(`drop-keep, ${route} route: an edited old-name ${kind} copy with an old-name pick still adopts the new name and keeps the old copy`, POSIX_ONLY, () =>
        {
            const r = RENAMES[kind];
            const { env, plugins } = ROUTES[route];
            let edited: string | undefined;
            const { outs, steps } = seedRun(['install', 'update'], r.pick(r.now), {
                env, args: [SCOPE, INSTALLED], ...(plugins ? { plugins } : {}),
                each: (repo, i) =>
                {
                    if (i === 0)
                    {
                        const fresh = r.oldPath(repo, r.now);
                        if (!fs.existsSync(fresh)) { fs.mkdirSync(path.dirname(fresh), { recursive: true }); fs.copyFileSync(path.join(SOURCE_AGENTS, `${r.now}.md`), fresh); }
                        fs.cpSync(fresh, r.oldPath(repo, r.old), { recursive: true });
                        fs.rmSync(fresh, { recursive: true, force: true });
                        const hash = hashItem(r.oldPath(repo, r.old));
                        fs.appendFileSync((r.oldFile || r.file)(repo, r.old), EDIT);
                        edited = fs.readFileSync((r.oldFile || r.file)(repo, r.old), 'utf8');
                        setStampLine(repo, r.pickLine, r.old);
                        const lib = kind === 'skill' ? 'library-skills' : 'library-agents';
                        const row = kind === 'skill' ? `skills/${r.old}` : `agents/${r.old}.md`;
                        if (route === 'plugin') setStampLine(repo, lib, `${r.old}=${hash}`);
                        else setStampLine(repo, 'managed-files', `${row}=${hash}`);
                        return null;
                    }
                    return { old: fs.readFileSync((r.oldFile || r.file)(repo, r.old), 'utf8'), now: fs.existsSync(r.file(repo, r.now)), picked: pickedNames(repo) };
                },
            });
            assert.equal(stepAt(steps, 1).old, edited, 'the old copy keeps its edit');
            assert.ok(stepAt(steps, 1).picked[`${kind}s`].includes(r.now), 'the new name is picked');
            if (route === 'copy' || kind === 'skill') assert.ok(stepAt(steps, 1).now, 'the new copy is written');
            assert.match(outAt(outs, 1), new RegExp(`${kind} kept: ${r.old}(\\.md)? - retired upstream, but edited since the stack wrote it`));
        });
    }
}

// A seat file no stamp line records: the project's own unless its text is the stack's render; a stamp with no picks line adopts either.
const CORE_SEAT_OWN = '---\nname: evidence-gatherer\ndescription: mine\n---\nmy own seat\n';
for (const route of Object.keys(ROUTES) as (keyof typeof ROUTES)[])
{
    test(`drop-keep, ${route} route: a bare update does not adopt a project's own core-named seat as a pick, but does adopt one at the stack's text`, POSIX_ONLY, () =>
    {
        const { env, plugins } = ROUTES[route];
        const lay = (text: string | null) => (repo: string): void =>
        {
            fs.mkdirSync(path.dirname(seatFile(repo)), { recursive: true });
            if (text) fs.writeFileSync(seatFile(repo), text); else fs.copyFileSync(path.join(SOURCE_AGENTS, `${SEAT}.md`), seatFile(repo));
        };
        for (const [text, picked] of [[CORE_SEAT_OWN, false], [null, true]] as [string | null, boolean][])
        {
            const { steps } = seedRun(['install', 'update'], `skill ${SKILL}\n`, {
                env, args: [SCOPE, INSTALLED], ...(plugins ? { plugins } : {}),
                each: (repo, i) => { if (i === 0) { lay(text)(repo); return null; } return { picked: pickedNames(repo), deny: denyRows(repo) }; },
            });
            assert.equal(stepAt(steps, 1).picked.agents.includes(SEAT), picked, text ? 'own seat stays unpicked' : 'the stack\'s text adopts');
            if (text && route === 'plugin') assert.ok(!stepAt(steps, 1).deny.includes(DENY_ROW), 'no deny row is written for the unpicked seat');
        }
    });
}

test('drop-keep: a stamp with no picks line adopts an edited copy and an own seat as today', POSIX_ONLY, () =>
{
    const { steps } = seedRun(['install', 'update'], `skill ${SKILL}\n`, {
        env: ROUTES.copy.env, args: [SCOPE, INSTALLED],
        each: (repo, i) =>
        {
            if (i !== 0) return { picked: pickedNames(repo), skill: fs.readFileSync(skillFile(repo), 'utf8') };
            append(skillFile(repo));
            fs.mkdirSync(path.dirname(seatFile(repo)), { recursive: true });
            fs.writeFileSync(seatFile(repo), CORE_SEAT_OWN);
            fs.writeFileSync(stampOf(repo), fs.readFileSync(stampOf(repo), 'utf8').replace(/^picked-(skills|agents):.*\n?/gm, ''));
            return null;
        },
    });
    assert.ok(stepAt(steps, 1).picked.skills.includes(SKILL), 'the edited copy is adopted');
    assert.ok(stepAt(steps, 1).picked.agents.includes(SEAT), 'the own seat is adopted');
});
