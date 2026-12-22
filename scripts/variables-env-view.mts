// The two views of `variables.js env` rows (`--for validate|configure`): validate step 8's table of actionable rows, and configure step 8's
// ask rows grouped by `asked_with` and `group_off`. Each prints what the bodies made the model build by hand. Pure: rows in, text out.
import type { EnvRow } from './variables-env.mts';
import {
    ANSWER, ASKABLE_STATES, ASKS_PER_CALL, NOW_NOTE, PROBE_DETAIL_SPLIT, PROBE_FAILURE, REPORT_TEXT, SECRET_JOIN, SECRET_LINE, FOLD_DETAIL, LABEL, LABEL_ORDER, LEFTOVER_FALLBACK, LEFTOVER_REASON, MODE_COMMAND, MODE_DETAIL, MODE_USAGE, MODE_WRITE_NOTE, NONE,
    NOTHING_TO_RECONCILE, OFFER_HEADER, TEXT, REASON_INTRODUCED, REASON_NO_VALUE, REASON_OLD_NAME, REPORT_HEADER, LINE_BREAKS, TRUNCATION_NOTE, UNSET, VALIDATE_HEADER,
} from './variables-env-view-constants.mts';

interface EnvView { rows: EnvRow[]; notes: string[] }

/** A padded table: the header, a rule, one line per row, the rule again. The last column is not padded. A line end or a tab in a cell reads as a space, so a row stays on one line. */
function layout(header: readonly string[], cells: string[][]): string[]
{
    const rows = cells.map((r) => r.map((cell) => cell.replace(LINE_BREAKS, ' ')));
    const width = (c: number): number => Math.max((header[c] as string).length, ...rows.map((r) => (r[c] as string).length));
    const widths = header.map((_, c) => width(c));
    const line = (r: readonly string[]): string => r.map((cell, c) => (c === r.length - 1 ? cell : cell.padEnd(widths[c] as number))).join(' | ');
    const rule = widths.map((w) => '-'.repeat(w)).join('-+-');
    return [line(header), rule, ...rows.map(line), rule];
}

const usageOf = (command: string): string => {
    const name = MODE_COMMAND.exec(command)?.[1] ?? '';
    return `${command} ${MODE_USAGE[name] ?? ''}`.trim();
};
const modeOf = (detail: string): string => MODE_DETAIL.exec(detail)?.[1] ?? '';
const shown = (value: string): string => (value === '' ? UNSET : value);
const isProbeFailure = (row: EnvRow): boolean => row.state === 'invalid' && PROBE_FAILURE.test(row.detail);

interface Cells { label: string; now: string; accept: string; reason: string }

/** The row validate shows for one env row, or null where the state is no row (ok, group-off, no-seed, workspace, mode, secret, other). */
function validateCells(row: EnvRow): Cells | null
{
    const set = (value: string | undefined): string => (value === undefined ? NONE : `${row.key}=${value}`);
    if (row.state === 'introduced') return { label: LABEL.missing, now: NONE, accept: set(row.fix), reason: REASON_INTRODUCED };
    if (row.state === 'probed')
    {
        const at = row.detail.indexOf(PROBE_DETAIL_SPLIT);
        const value = at === -1 ? row.detail : row.detail.slice(0, at);
        return { label: LABEL.missing, now: NONE, accept: set(value), reason: `${TEXT.probedHead}${value}${TEXT.probedMid}${at === -1 ? '' : row.detail.slice(at + PROBE_DETAIL_SPLIT.length)}` };
    }
    if (isProbeFailure(row)) return { label: LABEL.missing, now: NONE, accept: NONE, reason: `${TEXT.notSet}${row.detail} - ${REASON_NO_VALUE}` };
    if (row.state === 'invalid') return { label: LABEL.invalid, now: row.value, accept: set(row.fix), reason: row.detail };
    if (row.state === 'renamed-from')
    {
        const old = row.old?.key ?? row.detail.split(';')[0] as string;
        const mode = modeOf(row.detail);
        return { label: LABEL.oldName, now: row.old?.value ?? NONE, accept: `${TEXT.move}${old}${TEXT.moveArrow}${row.key}`,
            reason: `${old} ${REASON_OLD_NAME}${mode ? `${TEXT.thenType}${usageOf(mode)}` : ''}` };
    }
    if (row.state === 'retired')
    {
        const fold = FOLD_DETAIL.exec(row.detail);
        return { label: LABEL.retired, now: row.value, accept: fold ? `${TEXT.foldAdd}${fold[2]}${TEXT.foldTo}${fold[1]}${TEXT.foldThen}` : TEXT.drop, reason: row.detail };
    }
    if (row.state === 'leftover') return { label: LABEL.leftover, now: row.value, accept: NONE, reason: LEFTOVER_REASON[row.key] ?? LEFTOVER_FALLBACK };
    return null;
}

