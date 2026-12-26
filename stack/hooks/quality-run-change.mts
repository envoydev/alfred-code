// quality-run-change.mts - the steps of `set <run id>`: the run's mode and commit answer, and what a unit came to.
import { withAnswer } from './quality-run-answers.mts';
import { MAX_NOTE, MAX_ROUNDS, TESTS_PART } from './quality-run-constants.mts';
import { sayState } from './quality-run-lines.mts';
import { notWritten, refuse, say, tidy, verdictAsk } from './quality-run-output.mts';
import { unwritable, writeRun } from './quality-run-store.mts';
import type { Run, Unit } from './quality-run-types.mts';
import { recordVerdict, unsaid } from './quality-run-verdict.mts';

// Where the write fails the whole list goes behind the note, with what this call was told.
export function save(run: Run): boolean
{
    const why = writeRun(run.root, run, say);
    if (why) { say(notWritten(why)); sayState(run, true, true); }
    return !why;
}

// The word behind a flag, '' where nothing stands there; undefined without the flag.
function valueOf(words: readonly string[], flag: string): string | undefined
{
    const at = words.indexOf(flag);
    return at < 0 ? undefined : words[at + 1] ?? '';
}

// ---- the run ------------------------------------------------------------------------------------------------------
function setMode(run: Run, words: readonly string[]): void
{
    const mode = valueOf(words, '--mode');
    if (mode !== undefined && mode !== 'DELEGATED' && mode !== 'INLINE') return refuse('--mode takes DELEGATED or INLINE');
    if (!mode && !run.mode) return refuse('the run has no mode yet: store it with --mode first, so a run that stops here is asked again');
    if (mode) { Object.assign(run, { mode, modeSaid: tidy(valueOf(words, '--said') ?? '') }); say(`mode: ${mode}`); }
    if (words.at(-1) === '--opened') { run.opened = true; say('opening: done'); }
}
function setCommit(run: Run, commit: string): void
{
    if (commit !== 'yes' && commit !== 'no') return refuse('--commit takes yes or no');
    run.commit = commit;
    run.commitFrom = 'asked';
    say(`commit: asked ${commit}`);
}

// ---- a unit -------------------------------------------------------------------------------------------------------
interface Step { run: Run; unit: Unit; value: string; words: readonly string[] }
function setVerdict({ run, unit, value }: Step): void
{
    const why = recordVerdict(run, unit, value);
    if (why) return refuse(why);
    say(`unit ${unit.n}: verdict ${value}`);
}
function setAnswer({ run, unit, value, words }: Step): void
{
    unit.answers = withAnswer(unit, run.skill, value, tidy(words.slice(words.indexOf('--answer') + 2).join(' ')));
    say(`unit ${unit.n}: answers ${unit.answers.join(', ')}`);
}
// The test runner of a project that has none, before its other units. Its end clears the baseline: the unit's own turn takes a new one.
function setFirst({ run, unit, value }: Step): void
{
    if (run.skill !== 'loop' || unit.part !== TESTS_PART || !['', 'done'].includes(value)) return refuse('--first takes the tests unit of a loop, and \'done\' behind it once the runner stands');
    unit.first = !value;
    if (value) { unit.baseline = ''; unsaid(unit); }
    say(`unit ${unit.n}: ${value ? 'open, in its own turn' : 'first, for the test runner'}`);
}
function setBaseline({ unit, value }: Step): void
{
    if (!/^[0-9a-f]{7,64}$/i.test(value)) return refuse('--baseline takes a commit sha');
    unit.baseline = value;
    unsaid(unit);
    say(`baseline ${value}`);
}
function setRound({ unit, value }: Step): void
{
    const round = /^\d$/.test(value) ? Number(value) : 0;
    if (round < 1 || round > MAX_ROUNDS) return refuse(`--round takes 1 to ${MAX_ROUNDS}: the cap holds over all sessions`);
    if (round < unit.round) return refuse(`unit ${unit.n} is at round ${unit.round}: a lower round is refused, since the cap holds over all sessions`);
    unit.round = round;
    unsaid(unit);
    say(`round ${round}`);
}
// What the unit still holds open, kept for a session that takes the run over.
function setNote(unit: Unit, note: string): void
{
    if (unit.state !== 'open') return refuse(`unit ${unit.n} is ${unit.state}: --note alone goes on an open unit`);
    unit.note = note;
    say(`unit ${unit.n}: noted`);
}
function setState(run: Run, unit: Unit, state: string | undefined, note: string): void
{
    if (state !== 'done' && state !== 'blocked' && state !== 'skipped') return refuse('set takes done, blocked or skipped, --note <text>, --baseline <sha>, --round <k> or --answer <kind>');
    // Where the file takes no write, no verdict could be recorded: the step goes on to say so, with the whole list.
    if (state === 'done' && run.skill === 'loop' && !unit.verdict && !unwritable(run.root)) return refuse(`unit ${unit.n} has no verdict: record it first - ${verdictAsk(run, unit.n)}`);
    if (state !== 'done') unsaid(unit);
    unit.state = state;
    unit.note = note;
    say(`unit ${unit.n}: ${state}`);
}
// The steps a flag names. A call holds one of them; with two, the first of this list counts.
const STEPS: readonly (readonly [string, (step: Step) => void])[] = [['--verdict', setVerdict], ['--answer', setAnswer], ['--first', setFirst], ['--baseline', setBaseline], ['--round', setRound]];
function changeUnit(run: Run, words: readonly string[]): void
{
    const unit = run.units.find((u) => String(u.n) === words[0]);
    if (!unit) return refuse(`run ${run.id} has no unit ${String(words[0])}: it has 1 to ${run.units.length}`);
    const note = tidy(valueOf(words, '--note') ?? '');
    if (note.length > MAX_NOTE) return refuse(`--note takes ${MAX_NOTE} characters at most, this one has ${note.length}: say it shorter`);
    for (const [flag, step] of STEPS)
    {
        const value = valueOf(words, flag);
        if (value !== undefined) return step({ run, unit, value, words });
    }
    if (words[1] === '--note') return setNote(unit, note);
    setState(run, unit, words[1], note);
}
export function changeRun(run: Run, words: readonly string[]): void
{
    const commit = valueOf(words, '--commit');
    if (valueOf(words, '--mode') !== undefined || words[0] === '--opened') setMode(run, words);
    else if (commit !== undefined) setCommit(run, commit);
    else changeUnit(run, words);
    save(run);
}
