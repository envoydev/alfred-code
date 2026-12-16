// guard-unapproved-dispatch-steps.mts - the module-level types and bounds of guard-unapproved-dispatch-command.mts and the nested functions of its main, lifted to module scope (Rule L of the file-splits plan, task H5).
// Each function takes the context of one main call first; this part holds no state of its own (the command file runs once per hook process and makes the context per call).
import fs from 'fs';
import { createRequire } from 'node:module';
import path from 'path';
import type { DispatchContext } from './guard-unapproved-dispatch-context.mts';
const require = createRequire(import.meta.url);

// The members of the payload this file reads - type literals, so the payload records of hook-prelude.mts and
// agent-cap.mts take them.
export type ToolInput = { subagent_type?: unknown; prompt?: unknown; description?: unknown; to?: unknown; model?: unknown };
export type HookPayload = {
  tool_name?: string;
  tool_input?: ToolInput;
  cwd?: string;
  session_id?: string;
  hook_event_name?: string;
  agent_id?: string;
  agent_type?: unknown;
  tool_use_id?: string;
  transcript_path?: unknown;
  agent_transcript_path?: string;
};
// The modules this file loads inside a try, typed as they are; a member an older copy may lack is tested before its call.
export type Prelude = typeof import('./hook-prelude.mts');
export type ApprovalState = NonNullable<ReturnType<Prelude['approvalStamp']>>;
export type Layout = typeof import('./layout.mts');
export type PlanListing = ReturnType<Layout['planFiles']>[number];
export type AgentCap = typeof import('./agent-cap.mts');
export type CapGate = NonNullable<ReturnType<AgentCap['capGates']>>;
export type CapCount = ReturnType<AgentCap['count']> & { byName?: boolean };
export type CapProbe = ReturnType<AgentCap['probeWriter']>;
export interface Stamp { file: string; first: string; stale: boolean; state: ApprovalState | null | undefined }
export interface SpentWaiver { file: string; completed: string; folder?: boolean }
export type PlanRow = { folder: PlanListing; ms: number; size: number } | { file: string; ms: number; size: number; folder?: undefined };
export type BriefExtra = { prompt?: string };
// The bounds this hook reads and quotes with: the head of a run marker and of a stamp, a matched question or a
// Completed: value in a block's text, and the slack between a stamp's time and the ask-timeout marker's.
export const MARKER_HEAD = 2048;
const STAMP_HEAD = 4096;
export const QUOTE_CAP = 80;
const TIMEOUT_SLACK_MS = 1000;

export const seatOf = (call: ToolInput | undefined): string => String((call && call.subagent_type) || 'general-purpose');

// What an allowed dispatch adds to the brief: the sentence on an Explore or Plan one that lacks it, else nothing.
export function briefExtra(ctx: DispatchContext, call: ToolInput): BriefExtra {
  const named = seatOf(call);
  return (named === 'Explore' || named === 'Plan') && call && typeof call.prompt === 'string' && call.prompt && !call.prompt.includes(ctx.UNTRUSTED_CONTENT)
    ? { prompt: `${call.prompt}\n\n${ctx.UNTRUSTED_CONTENT}` } : {};
}

// The ONE input change of a dispatch, shared by the allowed path (`answer`) and an asked one (`blockCall`): the call with `extra`
// and, where it names no model, the one the project's .alfred/agents.json (agent-models.mts) holds for the seat; null where
// neither changes anything. A copy without the module has no entry.
export function changedInput(ctx: DispatchContext, call: ToolInput, extra: BriefExtra | undefined = briefExtra(ctx, call)): ToolInput | null {
  let entry: { model: string; from: string } | null = null;
  try { entry = call.model || ctx.unsetRepo ? null : (require('./agent-models.mts') as typeof import('./agent-models.mts')).modelFor({ start: process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd(), host: 'claude', kind: 'agents', name: seatOf(call) }); } catch { /* fail open */ }
  return entry || Object.keys(extra ?? {}).length ? { ...call, ...extra, ...(entry ? { model: entry.model } : {}) } : null;
}

