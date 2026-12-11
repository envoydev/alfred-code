#!/usr/bin/env node
// Copied into each repo as .claude/kit/plan-time.mjs by claude-kit's sync - edit it in claude-kit, never here.
//
// Writes the `## Time` section of a plan document or a run's ledger from the plan file's steps, as the `solve-task`
// skill's 'The Time section' says:
//
//   node .claude/kit/plan-time.mjs <plan.json> <document.md> [--change '<what changed>'] [--waited <stepId>]... [--now <ISO time>]
//
// Where the document has a `## Time` section, only that section - from its heading through its closing `---` line - is
// replaced. Where it has none, the section goes after the header block (the first `# ` title and the lines before the
// first `## `, `### ` or `---` line), or at the top of a document with no title. A document that does not exist is
// created with the section. Nothing else in the document changes. The change lines already under the table and the
// `(waited)` marks already in it are kept; `--change` adds one line, `--waited` marks a step. `--now` fixes the clock
// for tests. Exits 0, or 1 with the reason on stderr when an argument or the plan file is not usable.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HEADING = '## Time';
const RULE = '---';
const WAITED = '(waited)';
const COLUMNS = '| Step | Estimate | Spent (wall clock) | Left (wall clock) | State |';
const DIVIDER = '|---|---|---|---|---|';
const STATE_TEXT = Object.freeze({ done: 'done', in_progress: 'in progress', pending: 'pending', skipped: 'skipped' });
const CALIBRATION_MIN = 2;
const MS_PER_MIN = 60000;
// A change line the script wrote: `- <date> <time> <what>: total <before> → <after>`. No other bullet is the section's.
const CHANGE_LINE = /^- \d{4}-\d\d-\d\d \d\d:\d\d .*: total .* → /;
// A cell bar, not the `\|` a title's own bar is written as.
const CELL_BAR = /(?<!\\)\|/;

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

// What the existing section says: the ids marked `(waited)`, the Estimate total of its table, and its change lines.
export function readExistingSection(lines)
{
    const waited = new Set();
    const changes = [];
    let total = null;
    for (const line of lines)
    {
        if (CHANGE_LINE.test(line)) { changes.push(line.trimEnd()); continue; }
        if (!line.startsWith('|')) continue;
        const cells = line.split(CELL_BAR).slice(1, -1).map((cell) => cell.trim());
        if (cells.length < 5) continue;
        if (cells[0] === 'Total') { total = cells[1]; continue; }
        if (cells[2].includes(WAITED)) waited.add(cells[0].split(' ')[0]);
    }
    return { waited, changes, total };
}

// The section text, ending with its closing `---` line, with no trailing newline.
export function renderTimeSection({ steps, now, waited = new Set(), existing = null, change = null })
{
    const kept = existing ?? { waited: new Set(), changes: [], total: null };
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
        const title = String(step.title ?? '').replaceAll('|', '\\|');
        const label = title === '' ? step.id : `${step.id} ${title}`;
        return `| ${label} | ${formatMinutes(step.estimateMin)} | ${spentText} | ${left} | ${STATE_TEXT[step.status]} |`;
    });

    const totalRow = `| Total | ${formatMinutes(estimateTotal)} | ${anySpent ? formatMinutes(spentTotal) : '-'} | ${anyLeft ? `≈${formatMinutes(leftTotal)}` : '-'} | ${doneCount}/${counted.length} done |`;
    const ratioLine = live
        ? `Ratio ×${ratioText(ratio)} from ${calibrating.length} done steps.`
        : 'Ratio uncalibrated - estimates as written.';
    const note = `${ratioLine} Spent and Left are wall clock; the alfred-mods Plan tab shows working time. Updated ${formatStamp(now)}.`;

    const changes = [...kept.changes];
    if (change !== null) changes.push(`- ${formatStamp(now)} ${change}: total ${kept.total ?? '-'} → ${formatMinutes(estimateTotal)}`);

    return [HEADING, '', COLUMNS, DIVIDER, ...rows, totalRow, '', note, '', ...(changes.length ? [...changes, ''] : []), RULE].join('\n');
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
            if (marks === null) return false;
            fence = { char: marks[1][0], length: marks[1].length };
            return true;
        }
        if (marks !== null && marks[1][0] === fence.char && marks[1].length >= fence.length && marks[2].trim() === '') fence = null;
        return true;
    });
}

