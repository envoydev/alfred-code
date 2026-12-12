#!/usr/bin/env node
// Copied into each repo as .claude/kit/plan-time.mjs by claude-kit's sync - edit it in claude-kit, never here.
//
// Writes the `## Time` section of a plan document or a run's ledger from the plan file's steps, as the `solve-task`
// skill's 'The Time section' says:
//
//   node .claude/kit/plan-time.mjs <plan.json> <document.md> [--start <id>] [--done <id>] [--skip <id>]...
//     [--change '<what changed>'] [--waited <stepId>]... [--now <ISO time>]
//
// Where the document has a `## Time` section, only that section - from its heading through its closing `---` line - is
// replaced. Where it has none, the section goes after the header block (the first `# ` title and the lines before the
// first `## `, `### ` or `---` line), or at the top of a document with no title. A document that does not exist is
// created with the section. Nothing else in the document changes. `--start <id>`, `--done <id>` and `--skip <id>` (any
// number, applied in the order given) first set those steps' state in the plan file from the clock - `startedAt` on a
// start, `doneAt` on a done, no time on a skip - and rewrite the whole file, with `updatedAt`, through a temp file and a
// rename; a flag that does not fit the step's state refuses the whole call. Without these flags the plan file is only read.
// A call is a retry when the table already shows, in one row for each step a flag names, the state that flag gives while
// the plan file still holds another, as after a failed plan write: a `--change` text that the last change line already
// holds, with the same total, then adds no second line (the rule is in plan-time-retry.mjs, which sits beside this file). On stdout the call prints one line for each flag, then the table row of each step a flag names, the Total row
// and the change line it added - never another line of the document. A line dropped from the section goes to stderr,
// with its control characters removed. The plan file must be a `.json` file under `.alfred-mods/plans/` and the
// document a `.md` file under `docs/superpowers/`, both in the project (the git top-level of the working folder, else
// the working folder); any other path, a `..` segment, a symlink that leads out, a hard link, a name that differs only
// in case from an existing one and a `--change` text with a control character or a line separator are refused, with
// nothing read, written or made. The folders of a new document are made. The change lines already under the table and the `(waited)` marks
// already in it are kept; `--change` adds one line, `--waited` marks a step. `--now` fixes the clock for tests. Exits 0,
// or 1 with the reason on stderr when an argument or the plan file is not usable.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATE_TEXT, addRow, isRetry, outputLines, repeatsLastChange, totalCellOf } from './plan-time-retry.mjs';

const HEADING = '## Time';
const RULE = '---';
const WAITED = '(waited)';
const COLUMNS = '| Step | Estimate | Spent (wall clock) | Left (wall clock) | State |';
const DIVIDER = '|---|---|---|---|---|';
const CALIBRATION_MIN = 2;
const MS_PER_MIN = 60000;
// The most a step's estimate may be: a larger figure makes `formatMinutes` write an exponent the retry rule cannot read.
const MAX_ESTIMATE_MIN = 100000;
// The flags that set a step's state from the clock, and the state each one names.
const ACTION_FLAGS = Object.freeze({ '--start': 'start', '--done': 'done', '--skip': 'skip' });
// The only places the script reads a plan file from and writes a document to, under the project root.
const PLAN_FOLDER = ['.alfred-mods', 'plans'];
const DOCUMENT_FOLDER = ['docs', 'superpowers'];
// A change line the script wrote: `- <date> <time> <what>: total <before> → <after>`. No other bullet is the section's.
const CHANGE_LINE = /^- \d{4}-\d\d-\d\d \d\d:\d\d .*: total .* → /;
// A cell bar, not the `\|` a title's own bar is written as.
const CELL_BAR = /(?<!\\)\|/;

