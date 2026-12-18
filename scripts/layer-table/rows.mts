// rows.mts - the transcript reading and the block ledger of the layer-table gate (setup-plugin/hooks/guard-layer-table-command.mts): the rows of the tail, the decision-table calls in them, the walk's layer asks and banners, the gate's own block and probe rows.
// Imports only node's fs, os and path and its siblings, reads no process.env or stdin at load, and keeps no state: the payload and its derived values come from the cell (state.mts).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { layerTableState } from './state.mts';
import type { Row, ToolInput } from './types.mts';

export const MARKER = 'alfred-code layer-table gate';
export const MAX_DENIALS = 3;

// One block row in the hook-blocks ledger, so this gate's block RATE is measured like every other guard's - in the data
// root's statistics/ (2.8.0, stack/hooks/layout.mts; this plugin's hooks ship apart from it, so the reader is inline).
// Best-effort; a repo never set up gets none.
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
export const dataRoot = (env = process.env) => { const raw = String(layerTableState.envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
export const blocksFile = () => path.join(path.resolve(process.env.CLAUDE_PROJECT_DIR || layerTableState.payload.cwd || process.cwd(), dataRoot(), 'statistics', 'hook-blocks'),
  `${String(layerTableState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`);
export const appendRow = (row: Record<string, unknown>) => {
  const file = blocksFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), hook: path.basename(layerTableState.ENTRY_FILE), event: layerTableState.EVENT, tool: layerTableState.payload.tool_name || '', ...row }) + '\n');
};
// One probe row per kind and id: a later gate run reads the same transcript again and writes none.
export function probeRow(kind: string, id: string, extra: Record<string, unknown> = {}) {
  if (layerTableState.unsetRepo) return;
  try {
    let have = '';
    try { have = fs.readFileSync(blocksFile(), 'utf8'); } catch { /* none yet */ }
    const seen = have.split('\n').some((l) => { try { const o = JSON.parse(l); return o.kind === kind && o.detail && o.detail.id === id; } catch { return false; } });
    if (!seen) appendRow({ mode: 'probe', kind, detail: { id, ...extra } });
  } catch { /* telemetry is never allowed to break the gate */ }
}

export const WALK_TAIL = 2 * 1024 * 1024;
export const readRows = (tail = 512 * 1024): string[] => {
  const size = fs.statSync(layerTableState.payload.transcript_path).size;
  const start = Math.max(0, size - tail);
  const fd = fs.openSync(layerTableState.payload.transcript_path, 'r');
  try {
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    return buf.toString('utf8').split('\n');
  } finally {
    fs.closeSync(fd);
  }
};

