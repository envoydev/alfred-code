// Copied into each repo as .claude/kit/scoring-decide.mjs by claude-kit's sync - edit it in claude-kit, never here.
//
// The stop decision of the refining-plans loop, pure: the graded rounds of one run and the settings in, one decision
// out. scoring-next.mjs, beside this file, reads the scores file and the kit settings and prints it. The stops, their
// thresholds and their order are the alfred-code stack's (scorecard-next.mts); level mode is the kit's own (the user's
// ruling, 2026-12-13).
//
//   rounds mode: pass, pass-with-fixes, then stopped at the first of the rounds cap, a rise of under 5, a ceiling
//     under the pass score, under 5 points closable - else revise.
//   level mode: pass, then stopped once `scoringStall` graded rounds in a row brought no progress - else revise. A round is
//     progress when it holds fewer open BLOCKERs or MATERIALs than any round before it, or beats a best total that is under the
//     pass score; a clean draft whose ceiling is under the pass score cannot get better, so it is never progress.
//
// The same file holds the pure parts of the script: the arguments and the scores file's text checked and turned into values.
//
// A stop adds its action: ask while auto-run is off; with auto-run on, rule-blocker when the best round of the run holds
// a BLOCKER, else approve-marked.
import {
    FINDING_SEVERITY, MIN_CLOSABLE_POINTS, MIN_NEW_BEST_GAIN, MIN_ROUND_RISE, SCORING_COUNT_LABEL, SCORING_DECISION,
    SCORING_END, SCORING_LINE_SEPARATOR, SCORING_NEXT_FLAG, STOP_ACTION, STOP_REASON,
} from './constants.mjs';

const openCount = (round, severity) => round.findings.filter((finding) => finding.severity === severity).length;

// The best round of the run: the highest total, the newest on a tie.
function bestRound(rounds)
{
    return rounds.reduce((best, round) => (round.total >= best.total ? round : best));
}

const hasNothingOpen = (round) => openCount(round, FINDING_SEVERITY.blocker) === 0
    && openCount(round, FINDING_SEVERITY.material) === 0;

// A round that cannot get better: nothing open, a total under the pass score, and a ceiling under the pass score too.
const isUnreachable = (round, { passScore, ceiling }) => hasNothingOpen(round) && round.total < passScore && ceiling < passScore;

// The graded rounds in a row, counted back from the newest, that brought no progress (level mode). A round is progress when it
// holds fewer open BLOCKERs, or fewer open MATERIALs, than any round before it, or when the best total before it is under
// `passScore` and its total is MIN_NEW_BEST_GAIN or more over that best. While the newest round is unreachable, so is each
// earlier one with the same state: the scores file keeps no ceiling per round, so the newest ceiling judges them all.
// The run's first round is never counted.
function stallCount(rounds, { passScore, ceiling })
{
    const judgeByCeiling = isUnreachable(rounds.at(-1), { passScore, ceiling });
    let count = 0;
    for (let index = rounds.length - 1; index >= 1; index--)
    {
        const round = rounds[index];
        if (judgeByCeiling && isUnreachable(round, { passScore, ceiling })) { count++; continue; }
        const earlier = rounds.slice(0, index);
        const bestTotal = Math.max(...earlier.map((other) => other.total));
        const fewest = (severity) => Math.min(...earlier.map((other) => openCount(other, severity)));
        const isProgress = openCount(round, FINDING_SEVERITY.blocker) < fewest(FINDING_SEVERITY.blocker)
            || openCount(round, FINDING_SEVERITY.material) < fewest(FINDING_SEVERITY.material)
            || (bestTotal < passScore && round.total >= bestTotal + MIN_NEW_BEST_GAIN);
        if (isProgress) break;
        count++;
    }
    return count;
}

// The reason the loop stops in rounds mode, or null while it goes on.
function roundsStop(rounds, { settings, ceiling, closable, cap })
{
    if (rounds.length >= cap) return STOP_REASON.rounds;
    if (rounds.length > 1 && rounds.at(-1).total - rounds.at(-2).total < MIN_ROUND_RISE) return STOP_REASON.roseUnder5;
    if (ceiling < settings.passScore) return STOP_REASON.ceiling;
    if (closable < MIN_CLOSABLE_POINTS) return STOP_REASON.closable;
    return null;
}

function stopAction(rounds, autoRun)
{
    if (!autoRun) return STOP_ACTION.ask;
    return openCount(bestRound(rounds), FINDING_SEVERITY.blocker) > 0 ? STOP_ACTION.ruleBlocker : STOP_ACTION.approveMarked;
}