// Text from the plan file as one line of a table row: line breaks and tabs become spaces, other control characters go.
// A `--change` text with one of these, or a line separator, is refused.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
function cleanText(value)
{
    return String(value).replace(/[\r\n\t\u2028\u2029]/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
}

// Minutes as text: `<1m` under a minute, then `45m`, `1h 5m`, `1h`, rounded to the nearest minute.
export function formatMinutes(minutes)
{
    if (minutes < 1) return '<1m';
    const whole = Math.round(minutes);
    if (whole < 60) return `${whole}m`;
    const rest = whole % 60;
    return rest === 0 ? `${Math.floor(whole / 60)}h` : `${Math.floor(whole / 60)}h ${rest}m`;
}

// `YYYY-MM-DD HH:MM` in UTC.
export function formatStamp(date)
{
    return date.toISOString().slice(0, 16).replace('T', ' ');
}

// As the alfred-mods Plan tab shows it: one decimal, or the first significant digit under 0.1, never '×0.0'.
function ratioText(ratio)
{
    return ratio >= 0.1 ? ratio.toFixed(1) : ratio.toPrecision(1);
}

function minutesBetween(from, to)
{
    return Math.max(0, (Date.parse(to) - Date.parse(from)) / MS_PER_MIN);
}

function isTimestamp(value)
{
    return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

// The Spent figure of a step in minutes, or null before the step has a start (or a finish, when it is done).
function spentOf(step, now)
{
    if (!isTimestamp(step.startedAt)) return null;
    if (step.status === 'done') return isTimestamp(step.doneAt) ? minutesBetween(step.startedAt, step.doneAt) : null;
    if (step.status === 'in_progress') return minutesBetween(step.startedAt, now.toISOString());
    return null;
}

// The cells of a table row of the script's own shape, five columns; null for any other line.
function tableCells(line)
{
    if (!line.startsWith('|')) return null;
    const cells = line.split(CELL_BAR).slice(1, -1).map((cell) => cell.trim());
    return cells.length === 5 ? cells : null;
}

// What the existing section says: the ids marked `(waited)`, the Estimate total of its table (null when it is not a
// time), its change lines and each step row - its label and state text - in a list by step id.
export function readExistingSection(lines)
{
    const waited = new Set();
    const changes = [];
    const rows = new Map();
    let total = null;
    for (const line of lines)
    {
        if (CHANGE_LINE.test(line)) { changes.push(line.trimEnd()); continue; }
        const cells = tableCells(line);
        if (cells === null) continue;
        if (cells[0] === 'Total') { total = totalCellOf(cells[1]); continue; }
        if (cells[2].includes(WAITED)) waited.add(cells[0].split(' ')[0]);
        addRow(rows, cells);
    }
    return { waited, changes, total, rows };
}

// The first cell of a step's table row: its id, then its title with no line break or control character and a bar escaped.
const rowLabel = (step) => [cleanText(step.id), cleanText(step.title ?? '').replaceAll('|', '\\|')].filter(Boolean).join(' ');

// The section text, ending with its closing `---` line, with no trailing newline.
export function renderTimeSection(options)
{
    return buildTimeSection(options).text;
}

// The section as `renderTimeSection` gives it, and the lines of it a call prints: `rows` is each step's table row by
// step id, `totalRow` the Total row, and `addedChange` the change line this call added, or null.
export function buildTimeSection({ steps, now, waited = new Set(), existing = null, change = null, retry = false })
{
    const kept = existing ?? { waited: new Set(), changes: [], total: null, rows: new Map() };
    const marked = new Set([...kept.waited, ...waited]);

    const counted = steps.filter((step) => step.status !== 'skipped');
    const estimateTotal = counted.reduce((sum, step) => sum + step.estimateMin, 0);

    const calibrating = steps.filter((step) => step.status === 'done' && !marked.has(step.id) && spentOf(step, now) !== null);
    const live = calibrating.length >= CALIBRATION_MIN;
    const calibratedEstimate = calibrating.reduce((sum, step) => sum + step.estimateMin, 0);
    const ratio = live && calibratedEstimate > 0
        ? calibrating.reduce((sum, step) => sum + spentOf(step, now), 0) / calibratedEstimate
        : 1;

    let spentTotal = 0;
    let anySpent = false;
    let leftTotal = 0;
    let anyLeft = false;
    let doneCount = 0;
    const rowsById = new Map();
    const rows = steps.map((step) =>
    {
        const spent = spentOf(step, now);
        if (spent !== null) { spentTotal += spent; anySpent = true; }
        if (step.status === 'done') doneCount += 1;
        let left = '-';
        if (step.status === 'pending')
        {
            const forecast = step.estimateMin * ratio;
            leftTotal += forecast;
            anyLeft = true;
            left = `≈${formatMinutes(forecast)}`;
        }
        else if (step.status === 'in_progress')
        {
            const forecast = step.estimateMin * ratio;
            const remaining = forecast - (spent ?? 0);
            if (remaining >= 0) { leftTotal += remaining; anyLeft = true; left = `≈${formatMinutes(remaining)}`; }
            else left = `over by ${formatMinutes(-remaining)}`;
        }
        const spentText = spent === null ? '-' : `${formatMinutes(spent)}${marked.has(step.id) ? ` ${WAITED}` : ''}`;
        const row = `| ${rowLabel(step)} | ${formatMinutes(step.estimateMin)} | ${spentText} | ${left} | ${STATE_TEXT[step.status]} |`;
        rowsById.set(step.id, row);
        return row;
    });

    const totalRow = `| Total | ${formatMinutes(estimateTotal)} | ${anySpent ? formatMinutes(spentTotal) : '-'} | ${anyLeft ? `≈${formatMinutes(leftTotal)}` : '-'} | ${doneCount}/${counted.length} done |`;
    const ratioLine = live
        ? `Ratio ×${ratioText(ratio)} from ${calibrating.length} done steps.`
        : 'Ratio uncalibrated - estimates as written.';
    const note = `${ratioLine} Spent and Left are wall clock; the alfred-mods Plan tab shows working time. Updated ${formatStamp(now)}.`;

    const changes = [...kept.changes];
    const total = formatMinutes(estimateTotal);
    const repeat = repeatsLastChange({ retry, change, lastChange: kept.changes.at(-1) ?? null, total });
    let addedChange = null;
    if (change !== null && !repeat)
    {
        addedChange = `- ${formatStamp(now)} ${change}: total ${kept.total ?? '-'} → ${total}`;
        changes.push(addedChange);
    }

    const text = [HEADING, '', COLUMNS, DIVIDER, ...rows, totalRow, '', note, '', ...(changes.length ? [...changes, ''] : []), RULE].join('\n');
    return { text, rows: rowsById, totalRow, addedChange };
}

const isRule = (line) => line.trimEnd() === RULE;
const isSectionHeading = (line) => /^#{2,3} /.test(line);
const isAnyHeading = (line) => /^#{1,6} /.test(line);

// Which lines sit in a fenced code block (the fence lines too): a heading or a rule there is not the document's own.
// A fence closes on a bare fence of the same character, at least as long as the opening one, with no info string.
function fencedLines(lines)
{
    let fence = null;
    return lines.map((line) =>
    {
        const marks = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
        if (fence === null)
        {
            // A backtick fence's info string has no backtick: a line that starts with inline code opens nothing.
            if (marks === null || (marks[1][0] === '`' && marks[2].includes('`'))) return false;
            fence = { char: marks[1][0], length: marks[1].length };
            return true;
        }
        if (marks !== null && marks[1][0] === fence.char && marks[1].length >= fence.length && marks[2].trim() === '') fence = null;
        return true;
    });
}

// The note the script writes under the table, whole. A hand-wrapped copy of it, joined on spaces, is the same note.
const NOTE = /^Ratio (?:×\d+(?:\.\d+)? from \d+ done steps\.|uncalibrated - estimates as written\.) Spent and Left are wall clock; the alfred-mods Plan tab shows working time\. Updated \d{4}-\d\d-\d\d \d\d:\d\d\.$/;
const NOTE_LINES = 3;

// How many lines from `index` are the script's note: 0 when they are not exactly that note.
function noteSpan(lines, fenced, index)
{
    let joined = '';
    for (let count = 1; count <= NOTE_LINES && index + count <= lines.length; count += 1)
    {
        const at = index + count - 1;
        const line = lines[at];
        if (fenced[at] || line.trim() === '' || (count > 1 && /^(\||- |#|---\s*$)/.test(line))) return 0;
        joined = `${joined} ${line.trim()}`.trim().replace(/\s+/g, ' ');
        if (NOTE.test(joined)) return count;
    }
    return 0;
}

// The document with its Time section made or replaced. `documentText` is null for a document that does not exist.
// `options.actions` and `options.before` (the plan's steps before the flags) let it tell a retry from a first call.
// `options.onBuilt` gets the parts of the section it wrote, as `buildTimeSection` returns them.
export function applyTimeSection(documentText, options)
{
    // The section text, and the built parts of it handed to `options.onBuilt` for the lines a call prints.
    const render = (extra = {}) =>
    {
        const built = buildTimeSection({ ...options, ...extra });
        options.onBuilt?.(built);
        return built.text;
    };
    if (documentText === null || documentText.trim() === '')
        return `${render()}\n`;

    const lines = documentText.split('\n');
    const fenced = fencedLines(lines);
    const open = (test) => (line, index) => !fenced[index] && test(line);

    const at = lines.findIndex(open((line) => line.trimEnd() === HEADING));
    if (at !== -1)
    {
        // The section ends at a closing rule that comes right after a line of the script's own, else before the first
        // heading of any level or the first line that is not the script's own, so prose and bullets after it stay. A line
        // is the script's own only when it is exactly what the script writes: its header row and the rows under it, its
        // note, a dated change line.
        let stop = lines.length;
        let closed = false;
        let lastOwn = true;
        let inTable = false;
        const own = [];
        const foreign = [];
        for (let index = at + 1; index < lines.length; index += 1)
        {
            const line = lines[index];
            if (!fenced[index])
            {
                if (isRule(line))
                {
                    stop = lastOwn ? index + 1 : index;
                    closed = lastOwn;
                    break;
                }
                if (isAnyHeading(line)) { stop = index; break; }
                if (line.trim() === '') { inTable = false; continue; }
                let span = 0;
                if (line.trimEnd() === COLUMNS) { span = 1; inTable = true; }
                else if (inTable && (line.trimEnd() === DIVIDER || tableCells(line) !== null)) span = 1;
                else
                {
                    inTable = false;
                    if (CHANGE_LINE.test(line)) span = 1;
                    else if (line.startsWith('Ratio ')) span = noteSpan(lines, fenced, index);
                }
                if (span > 0)
                {
                    for (let offset = 0; offset < span; offset += 1) own.push({ index: index + offset, line: lines[index + offset] });
                    lastOwn = true;
                    index += span - 1;
                    continue;
                }
            }
            foreign.push({ index, line });
            lastOwn = false;
            inTable = false;
        }
        const end = closed || foreign.length === 0 ? stop : foreign[0].index;
        for (const item of foreign) if (item.index < end) options.onDrop?.(item.line);
        const existing = readExistingSection(own.filter((item) => item.index < end).map((item) => item.line));
        const rest = lines.slice(end);
        // A section with no closing rule of its own was cut before what follows it: keep a blank line between them.
        let tail = rest;
        if (!closed && rest.length > 0 && rest[0] !== '') tail = ['', ...rest];
        else if (!closed && rest.length === 0 && documentText.endsWith('\n')) tail = [''];
        const retry = isRetry({ actions: options.actions ?? [], steps: options.before ?? [], rows: existing.rows });
        return [...lines.slice(0, at), ...render({ existing, retry }).split('\n'), ...tail].join('\n');
    }

    const title = lines.findIndex(open((line) => /^# /.test(line)));
    const section = render().split('\n');
    if (title === -1) return [...section, '', ...lines].join('\n');

    let cut = lines.findIndex((line, index) => index > title && !fenced[index] && (isSectionHeading(line) || isRule(line)));
    if (cut === -1) cut = lines.length;
    const head = lines.slice(0, cut);
    while (head.length > 0 && head[head.length - 1].trim() === '') head.pop();
    const rest = lines.slice(cut);
    return [...head, '', ...section, ...(rest.length > 0 ? ['', ...rest] : [''])].join('\n');
}

function parseArguments(argv)
{
    const positional = [];
    const waited = [];
    const actions = [];
    let change = null;
    let now = null;
    for (let index = 0; index < argv.length; index += 1)
    {
        const argument = argv[index];
        if (argument === '--change' || argument === '--waited' || argument === '--now' || Object.hasOwn(ACTION_FLAGS, argument))
        {
            const value = argv[index + 1];
            if (value === undefined) throw new Error(`${argument} needs a value`);
            index += 1;
            if (argument === '--change')
            {
                if (CONTROL.test(value)) throw new Error('the --change text has a control character');
                change = value;
            }
            else if (argument === '--waited') waited.push(value);
            else if (Object.hasOwn(ACTION_FLAGS, argument)) actions.push({ kind: ACTION_FLAGS[argument], id: value });
            else now = value;
        }
        else if (argument.startsWith('--')) throw new Error(`unknown option ${argument}`);
        else positional.push(argument);
    }
    if (positional.length !== 2) throw new Error('usage: plan-time.mjs <plan.json> <document.md> [--start <id>] [--done <id>] [--skip <id>] [--change <text>] [--waited <id>]... [--now <ISO time>]');
    if (now !== null && actions.length > 0 && process.env.PLAN_TIME_TEST_NOW !== '1')
        throw new Error('--now is for tests: a state flag takes its time from the clock');
    const date = now === null ? new Date() : new Date(now);
    if (Number.isNaN(date.getTime())) throw new Error(`--now is not a time: ${now}`);
    return { planFile: positional[0], documentFile: positional[1], waited, change, actions, now: date };
}

// The folder the script may work in: the git top-level of the working folder, else the working folder, as a real path.
function projectRoot(cwd)
{
    const git = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
    const top = git.status === 0 && git.stdout.trim() !== '' ? git.stdout.trim() : cwd;
    return fs.realpathSync.native(top);
}

// The real path of a file that may not exist yet: its nearest existing folder resolved by the system, which gives the
// true case of each existing name, then the new names. A new name that differs only in case from an existing one, and
// a link that points nowhere, are refused: either could land the write in a place the caller did not name.
function realPathOf(target)
{
    const tail = [];
    let current = target;
    for (;;)
    {
        let real;
        try { real = fs.realpathSync.native(current); }
        catch (err)
        {
            if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err;
            try { fs.lstatSync(current); throw new Error('a link that points nowhere'); }
            catch (inner) { if (inner.code !== 'ENOENT' && inner.code !== 'ENOTDIR') throw inner; }
            const parent = path.dirname(current);
            if (parent === current) return target;
            tail.push(path.basename(current));
            current = parent;
            continue;
        }
        if (tail.length > 0)
        {
            const first = tail[tail.length - 1];
            if (fs.readdirSync(real).some((name) => name !== first && name.toLowerCase() === first.toLowerCase()))
                throw new Error(`a new name that differs only in case from an existing one: ${first}`);
        }
        return path.join(real, ...[...tail].reverse());
    }
}

// The real path of an argument the script may use: a file with the given extension under `prefix` of the project root
// (a list of folder names, compared exactly), with no `..` in what was typed and no second hard link on an existing
// file. Throws a short message, never a file's content.
function checkedPath(label, argument, extension, prefix, root, cwd)
{
    if (argument.split(/[\\/]/).includes('..')) throw new Error(`the ${label} has a .. segment: ${argument}`);
    const wanted = `the ${label} must be a ${extension} file: ${argument}`;
    const absolute = path.resolve(cwd, argument);
    if (!absolute.endsWith(extension)) throw new Error(wanted);
    const real = realPathOf(absolute);
    if (!real.endsWith(extension)) throw new Error(wanted);
    const parts = path.relative(root, real).split(path.sep);
    if (parts.length <= prefix.length || !prefix.every((name, position) => parts[position] === name) || parts.some((part) => part === '' || part === '.' || part === '..'))
        throw new Error(`the ${label} is outside ${prefix.join('/')}: ${argument}`);
    let info = null;
    try { info = fs.statSync(real); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
    if (info !== null && !info.isFile()) throw new Error(`the ${label} is not a file: ${argument}`);
    if (info !== null && info.nlink > 1) throw new Error(`the ${label} is a hard link: ${argument}`);
    return real;
}

// The plan file read and checked: its steps need an id with no whitespace, bar, backslash or control character (the
// id is written into a table row), that no other step has and that is not `Total`, a known status and an estimate.
function readPlan(planFile)
{
    let text;
    try { text = fs.readFileSync(planFile, 'utf8'); }
    catch { throw new Error(`cannot read the plan file ${planFile}`); }
    let plan;
    try { plan = JSON.parse(text); }
    catch { throw new Error(`the plan file is not valid JSON: ${planFile}`); }
    if (!Array.isArray(plan?.steps)) throw new Error(`the plan file ${planFile} has no steps[]`);
    const seen = new Set();
    for (const step of plan.steps)
    {
        if (typeof step?.id !== 'string' || !Object.hasOwn(STATE_TEXT, step.status) || typeof step.estimateMin !== 'number')
            throw new Error(`the plan file ${planFile} has a step with no id, a known status or an estimateMin`);
        if (!(step.estimateMin >= 0 && step.estimateMin <= MAX_ESTIMATE_MIN)) throw new Error(`the plan file ${planFile} has a step whose estimateMin is not a number from 0 to ${MAX_ESTIMATE_MIN}`);
        if (step.id === '' || /[\s|\\\u0000-\u001f\u007f-\u009f]/.test(step.id))
            throw new Error(`the plan file ${planFile} has a step id with whitespace, a bar, a backslash or a control character`);
        if (step.id === 'Total') throw new Error(`the plan file ${planFile} has the step id Total, which the table's last row uses`);
        if (seen.has(step.id)) throw new Error(`the plan file ${planFile} has two steps with the id ${step.id}`);
        seen.add(step.id);
    }
    return plan;
}

// The time as the plan file writes it: UTC, to the second.
const planTime = (date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

// Applies --start, --done and --skip in order to a copy of the steps, refusing any that does not fit the step's state.
// Only a pending step starts, only a running step ends, a pending or running step is skipped, and a step takes one flag
// per call - except that --start may be followed by --done for the same step.
function applyActions(steps, actions, now)
{
    const stamp = planTime(now);
    const flagged = new Map();
    for (const { kind, id } of actions)
    {
        const step = steps.find((candidate) => candidate.id === id);
        if (step === undefined) throw new Error(`--${kind} names ${id}, which is not a step of the plan`);
        const earlier = flagged.get(id);
        if (earlier !== undefined && !(earlier === 'start' && kind === 'done'))
            throw new Error(`--${kind} ${id} conflicts with --${earlier} ${id} in the same call`);
        flagged.set(id, kind);
        if (kind === 'start')
        {
            if (step.status !== 'pending') throw new Error(`--start ${id}: the step is already ${STATE_TEXT[step.status]}`);
            step.status = 'in_progress';
            step.startedAt = stamp;
        }
        else if (kind === 'done')
        {
            if (step.status === 'pending') throw new Error(`--done ${id}: the step never started`);
            if (step.status !== 'in_progress') throw new Error(`--done ${id}: the step is already ${STATE_TEXT[step.status]}`);
            step.status = 'done';
            step.doneAt = stamp;
        }
        else
        {
            if (step.status !== 'pending' && step.status !== 'in_progress') throw new Error(`--skip ${id}: the step is already ${STATE_TEXT[step.status]}`);
            step.status = 'skipped';
        }
    }
}

// A plan file the script may rewrite: the same checks as a read, and neither a link nor a path that goes through one.
function checkedWritablePlan(argument, root, cwd)
{
    const real = checkedPath('plan file', argument, '.json', PLAN_FOLDER, root, cwd);
    let isLink = false;
    try { isLink = fs.lstatSync(real).isSymbolicLink(); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
    if (isLink || real !== path.resolve(cwd, argument))
        throw new Error(`the plan file is, or goes through, a link: ${argument}`);
    return real;
}

// Writes the text to a temp file in the target's folder, then renames it over the target, which keeps the target's mode.
// The temp file is created with `wx`, so a name already taken - a file, a link, a folder - stops the call and is left
// as it is; the temp file is removed only when this call made it and the rename did not move it.
export function writeFileAtomic(target, text, tempName = `.${path.basename(target)}.${randomBytes(6).toString('hex')}.tmp`)
{
    const temp = path.join(path.dirname(target), tempName);
    let mode;
    try { mode = fs.statSync(target).mode & 0o777; }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
    let descriptor;
    try { descriptor = fs.openSync(temp, 'wx', mode ?? 0o666); }
    catch (err)
    {
        if (err.code === 'EEXIST') throw new Error(`the temp file ${tempName} already exists, and was left as it is`);
        throw err;
    }
    let moved = false;
    try
    {
        try { if (mode !== undefined) fs.fchmodSync(descriptor, mode); }
        catch { /* a system with no file modes keeps its own */ }
        fs.writeSync(descriptor, text);
        fs.closeSync(descriptor);
        descriptor = undefined;
        fs.renameSync(temp, target);
        moved = true;
    }
    finally
    {
        if (descriptor !== undefined) fs.closeSync(descriptor);
        if (!moved) fs.rmSync(temp, { force: true });
    }
}

function main(argv)
{
    const { planFile, documentFile, waited, change, actions, now } = parseArguments(argv);
    const cwd = fs.realpathSync.native(process.cwd());
    const root = projectRoot(cwd);
    const planPath = actions.length > 0 ? checkedWritablePlan(planFile, root, cwd) : checkedPath('plan file', planFile, '.json', PLAN_FOLDER, root, cwd);
    const documentPath = checkedPath('document', documentFile, '.md', DOCUMENT_FOLDER, root, cwd);
    const plan = readPlan(planPath);
    const steps = plan.steps;
    for (const id of waited)
        if (!steps.some((step) => step.id === id)) throw new Error(`--waited names ${id}, which is not a step of the plan`);
    // `tableCells` trims a cell, so the label to match is trimmed the same way: the row text itself stays as written.
    const before = steps.map((step) => ({ id: step.id, status: step.status, label: rowLabel(step).trim() }));
    if (actions.length > 0)
    {
        applyActions(steps, actions, now);
        plan.updatedAt = planTime(now);
    }

    let documentText = null;
    try { documentText = fs.readFileSync(documentPath, 'utf8'); }
    catch (err) { if (err.code !== 'ENOENT') throw new Error(`cannot read the document ${documentFile}`); }

    const onDrop = (line) => console.error(`plan-time: dropped from the ${HEADING} section: ${cleanText(line)}`);
    let built = null;
    const result = applyTimeSection(documentText, { steps, now, waited: new Set(waited), change, onDrop, actions, before, onBuilt: (parts) => { built = parts; } });
    // The document goes first: a call that fails there has changed nothing, so it can run again.
    try
    {
        fs.mkdirSync(path.dirname(documentPath), { recursive: true });
        fs.writeFileSync(documentPath, result);
    }
    catch { throw new Error(`cannot write the document ${documentFile}`); }
    if (actions.length > 0) writeFileAtomic(planPath, `${JSON.stringify(plan, null, 2)}\n`);
    for (const { kind, id } of actions) console.log(`plan-time: ${id} ${kind === 'start' ? 'started' : kind === 'done' ? 'done' : 'skipped'}`);
    for (const line of outputLines(built, actions)) console.log(line);
    console.log(`plan-time: wrote the ${HEADING} section of ${documentFile} (${steps.length} steps)`);
}

// True when this file is the script node runs; a path that cannot be resolved means it is only imported.
function isMainModule()
{
    try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); }
    catch { return false; }
}

if (isMainModule())
{
    try { main(process.argv.slice(2)); }
    catch (err) { console.error(`plan-time: ${err.message}`); process.exitCode = 1; }
}
