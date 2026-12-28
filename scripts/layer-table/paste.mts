// paste.mts - the paste check of the layer-table gate: the decision table a call makes, the latest one before an ask, and what the gate says when the assistant's text does not show it.
// Pure: the transcript's rows in, a verdict out.
import { auditFiles, fileVoidLine, redirectsStdout } from './audit-redirects.mts';
import { AUDIT_PROOF, AUDIT_RE, AUDIT_ROWS_NAMED, LAST_LINE_REPORTS, MARKER, MAX_DENIALS, NO_OUTPUT, PRINTED, RECONCILE_RE, TABLE_RE, WS_PLAN_HEADER, WS_PLAN_PROOF, WS_PLAN_RE } from './constants.mts';
import { blockingRecords, layersAsked, recorded, resultText } from './transcript.mts';
import type { Block, Printed, Row, TableSpec, ToolInput, Voided } from './types.mts';
import { TYPED_ASK } from '../typed-selection/constants.mts';
import { tableAlone } from './walk.mts';

// What the check knows beside the rows: the judged ask's id and input, the prelude's reading of an ask the idle timeout
// closed, and whether the gate already printed a call's table on the user's screen.
interface PasteFacts
{
  ownId: string;
  input: ToolInput | undefined;
  askTimedOut: (response: string) => boolean;
  wasPrinted: (tableId: string) => boolean;
  // a call the gate found nothing to show for; absent where an empty set counts as a table
  wasEmpty?: (tableId: string) => boolean;
}
interface LatestTable
{
  texts: string;                // the assistant's text after the table
  table: TableSpec | null;
  tableId: string;
  tableCmd: string;             // W2.5: where a redirected audit's table went
  files: string[];
  output: string;               // the table's own output, printed for the user by a void
  foreignAsk: boolean;
  voids: string[];              // our own earlier voids and denials of an ask
}

// The decision table a call makes, from its command and its output: `{ name, proof, to?, from? }`, `proof` null for an
// all-clear report (nothing to show), or null for no table call.
export function tableSpec(cmd: string, text: string): TableSpec | null {
  const m = TABLE_RE.exec(cmd);
  const am = !m && AUDIT_RE.exec(cmd);
  const report = !m && !am && LAST_LINE_REPORTS.find((r) => r.re.test(cmd) && !r.skip.test(cmd));
  const plan = !m && !am && !report && WS_PLAN_RE.test(cmd) && WS_PLAN_PROOF.test(text);
  if (plan) return { name: 'workspace plan table', proof: WS_PLAN_PROOF, to: WS_PLAN_PROOF, from: WS_PLAN_HEADER };
  if (m) {
    const total = new RegExp(`total:\\s*\\d+\\s+${m[1]}\\b`);
    return { name: `${m[1]} table`, proof: total, to: total, layerAsks: true };
  }
  if (am) {
    const printedNothing = NO_OUTPUT.test(text.trim()) && !redirectsStdout(cmd);
    return { name: `${am[1]} audit`, proof: printedNothing ? null : AUDIT_PROOF, askProof: AUDIT_ROWS_NAMED, layerAsks: true, audit: true };
  }
  if (report) {
    const last = text.split('\n').map((l) => l.trim()).filter(Boolean).pop();
    // no result read back (a truncated tail) - nothing to prove against, so nothing to void; and an
    // all-clear run printed no table, which the walk skips silently (measured on plugin-settings:
    // every later ask was denied three times over a table that never existed)
    const noTable = !last || report.empty.test(text);
    return { name: report.name, proof: noTable ? null : { test: (t) => t.includes(last) } };
  }
  return null;
}

// Validate's reconcile table is judged only where the gate printed it: it then stands for the latest table, so an ask after it needs
// no paste. Unprinted it is no table, as before.
function printedReconcile(cmd: string, printed: () => boolean): TableSpec | null {
  const layer = RECONCILE_RE.exec(cmd);
  return layer && printed() ? { name: `${layer[1]} reconcile table`, proof: null, audit: true } : null;
}