// A trailing-backslash continuation keeps the command on one logical line.
export const TABLE_RE = /stack-select\.js\b(?:[^\n]|\\\r?\n)*?--table\s+["']?([a-z]+)/;
// validate's own audit battery (no --table footer to prove against - the calls redirect to a file);
// proof is the state word its rendered table is required to print verbatim.
export const AUDIT_RE = /stack-select\.js\b(?:[^\n]|\\\r?\n)*?--(redundant|missing|evidence-gaps|judgment)\b/;
// B2 (R2): an audit that printed nothing - or only the harness's placeholder - has no table to paste, but only where its
// stdout reaches the result: a call that redirects stdout to a file (`> f`, `>> f`, `| tee f`) always reads back empty, and
// its table is the file's, so such a call keeps the state-word proof.
export const NO_OUTPUT = /^(?:\(Bash completed with no output\))?$/;
export const STDERR_ONLY = /(?:^|[\s;|&])2>\s*(?:&\d|[^\s;|&]+)|[\s;|&]\d?>&\d/g;
export const STDOUT_TO_FILE = /(?:^|[\s;|&\d])>>?\s*[^\s&>|;]|&>|\btee\b\s+(?:-a\s+)?[^\s|;&-]/;
export const redirectsStdout = (cmd: string) => STDOUT_TO_FILE.test(cmd.replace(STDERR_ONLY, ' '));
// W2.5: each file a stdout redirect (`>`, `>>`, `1>`, `&>`) or `tee [-a]` names, in order, quotes dropped (a quoted path keeps
// its spaces); the null device is no file.
const TARGET_RE = /(?:^|[\s;|&\d])>>?\s*(?:"([^"]*)"|'([^']*)'|([^\s&>|;"']+))|\btee\b\s+(?:-a\s+)?(?:"([^"]*)"|'([^']*)'|([^\s|;&"'-][^\s|;&"']*))/g;
const NULL_DEVICE = /^(?:\/dev\/null|nul)$/i;
const targetsOf = (cmd: string) => [...cmd.replace(STDERR_ONLY, ' ').matchAll(TARGET_RE)]
  .map((m) => ({ file: m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? '', tee: m[4] !== undefined || m[5] !== undefined || m[6] !== undefined }))
  .filter((t) => t.file && !NULL_DEVICE.test(t.file));
export const redirectTargets = (cmd: string): string[] => targetsOf(cmd).map((t) => t.file);
export const redirectTarget = (cmd: string): string | null => redirectTargets(cmd)[0] ?? null;
// The files a REDIRECTED validate audit call sent its tables to, [] where the call prints them: no stdout file, a target that
// cannot be read, or a `tee` that printed its table (its result then holds it) - the verdict stays as it was.
export const auditFiles = (cmd: string, result: string): string[] => {
  if (!AUDIT_RE.test(cmd) || !redirectsStdout(cmd)) return [];
  const ts = targetsOf(cmd);
  return ts.length && !(ts.every((t) => t.tee) && !NO_OUTPUT.test(result.trim())) ? ts.map((t) => t.file) : [];
};
// The text the gate says where it printed the table for the user; the void line and the 'no second void' check share it.
export const PRINTED = 'the gate printed the table for the user';
// The word that goes in front of each row an audit writes, so the paste carries a state word the audit proof accepts (its words:
// REDUNDANT, MISSING, DISABLED, JUDGMENT-DROP, JUDGMENT-ADD). The files hold the rows lowercase. A `no-evidence:` row is advisory
// and has no word; it stays as printed.
const ROW_WORDS: Array<{ flag: RegExp; prefixes: string[]; word: string }> = [
  { flag: /--redundant\b/, prefixes: ['redundant:'], word: 'REDUNDANT' },
  { flag: /--missing\b/, prefixes: ['missing:'], word: 'MISSING' },
  { flag: /--evidence-gaps\b/, prefixes: ['evidence-missing:'], word: 'MISSING' },
  { flag: /--judgment\b/, prefixes: ['overlap:', 'dormant:'], word: 'JUDGMENT-DROP' },
];
export const rowWords = (cmd: string) => {
  const hit = ROW_WORDS.filter((w) => w.flag.test(cmd));
  return (hit.length ? hit : ROW_WORDS).map((w) => `${w.prefixes.map((p) => `\`${p}\``).join(' and ')} rows as \`${w.word}: <row>\``).join(', ');
};
// The void line for a redirected audit: its result holds no table, so the line names the files the rows are in and the word each
// kind of row takes in the paste.
export const fileVoidLine = (marker: string, name: string, files: string[], silent: boolean, cmd: string) =>
  `${marker}: the ${name} ran but its ${files.length > 1 ? 'tables went to' : 'table went to'} ${files.join(', ')}, not into your message - ` +
  (silent ? 'your message held no text at all, only thinking, which is never on screen - ' : '') +
  `the user answered without the rows on screen - this answer is void; send ONE message as reply text before the ask - ` +
  `the step banner, then each row of ${files.length > 1 ? 'those files' : files.join('')} in a fenced block with its state word in capitals ` +
  `in front: ${rowWords(cmd)} (leave a \`no-evidence:\` row as it is), then this same ask. Do not re-run the audit.`;
// Reports proven by their LAST line in the assistant text. `skip` is the flag that makes the same
// script print no table; `empty` is the all-clear line, which init's install phase and validate pass over silently.
export const NEVER = /(?!)/;
export const INVENTORY_RE = /update-preflight\.js\b(?:[^\n]|\\\r?\n)*?--inventory\b/;
// F24 (2026-10-28): update's workspace plan prints its project table with a `total: <n> projects` line - a decision table
// only when that line is in its result (a standalone plan prints none).
export const WS_PLAN_RE = /workspace\.js\b(?:[^\n]|\\\r?\n)*?\bplan\b/;
export const WS_PLAN_PROOF = /total:\s*\d+\s+projects?\b/;
export const WS_PLAN_HEADER = /^project\s*\|/;
export const LAST_LINE_REPORTS = [
  { re: /plugin-settings\.js\b/, skip: /--apply\b/, empty: /nothing to offer/, name: 'plugin-settings report' },
  { re: /audit-install\.js\b/, skip: /--json\b/, empty: /nothing to report/, name: 'install audit' },
  // configure step 1's inventory table, proven by its `total: <n> installed` line (audit 2026-10-11, session 5e550055).
  { re: INVENTORY_RE, skip: NEVER, empty: NEVER, name: 'install inventory' },
];
// With no table call since the typed prompt there is nothing to prove (M15).
export const tableCall = (cmd: string) => TABLE_RE.test(cmd) || AUDIT_RE.test(cmd) || WS_PLAN_RE.test(cmd) || LAST_LINE_REPORTS.some((r) => r.re.test(cmd) && !r.skip.test(cmd));
export const tailHasTable = (rs: string[]) => {
  for (let i = rs.length - 1; i >= 0; i--) {
    let o: Row;
    try { o = JSON.parse(rs[i] ?? ''); } catch { continue; }
    const content = o && o.message && o.message.content;
    if (o && o.type === 'user' && typeof content === 'string') return false;
    if (Array.isArray(content) && content.some((b) => b && b.type === 'tool_use' && tableCall(String((b.input && b.input.command) || '')))) return true;
  }
  return false;
};

// A layer's selection ask, by the walk's own templates (walk.md): 'Agents: install the marked rows?',
// 'Add to the installed skills?'. The gate above judges a table that RAN; a walk that never ran the
// layer's table at all asked with nothing on screen (the user's report of 2026-10-06: 'No tables with
// hooks, skills, agents, rules are shown'), so such an ask needs that layer's `--table` call since the
// typed prompt - judged only inside a walk (a `stack-select.js` call in the same span).
export const LAYERS = 'rules|agents|skills|hooks|plugins';
export const LAYER_ASK = new RegExp(`^\\s*(?:(${LAYERS})\\s*:|(?:add to|drop from) the installed (${LAYERS})\\b)`, 'i');
export const layersAsked = (input: ToolInput | undefined) => {
  const qs = input && Array.isArray(input.questions) ? input.questions : [];
  const out = new Set<string>();
  for (const q of qs) {
    const m = LAYER_ASK.exec(String((q && q.question) || ''));
    if (m) out.add((m[1] || m[2] || '').toLowerCase());
  }
  return [...out];
};

export const resultText = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && x.text) || '').join('\n') : '');