/** A credential-shaped key's presence line (`set (N chars)` or `absent`), never its value. */
const presenceLines = (rows: EnvRow[]): string[] => rows.filter((r) => r.state === 'secret').map((r) => `${SECRET_LINE}${r.key}${SECRET_JOIN}${r.value}`);

/** Validate step 8's table of the actionable rows, the mode keys under it, the notes, the counts and the total; one line where nothing needs a row. */
export function validateView(view: EnvView): string
{
    const found = view.rows.flatMap((row) => { const c = validateCells(row); return c ? [{ key: row.key, c }] : []; });
    const shownRows = found.map((f) => f.c);
    if (shownRows.length === 0) return `${[NOTHING_TO_RECONCILE, ...presenceLines(view.rows), ...view.notes, TEXT.totalZero].join('\n')}\n`;
    const body = found.map((f, i) => [String(i + 1), f.key, f.c.label, f.c.now, f.c.accept, f.c.reason]);
    const secrets = presenceLines(view.rows);
    const modes = view.rows.filter((r) => r.state === 'mode').map((r) => `${TEXT.modeLine}${r.key}${TEXT.modeEquals}${shown(r.value)}${TEXT.modeJoin}${usageOf(r.detail)}`);
    const count = (label: string): number => shownRows.filter((c) => c.label === label).length;
    const counts = `${TEXT.counts}${LABEL_ORDER.map((l) => `${count(l)} ${l}`).join(', ')}`;
    const write = shownRows.filter((c) => c.accept !== NONE).length;
    return `${[...layout(VALIDATE_HEADER, body), ...modes, ...secrets, ...view.notes, counts, `${TEXT.toWrite}${write}`, `${TEXT.total}${shownRows.length}${TEXT.totalTail}${TRUNCATION_NOTE}`].join('\n')}\n`;
}

interface Ask { owner: EnvRow; members: EnvRow[] }

/** The asks in catalog order: an owner with its riders, or a single row. A rider whose owner is absent, or a mode row, joins no group. */
function asksOf(rows: EnvRow[]): Ask[]
{
    const byKey = new Map(rows.map((r) => [r.key, r]));
    // A key the catalog does not list (`extra`) is never asked: configure writes no AllowWriteOutside, and the key's `invalid` state is for the status and validate views.
    const askable = (r: EnvRow): boolean => !r.extra && !r.notServed && (ASKABLE_STATES as readonly string[]).includes(r.state) && !isProbeFailure(r) && !modeOf(r.detail);
    const rides = (r: EnvRow): boolean => r.ridesWith !== NONE && byKey.has(r.ridesWith) && r.state !== 'mode';
    const out: Ask[] = [];
    for (const row of rows)
    {
        if (!askable(row) || rides(row)) continue;
        out.push({ owner: row, members: [row, ...rows.filter((r) => r.ridesWith === row.key && r.state !== 'mode')] });
    }
    return out;
}

/** The value an ask shows for a row (an old name's own value, a probe's detected one) and the note beside it. */
function nowParts(row: EnvRow): { value: string; note: string }
{
    const probed = row.detail.split(PROBE_DETAIL_SPLIT);
    if (row.state === 'invalid') return { value: row.value, note: `${NOW_NOTE.invalid}${row.detail}` };
    if (row.state === 'introduced') return { value: row.value, note: NOW_NOTE.introduced };
    if (row.state === 'workspace') return { value: row.value, note: `${NOW_NOTE.workspace}${row.detail}` };
    if (row.state === 'group-off') return { value: row.value, note: NOW_NOTE.off };
    if (row.state === 'probed') return { value: probed[0] as string, note: `${NOW_NOTE.probed}${probed.slice(1).join(PROBE_DETAIL_SPLIT)}` };
    if (row.state === 'renamed-from')
    {
        const old = row.old?.key ?? row.detail.split(';')[0] as string;
        return { value: row.old?.value ?? row.value, note: `${NOW_NOTE.oldNameHead}${old}${NOW_NOTE.oldNameTail}` };
    }
    return { value: row.value, note: '' };
}