export const capProbe = (ctx: DispatchContext, g: CapGate): CapProbe => (ctx.agentCap ? ctx.agentCap.probeWriter(g.root, ctx.payload, path.basename(ctx.ENTRY_FILE)) : () => undefined);

export const capUnjudged = (ctx: DispatchContext, g: CapGate): void => capProbe(ctx, g)('agent-cap-unjudged', 'probe: the agent cap could not take its lock or write its registry - the call passed unjudged');

const TYPE_NAME_AFTER = /^\s+(?:[Tt]he\s+)?(?:named\s+|called\s+)?(?:`[A-Za-z_$][^`\n]*`|[A-Z][\w$]*)/;

export const symbolQuestion = (ctx: DispatchContext, text: string): [string] | null => {
  for (const m of text.matchAll(ctx.SYMBOL_LEAD)) {
    const rest = text.slice(m.index + m[0].length);
    const name = rest.match(ctx.NAMED_AFTER) || rest.match(TYPE_NAME_AFTER);
    if (name) return [m[0] + name[0]];
  }
  return null;
};

// An allowed dispatch is ANSWERED, never denied (hookSpecificOutput.updatedInput; every other field carried over), so the
// permission system still rules the call. THE ONE EXIT of an allowed dispatch: the reply carries `changedInput`;
// with no change, nothing is written.
export function answer(ctx: DispatchContext, extra?: BriefExtra): never {
  const changed = changedInput(ctx, ctx.input, extra);
  if (changed) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: changed } }));
  process.exit(0);
}

const MAX_STAMP_AGE_MS = 8 * 60 * 60 * 1000; // 8h - re-stamping is one Write; staleness shipped unapproved dispatches

// One stamp's reading: its file, its first line while it is live, and whether it is stale. `planId` names a plan's own
// stamp (<data root>/state/approvals/<plan id>/APPROVAL, layout.mts approvalPath); none, the root one.
export function readStamp(ctx: DispatchContext, file: string, planId?: string): Stamp {
  // An auto-run stamp names its session and is that session's for the whole session (hook-prelude.mts approvalStamp); the
  // prelude reads every stamp, so the age and birth rules below are its stand-in for an install without it.
  const state = ctx.approvalStamp ? ctx.approvalStamp({ ...ctx.payload, cwd: ctx.root }, undefined, planId) : undefined;
  if (state !== undefined) return { file: state ? state.file : file, first: state && state.live ? state.first : '', stale: state !== null && !state.live, state };
  try {
    const stampMs = fs.statSync(file).mtimeMs;
    const age = Date.now() - stampMs;
    // A stamp written BEFORE this session started belongs to another session's decision, and the
    // age cap alone let one through: five implementer dispatches ran on a stamp a different,
    // already-closed session wrote 2h52m earlier - inside 8h, so the gate saw consent that this
    // run never gave (measured). The stamp is the dispatching session's own or it is not consent.
    // birthtime is real only where the filesystem reports it - Node documents that elsewhere the
    // field falls back to the ctime (or the epoch). A transcript's ctime is its LAST write, which
    // would date every stamp before the session and block every dispatch with a false 'stale';
    // a birthtime equal to the ctime is that fallback and counts as unknown (the age cap still holds).
    let sessionStartMs = 0;
    try {
      const st = fs.statSync(String(ctx.payload.transcript_path || ''));
      sessionStartMs = st.birthtimeMs && st.birthtimeMs !== st.ctimeMs ? st.birthtimeMs : 0;
    } catch { sessionStartMs = 0; }
    if (age > MAX_STAMP_AGE_MS || (sessionStartMs && stampMs < sessionStartMs)) return { file, first: '', stale: true, state: undefined };
    return { file, first: (fs.readFileSync(file, 'utf8').split('\n')[0] ?? '').trim(), stale: false, state: undefined };
  } catch {
    return { file, first: '', stale: false, state: undefined }; // absent or unreadable - no approval recorded
  }
}

const SPENT_SCAN_FILES = 50;

const SPENT_SCAN_BYTES = 1024 * 1024;

// PF1 (spec 6): a folder plan spends the waiver through its status.json - a file of at most SPENT_SCAN_BYTES, newer than
// the stamp, whose read is ok with completedAt set. Listed by layout.planFiles; an older layout.mts copy keeps the flat loop.
export const planStatusEngine = (ctx: DispatchContext) => { if (ctx.planStatusMod === undefined) { try { ctx.planStatusMod = require('./plan-status-command.mts') as typeof import('./plan-status-command.mts'); } catch { ctx.planStatusMod = null; } } return ctx.planStatusMod; };

export function folderSpent(ctx: DispatchContext, p: PlanListing, stampMs: number): SpentWaiver | null {
  if (p.dir === null) return null; // a flat plan has no folder whose status.json could spend the waiver
  const status = path.join(p.dir, 'status.json');
  let st;
  try { st = fs.statSync(status); } catch { return null; }
  if (!st.isFile() || st.size > SPENT_SCAN_BYTES || st.mtimeMs <= stampMs) return null;
  const S = planStatusEngine(ctx);
  const read = S ? S.readStatus(p.dir) : null;
  return read && read.ok && read.status.completedAt ? { file: p.dir, completed: String(read.status.completedAt), folder: true } : null;
}

export function autoSpentBy(ctx: DispatchContext, stampFile: string, dirs: string[], root: string): SpentWaiver | null {
  let stampMs;
  try {
    stampMs = fs.statSync(stampFile).mtimeMs;
    if (/^session:/m.test(fs.readFileSync(stampFile, 'utf8').slice(0, STAMP_HEAD))) return null;
  } catch { return null; }
  const plans: PlanRow[] = [];
  if (root && ctx.layout && typeof ctx.layout.planFiles === 'function') {
    let listed: PlanListing[] = [];
    try { listed = ctx.layout.planFiles(root); } catch { listed = []; }
    for (const p of listed) {
      if (p.shape === 'folder') { plans.push({ folder: p, ms: p.mtimeMs, size: 0 }); continue; }
      // PF1 flat plan - until 4.0.0: a single-file plan's Completed: line
      try { const st = fs.statSync(p.md); if (st.isFile()) plans.push({ file: p.md, ms: st.mtimeMs, size: st.size }); } catch { /* gone: no evidence */ }
    }
    dirs = [];
  }
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (!name.endsWith('.md')) continue;
      const file = path.join(dir, name);
      try { const st = fs.statSync(file); if (st.isFile()) plans.push({ file, ms: st.mtimeMs, size: st.size }); } catch { /* gone: no evidence */ }
    }
  }
  plans.sort((a, b) => b.ms - a.ms);
  for (const p of plans.slice(0, SPENT_SCAN_FILES)) {
    if (p.ms <= stampMs) break;
    if (p.folder) { const spent = folderSpent(ctx, p.folder, stampMs); if (spent) return spent; continue; }
    if (p.size > SPENT_SCAN_BYTES) continue;
    let text;
    try { text = fs.readFileSync(p.file, 'utf8'); } catch { continue; }
    const m = /^Completed:[ \t]*(\S[^\r\n]*)$/m.exec(text);
    if (m) return { file: p.file, completed: (m[1] ?? '').trim() };
  }
  return null;
}

export const toPosixRel = (ctx: DispatchContext, dir: string): string => path.relative(ctx.root, dir).split(path.sep).join('/');

// Ruling S3 (2026-10-20): a stamp written AFTER an ask the idle timeout closed records no one's approval - nobody
// answered (hook-prelude.mts `askTimedOut`; the answer hook writes the session's marker and clears it on the next
// answer or typed prompt). Denied once, the marker spent, so a re-asked and answered approval is never held twice.
export function stampAfterTimeout(ctx: DispatchContext, file: string): boolean {
  try {
    const pre = require('./hook-prelude.mts') as Prelude;
    if (typeof pre.askTimeoutMarker !== 'function') return false;
    const marker = pre.askTimeoutMarker(ctx.payload.session_id);
    const at = fs.statSync(marker).mtimeMs;
    if (fs.statSync(file).mtimeMs + TIMEOUT_SLACK_MS < at) return false;
    fs.rmSync(marker, { force: true });
    return true;
  } catch { return false; }
}