// The void's own record: each `hook_blocking_error` row carrying the marker, by its toolUseID. The 2026-10-28 probe
// recorded the field names, not their nesting, so the id is read at the row's top level or under `attachment`.
export const blockingRecords = (rs: string[]) => {
  const out = new Map<string, string>();
  for (const line of rs) {
    if (!line.includes('hook_blocking_error') || !line.includes(MARKER)) continue;
    let o: Row;
    try { o = JSON.parse(line); } catch { continue; }
    const a = (o && o.attachment) || {};
    const id = o.toolUseID ?? a.toolUseID;
    if (typeof id !== 'string' || !id) continue;
    const v = a.blockingError ?? o.blockingError;
    out.set(id, typeof v === 'string' && v.includes(MARKER) ? v : line);
  }
  return out;
};
// A stored result as the readers take it: a void Claude Code did not apply is still a void.
export const recorded = (records: Map<string, string>, id: string, text: string) => (text.includes(MARKER) || !records.has(id) ? text : `${text}\n${records.get(id)}`);
// The model saw the blind answer beside the reason (the block-only behaviour): one probe row per such ask.
export const probeUnapplied = (rs: string[]) => {
  const records = blockingRecords(rs);
  if (!records.size) return;
  for (const line of rs) {
    if (!line.includes('tool_result')) continue;
    let o: Row;
    try { o = JSON.parse(line); } catch { continue; }
    const content = o && o.type === 'user' && o.message && o.message.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (b && b.type === 'tool_result' && records.has(b.tool_use_id) && !resultText(b.content).includes(MARKER)) probeRow('void-not-applied', b.tool_use_id);
    }
  }
};

