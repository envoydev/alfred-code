// docs-session-hold.mts - the holds on a write: a stamped plan, the architecture capture and the seats still out.
// A part of docs-session-command.mts.
import fs from 'node:fs';
import path from 'path';
import { docsSessionState } from './docs-session-state.mts';
import type { HookInput, Docs, SeatScan, SeatOut } from './docs-session-types.mts';
import { docsOff, docsRootEnv, loadState, saveState, toPosix } from './docs-session-store.mts';
import { log, planDirsOf } from './docs-session-record.mts';
import { blockWrite, isUnknown, writeTargets } from './docs-session-seats.mts';
import { blockRow, closeStillOpen, markClose } from './docs-session-writes.mts';
import { deny } from './docs-session-pretool.mts';
// A plan stamped `Completed:` is a record (task-solve's CLOSE): new scope after it opens a NEW plan file, or runs under a
// stated `ungated: <why>`. Four form fixes were written into a stamped plan and counted as that cycle's files (audit
// 2026-10-10, session 5e550024). A write to `<docs-path>/work/plans/<name>.md` carrying a Completed stamp is denied unless
// every line it adds or removes is a stamp line (Gated / Approved / Conformance / Completed / Status / Deviations /
// Result) - an Edit by its strings, a Write against the file on disk, a shell write always (its change cannot be read).
// The close that WRITES the stamp is not yet closed (the 2026-10-17 usage audit: its own edits right after `Completed:`
// landed - the memories line, a tick, the leftovers - were denied): a write adding the stamp leaves a marker naming the
// transcript's size, and the same actor's later writes to that plan pass until the close stop is put to the user - an
// AskUserQuestion answered, or a prompt typed, after the marker.
const STAMP_LINE = /^\s*(?:[>*-]\s*)*\**\s*(?:Gated|Approved|Conformance|Completed|Status|Deviations|Result)\b/i;
const COMPLETED_STAMP = /^\s*(?:[>*-]\s*)*\**\s*Completed\**\s*:/im;
// PF1 flat plan - until 4.0.0: the Completed: stamp of a single-file plan
export function stampedPlanWrite(input: HookInput, root: string): boolean {
  const name = input.tool_name || '';
  const t = input.tool_input || {};
  const real = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return p; } };
  // work/plans/ since 2.8.0, the legacy plans/ until an update moves it (layout.mts planDirs)
  const plansDirs = planDirsOf(root).map(real);
  const isPlan = (abs: string): boolean => /\.md$/i.test(abs) && plansDirs.includes(real(path.dirname(abs)));
  const textOf = (abs: string): string | null => { try { return fs.readFileSync(abs, 'utf8'); } catch { return null; } };
  const lineCounts = (str: string | undefined): Map<string, number> => { const m = new Map(); for (const l of String(str || '').split(/\r?\n/)) m.set(l, (m.get(l) || 0) + 1); return m; };
  const onlyStamps = (before: string | undefined, after: string | undefined): boolean => {
    const a = lineCounts(before);
    const b = lineCounts(after);
    const moved = (x: Map<string, number>, y: Map<string, number>): boolean => [...x].every(([l, n]) => (y.get(l) || 0) >= n || !l.trim() || STAMP_LINE.test(l));
    return moved(a, b) && moved(b, a);
  };
  let hit = null;
  if (/^(?:Edit|Write|MultiEdit)$/.test(name) && typeof t.file_path === 'string' && t.file_path) {
    const abs = path.resolve(root, t.file_path);
    const text = isPlan(abs) ? textOf(abs) : null;
    if (text != null && COMPLETED_STAMP.test(text)) {
      const edits = name === 'Edit' ? [t] : name === 'MultiEdit' ? (Array.isArray(t.edits) ? t.edits : []) : null;
      const ok = edits ? edits.every((e) => e && onlyStamps(e.old_string, e.new_string)) : onlyStamps(text, t.content);
      if (!ok && !closeStillOpen(input, abs)) hit = abs;
    } else if (text != null) {
      const edits = name === 'Edit' ? [t] : name === 'MultiEdit' ? (Array.isArray(t.edits) ? t.edits : []) : null;
      const adds = edits ? edits.some((e) => e && COMPLETED_STAMP.test(String(e.new_string || '')) && !COMPLETED_STAMP.test(String(e.old_string || ''))) : COMPLETED_STAMP.test(String(t.content || ''));
      if (adds) markClose(input, abs);
    }
  } else if (docsSessionState.isShellTool(name) && typeof t.command === 'string') {
    const base = typeof input.cwd === 'string' && input.cwd ? input.cwd : root;
    for (const w of writeTargets(t.command)) {
      if (isUnknown(w)) continue;
      const abs = path.resolve(base, w.replace(/^['"]|['"]$/g, ''));
      const text = isPlan(abs) ? textOf(abs) : null;
      if (text != null && COMPLETED_STAMP.test(text) && !closeStillOpen(input, abs)) { hit = abs; break; }
    }
  }
  if (!hit) return false;
  const rel = toPosix(path.relative(root, hit));
  const reason = `Blocked: ${rel} is stamped Completed: - a stamped plan is the record of a closed cycle, never appended to.\n`
    + 'New scope after Completed: is a NEW cycle in a NEW plan file (task-solve from step 1), or work stated to run outside\n'
    + 'the cycle in one `ungated: <why>` line. Only a stamp line (Gated, Approved, Conformance, Completed, Status, Deviations,\n'
    + 'Result) may change in this file, through Edit, MultiEdit or Write - never a shell write.';
  log(root, input, { event: 'stamped-plan', target: rel });
  blockWrite(input, reason, 'start the new scope in a new plan file (task-solve from step 1), or state the work as one `ungated: <why>` line');
  blockRow(root, input, reason);
  return true;
}
// The architecture capture writes only once verification is FINISHED, and prose did not hold it: the run announced
// 'Verification is done', made its first Edit, then dispatched a sixth analyzer and kept editing while it ran (audit
// 2026-10-20 C43, 5e550027: 114 reference Edits interleaved with probes, the context compacted mid-write). So a write
// to the map (`<docs-path>/awareness/`'s map files, or the legacy `architecture/` home) by the main session - a file
// tool, a shell write, a `docs.js set` of a map ref - is denied while a capture analyzer seat this session dispatched has not handed back. Once per dispatch: the same
// write sent again while that seat is still out passes as a logged `seat-bypass`. A seat's own call, an unreadable
// transcript and the gate part's off switch (`docs-session:gate`) release it. Placed before the domain gate, since a first capture writes
// architecture/ before any domain exists.
const ANALYZER_SEAT = /^(?:alfred-code:)?(?:architecture|code-quality|code-style|related-project|test-coverage)-analyzer$/;
const SEAT_WINDOW = 8 * 1024 * 1024;
const SEAT_HELD_CAP = 200;
// the map's files under awareness/, and a `docs.js set` ref naming one - never a bare `awareness/`, which would hold the
// run book's own sets
const MAP_FILE = /^(?:ARCHITECTURE-AWARENESS\.md|ARCHITECTURE-ORIENTATION-AWARENESS\.md|BRANCH-DELTA\.md|references\/|history\/)/;
const MAP_REF = /^(?:awareness\/)?(?:ARCHITECTURE-AWARENESS#|ARCHITECTURE-ORIENTATION-AWARENESS#|references\/|history\/)/;
function architectureWrites(input: HookInput, root: string, docs: Docs): string[] {
  const name = input.tool_name || '';
  const t = input.tool_input || {};
  const real = (p: string): string | null => { try { return fs.realpathSync.native(p); } catch { return null; } };
  const arch = path.resolve(root, docsRootEnv(), 'architecture'); // the legacy home, held until its move
  const aware = path.resolve(root, docsRootEnv(), 'awareness');
  const archs = [...new Set([arch, real(arch) || arch])];
  const awares = [...new Set([aware, real(aware) || aware])];
  const within = (dirs: string[], abs: string): string | undefined => dirs.map((a) => path.relative(a, abs)).find((rel) => !rel.startsWith('..') && !path.isAbsolute(rel));
  // under awareness/ only the map's own files are held: the run book and the other parts write while a seat is out
  const inside = (abs: string): boolean => within(archs, abs) !== undefined
    || MAP_FILE.test((within(awares, abs) || '').split(path.sep).join('/'));
  // a new file has no real path yet: its folder's (macOS /tmp is /private/tmp) decides
  const under = (abs: string): boolean => inside(abs) || inside(real(abs) || path.join(real(path.dirname(abs)) || path.dirname(abs), path.basename(abs)));
  const out = [];
  if (/^(?:Edit|Write|MultiEdit|NotebookEdit)$/.test(name)) {
    for (const p of [t.file_path, t.notebook_path]) if (typeof p === 'string' && p && under(path.resolve(root, p))) out.push(p);
  } else if (docsSessionState.isShellTool(name) && typeof t.command === 'string') {
    const base = typeof input.cwd === 'string' && input.cwd ? input.cwd : root;
    for (const w of writeTargets(t.command)) if (!isUnknown(w) && under(path.resolve(base, w.replace(/^['"]|['"]$/g, '')))) out.push(w);
    for (const m of t.command.matchAll(/docs\.js["']?[ \t]+set[ \t]+['"]?([\w#.\/-]+)/g)) {
      let file = null;
      try { file = docs && typeof docs.findFile === 'function' ? docs.findFile(((m[1] as string).split('#')[0] as string)) : null; } catch { /* an unresolved ref */ }
      if (/^architecture\//.test((m[1] as string)) || MAP_REF.test((m[1] as string)) || (file && under(file))) out.push((m[1] as string));
    }
  }
  return out;
}
// The capture analyzers this session dispatched that have not handed back, read from the transcript where the last read
// stopped (`scan.at`), at most its newest 8MB - a dispatch before that window is unknown and holds nothing. An Agent call
// ends with its tool_result unless the result says it went to the background; a background seat ends with a DELIVERED
// task notification carrying a status, or its `[Subagent hand-back]` message (the stop contract's reading: a queue
// `enqueue` row is not delivered yet), or a TaskStop naming it. null when the transcript cannot be read.
function seatsOut(transcriptPath: string, scan: SeatScan | undefined): SeatScan | null {
  let at = scan && Number.isFinite(scan.at) ? scan.at : 0;
  let out = scan && scan.out && typeof scan.out === 'object' ? { ...scan.out } : {};
  let buf;
  let from;
  try {
    const fd = fs.openSync(transcriptPath, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      if (size < at) { at = 0; out = {}; }
      from = Math.max(at, size - SEAT_WINDOW);
      if (from > at) out = {};
      buf = Buffer.alloc(size - from);
      fs.readSync(fd, buf, 0, buf.length, from);
    } finally { fs.closeSync(fd); }
  } catch { return null; }
  const start = from > at ? buf.indexOf(0x0a) + 1 : 0; // a window cut mid-row drops that row
  const end = buf.lastIndexOf(0x0a);
  if (end < start) return { at: from + start, out };
  const settle = (named: (id: string) => boolean) => { for (const [id, s] of Object.entries(out)) if (named(id) || (s.agent && named(s.agent))) delete out[id]; };
  const textOf = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '');
  for (const line of buf.toString('utf8', start, end + 1).split('\n')) {
    if (!line) continue;
    const dispatch = line.includes('-analyzer') && line.includes('"tool_use"');
    const notice = line.includes('<task-notification>') || line.includes('<agent-message');
    const ids = Object.keys(out);
    const touches = ids.length > 0 && ids.some((id) => line.includes(id) || ((out[id] as SeatOut).agent && line.includes(((out[id] as SeatOut).agent as string))));
    if (!dispatch && !notice && !touches) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (!o || typeof o !== 'object' || o.isSidechain) continue;
    const content = o.message && o.message.content;
    if (o.type === 'assistant' && Array.isArray(content)) {
      for (const b of content) {
        if (!b || b.type !== 'tool_use') continue;
        const inp = b.input && typeof b.input === 'object' ? b.input : {};
        if (/^(?:Agent|Task)$/.test(b.name) && ANALYZER_SEAT.test(String(inp.subagent_type || ''))) {
          out[b.id] = { type: String(inp.subagent_type).replace(/^alfred-code:/, ''), desc: String(inp.description || '').slice(0, 80) };
        } else if (/^(?:TaskStop|KillShell|KillBash)$/.test(b.name)) {
          const named = JSON.stringify(inp);
          settle((id) => named.includes(id));
        }
      }
      continue;
    }
    if (o.type === 'user' && Array.isArray(content)) {
      for (const b of content) {
        if (!b || b.type !== 'tool_result' || !out[b.tool_use_id]) continue;
        const r = textOf(b.content);
        const meta = o.toolUseResult && typeof o.toolUseResult === 'object' ? o.toolUseResult : {};
        if (!b.is_error && (meta.status === 'async_launched' || meta.isAsync === true || /\bAsync agent launched\b/i.test(r))) {
          (out[b.tool_use_id] as SeatOut).agent = String(meta.agentId || (/\bagentId:\s*([\w-]+)/.exec(r) || [])[1] || '');
        } else delete out[b.tool_use_id]; // its report, or a launch that failed
      }
    }
    if (!notice) continue;
    const att = o.type === 'attachment' && o.attachment && o.attachment.type === 'queued_command' ? o.attachment.prompt : '';
    const note = o.type === 'user' ? textOf(content) : o.type === 'queue-operation' ? (o.operation === 'enqueue' ? '' : o.content) : att;
    if (typeof note !== 'string' || !note) continue;
    for (const n of note.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
      if (!/<status>[^<]+<\/status>/.test((n[1] as string))) continue;
      const named = ([/<task-id>([^<]+)<\/task-id>/.exec((n[1] as string)), /<tool-use-id>([^<]+)<\/tool-use-id>/.exec((n[1] as string))].filter(Boolean) as RegExpExecArray[]).map((m) => (m[1] as string).trim());
      settle((id) => named.includes(id));
    }
    for (const m of note.matchAll(/<agent-message from="([\w-]+)">\s*\[Subagent hand-back\]/g)) settle((id) => id === m[1]);
  }
  return { at: from + end + 1, out };
}
export function seatHold(input: HookInput, root: string, docs: Docs): boolean {
  if (input.agent_id || docsOff('gate')) return false;
  const writes = architectureWrites(input, root, docs);
  if (!writes.length || typeof input.transcript_path !== 'string' || !input.transcript_path) return false;
  const state = loadState(input.session_id);
  const scan = seatsOut(input.transcript_path, state.seatScan);
  if (!scan) return false;
  state.seatScan = scan;
  const out = Object.entries(scan.out);
  const held = new Set(Array.isArray(state.seatHeld) ? state.seatHeld : []);
  const fresh = out.filter(([id]) => !held.has(id));
  const target = toPosix(String(writes[0]));
  if (!fresh.length) {
    if (out.length) log(root, input, { event: 'seat-bypass', target, seats: out.map(([, s]) => s.type) });
    saveState(input.session_id, state);
    return false;
  }
  state.seatHeld = [...held, ...fresh.map(([id]) => id)].slice(-SEAT_HELD_CAP);
  saveState(input.session_id, state);
  const named = out.map(([, s]) => (s.desc ? `${s.type} ('${s.desc}')` : s.type));
  const reason = [
    `Held: ${target} is an architecture doc, and ${out.length} analyzer seat(s) this session dispatched have not handed back: ${named.join(', ')}.`,
    'The architecture write comes after verification is FINISHED (/capture-awareness architecture). Wait for the hand-back - its',
    'notification wakes this session, so no polling - fold its digest in, then write. This hold is made once per dispatch.',
  ].join('\n');
  log(root, input, { event: 'seat-hold', target, seats: out.map(([, s]) => s.type) });
  deny(input, reason, 'wait for the analyzer seats to hand back, fold their digest in, then write');
  blockRow(root, input, reason);
  return true;
}
