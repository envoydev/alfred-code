// Copied into each repo as .claude/kit/plan-time-retry.mjs by claude-kit's sync - edit it in claude-kit, never here.
//
// The retry rule and the output lines of plan-time.mjs, which imports this file. It imports nothing, and nothing in it
// reads or writes a file. A call is a retry when the plan file's write failed after the document's, so the same call
// runs again: its `--change` line must not be added a second time.

export const STATE_TEXT = Object.freeze({ done: 'done', in_progress: 'in progress', pending: 'pending', skipped: 'skipped' });
// The state a flag gives a step.
const ACTION_STATE = Object.freeze({ start: 'in_progress', done: 'done', skip: 'skipped' });
// An Estimate figure as the script writes it: `<1m`, `45m`, `1h`, `1h 5m`.
const MINUTES_TEXT = '(<1m|\\d+m|\\d+h(?: \\d+m)?)';
const TOTAL_CELL = new RegExp(`^${MINUTES_TEXT}$`);
// A change line: its stamp, its text up to the last `: total `, and its after-total.
const CHANGE_PARTS = new RegExp(`^- (\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d) (.*): total [^→]* → ${MINUTES_TEXT}$`);
const UPDATED_STAMP = /(?:^| )Updated (\d{4}-\d\d-\d\d \d\d:\d\d)\.$/;

// The Total row's Estimate cell when it has the shape the script writes, else null: no other text of the document
// reaches a change line or the output.
export function totalCellOf(cell)
{
    return TOTAL_CELL.test(cell) ? cell : null;
}

// The `YYYY-MM-DD HH:MM` of the note's `Updated` line, from the section's note lines (a hand-wrapped note included),
// or null.
export function updatedStampOf(noteLines)
{
    return UPDATED_STAMP.exec(noteLines.map((line) => line.trim()).join(' ').trim())?.[1] ?? null;
}

// True when the document is ahead of the plan file, as after a failed plan write: there are flags, the table shows for
// every step they name the state they give, and the plan file (`steps`, read before the flags) holds another state for
// at least one of them. `states` is the table's state text by step id.
export function isRetry({ actions, steps, states })
{
    if (actions.length === 0) return false;
    const wanted = new Map(actions.map(({ kind, id }) => [id, STATE_TEXT[ACTION_STATE[kind]]]));
    let behind = false;
    for (const [id, text] of wanted)
    {
        if (states.get(id) !== text) return false;
        const step = steps.find((candidate) => candidate.id === id);
        if (step !== undefined && STATE_TEXT[step.status] !== text) behind = true;
    }
    return behind;
}

// True when a retry's `--change` line is the one the failed call already wrote: the text is the last change line's,
// that line's after-total is this call's total, and its stamp is the note's `Updated` stamp, so that call wrote last.
export function repeatsLastChange({ retry, change, lastChange, total, updated })
{
    if (!retry || change === null || lastChange === null) return false;
    const parts = CHANGE_PARTS.exec(lastChange);
    return parts !== null && parts[2] === change && parts[3] === total && parts[1] === updated;
}

// The lines a call prints from the built section: the row of each step a flag names, once and in the order of the
// flags, the Total row, and the change line the call added.
export function outputLines({ rows, totalRow, addedChange }, actions)
{
    const ids = [...new Set(actions.map(({ id }) => id))];
    return [...ids.map((id) => rows.get(id)).filter((row) => row !== undefined), totalRow, ...(addedChange === null ? [] : [addedChange])];
}
