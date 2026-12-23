// quality-run-command.mts - the run of /capture-quality and /loop-quality: which units there are, which is next, and what each came to.
//   plan --skill <capture|loop> [--projects '<picked>'] -- '<raw arguments>'
//   next <run id> | set <run id> [<n>] ... | unit <type> <project> | resume --skill <s> -- '<raw arguments>' | resume --skill <s> --own | release <run id>
// It writes the run file alone; quality-run-units.mts reads the workspace, the docs' states and git. A refusal is one line on stderr
// and exit 2. Loaded by quality-run.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as layout from './layout.mts';
import { low } from './workspace-file.mts';
import { PARTS, SHORT, pathsOf, quoteWord, readArgs, statusLine, type ArgsRead, type Skill } from './quality-args.mts';
import { dropRun, isLive, isRunId, lastOf, lastWrite, newRunId, readRun, runToResume, runsDir, runsOf, sessionId, sweep, transcriptOf, unfinished, unwritable, writeRun, type Run, type Unit, type UnitState } from './quality-run-store.mts';
import { Refusal, handedOn, hereOf, idOf, leaveOut, ownFiles, refuse, rootOf, splitAsk, unitLine, withAnswer, type Here, type Line } from './quality-run-units.mts';

const ENTRY_FILE = fileURLToPath(new URL('./quality-run.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);
const MAX_ASKED = 16;
const MAX_ROUNDS = 3;
const say = (line: string): void => console.log(line);

// The other sessions' live runs that hold a project of `roots`, and those on another project, from the run files of the root, of each
// project and of every root above one of them. A session with no id owns nothing, so each run is another's to it.
function othersOn(here: Here, roots: readonly string[], me: string, except: string): { held: string; notes: string[] }
{
    const now = Date.now();
    const dirs = [...new Set([here.root, ...roots].flatMap((root) => [root, ...layout.workspaceChain(root).members.map((m) => m.root)]))];
    const live = [...new Map(dirs.flatMap((dir) => runsOf(dir).runs).map((run) => [run.id, run])).values()]
        .filter((run) => run.id !== except && !(me && run.session === me) && unfinished(run) && isLive(run, now));
    const wanted = new Set(roots.map((r) => layout.pathKey(r)));
    const notes: string[] = [];
    for (const run of live)
        for (const root of new Set(run.units.filter((u) => u.state === 'open').map((u) => u.root)))
        {
            const name = path.relative(here.top || here.root, root).split(path.sep).join('/') || path.basename(root);
            if (wanted.has(layout.pathKey(root))) return { held: heldLine(name, run, now), notes };
            notes.push(`note: ${name} has a live run in another session: its unsaved work can show as reds here`);
        }
    return { held: '', notes };
}
function heldLine(name: string, run: Run, now: number): string
{
    const minutes = lastWrite(run, now);
    const when = minutes === null ? 'its transcript cannot be read' : `last write ${minutes} minute${minutes === 1 ? '' : 's'} ago`;
    return `${name} is held by another session (${run.session.slice(0, 8) || 'no id'}), ${when}: wait for it, or type '/${run.skill}-quality resume anyway' in ${run.root} to take its run over`;
}

// The mode and the commit answer as the run holds them, each only where there is something to say. A capture commits nothing.
function sayAnswers(run: Run): void
{
    if (run.mode) say(`mode: ${run.mode} - "${run.modeSaid}"`);
    if (run.skill === 'loop') say(`commit: ${run.commit ? `${run.commitFrom} ${run.commit}` : run.typedCommit || run.units.filter((u) => u.state === 'open').length > 1 ? 'ask' : 'none'}`);
}
// Without its file a run goes on from the list in the chat: no later call can know what this one could not store.
const fileNote = (why: string): string => `note: the run file ${why}: go on from the list in this chat, call no next, set, resume or release for this run, and end it at a compaction`;
const notWritten = (why: string): string => fileNote(`was not written (${why})`);
const nameOf = (u: Unit): string => `${u.project || '.'} ${SHORT[u.part]}`;
function openOf(run: Run): string
{
    const open = run.units.filter((u) => u.state === 'open').map(nameOf);
    return open.length ? `${open.join(', ')} ${open.length > 1 ? 'are' : 'is'} open` : 'no unit is open';
}
function sayState(run: Run, every: boolean, ended = false): void
{
    const open = run.units.filter((u) => u.state === 'open').sort((a, b) => Number(b.first ?? false) - Number(a.first ?? false));
    for (const unit of every ? open : open.slice(0, 1)) say(unitLine(unit, run));
    if (!open.length) say('done');
    say(`left: ${open.length}`);
    // The units an earlier session ended have no report in this one, so the last call hands their notes to the close.
    for (const u of ended || !open.length ? run.units : []) if (u.state === 'done' || u.state === 'skipped') say(`ended: ${u.n} | ${u.project || '.'} | ${SHORT[u.part]} | ${u.state} | ${u.note}`);
    for (const u of run.units) if (u.state === 'blocked') say(`blocked: ${u.n} | ${u.project || '.'} | ${SHORT[u.part]} | ${u.note}`);
}
// Where the write fails the whole list goes behind the note, with what this call was told.
function save(run: Run): boolean
{
    const why = writeRun(run.root, run);
    if (why) { say(notWritten(why)); sayState(run, true, true); }
    return !why;
}
// Takes the run's open projects for this session. The file is written between two reads of the others', so of two calls at one moment
// at least one sees the other and steps back; both can, and then the command is typed again. `undo` puts the folder back as it was.
function claim(here: Here, run: Run, undo: () => void): { lost: boolean; notes: string[] }
{
    const roots = run.units.filter((u) => u.state === 'open').map((u) => u.root);
    const { held, notes } = othersOn(here, roots, run.session, run.id);
    if (held) return refuse(held);
    const why = writeRun(run.root, run);
    const kept = why ? null : readRun(run.root, run.id);
    if (kept && kept.session !== run.session) return refuse(`run ${run.id} was resumed by another session at the same moment: it goes on there`);
    const late = othersOn(here, roots, run.session, run.id).held;
    if (!late) return { lost: Boolean(why), notes: [...(why ? [notWritten(why)] : []), ...notes] };
    undo();
    return refuse(`another session took a project of this run at the same moment, and this call stepped back: type the command again (${late})`);
}
// A picked or handed project by its exact joined path: a project named like a type word is that project, and '.' is the root's own code.
function joinedAt(here: Here, text: string): string
{
    if (text === '.') return '';
    const hit = here.place.projects.find((p) => low(p.path) === low(text));
    const why = hit ? statusLine(hit) : `'${text}' is no joined project: the joined ones are ${here.place.projects.map((p) => p.path).join(', ')}`;
    return why || !hit ? refuse(why) : hit.path;
}
function projectsOf(here: Here, skill: Skill, read: ArgsRead, picked: string): string[] | null
{
    if (here.place.kind !== 'root' || read.projects.length) return read.projects;
    const open = here.place.projects.filter((p) => p.included && p.ok).map((p) => p.path);
    const picks = pathsOf(picked);
    if (picks.length) return [...new Set(picks.map((text) => joinedAt(here, text)))];
    if (!open.length) return refuse('no project of this workspace is included: include one with /alfred-code:configure');
    if (open.length === 1) { say(`note: one included project, ${open[0]}: it runs there`); return open; }
    if (open.length > MAX_ASKED)
    {
        const types = read.named ? `${read.parts.map((p) => SHORT[p]).join(',')} ` : '';
        return refuse([`${open.length} projects are included, more than one ask holds: ${open.join(', ')}`, ...ownFiles(here),
            `type: /${skill}-quality ${types}<projects, joined by commas>${read.commitText ? ` ${read.commitText}` : ''}`].join('\n'));
    }
    for (const line of ['ask: projects', ...ownFiles(here)]) say(line);
    let at = 0;
    const sizes = splitAsk(open.length);
    for (const [i, size] of sizes.entries()) { say([`question: ${i + 1} of ${sizes.length}`, ...open.slice(at, at + size).map(quoteWord)].join(' | ')); at += size; }
    return null;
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
        commit: read.commit, commitFrom: read.commit ? 'typed' : '', typedCommit: read.commitText, opened: false, session: me, transcript: transcriptOf(me), released: '', units, takers: [{ session: me, at: now.toISOString() }] };
    sweep(here.root, now.getTime());
    const { lost, notes } = claim(here, run, () => dropRun(here.root, run.id));
    // A call that was cut off before it printed left a run nobody works on: the same command typed again takes its place.
    const untouched = (old: Run): boolean => !old.opened && !old.released && old.units.every((u) => u.state === 'open' && !u.baseline && !u.round && !u.answers);
    for (const old of lost || !me ? [] : runsOf(here.root).runs) if (old.id !== run.id && old.session === me && old.skill === skill && old.args === raw && untouched(old)) dropRun(here.root, old.id);
    say(`run: ${run.id}`);
    for (const note of notes) say(note);
    sayAnswers(run);
    for (const unit of units) say(unitLine(unit, run));
}

const takenBack = (run: Run): string => `run ${run.id} belongs to another session now: type '/${run.skill}-quality resume anyway' to take it back`;
// The run a step names, held to the session that owns it; a step taken after a release says the session went on by itself. A string is
// why its file cannot be read: gone or broken.
function ownRun(id: string): Run | string
{
    const { root } = hereOf(process.cwd());
    if (!isRunId(id)) return refuse(`'${id}' is no run id: the 'run:' line has it`);
    const run = readRun(root, id);
    if (!run) return fs.existsSync(path.join(runsDir(root), `${id}.json`)) ? 'cannot be read' : 'is gone';
    const me = sessionId();
    if (run.session && me && run.session !== me) return refuse(takenBack(run));
    run.released = '';
    return run;
}
function printNext(run: Run, resumed = false, lost = false): void
{
    const gone = run.units.filter((u) => u.state === 'open' && !fs.existsSync(u.root));
    for (const unit of gone) { unit.state = 'blocked'; unit.note = 'the project folder is gone'; }
    if ((gone.length || !resumed) && !lost && !save(run)) return;
    // A resumed run whose opening ask is still due shows each open unit, since the ask is put over all of them.
    sayState(run, lost || (resumed && !run.opened), lost);
}
function next(id: string): void { const run = ownRun(id); if (typeof run === 'string') say(fileNote(run)); else printNext(run); }
function set(id: string, rest: string[]): void
{
    const run = ownRun(id);
    if (typeof run === 'string') return say(fileNote(run));
    const value = (flag: string): string | undefined => { const at = rest.indexOf(flag); return at < 0 ? undefined : rest[at + 1] ?? ''; };
    const mode = value('--mode');
    const commit = value('--commit');
    const opened = rest.at(-1) === '--opened';
    if (mode !== undefined || rest[0] === '--opened')
    {
        if (mode !== undefined && mode !== 'DELEGATED' && mode !== 'INLINE') return refuse('--mode takes DELEGATED or INLINE');
        if (!mode && !run.mode) return refuse('the run has no mode yet: store it with --mode first, so a run that stops here is asked again');
        if (mode) { Object.assign(run, { mode, modeSaid: value('--said') ?? '' }); say(`mode: ${mode}`); }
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
    const baseline = value('--baseline');
    const round = value('--round');
    const answer = value('--answer');
    const first = value('--first');
    if (answer !== undefined)
    {
        unit.answers = withAnswer(unit, run.skill, answer, rest.slice(rest.indexOf('--answer') + 2).join(' '));
        say(`unit ${unit.n}: answers ${unit.answers.join(', ')}`);
    }
    else if (first !== undefined)
    {
        // The test runner of a project that has none, before its other units. Its end clears the baseline: the unit's own turn takes a new one.
        if (run.skill !== 'loop' || SHORT[unit.part] !== 'tests' || !['', 'done'].includes(first)) return refuse('--first takes the tests unit of a loop, and \'done\' behind it once the runner stands');
        unit.first = !first;
        if (first) unit.baseline = '';
        say(`unit ${unit.n}: ${first ? 'open, in its own turn' : 'first, for the test runner'}`);
    }
    else if (baseline !== undefined)
    {
        if (!/^[0-9a-f]{7,64}$/i.test(baseline)) return refuse('--baseline takes a commit sha');
        unit.baseline = baseline;
        say(`baseline ${baseline}`);
    }
    else if (round !== undefined)
    {
        if (!/^[1-3]$/.test(round)) return refuse(`--round takes 1 to ${MAX_ROUNDS}: the cap holds over all sessions`);
        unit.round = Number(round);
        say(`round ${round}`);
    }
    else
    {
        const state = rest[1];
        if (state !== 'done' && state !== 'blocked' && state !== 'skipped') return refuse('set takes done, blocked or skipped, --baseline <sha>, --round <k> or --answer <kind>');
        unit.state = state;
        unit.note = value('--note') ?? '';
        say(`unit ${unit.n}: ${state}`);
    }
    save(run);
}
const brokenIn = (broken: readonly string[]): string => (broken.length ? ` (${broken.join(', ')} cannot be read)` : '');
function resume(skill: Skill, raw: string): void
{
    const here = hereOf(process.cwd());
    const got = readArgs(skill, raw, here.place);
    if (!got.ok) return refuse(got.line);
    const { read } = got;
    if (!read.resume) return refuse('resume takes \'resume\' or \'resume anyway\', with a commit instruction behind it where you want one');
    const me = sessionId();
    const run = runToResume(here.root, skill, me);
    const { runs, broken } = runsOf(here.root);
    if (!run)
    {
        const last = runs.find((r) => r.skill === skill);
        return refuse(`no unfinished ${skill}-quality run is here: type the command again${brokenIn(broken)}${last ? ` - the last one, ${last.id}, ended: ${last.units.map((u) => `${nameOf(u)} ${u.state} (${u.note})`).join(', ')}` : ''}`);
    }
    const now = Date.now();
    const own = Boolean(me) && run.session === me;
    if (!own && read.resume !== 'anyway' && isLive(run, now)) return refuse(heldLine(`run ${run.id}`, run, now));
    // Words typed now replace the answer and the hand-off text. With none, the same session keeps its answer and another one has none.
    const before = structuredClone(run);
    if (read.commit) Object.assign(run, { commit: read.commit, commitFrom: 'typed', typedCommit: read.commitText });
    else if (!own) Object.assign(run, { commit: '', commitFrom: '' });
    Object.assign(run, { session: me, transcript: transcriptOf(me), released: '', takers: [...(run.takers ?? []), { session: me, at: new Date(now).toISOString() }] });
    const { lost, notes } = claim(here, run, () => { writeRun(here.root, before); });
    sayRun(run, notes);
    printNext(run, true, lost);
}
function sayRun(run: Run, notes: readonly string[]): void
{
    say(`run: ${run.id}`);
    for (const note of notes) say(note);
    sayAnswers(run);
    say(`opening: ${run.opened ? 'done' : 'due'}`);
}
// The call a skill makes itself after a compaction: the run this session took last, or none. It claims nothing, so no work of another
// session starts here, and a finished run prints what its close needs.
function resumeOwn(skill: Skill): void
{
    const { root } = hereOf(process.cwd());
    const me = sessionId();
    const run = lastOf(root, skill, me);
    if (!run) return refuse(`this session has no ${skill}-quality run here, and no other was taken: with no 'run:' line printed yet, call plan with the typed words again; else end the run and say what is done and what is left${brokenIn(runsOf(root).broken)}`);
    if (run.session !== me) return refuse(takenBack(run));
    if (run.released) return refuse(`run ${run.id} was handed off: in ${run.root}, type /clear, then send ${handOffLine(run)}`);
    const why = unfinished(run) ? unwritable(root) : '';
    if (why) return refuse(`the run file cannot be written (${why}), so run ${run.id} ends here: by the file ${openOf(run)}. Say what is done and what is left`);
    sayRun(run, []);
    printNext(run, true);
}
// The command alone, since a skill puts this line in its fenced block as it stands. The last typed instruction goes along, but not a yes
// that a later 'leave it uncommitted' answered.
function handOffLine(run: Run): string
{
    const words = run.commitFrom === 'asked' && run.commit === 'no' ? '' : run.typedCommit;
    return `/${run.skill}-quality resume${words && ` ${words}`}`;
}
function release(id: string): void
{
    const run = ownRun(id);
    if (typeof run === 'string') return refuse(`the run file ${run}, so no session can go on with run ${id}: go on here, or close with the command for what is left`);
    const why = writeRun(run.root, { ...run, released: new Date().toISOString() });
    if (why) return refuse(`the run file cannot be written (${why}), so no session can go on with run ${id}: ${openOf(run)}. Go on here, or close with the command for them`);
    say(handOffLine(run));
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
export function main(argv: readonly string[]): number
{
    const [command, ...rest] = argv;
    const cut = rest.indexOf('--');
    const flags = cut < 0 ? rest : rest.slice(0, cut);
    const raw = cut < 0 ? '' : rest.slice(cut + 1).join(' ');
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
