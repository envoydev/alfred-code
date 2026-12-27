// docs-session-store.mts - the hook's state files (the session's and one per actor), their sweep and the small helpers every part uses.
// A part of docs-session-command.mts: the per-run values these read sit in docs-session-state.mts.
import fs from 'node:fs';
import os from 'os';
import path from 'path';
import { docsSessionState } from './docs-session-state.mts';
import type { GitSafe, Part, State, AgentState, HookInput, Gate } from './docs-session-types.mts';
import { layout } from './docs-session-base.mts';
import { createRequire } from 'node:module';
import { MAIN_ACTOR, SWEEP_MS } from './docs-session-constants.mts';
const require = createRequire(import.meta.url);
export const gitSafe: GitSafe = (argv, opts) => (require('./hook-prelude.mts') as { gitSafe: GitSafe }).gitSafe(argv, opts);
export const docsOff = (part: Part) => docsSessionState.partOff('docs-session', part);
// layout.mts's reader when it is beside this file; an older copy route without layout.mts reads the fixed root itself.
export const docsRootEnv = () => (layout && typeof layout.docsRoot === 'function' ? layout.docsRoot() : docsSessionState.envOf(process.env, 'DOCS_PATH') || '.alfred/docs');
export const budgetLeft = () => (docsSessionState.DEADLINE === null ? Infinity : docsSessionState.DEADLINE - Date.now());
export const gitTimeout = (own = 5000) => Math.max(0, Math.min(own, budgetLeft()));
// Whether a git call that threw gave an answer: an exit code. One cut at its timeout, or that never started, says nothing
// about the repository, so its caller must not read it as 'no'.
export const gitAnswered = (error: unknown): boolean => typeof (error as { status?: unknown } | null)?.status === 'number';
export const phase = <T,>(name: string, run: () => T): T => { const at = Date.now(); try { return run(); } finally { docsSessionState.PHASES[name] = (docsSessionState.PHASES[name] || 0) + Date.now() - at; } };
// ONE spelling for every path this hook records, compares or matches against a source root: git answers in forward
// slashes, and on win32 `path.relative` answers in backslashes, so an unnormalised path matches nothing git reports -
// which silently took both the write attribution and the first-change gate's own root check down on every Windows
// session. Only the platform's OWN separator is translated: on posix a backslash is a legal character in a file name.
export const toPosix = (p: string, sep: string = path.sep): string => (sep === '/' ? p : String(p).split(sep).join('/'));
export const statePath = (s: string | undefined, agent?: string): string => path.join(os.tmpdir(),
  `docs-session-${String(s || 'none').replace(/[^\w-]/g, '')}${agent ? `--${agent}` : docsSessionState.MEMBER ? `-m-${docsSessionState.MEMBER}` : ''}.json`);