// `rounds`: the graded rounds of this run, oldest first, each { total, findings: [{ severity }] }. `settings`: { passScore,
// scoringRounds, scoringEnd, scoringStall, autoRun } with numbers and a boolean. `ceiling` and `closable`: the points the
// newest round could reach and could still close; level mode reads `ceiling` only, for its stall count. `roundLimit`: a
// caller's own limit, `bought`: rounds the user added - both rounds mode only. Returns { line, decision, reason, action, used,
// cap, stall }.
export function decide({ rounds, settings, ceiling = Infinity, closable = Infinity, roundLimit = Infinity, bought = 0 })
{
    const last = rounds.at(-1);
    const isLevel = settings.scoringEnd === SCORING_END.level;
    const cap = Math.min(settings.scoringRounds, roundLimit) + bought;
    const stall = isLevel ? stallCount(rounds, { passScore: settings.passScore, ceiling }) : 0;
    const blockers = openCount(last, FINDING_SEVERITY.blocker);
    const materials = openCount(last, FINDING_SEVERITY.material);
    const isPass = last.total >= settings.passScore && blockers === 0;

    let decision = SCORING_DECISION.revise;
    let reason = null;
    if (isPass && materials === 0) decision = SCORING_DECISION.pass;
    else if (isPass && !isLevel) decision = SCORING_DECISION.passWithFixes;
    else
    {
        reason = isLevel
            ? (stall >= settings.scoringStall ? STOP_REASON.stall : null)
            : roundsStop(rounds, { settings, ceiling, closable, cap });
        if (reason !== null) decision = SCORING_DECISION.stopped;
    }
    const action = reason === null ? null : stopAction(rounds, settings.autoRun);
    const words = reason === null ? [decision] : [decision, reason, action];
    const count = isLevel
        ? `${SCORING_COUNT_LABEL.stall} ${stall}/${settings.scoringStall}`
        : `${SCORING_COUNT_LABEL.rounds} ${rounds.length}/${cap}`;
    return { line: `${words.join(' ')}${SCORING_LINE_SEPARATOR}${count}`, decision, reason, action, used: rounds.length, cap, stall };
}

const FLAG_NAMES = Object.values(SCORING_NEXT_FLAG);
const WHOLE_NUMBER = /^\d+$/;

function wholeNumber(flag, text, minimum)
{
    const number = WHOLE_NUMBER.test(text) ? Number(text) : Number.NaN;
    if (!Number.isSafeInteger(number) || number < minimum) throw new Error(`${flag} is not a whole number of ${minimum} or more: ${text}`);
    return number;
}

function points(flag, text)
{
    const number = text.trim() === '' ? Number.NaN : Number(text);
    if (!Number.isFinite(number) || number < 0) throw new Error(`${flag} is not a number of 0 or more: ${text}`);
    return number;
}

// The arguments of the script: one scores file and the flags, each with a value. Throws a short message on a bad one.
// `needsPoints` is whether --ceiling and --closable are required: they are in rounds mode only, and checked where given.
export function parseArguments(argv, needsPoints)
{
    const positional = [];
    const given = new Map();
    for (let index = 0; index < argv.length; index++)
    {
        const argument = argv[index];
        if (!argument.startsWith('--')) { positional.push(argument); continue; }
        if (!FLAG_NAMES.includes(argument)) throw new Error(`unknown flag ${argument}`);
        if (index + 1 >= argv.length) throw new Error(`${argument} needs a value`);
        if (given.has(argument)) throw new Error(`${argument} is given twice`);
        given.set(argument, argv[++index]);
    }
    if (positional.length !== 1) throw new Error(`name one scores file, not ${positional.length}`);
    for (const flag of [SCORING_NEXT_FLAG.ceiling, SCORING_NEXT_FLAG.closable])
        if (needsPoints && !given.has(flag)) throw new Error(`${flag} is needed in rounds mode`);
    const optional = (flag, read) => (given.has(flag) ? read(given.get(flag)) : undefined);
    return {
        scoresFile: positional[0],
        ceiling: optional(SCORING_NEXT_FLAG.ceiling, (text) => points(SCORING_NEXT_FLAG.ceiling, text)),
        closable: optional(SCORING_NEXT_FLAG.closable, (text) => points(SCORING_NEXT_FLAG.closable, text)),
        first: optional(SCORING_NEXT_FLAG.first, (text) => wholeNumber(SCORING_NEXT_FLAG.first, text, 0)),
        roundLimit: optional(SCORING_NEXT_FLAG.roundLimit, (text) => wholeNumber(SCORING_NEXT_FLAG.roundLimit, text, 1)),
        bought: optional(SCORING_NEXT_FLAG.bought, (text) => wholeNumber(SCORING_NEXT_FLAG.bought, text, 0)),
    };
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// The rounds of a scores file's text, as { round, total, findings } in the file's order, or a thrown message that names `label`.
export function parseRounds(text, label)
{
    let parsed;
    try { parsed = JSON.parse(text); }
    catch { throw new Error(`${label} is not JSON`); }
    if (!isObject(parsed) || !Array.isArray(parsed.rounds) || parsed.rounds.length === 0) throw new Error(`${label} has no rounds`);
    return parsed.rounds.map((entry, position) =>
    {
        const where = `${label}: round entry ${position}`;
        if (!isObject(entry) || !Number.isFinite(entry.round)) throw new Error(`${where} has no round number`);
        if (!Number.isFinite(entry.total)) throw new Error(`${where} has no total`);
        const valid = Array.isArray(entry.findings) && entry.findings.every((finding) => isObject(finding) && typeof finding.severity === 'string');
        if (!valid) throw new Error(`${where} has no findings list of { severity }`);
        return { round: entry.round, total: entry.total, findings: entry.findings };
    });
}

// The rounds of this run: those numbered `first` or more, `first` defaulting to the file's first round.
export function roundsOfRun(rounds, first)
{
    const start = first ?? rounds[0].round;
    const ofRun = rounds.filter((entry) => entry.round >= start);
    if (ofRun.length === 0) throw new Error(`no graded round of this run: nothing from round ${start} on`);
    return ofRun;
}