// One pass back to the typed prompt: the prompt itself, the assistant text, the commands run, and how many of OUR
// denials of `kind` came after the last answered ask - so each check below keeps its own valve of MAX_DENIALS.
export const span = (rs: string[], kind: string) => {
  const out: { prompt: string; texts: string[]; commands: string[]; denials: number } = { prompt: '', texts: [], commands: [], denials: 0 };
  const records = blockingRecords(rs);
  const results: Record<string, string> = {};
  let answered = false;
  for (let i = rs.length - 1; i >= 0; i--) {
    let o: Row;
    try { o = JSON.parse(rs[i] ?? ''); } catch { continue; }
    const content = o && o.message && o.message.content;
    if (o && o.type === 'user' && typeof content === 'string') { out.prompt = content; break; }
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (!b) continue;
      if (o.type === 'user' && b.type === 'tool_result') {
        const r = recorded(records, b.tool_use_id, resultText(b.content));
        results[b.tool_use_id] = r;
        if (!answered && r.includes(`${MARKER}: ${kind}`)) out.denials += 1;
      }
      if (o.type !== 'assistant') continue;
      if (b.type === 'text') out.texts.push(b.text || '');
      if (b.type !== 'tool_use') continue;
      if (b.name === 'AskUserQuestion' && b.id !== layerTableState.ownId && b.id in results && !(results[b.id] ?? '').includes(MARKER)) answered = true;
      out.commands.push(String((b.input && b.input.command) || ''));
    }
  }
  return out;
};

// THE SKELETON (audit 2026-10-11): init (both phases), configure and validate print one `[step n/N - <name>]` banner per step, a
// skipped step's banner with one line saying why. Six of six guided runs in one consuming project skipped banners
// (session 5e550021 printed 6 of 13, 5e550050 2 of 12), and nothing read the clause. Judged only inside such a run once
// it has printed a banner: every step number from the first banner seen since the typed prompt to the highest must have
// printed one. A run that prints none is not judged here (configure step 1's inventory gate catches its first ask).
// setup merged into init on 2026-10-17; init's bootstrap phase prints banners too.
export const GUIDED = /\balfred-code:(init|configure|validate)\b/;
export const BANNER = /\[step (\d+)\/(\d+) - /g;
export const bannerGap = (rs: string[]) => {
  const s = span(rs, 'step banner');
  if (!GUIDED.test(s.prompt) || s.denials >= MAX_DENIALS) return null;
  const seen = new Set<number>();
  let total = 0;
  for (const t of s.texts) for (const m of t.matchAll(BANNER)) { seen.add(Number(m[1])); total = Number(m[2]); }
  if (!seen.size) return null;
  const lo = Math.min(...seen);
  const hi = Math.max(...seen);
  const missing: number[] = [];
  for (let n = lo; n <= hi; n++) if (!seen.has(n)) missing.push(n);
  return missing.length ? { missing, total } : null;
};
export const guidedRun = (rs: string[]) => {
  const s = span(rs, 'step banner');
  return GUIDED.test(s.prompt) && s.texts.some((t) => /\[step \d+\/\d+ - /.test(t));
};
export const safeName = (v: unknown) => String(v || '').replace(/[^\w.-]/g, '_');
export const printedPath = (session: string | undefined, id: string) => path.join(os.tmpdir(), `alfred-layer-printed-${safeName(session || 'nosession')}-${safeName(id)}`);
export const wasPrinted = (session: string | undefined, id: string) => { try { return !!id && fs.existsSync(printedPath(session, id)); } catch { return false; } };
// Card item 8 (2026-11-23): the PostToolUse void threw the user's answer away (a field session, twice). Measured on Claude Code
// 2.1.330 - a PreToolUse probe in three headless runs - a call's own message is not on disk when its PreToolUse hook starts
// but lands 444-539 ms into it, so F4's reading no longer holds: the paste check runs here first, after waiting for the
// ask's own row, and holds an unpasted ask before the user sees it. A row that does not come in time leaves the ask to
// the PostToolUse void, the net.
export const ASK_ROW_WAIT_MS = 1500;
export const ASK_ROW_STEP_MS = 100;
export function ownAskOnDisk() {
  if (!layerTableState.ownId || !layerTableState.payload.transcript_path) return false;
  const needle = `"id":${JSON.stringify(layerTableState.ownId)}`;
  const holds = () => { try { return fs.readFileSync(layerTableState.payload.transcript_path, 'utf8').includes(needle); } catch { return false; } };
  for (const until = Date.now() + ASK_ROW_WAIT_MS; ;) {
    if (holds()) return true;
    if (Date.now() >= until) return false;
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ASK_ROW_STEP_MS); } catch { return false; }
  }
}
