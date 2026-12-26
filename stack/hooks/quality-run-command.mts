// quality-run-command.mts - the run of /capture-quality and /loop-quality: which units there are, which is next, and what each came to.
//   plan --skill <capture|loop> [--projects '<picked>'] -- '<raw arguments>'
//   next <run id> | set <run id> [<n>] ... | unit <type> <project> | resume --skill <s> -- '<raw arguments>' | resume --skill <s> --own | release <run id>
// It writes the run file alone; quality-run-units.mts reads the workspace, the holds, the docs' states and git. A refusal is one line on
// stderr and exit 2. Loaded by quality-run.js.
// The rule behind the run file: a session acts on a unit only while no other live session holds that project, and each call that takes
// or changes a run checks it under the lock. What cannot be read counts as held.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { low } from './workspace-file.mts';
import { PARTS, SHORT, pathsOf, readArgs, type Skill } from './quality-args.mts';
import { clearRefused, dropRun, recordVerdict, unsaid, verdictAsk, isLive, isRunId, lastOf, markRefused, newRunId, nextTaken, quoted, readRun, refusedOf, runToResume, runsDir, runsOf, sessionId, stampOf, sweep, transcriptOf, unfinished, unwritable, withLock, writeRun, type Run, type Stamp, type UnitState } from './quality-run-store.mts';
import { Refusal, brokenHolds, brokenIn, fileNote, handOffLine, handedOn, heldLine, hereOf, holdsOn, idOf, joinedAt, leaveOut, lostHolds, markGone, nameOf, notWritten, openOf, projectsOf, refuse, rootOf, say, sayAnswers, sayRun, sayState, tidy, unitLine, withAnswer, type Here, type Line } from './quality-run-units.mts';