// Walks backwards, collecting assistant text, tool results and our own earlier voids until the latest decision-table call.
// The walk goes on PAST the latest table call, only to count our own voids of that table back to the last answered ask (or
// typed prompt), so re-running the table cannot reset the valve.
function latestTable(rows: string[], { ownId, askTimedOut, wasPrinted, wasEmpty }: PasteFacts): LatestTable {
  const out: LatestTable = { texts: '', table: null, tableId: '', tableCmd: '', files: [], output: '', foreignAsk: false, voids: [] };
  const records = blockingRecords(rows);
  const results: Record<string, string> = {};
  const errored = new Set<string>();   // a call a hook denied or that failed printed no table, so it is never the latest one
  // A marker result per tool_use id, and the ids that were asks: only an ask's own void spends the valve - the Bash next-step
  // denial reads 'the <layer> table ran' too (E-batch ws-2).
  const denialTexts = new Map<string, string>();
  const askIds = new Set<string>();
  // An earlier ask whose result is not one of our own voids.
  const settledElsewhere = (b: Block) => b.id !== ownId && b.id in results && !(results[b.id] ?? '').includes(MARKER);
  scan: for (let i = rows.length - 1; i >= 0; i--) {
    let o: Row;
    try { o = JSON.parse(rows[i] ?? ''); } catch { continue; }
    const content = o && o.message && o.message.content;
    if (o && o.type === 'user' && typeof content === 'string') break;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (!b) continue;
      if (o.type === 'assistant' && b.type === 'text' && !out.table) out.texts += `\n${b.text || ''}`;
      if (o.type === 'user' && b.type === 'tool_result') {
        const r = recorded(records, b.tool_use_id, resultText(b.content));
        if (r.includes(MARKER)) denialTexts.set(b.tool_use_id, r);
        if (b.is_error) errored.add(b.tool_use_id);
        results[b.tool_use_id] = r;
      }
      if (o.type !== 'assistant' || b.type !== 'tool_use') continue;
      if (b.name === 'AskUserQuestion') {
        askIds.add(b.id);
        // An answered ask is a new decision point; one that errored or timed out decided nothing, so the walk goes on past it (E-batch ws-1).
        if (settledElsewhere(b) && !errored.has(b.id) && !askTimedOut(results[b.id] ?? '')) break scan;
        // B2: an earlier ask about something else (it errored or timed out, or the walk would have stopped above) ends a layer
        // or audit table's judgment - that table belonged to a decision this ask is not part of.
        if (!out.table && settledElsewhere(b) && !layersAsked(b.input).length) out.foreignAsk = true;
      }
      // an empty set is no table: an earlier one the gate could not print still needs its paste
      if (out.table || errored.has(b.id) || wasEmpty?.(b.id)) continue;
      const cmd = String((b.input && b.input.command) || '');
      const result = results[b.id] || '';
      out.table = tableSpec(cmd, result) ?? printedReconcile(cmd, () => wasPrinted(b.id));
      if (!out.table) continue;
      out.tableId = b.id;
      out.tableCmd = cmd;
      out.files = auditFiles(cmd, result);
      out.output = out.files.length ? '' : tableAlone(result, out.table);
    }
  }
  out.voids = [...denialTexts].filter(([id]) => askIds.has(id)).map(([, text]) => text);
  return out;
}