// A line the script writes into its section: blank, a table row, the Ratio and Updated note (hand-wrapped too), a change line.
const isOwnLine = (line) => line.trim() === '' || line.startsWith('|') || CHANGE_LINE.test(line)
    || /^(Ratio |Spent and Left )/.test(line) || /^\d{4}-\d\d-\d\d \d\d:\d\d\.$/.test(line) || /\bUpdated$/.test(line);

// The document with its Time section made or replaced. `documentText` is null for a document that does not exist.
export function applyTimeSection(documentText, options)
{
    if (documentText === null || documentText.trim() === '')
        return `${renderTimeSection(options)}\n`;

    const lines = documentText.split('\n');
    const fenced = fencedLines(lines);
    const open = (test) => (line, index) => !fenced[index] && test(line);

    const at = lines.findIndex(open((line) => line.trimEnd() === HEADING));
    if (at !== -1)
    {
        // The section ends at its first closing rule, or before the first heading of any level. With no closing rule it
        // ends before the first line that is not the script's own, so prose and bullets after it stay.
        let end = lines.length;
        let closed = false;
        let firstForeign = -1;
        for (let index = at + 1; index < lines.length; index += 1)
        {
            if (fenced[index]) { if (firstForeign === -1) firstForeign = index; continue; }
            if (isRule(lines[index])) { end = index + 1; closed = true; break; }
            if (isAnyHeading(lines[index])) { end = index; break; }
            if (firstForeign === -1 && !isOwnLine(lines[index])) firstForeign = index;
        }
        if (!closed && firstForeign !== -1) end = firstForeign;
        const inside = lines.slice(at + 1, end);
        if (closed) for (const line of inside) if (!isOwnLine(line) && !isRule(line)) options.onDrop?.(line);
        const existing = readExistingSection(inside);
        const rest = lines.slice(end);
        // A section with no closing rule of its own was cut before what follows it: keep a blank line between them.
        let tail = rest;
        if (!closed && rest.length > 0 && rest[0] !== '') tail = ['', ...rest];
        else if (!closed && rest.length === 0 && documentText.endsWith('\n')) tail = [''];
        return [...lines.slice(0, at), ...renderTimeSection({ ...options, existing }).split('\n'), ...tail].join('\n');
    }

    const title = lines.findIndex(open((line) => /^# /.test(line)));
    const section = renderTimeSection(options).split('\n');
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
    let change = null;
    let now = null;
    for (let index = 0; index < argv.length; index += 1)
    {
        const argument = argv[index];
        if (argument === '--change' || argument === '--waited' || argument === '--now')
        {
            const value = argv[index + 1];
            if (value === undefined) throw new Error(`${argument} needs a value`);
            index += 1;
            if (argument === '--change') change = value;
            else if (argument === '--waited') waited.push(value);
            else now = value;
        }
        else if (argument.startsWith('--')) throw new Error(`unknown option ${argument}`);
        else positional.push(argument);
    }
    if (positional.length !== 2) throw new Error('usage: plan-time.mjs <plan.json> <document.md> [--change <text>] [--waited <stepId>]... [--now <ISO time>]');
    const date = now === null ? new Date() : new Date(now);
    if (Number.isNaN(date.getTime())) throw new Error(`--now is not a time: ${now}`);
    return { planFile: positional[0], documentFile: positional[1], waited, change, now: date };
}

function readPlanSteps(planFile)
{
    let plan;
    try { plan = JSON.parse(fs.readFileSync(planFile, 'utf8')); }
    catch (err) { throw new Error(`cannot read the plan file ${planFile}: ${err.message}`); }
    if (!Array.isArray(plan?.steps)) throw new Error(`the plan file ${planFile} has no steps[]`);
    for (const step of plan.steps)
    {
        if (typeof step?.id !== 'string' || !Object.hasOwn(STATE_TEXT, step.status) || typeof step.estimateMin !== 'number')
            throw new Error(`the plan file ${planFile} has a step with no id, a known status or an estimateMin`);
    }
    return plan.steps;
}

function main(argv)
{
    const { planFile, documentFile, waited, change, now } = parseArguments(argv);
    const steps = readPlanSteps(planFile);
    for (const id of waited)
        if (!steps.some((step) => step.id === id)) throw new Error(`--waited names ${id}, which is not a step of the plan`);

    let documentText = null;
    try { documentText = fs.readFileSync(documentFile, 'utf8'); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }

    const onDrop = (line) => console.error(`plan-time: dropped from the ${HEADING} section: ${line}`);
    const result = applyTimeSection(documentText, { steps, now, waited: new Set(waited), change, onDrop });
    fs.mkdirSync(path.dirname(path.resolve(documentFile)), { recursive: true });
    fs.writeFileSync(documentFile, result);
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