export const loadState = (s: string | undefined): State => { let v: Partial<State> = {}; try { v = JSON.parse(fs.readFileSync(statePath(s), 'utf8')); } catch {} return { consults: [], holds: 0, edits: 0, asked: false, snapshot: null, ...v }; };
// This hook's own litter: one state file per session plus one per actor, in a directory its sibling scan then reads.
// Swept opportunistically when a NEW state file appears - once per process, so a busy session pays it once and a
// tool call that only updates an existing file pays nothing. Bounded and fail-silent throughout: a slow, unreadable
// or undeletable temp directory must never cost this hook its row's timeout. A file exactly at the cutoff is KEPT.
// The work is bounded by TIME rather than by a count of files: a count cap is reached first by the very litter this
// sweep exists to clear, and a sweep that gives up before it frees anything never shrinks the directory it is
// walking. 50ms out of the row's timeout, and whatever is left over is taken by the next run.
const SWEEP_BUDGET_MS = 50;
export function sweepOldState(now = Date.now(), dir = os.tmpdir()) {
  const deadline = Date.now() + SWEEP_BUDGET_MS;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.startsWith('docs-session-') || !/\.json(?:\.\d+\.tmp)?$/.test(f)) continue;
      if (Date.now() > deadline) return;
      try { if (now - fs.statSync(path.join(dir, f)).mtimeMs > SWEEP_MS) fs.rmSync(path.join(dir, f), { force: true }); } catch {}
    }
  } catch {}
}
export const saveState = (s: string | undefined, v: State | AgentState, agent?: string) => {
  const file = statePath(s, agent);
  let fresh = false;
  try { fresh = !fs.existsSync(file); } catch {}
  // Written whole or not at all: a parallel PreToolUse call read a half-written file as `{snapshot: null}` and saved it
  // back, losing the session's snapshot - 1 in 40 rounds at 4 parallel calls, 6 in 10 at 24 - and with it the Stop ask
  // (audit 2026-10-08). A rename replaces the file in one step; where it cannot (a reader holding it open on win32), the
  // direct write is the old behaviour.
  const tmp = `${file}.${process.pid}.tmp`;
  let staged = false;
  try { fs.writeFileSync(tmp, JSON.stringify(v)); staged = true; fs.renameSync(tmp, file); }
  catch { try { fs.rmSync(tmp, { force: true }); if (staged) fs.writeFileSync(file, JSON.stringify(v)); } catch {} }
  if (fresh && !docsSessionState.swept) { docsSessionState.swept = true; sweepOldState(); }
};
// A dispatched agent gets a state file of its OWN, beside the session's and named for it. Same store, one key finer:
// agents run in parallel, and a shared file they all read-modify-write loses rows - a lost 'blocked' row is a SECOND
// block on an agent that already answered, which is worse than never asking.
export const loadAgent = (s: string | undefined, agent: string): AgentState => { let v: Partial<AgentState> = {}; try { v = JSON.parse(fs.readFileSync(statePath(s, agent), 'utf8')); } catch {} return { snapshot: null, asked: [], warned: [], askedAt: '', blocked: false, answered: false, ...v }; };
// Both subagent payloads carry `agent_id` (documented on SubagentStart and SubagentStop alike) - that is the only
// field that tells two seats of ONE type apart. The published examples spell the same field 'agent-abc123' at start
// and 'def456' at stop, so the prefix is dropped before keying: a key that matched on only one of the two events
// would snapshot an agent and then ask a different one. With no id at all the type is the best key left, and two
// parallel seats of one type then share a snapshot and one block.
export const agentKey = (input: HookInput): string => String(input.agent_id || input.agent_type || 'agent').replace(/^agent-/, '').replace(/[^\w-]/g, '').slice(0, 64) || 'agent';
// Who made a write. `agent_id` / `agent_type` are populated on a TOOL event only when the hook fires INSIDE a
// subagent, so the main session - and every skill, whose work is main-session work - records under one key of its
// own and its Stop can answer for what it wrote itself.
// The dot is load-bearing: agentKey strips every character outside [\w-], so no agent name can ever produce this
// key and no seat can land in the main session's file. Structural, not a convention to remember.
export const actorKey = (input: HookInput): string => (input.agent_id || input.agent_type ? agentKey(input) : MAIN_ACTOR);
// The first-change gate's record, per actor (loading audit 2026-10-21 G4): a section a seat was handed never reached the
// main context, and the main session's read never reached a seat. A pre-2.8.x session file's top-level fields are the
// main session's.
export function gateOf(state: State, input: HookInput): Gate {
  const key = actorKey(input);
  if (!state.gate || typeof state.gate !== 'object' || Array.isArray(state.gate)) state.gate = {};
  const held = state.gate[key];
  if (!held || typeof held !== 'object' || Array.isArray(held)) {
    state.gate[key] = key === MAIN_ACTOR
      ? { consults: Array.isArray(state.consults) ? state.consults : [], holds: Number(state.holds) || 0, candidates: !!state.candidates }
      : { consults: [], holds: 0, candidates: false };
  }
  // A stored record with a malformed field reads as an empty one (fail open: a compact start once threw on it).
  const gate = (state.gate[key] as Gate);
  if (!Array.isArray(gate.consults)) gate.consults = [];
  if (typeof gate.holds !== 'number') gate.holds = Number(gate.holds) || 0;
  if (!Array.isArray(gate.unmatched)) gate.unmatched = [];
  return gate;
}
// A /clear re-arms this actor's gate in each joined member's file of the session too (stage 6); a compaction only drops the
// actor's entry claims, so its orientation is sent again (A4: the read marks stay).
export function rearmMembers(input: HookInput, rearmGates: boolean) {
  const stem = `${path.basename(statePath(input.session_id), '.json')}-m-`;
  for (const f of rearmGates ? tmpEntries().filter((e) => e.startsWith(stem) && /^[0-9a-f]{12}\.json$/.test(e.slice(stem.length))) : []) {
    docsSessionState.MEMBER = f.slice(stem.length, -5); const st = loadState(input.session_id);
    Object.assign(gateOf(st, input), { consults: [], holds: 0, candidates: false, unmatched: [] }); saveState(input.session_id, st);
  }
  docsSessionState.MEMBER = '';
  const claims = tmpEntries().filter((e) => e.startsWith(stem) && e.endsWith(`-e-${claimKey(input)}.json`));
  for (const f of claims) try { fs.unlinkSync(path.join(os.tmpdir(), f)); } catch {}
}
export const claimKey = (input: HookInput): string => actorKey(input).replace(/[^\w.-]/g, '');
// A worktree a seat was given under `.claude/worktrees/<n>/` mirrors the project: its paths are judged as the project's.
export const unWorktree = (p: string): string => { const m = /^\.claude\/worktrees\/[^/]+\/(.+)$/.exec(p); return m ? (m[1] as string) : p; };
// The checkout an actor's writes belong to, recorded beside them so another session on the same project can tell its
// own paths from one of another project's (both are project-relative). On win32 the case is folded, as the file system does.
export const rootKey = (root: unknown): string => { const k = toPosix(path.resolve(String(root || '.'))); return process.platform === 'win32' ? k.toLowerCase() : k; };
// The temp dir listed once per Stop and shared by both attribution reads of docs-session-record.mts (52,840 entries cost 78ms to list twice).
export const tmpEntries = (): string[] => { try { return fs.readdirSync(os.tmpdir()); } catch { return []; } };