// Whether the table needs no void: nothing to show, a decision this ask is not part of, the valve spent, or the rows on
// screen. A void that printed this table put it on screen, so the re-ask is answered with it in view (F27). The ask's own
// question text is on screen too, so an audit ask that names its rows ('Rules: 2 MISSING (alfred-x)') shows them (B2, R3).
function needsNoVoid(table: TableSpec, { texts, foreignAsk, voids }: LatestTable, input: ToolInput | undefined): boolean {
  const ours = voids.filter((text) => text.includes(`the ${table.name} ran`));
  const questions = ((input && input.questions) || []).map((q) => String((q && q.question) || '')).join('\n');
  return !table.proof || Boolean(foreignAsk && table.layerAsks) || ours.length >= MAX_DENIALS || ours.some((text) => text.includes(PRINTED))
    || table.proof.test(texts) || Boolean(table.askProof && table.askProof.test(questions));
}

// F27: no text block at all since the table - the measured fact, so the model cannot read it as a paste it made. Six
// re-asks after such a void held thinking only, whatever the line said, so the gate prints the table itself, in the
// block reason the user sees in full; the line then asks for the same ask again and nothing else.
function voidOf(table: TableSpec, { texts, tableId, tableCmd, files, output }: LatestTable): Voided {
  const silent = !texts.trim();
  const branch = `void ${table.name}`;
  if (output) return {
    branch,
    tableId,
    shown: output,
    // Claude Code shows the reason under 'hook returned blocking error', so it opens with a plain line for the user.
    lead: `Alfred: the model's message left out the ${table.name}, so it is printed below - your answer was not used, and the same question comes back next.`,
    line: `${MARKER}: the ${table.name} ran but its output is not in your message - ` +
      (silent ? 'your message held no text at all, only thinking, which is never on screen - the user answered without it'
        : 'the user answered without it on screen') +
      ` - this answer is void; ${PRINTED}; send this same ask again, unchanged - do not re-run or paste the table.`,
  };
  if (files.length) return { branch, line: fileVoidLine(MARKER, table.name, files, silent, tableCmd) };
  if (silent) return {
    branch,
    line: `${MARKER}: the ${table.name} ran but its output is not in your message - your message held no text at all, only ` +
      `thinking, and thinking is never on screen - the user answered without it - this answer is void; reply with text ` +
      `first: the step banner, the output byte-for-byte in a fenced block, then this same ask. Do not re-run the table - ` +
      `its output is already in your context.`,
  };
  return {
    branch,
    line: `${MARKER}: the ${table.name} ran but its output is not in your message - the user answered without it on screen - ` +
      `this answer is void; send ONE message: the step banner, the output byte-for-byte in a fenced block, then this same ` +
      `ask, the first two as reply text before the ask - your thinking is never on screen. Do not re-run the table - its ` +
      `output is already in your context; 'pasted below' or the ask's preview panel is no paste.`,
  };
}

// The five asks of a typed selection carry their rows in the question, so no table precedes them (setup-plugin/references/typed-change.md).
export const isTypedAsk = (input: ToolInput | undefined): boolean => {
  const questions = Array.isArray(input?.questions) ? input.questions : [];
  return questions.length > 0 && questions.every((q) => Object.values(TYPED_ASK).some((re) => typeof q?.question === 'string' && re.test(q.question)));
};
// Whether the latest table is an audit the gate printed or found empty, or a printed reconcile table: the ask after it is then never
// voided, so what it asks about has to be in the question (named.mts). `facts` hold no `wasEmpty` here: an empty set counts.
export function latestIsShownAudit(rows: string[], facts: PasteFacts): boolean {
  const { table, tableId } = latestTable(rows, facts);
  return Boolean(table?.audit) && facts.wasPrinted(tableId);
}
// The paste check: a void, `{ printed }` for a table the gate printed under its own call (it was on screen when the user
// answered, 2026-11-10), or null.
export function unpasted(rows: string[], facts: PasteFacts): Printed | Voided | null {
  if (isTypedAsk(facts.input)) return null;
  const found = latestTable(rows, facts);
  const { table, tableId } = found;
  if (!table) return null;
  if (facts.wasPrinted(tableId)) return { printed: tableId };
  return needsNoVoid(table, found, facts.input) ? null : voidOf(table, found);
}