/** One member's `now`: `value (note)`, or `KEY=value (note)` inside a group. */
function nowOf(row: EnvRow, named: boolean): string
{
    const { value, note } = nowParts(row);
    return `${named ? `${row.key}=` : ''}${value}${note ? ` (${note})` : ''}`;
}

function answersOf(ask: Ask): string
{
    const { owner, members } = ask;
    const order = members.map((m) => m.key).join(', ');
    if (members.length > 1 && owner.groupOff !== undefined)
        return owner.state === 'group-off' ? `${ANSWER.keepOff} ${order}` : `${ANSWER.keepThem} ${order}${ANSWER.noFeature} ${owner.groupOff}${TEXT.setTo}${order}`;
    if (members.length > 1) return `${ANSWER.keepGroup} ${order}`;
    if (owner.state === 'group-off') return `${ANSWER.keepOff} ${order}`;
    if (owner.state === 'introduced') return ANSWER.keepDefault;
    if (owner.state === 'probed') return `${ANSWER.useHead}${nowParts(owner).value}${ANSWER.useTail}`;
    return ANSWER.keep;
}

/** The reported rows: a mode key, a credential's presence, an old name that is a mode key, a failed probe. Nothing for no-seed, retired, leftover and other. */
function reportOf(rows: EnvRow[]): string[][]
{
    const out: string[][] = [];
    for (const r of rows)
    {
        // An old name that is a mode key keeps what the installer does with it, beside the reason no question is asked.
        const oldName = r.state === 'renamed-from' && modeOf(r.detail) ? `${REPORT_TEXT.oldNameHead}${r.old?.key ?? ''}${REPORT_TEXT.oldNameMode}${usageOf(modeOf(r.detail))}` : '';
        if (r.notServed) out.push([r.key, `${r.notServed}${REPORT_TEXT.notServed}${oldName ? `; ${oldName}` : ''}`]);
        else if (r.state === 'mode') out.push([r.key, `${REPORT_TEXT.mode}${shown(r.value)}${REPORT_TEXT.type}${usageOf(r.detail)}, ${MODE_WRITE_NOTE}`]);
        else if (r.state === 'secret') out.push([r.key, r.value]);
        else if (r.state === 'renamed-from' && modeOf(r.detail))
            out.push([r.key, `${REPORT_TEXT.oldNameHead}${r.old?.key ?? ''}${REPORT_TEXT.oldNameMode}${usageOf(modeOf(r.detail))}`]);
        else if (isProbeFailure(r)) out.push([r.key, `${r.detail}${REPORT_TEXT.probeTail}`]);
    }
    return out;
}

/** Configure step 8's ask rows (ask, current values, answers; the call each rides in), then the rows reported with no question, then the notes. */
export function configureView(view: EnvView): string
{
    const asks = asksOf(view.rows);
    const calls = Math.ceil(asks.length / ASKS_PER_CALL);
    const cells = asks.map((a, i) => [String(i + 1), String(Math.floor(i / ASKS_PER_CALL) + 1),
        a.members.map((m) => `${m.key} - ${m.what}`).join(' / '), a.members.map((m) => nowOf(m, a.members.length > 1)).join(', '), answersOf(a)]);
    const out = asks.length ? layout(OFFER_HEADER, cells) : [];
    out.push(`${TEXT.asks}${asks.length}${TEXT.asksIn}${calls}${TEXT.asksCalls}${ASKS_PER_CALL}`);
    const reported = reportOf(view.rows);
    if (reported.length) out.push(TEXT.noQuestion, ...layout(REPORT_HEADER, reported));
    return `${[...out, ...view.notes].join('\n')}\n`;
}