const ENTRY_FILE = fileURLToPath(new URL('./quality-run.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);
const MAX_ROUNDS = 3;
const MAX_NOTE = 2000;

// One call at a time judges and writes the run files of a workspace.
const locked = <T,>(here: Here, work: () => T): T => withLock(here.outer, (file) => refuse(`another call holds the run files: type the command again, or delete ${file}`), work);
const takenNext = (here: Here): number => nextTaken(here.folders.flatMap((dir) => runsOf(dir).runs));
// Refuses a run that may not act now, and records the run the refusal named for this session's `resume anyway`.
function holdCheck(here: Here, run: Run, after: Stamp | null, me: string): string[]
{
    const { held, by, notes } = holdsOn(here, run, after);
    if (!held) return notes;
    if (by) markRefused(by.root, me, by.id);
    return refuse(held);
}
// Where the write fails the whole list goes behind the note, with what this call was told.
function save(run: Run): boolean
{
    const why = writeRun(run.root, run, say);
    if (why) { say(notWritten(why)); sayState(run, true, true); }
    return !why;
}
// Takes the run's open projects for this session. The file is read again after the write, and the others' too: a call with no lock, or
// another writer, then steps back. `undo` puts the folder back as it was.
function claim(here: Here, run: Run, after: Stamp | null, undo: () => void): { lost: boolean; notes: string[] }
{
    const notes = holdCheck(here, run, after, run.session);
    const why = writeRun(run.root, run, say);
    const kept = why ? null : readRun(run.root, run.id);
    if (kept && kept.session !== run.session) return refuse(`run ${run.id} was resumed by another session at the same moment: it goes on there`);
    const late = holdsOn(here, run, after).held;
    if (!late)
    {
        clearRefused(run.root, run.session);
        return { lost: Boolean(why), notes: [...(why ? [notWritten(why)] : []), ...notes] };
    }
    undo();
    return refuse(`another session took a project of this run at the same moment, and this call stepped back: type the command again (${late})`);
}
function plan(skill: Skill, raw: string, picked: string): void
{
    const here = hereOf(process.cwd());
    const got = readArgs(skill, raw, here.place);
    if (!got.ok) return refuse(got.line);
    const { read } = got;
    if (read.resume) return refuse(`resume goes on with a run: call 'quality-run.js resume --skill ${skill}'`);
    const projects = projectsOf(here, skill, read, picked);
    if (!projects) return;
    const me = sessionId();
    const units = projects.flatMap((project) => read.parts.map((part) => ({ project, root: rootOf(here, project), part, id: idOf(here, project, part), leave: leaveOut(here, project), state: 'open' as UnitState, note: '', baseline: '', round: 0 })))
        .map((unit, i) => ({ n: i + 1, ...unit }));
    const now = new Date();
    const run: Run = { id: newRunId(now), at: now.toISOString(), skill, root: here.root, args: raw, target: read.target, staged: read.staged, mode: read.mode, modeSaid: read.mode && 'typed with the command',
        commit: read.commit, commitFrom: read.commit ? 'typed' : '', typedCommit: read.commitText, opened: false, session: me, transcript: transcriptOf(me), released: '', units, takers: [], home: here.root };
    const notes = locked(here, () =>
    {
        run.takers = [{ session: me, at: now.toISOString(), n: takenNext(here) }];
        sweep(here.root, now.getTime());
        const taken = claim(here, run, null, () => dropRun(here.root, run.id));
        // A call that was cut off before it printed left a run nobody works on: the same command typed again takes its place.
        const untouched = (old: Run): boolean => !old.opened && !old.released && old.units.every((u) => u.state === 'open' && !u.baseline && !u.round && !u.answers);
        for (const old of taken.lost || !me ? [] : runsOf(here.root).runs) if (old.root === here.root && old.id !== run.id && old.session === me && old.skill === skill && old.args === raw && untouched(old)) dropRun(here.root, old.id);
        // This session's own run that is still open stays, and is named once: a later `resume` could take it.
        const open = me ? runsOf(here.root).runs.find((old) => old.root === here.root && old.id !== run.id && old.session === me && old.skill === skill && unfinished(old) && !old.released) : undefined;
        return open ? [...taken.notes, `note: this session's run ${open.id} is still open: go on with it by 'next ${open.id}', or end it by 'set ${open.id} <n> skipped' on each open unit - 'release ${open.id}' hands it to a new session and does not end it`] : taken.notes;
    });
    say(`run: ${run.id}`);
    for (const note of notes) say(note);
    if (!me) say('note: no session id - nothing tells two sessions apart, so another session with none can go on with this run');
    sayAnswers(run);
    for (const unit of units) say(unitLine(unit, run));
}

const takenBack = (run: Run): string => `run ${run.id} belongs to another session now: type '/${run.skill}-quality resume anyway' to take it back`;
// A step on a run whose file is lost goes on from the list only where no other run holds a project of the workspace.
function lost(here: Here, id: string, why: string): string
{
    const me = sessionId();
    const { held, by } = lostHolds(here, id, me);
    if (!held) return why;
    if (by) markRefused(by.root, me, by.id);
    return refuse(`the run file ${why}, and ${held}`);
}
const elsewhere = (run: Run, here: Here): string => `run ${run.id} was planned under ${run.root}, and this folder is ${here.root}: go on there`;
// A call to run from the folder that holds its run: every word, quoted for the shell. One with a control character cannot stand on a line.
function callFrom(at: string, words: readonly string[]): string
{
    if (words.some((word) => /[\x00-\x1f\x7f]/.test(word))) return `make the same call again from ${at}`;
    const args = words.map((word) => (/^[\w.:=-]+$/.test(word) ? word : quoted(word))).join(' ');
    return `call it from there - cd ${quoted(at)} && node ${quoted(ENTRY_FILE)} ${args}`;
}
// The run a step names, held to the session that owns it and to no later holder of its projects; a step taken after a release says the
// session went on by itself. A string is why its file cannot be read: gone or broken.
function ownRun(here: Here, words: readonly string[], id: string): Run | string
{
    if (!isRunId(id)) return refuse(`'${id}' is no run id: the 'run:' line has it`);
    const run = readRun(here.root, id);
    if (!run)
    {
        const inFolder = (dir: string): boolean => fs.existsSync(path.join(runsDir(dir), `${id}.json`));
        if (inFolder(here.root)) return lost(here, id, 'cannot be read');
        const at = here.folders.find(inFolder);
        return at ? refuse(`run ${id} lies at ${at}: ${callFrom(at, words)}`) : lost(here, id, 'is gone');
    }
    if (run.root !== here.root) return refuse(elsewhere(run, here));
    const me = sessionId();
    if (run.session !== me)
    {
        markRefused(run.root, me, id);
        return refuse(me ? takenBack(run) : `this call has no session id, and run ${id} belongs to another session: go on in that session, or type '/${run.skill}-quality resume anyway' in ${run.root}`);
    }
    holdCheck(here, run, stampOf(run), me);
    run.released = '';
    return run;
}
// A resumed run whose opening ask is still due shows each open unit, since the ask is put over all of them.
const printNext = (run: Run, resumed = false, lost = false): void => sayState(run, lost || (resumed && !run.opened), lost);
function next(id: string): void
{
    const here = hereOf(process.cwd());
    const print = locked(here, () =>
    {
        const run = ownRun(here, ['next', id], id);
        if (typeof run === 'string') return () => say(fileNote(run));
        markGone(run);
        return save(run) ? () => printNext(run) : () => {};
    });
    print();
}
function set(id: string, rest: string[]): void
{
    const here = hereOf(process.cwd());
    locked(here, () => change(here, id, rest));
}
function change(here: Here, id: string, rest: string[]): void
{
    const run = ownRun(here, ['set', id, ...rest], id);
    if (typeof run === 'string') return say(fileNote(run));
    const value = (flag: string): string | undefined => { const at = rest.indexOf(flag); return at < 0 ? undefined : rest[at + 1] ?? ''; };
    const mode = value('--mode');
    const commit = value('--commit');
    const opened = rest.at(-1) === '--opened';
    if (mode !== undefined || rest[0] === '--opened')
    {
        if (mode !== undefined && mode !== 'DELEGATED' && mode !== 'INLINE') return refuse('--mode takes DELEGATED or INLINE');
        if (!mode && !run.mode) return refuse('the run has no mode yet: store it with --mode first, so a run that stops here is asked again');
        if (mode) { Object.assign(run, { mode, modeSaid: tidy(value('--said') ?? '') }); say(`mode: ${mode}`); }
        if (opened) { run.opened = true; say('opening: done'); }
        return void save(run);
    }
    if (commit !== undefined)
    {
        if (commit !== 'yes' && commit !== 'no') return refuse('--commit takes yes or no');
        run.commit = commit;
        run.commitFrom = 'asked';
        say(`commit: asked ${commit}`);
        return void save(run);
    }
    const unit = run.units.find((u) => String(u.n) === rest[0]);
    if (!unit) return refuse(`run ${run.id} has no unit ${String(rest[0])}: it has 1 to ${run.units.length}`);
    const note = tidy(value('--note') ?? '');
    if (note.length > MAX_NOTE) return refuse(`--note takes ${MAX_NOTE} characters at most, this one has ${note.length}: say it shorter`);
    const baseline = value('--baseline');
    const round = value('--round');
    const answer = value('--answer');
    const first = value('--first');
    const verdict = value('--verdict');
    if (verdict !== undefined)
    {
        const why = recordVerdict(run, unit, verdict);
        if (why) return refuse(why);
        say(`unit ${unit.n}: verdict ${verdict}`);
    }
    else if (answer !== undefined)
    {
        unit.answers = withAnswer(unit, run.skill, answer, tidy(rest.slice(rest.indexOf('--answer') + 2).join(' ')));
        say(`unit ${unit.n}: answers ${unit.answers.join(', ')}`);
    }
    else if (first !== undefined)
    {
        // The test runner of a project that has none, before its other units. Its end clears the baseline: the unit's own turn takes a new one.
        if (run.skill !== 'loop' || SHORT[unit.part] !== 'tests' || !['', 'done'].includes(first)) return refuse('--first takes the tests unit of a loop, and \'done\' behind it once the runner stands');
        unit.first = !first;
        if (first) { unit.baseline = ''; unsaid(unit); }
        say(`unit ${unit.n}: ${first ? 'open, in its own turn' : 'first, for the test runner'}`);
    }
    else if (baseline !== undefined)
    {
        if (!/^[0-9a-f]{7,64}$/i.test(baseline)) return refuse('--baseline takes a commit sha');
        unit.baseline = baseline;
        unsaid(unit);
        say(`baseline ${baseline}`);
    }
    else if (round !== undefined)
    {
        if (!/^[1-3]$/.test(round)) return refuse(`--round takes 1 to ${MAX_ROUNDS}: the cap holds over all sessions`);
        if (Number(round) < unit.round) return refuse(`unit ${unit.n} is at round ${unit.round}: a lower round is refused, since the cap holds over all sessions`);
        unit.round = Number(round);
        unsaid(unit);
        say(`round ${round}`);
    }
    else if (rest[1] === '--note')
    {
        // What the unit still holds open, kept for a session that takes the run over.
        if (unit.state !== 'open') return refuse(`unit ${unit.n} is ${unit.state}: --note alone goes on an open unit`);
        unit.note = note;
        say(`unit ${unit.n}: noted`);
    }
    else
    {
        const state = rest[1];
        if (state !== 'done' && state !== 'blocked' && state !== 'skipped') return refuse('set takes done, blocked or skipped, --note <text>, --baseline <sha>, --round <k> or --answer <kind>');
        // Where the file takes no write, no verdict could be recorded: the step goes on to say so, with the whole list.
        if (state === 'done' && run.skill === 'loop' && !unit.verdict && !unwritable(run.root)) return refuse(`unit ${unit.n} has no verdict: record it first - ${verdictAsk(run, unit.n)}`);
        if (state !== 'done') unsaid(unit);
        unit.state = state;
        unit.note = note;
        say(`unit ${unit.n}: ${state}`);
    }
    save(run);
}
// The run a typed resume goes on with. `resume anyway` takes the run a refusal named to this session, and never another one.
function pickRun(here: Here, skill: Skill, anyway: boolean, me: string): Run
{
    const named = anyway ? refusedOf(here.root, me) : '';
    if (named)
    {
        const run = readRun(here.root, named);
        if (run && run.root !== here.root) return refuse(elsewhere(run, here));
        if (run && run.skill !== skill) return refuse(`run ${named} is a ${run.skill}-quality run: type '/${run.skill}-quality resume anyway'`);
        if (run && unfinished(run)) return run;
        clearRefused(here.root, me);
        return refuse(`run ${named}, which the last refusal named, has ended or cannot be read: type the command again`);
    }
    const run = runToResume(here.root, skill, me);
    if (run) return run;
    const { runs, broken } = runsOf(here.root);
    const other = runs.find((r) => r.root !== here.root && r.skill === skill && unfinished(r));
    if (other) return refuse(elsewhere(other, here));
    const last = runs.find((r) => r.skill === skill);
    return refuse(`no unfinished ${skill}-quality run is here: type the command again${brokenIn(broken)}${last ? ` - the last one, ${last.id}, ended: ${last.units.map((u) => `${nameOf(u)} ${u.state} (${u.note})`).join(', ')}` : ''}`);
}
function resume(skill: Skill, raw: string): void
{
    const here = hereOf(process.cwd());
    const got = readArgs(skill, raw, here.place);
    if (!got.ok) return refuse(got.line);
    const { read } = got;
    if (!read.resume) return refuse('resume takes \'resume\' or \'resume anyway\', with a commit instruction behind it where you want one');
    const me = sessionId();
    const anyway = read.resume === 'anyway';
    const print = locked(here, () =>
    {
        const { held } = brokenHolds(here.folders, '');
        if (held) return refuse(held);
        const run = pickRun(here, skill, anyway, me);
        const now = Date.now();
        const own = Boolean(me) && run.session === me;
        if (!own && !anyway && isLive(run, now))
        {
            markRefused(run.root, me, run.id);
            return refuse(heldLine(`run ${run.id}`, run, now));
        }
        // Words typed now replace the answer and the hand-off text. With none, the same session keeps its answer and another one has none.
        const before = structuredClone(run);
        if (read.commit) Object.assign(run, { commit: read.commit, commitFrom: 'typed', typedCommit: read.commitText });
        else if (!own) Object.assign(run, { commit: '', commitFrom: '' });
        Object.assign(run, { session: me, transcript: transcriptOf(me), released: '', takers: [...(run.takers ?? []), { session: me, at: new Date(now).toISOString(), n: takenNext(here) }] });
        markGone(run);
        // `anyway` takes the named run over the older ones on its project: each of those is refused at its own next call.
        const { lost, notes } = claim(here, run, anyway ? stampOf(before) : null, () => { writeRun(here.root, before); });
        return () => { sayRun(run, notes); printNext(run, true, lost); };
    });
    print();
}
// The call a skill makes itself after a compaction: the run this session took last, or none. It claims nothing, so no work of another
// session starts here, and a finished run prints what its close needs.
function resumeOwn(skill: Skill): void
{
    const here = hereOf(process.cwd());
    const { root } = here;
    const me = sessionId();
    const print = locked(here, () =>
    {
        const run = lastOf(root, skill, me);
        if (!run) return refuse(`this session has no ${skill}-quality run here, and no other was taken: with no 'run:' line printed yet, call plan with the typed words again; else end the run and say what is done and what is left${brokenIn(runsOf(root).broken)}`);
        if (run.root !== here.root) return refuse(elsewhere(run, here));
        if (run.session !== me) return refuse(takenBack(run));
        if (run.released) return refuse(`run ${run.id} was handed off: in ${run.root}, type /clear, then send ${handOffLine(run)}`);
        const why = unfinished(run) ? unwritable(root) : '';
        if (why) return refuse(`the run file cannot be written (${why}), so run ${run.id} ends here: by the file ${openOf(run)}. Say what is done and what is left`);
        const notes = holdCheck(here, run, stampOf(run), me);
        const stands = !markGone(run) || save(run);
        return () => { sayRun(run, notes); if (stands) printNext(run, true); };
    });
    print();
}
function release(id: string): void
{
    const here = hereOf(process.cwd());
    locked(here, () =>
    {
        const run = ownRun(here, ['release', id], id);
        if (typeof run === 'string') return refuse(`the run file ${run}, so no session can go on with run ${id}: go on here, or close with the command for what is left`);
        const why = writeRun(run.root, { ...run, released: new Date().toISOString() }, say);
        if (why) return refuse(`the run file cannot be written (${why}), so no session can go on with run ${id}: ${openOf(run)}. Go on here, or close with the command for them`);
        say(handOffLine(run));
    });
}
function unit(type: string | undefined, project: string): void
{
    const here = hereOf(process.cwd());
    const part = PARTS.find((p) => SHORT[p] === type || p === type) ?? refuse('unit takes architecture, code or tests, then the project');
    const texts = pathsOf(project);
    if (texts.length > 1) return refuse(`unit takes one project, not ${texts.join(', ')}: a command the person typed goes through plan`);
    const text = texts[0] ?? '';
    if (here.place.kind !== 'root' && text && text !== '.' && low(text) !== low(here.place.self)) return refuse(`'${text}' is not the project of this folder: type '.' for it, or run the command from ${here.place.root}`);
    const at = here.place.kind === 'root' ? joinedAt(here, text) : '';
    const root = rootOf(here, at);
    // A capture that this session's loop calls reads here what the person answered for that unit.
    const loop = lastOf(here.root, 'loop', sessionId());
    const mine = (loop && loop.session === sessionId() && unfinished(loop) ? loop.units : []).find((u) => u.root === root && u.part === part);
    const line: Line = { project: at, root, part, id: idOf(here, at, part), leave: leaveOut(here, at), answers: handedOn(mine?.answers) };
    say(unitLine(line, { skill: 'loop', root: here.root, target: '', staged: false, units: [] }));
}
const VALUE_FLAG = /^--(?:skill|projects|note|baseline|round|verdict|answer|first|mode|commit|said)(?==|$)/;
// A value may be joined to its flag ('--note=x'): it is split off, so both spellings read alike. The word behind a flag is its value, whatever it holds.
function splitFlags(words: readonly string[]): string[]
{
    const out: string[] = [];
    for (let i = 0; i < words.length; i++)
    {
        const word = words[i] as string;
        const flag = VALUE_FLAG.exec(word)?.[0];
        if (flag === undefined) out.push(word);
        else if (word === flag) out.push(word, ...words.slice(++i, i + 1));
        else out.push(flag, word.slice(flag.length + 1));
    }
    return out;
}
export function main(argv: readonly string[]): number
{
    const [command, ...typed] = argv;
    const cut = typed.indexOf('--');
    const flags = splitFlags(cut < 0 ? typed : typed.slice(0, cut));
    const rest = cut < 0 ? flags : [...flags, ...typed.slice(cut)];
    const raw = cut < 0 ? '' : typed.slice(cut + 1).join(' ');
    const flag = (name: string): string => { const at = flags.indexOf(name); return at < 0 ? '' : flags[at + 1] ?? ''; };
    const skill = (): Skill => { const s = flag('--skill'); return s === 'capture' || s === 'loop' ? s : refuse('--skill takes capture or loop'); };
    try
    {
        if (command === 'plan') plan(skill(), raw, flag('--projects'));
        else if (command === 'resume') { if (flags.includes('--own')) resumeOwn(skill()); else resume(skill(), raw); }
        else if (command === 'next') next(rest[0] ?? '');
        else if (command === 'set') set(rest[0] ?? '', rest.slice(1));
        else if (command === 'release') release(rest[0] ?? '');
        else if (command === 'unit') unit(rest[0], rest.slice(1).join(' '));
        else refuse('quality-run.js takes plan, next, set, unit, resume or release');
        return 0;
    }
    catch (err)
    {
        console.error(err instanceof Refusal ? err.message : `quality-run failed: ${(err as Error).message}`);
        return err instanceof Refusal ? 2 : 1;
    }
}
if (IS_MAIN) process.exitCode = main(process.argv.slice(2));
