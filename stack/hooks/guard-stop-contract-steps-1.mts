// guard-stop-contract-steps-1.mts - the nested functions of `main`, lifted to module scope; each takes the call's context first.
// A part of guard-stop-contract-command.mts, whose `main` it was lifted out of (Rule L); it loads once beside it. What the hook is for: see the command file's head.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Block, Launch, LaunchScan, Prelude, ToolInput } from './guard-stop-contract-types.mts';
import { codeOf, readTail } from './guard-stop-contract-io.mts';
import { AFTER_WAIT_RE, BANG_LEAD_RE, DEFERRED_RE, DIFF_HOLD_RE, FINITE_WATCH_RE, FORGE_READ_RE, GATED_STEP_RE, GIT_LIST_FORM, GIT_LIST_SUB, GIT_SAFE_SUB, HANDOFF_FENCE_RE, MONITOR_END_RE, NEVER_ENDS_EXTRA_RE, NEVER_ENDS_RE, OFFER_TAIL_RE, QUESTION_NOISE_RE, READ_HEAD_RE, RUNNING_NOUN_RE, SETTLED_STATUS, SHELL_GRAMMAR_RE, SHELL_TOOL_RE, THIRD_PARTY_RE, USER_ONLY_RE, USER_RUN_RE, WAKE_RE, backgroundStale, blankUserDone, handsBackAhead, itemIsAWait, pendingItems, pendingProse, proseAskMatch, sentenceAt, serverText } from './guard-stop-contract-runs.mts';
import { ANSWER_RESULT_RE, isTypedTurn, resultText } from './guard-stop-contract-patterns.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { autoHolds } from './guard-stop-contract-steps-5.mts';
const require = createRequire(import.meta.url);

// C16: when this session's run began (the run marker's `at:` line, else its mtime); 0 with no marker - the session's start.
export function runStartMs(ctx: StopContractContext) {
  try {
    const marker = ctx.runMarkerOf(ctx.payload);
    if (!marker) return 0;
    const at = Date.parse((/^at:[ \t]*(\S+)/m.exec(fs.readFileSync(marker, 'utf8')) || [])[1] ?? '');
    return Number.isFinite(at) ? at : fs.statSync(marker).mtimeMs;
  } catch { return 0; }
}

// This session's file in the hook-blocks ledger, where the block telemetry of the command file writes its rows.
export function hookBlocksFile(ctx: StopContractContext) {
  const root = process.env.CLAUDE_PROJECT_DIR || ctx.payload.cwd || process.cwd();
  const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, ctx.docsRootEnv(), 'hook-blocks'); } })();
  return path.join(dir, `${String(ctx.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`);
}

// C16: this session's auto-answer rows of the hook-blocks ledger written at or after `sinceMs`. An absent ledger holds none.
export function autoAnswerRowsSince(ctx: StopContractContext, sinceMs: number) {
  let text = '';
  try { text = fs.readFileSync(hookBlocksFile(ctx), 'utf8'); } catch (err) { if (codeOf(err) === 'ENOENT') return []; throw err; }
  return text.split('\n').flatMap((line) => {
    if (!line.includes('auto-answer')) return [];
    try { const r = JSON.parse(line); return r && r.kind === 'auto-answer' && !(Date.parse(r.ts) < sinceMs) ? [r] : []; } catch { return []; }
  });
}

// Whether a hook asked the user about this call: a block row of the hook-blocks ledger that carries the call's id and says `ask`
// (`decision: 'ask'` on a guard's block row, `mode: 'ask'` on the secret guard's own row of an older release). The ledger is a file the model can write:
// a forged row makes one declined ask count as a hook's refusal and nothing more.
function hookAskedCall(ctx: StopContractContext, id: unknown) {
  if (!id || typeof id !== 'string') return false;
  try {
    const text = fs.readFileSync(hookBlocksFile(ctx), 'utf8');
    return text.split('\n').some((line) => {
      if (!line.includes(id)) return false;
      try { const r = JSON.parse(line); return r.tool_use_id === id && (r.decision === 'ask' || r.mode === 'ask'); } catch { return false; }
    });
  } catch { return false; }
}

// A hook's `ask` the user declined (limit H): Claude Code's rejection of a permission prompt on a call a hook asked about. A user's
// own rejection of an AskUserQuestion carries the same text but no ask row, so it keeps its old reading.
export function declinedHookAsk(ctx: StopContractContext, id: unknown, result: Parameters<Prelude['declinedByUser']>[0]) {
  try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).declinedByUser(result) && hookAskedCall(ctx, id); } catch { return false; }
}

// Did this tool result ANSWER an ask - a picked or typed answer, or the user's own rejection of the AskUserQuestion? The user's No on a
// hook's `ask` is neither: the question was never shown, so it settles nothing (limit H).
export function answersAsk(ctx: StopContractContext, block: Block | null | undefined) {
  const text = resultText(block);
  return ANSWER_RESULT_RE.test(text) && !declinedHookAsk(ctx, block && block.tool_use_id, { found: true, isError: Boolean(block && block.is_error === true), text });
}

// One MEASUREMENT row in the hook-blocks ledger: it carries a `mode`, which the analyzer reads as a
// probe and never as a block. Best-effort - a lost row is a lost measurement, never a changed turn.
export function ledgerRow(ctx: StopContractContext, row: Record<string, unknown>) {
  try {
    const file = hookBlocksFile(ctx);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify({
      ts: new Date().toISOString(), hook: path.basename(ctx.ENTRY_FILE), event: ctx.payload.hook_event_name || '', tool: ctx.payload.tool_name || '', ...row,
    }) + '\n');
  } catch { /* never throws */ }
}

// The cache-aware verdict on one route (fresh-session.mts freshVerdict): its probe row goes to the ledger once per
// session, route and answer, so a suppressed offer is counted beside a made one.
export function paysAt(ctx: StopContractContext, route: string, ctxTokens: number) {
  const v = ctx.fresh.freshVerdict(ctxTokens);
  const row = typeof ctx.fresh.verdictProbe === 'function' ? ctx.fresh.verdictProbe(route, ctxTokens, v) : null;
  if (row) ledgerRow(ctx, row);
  return !!v.pays;
}

export function userCommandHandoff(ctx: StopContractContext, text: string): boolean {
  const raw = String(text || '');
  const last = [...raw.matchAll(HANDOFF_FENCE_RE)].at(-1);
  if (!last || last.index === undefined) return false;
  const after = raw.slice(last.index + last[0].length);
  if (after.trim().length > 400) return false;
  const head = raw.slice(0, last.index).trimEnd();
  const lead = head.split(/\n[ \t]*\n/).pop() ?? '';
  const lines = (last[2] ?? '').split('\n').filter((l) => l.trim());
  const bang = lines.length > 0 && lines.every((l) => /^[ \t]*! \S/.test(l)) && BANG_LEAD_RE.test(lead);
  if (!bang && !USER_RUN_RE.test(lead)) return false;
  if (!USER_ONLY_RE.test(`${lead}\n${last[2] ?? ''}`)) return false;
  if (/\?/.test(`${lead}\n${after}`.replace(QUESTION_NOISE_RE, ' '))) return false;
  ctx.userStepRest = head.slice(0, head.length - lead.length).replace(/((?<!`)```+(?!`)|(?<!~)~~~+(?!~))[\s\S]*?\1/g, ' ');
  return true;
}

// 'tell me when you are in', 'then tell me you ...': a report of the user's own act. A clause that names an act or a choice of
// either side ('when you want it pushed', 'when you have signed in and I'll push') is not one.
const OWN_ACT_CLAUSE_RE = /\b(?:(?:then\s+)?(?:tell|let)\s+me\s+(?:know\s+)?(?:when|that|once)\s+you|then\s+(?:tell|let)\s+me\s+(?:know\s+)?you)\b(?![^.?!\n]*\b(?:pick(?:ed)?|accept(?:ed)?|ch(?:oose|osen)|select(?:ed)?|review(?:ed)?|whether|i|i'll|we|me|it|want|would|wish|like|prefer|need|ready|happy|ok|okay|fine|approve|agree|decide)\b)[^.?!\n]*/gi;

export function proseAsk(ctx: StopContractContext, text: string) {
  const said = ctx.userStepClose ? blankUserDone(text) : text;
  return proseAskMatch(ctx.ownActWait ? said.replace(OWN_ACT_CLAUSE_RE, ' ') : said) !== null;
}

const forgeActs = (ctx: StopContractContext, c: unknown) => { try { return ctx.forgeLib ? ctx.forgeLib.classifyCommand(String(c || ''), process.cwd()) : null; } catch { return null; } };

const finiteWatch = (ctx: StopContractContext, c: string) => { const acts = forgeActs(ctx, c); return acts ? acts.some((r) => r.concept === ctx.forgeLib?.CONCEPTS.WATCH) : FINITE_WATCH_RE.test(c); };

// A server or a watcher: it never ends, so no notice of its end will wake the session. A CI watch ends with its run.
const serverShell = (ctx: StopContractContext, c: string) => !finiteWatch(ctx, c) && (NEVER_ENDS_RE.test(serverText(c)) || NEVER_ENDS_EXTRA_RE.test(c));

export const forgeRead = (ctx: StopContractContext, block: Block | null | undefined) => {
  const name = String((block && block.name) || '');
  const input: ToolInput = (block && block.input) || {};
  if (!ctx.forgeLib) return SHELL_TOOL_RE.test(name) && FORGE_READ_RE.test(String(input.command || ''));
  try {
    const r = ctx.forgeLib.classify({ tool_name: name, tool_input: input });
    return !!r && (r.concept === ctx.forgeLib.CONCEPTS.READ || r.concept === ctx.forgeLib.CONCEPTS.WATCH);
  } catch { return false; }
};

export function registeredWork(ctx: StopContractContext) {
  if (ctx.payload.hook_event_name !== 'Stop' || !Array.isArray(ctx.payload.background_tasks)) return null;
  return ctx.payload.background_tasks.some((t) => {
    if (!t || typeof t !== 'object' || SETTLED_STATUS.test(String(t.status || ''))) return false;
    const type = String(t.type || '').toLowerCase();
    if (type === 'shell') return !serverShell(ctx, String(t.command || ''));
    return /^(?:subagent|workflow|teammate|cloud session|mcp task|monitor)$/.test(type);
  });
}

// A background shell that will end and report (a test run, a build): the part of liveBackgroundWork that is no seat.
export function shellRunLive(ctx: StopContractContext) {
  if (ctx.payload.hook_event_name !== 'Stop') return false;
  if (Array.isArray(ctx.payload.background_tasks)) {
    return ctx.payload.background_tasks.some((t) => !!t && typeof t === 'object' && String(t.type || '').toLowerCase() === 'shell'
      && !SETTLED_STATUS.test(String(t.status || '')) && !serverShell(ctx, String(t.command || '')));
  }
  return !!launchScan(ctx)?.live.some((l) => SHELL_TOOL_RE.test(l.name));
}

// Is a seat of the type `re` names still out - a `subagent` entry of the Stop registry not yet settled? The scoring
// backstop reads it: a grader still running is the loop's own wait, a diagnoser still running has no verdict yet. A
// harness that sends no registry is read from the transcript (sc-5): an async Agent / Task launch of that type, not ended.
export function seatLive(ctx: StopContractContext, re: RegExp) {
  if (ctx.payload.hook_event_name !== 'Stop') return false;
  if (Array.isArray(ctx.payload.background_tasks)) {
    return ctx.payload.background_tasks.some((t) => !!t && typeof t === 'object' && String(t.type || '').toLowerCase() === 'subagent'
      && !SETTLED_STATUS.test(String(t.status || '')) && re.test(String(t.agent_type || '')));
  }
  const scan = launchScan(ctx);
  return !!scan && scan.live.some((l) => /^(?:Agent|Task)$/.test(l.name) && re.test(String(l.input.subagent_type || '')));
}

export function liveBackgroundWork(ctx: StopContractContext) {
  const reg = registeredWork(ctx);
  if (reg !== null) return reg;
  const scan = launchScan(ctx);
  if (!scan) return null;
  if (scan.live.length) return true;
  return scan.truncated || scan.inherited ? null : false;
}

// The transcript's background launches still out, each { ids, monitor, name, input }, plus whether the read was cut
// short (truncated) or saw a notice for work launched before the window (inherited); null when there is none to read.
// Read once per run: liveBackgroundWork and seatLive both ask.
function launchScan(ctx: StopContractContext): LaunchScan | null | undefined {
  if (ctx.launchScanMemo === undefined) ctx.launchScanMemo = readLaunches(ctx);
  return ctx.launchScanMemo;
}

// The shells a seat's own transcript shows as still running (session fixes, B6): a launch, a command moved to the
// background past its timeout, or a Monitor, with no end seen. An end is a notice or a TaskOutput result with an ended
// status, or a stop that worked. A transcript that cannot be read names none.
const MOVED_SHELL_RE = /^Command (?:running in background with ID: |[^\n]{0,120}?moved to the background \(ID: )([\w-]+)/;
const MONITOR_SHELL_RE = /^Monitor started \(task ([\w-]+)/;
const ENDED_STATUS_RE = /^(?:completed|failed|killed|stopped)$/;
const STATUS_TAG_RE = /<status>\s*(\w+)\s*<\/status>/;
export function leftoverShells(transcriptFile: string): { id: string, command: string }[] {
  const commands = new Map<string, string>();
  const running = new Map<string, string>();
  const asks = new Map<string, string>();   // a TaskOutput or a stop call -> the id it names
  const stops = new Set<string>();
  // a notice stands alone, wrapped or indented; a `running` one is an event and ends nothing
  const ended = (text: unknown) => {
    for (const part of String(text || '').split('<task-notification>').slice(1)) {
      const notice = part.split('</task-notification>')[0]!;
      const id = /<task-id>([\w-]+)<\/task-id>/.exec(notice)?.[1];
      if (id && ENDED_STATUS_RE.test(STATUS_TAG_RE.exec(notice)?.[1] ?? '')) running.delete(id);
    }
  };
  try {
    for (const line of fs.readFileSync(transcriptFile, 'utf8').split('\n')) {
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (!o || typeof o !== 'object') continue;
      if (o.attachment?.type === 'queued_command') ended(o.attachment.prompt);
      const content = o.message?.content;
      const own = o.type === 'assistant';   // the seat's own words are no notice
      if (typeof content === 'string' && !own) ended(content);
      for (const b of Array.isArray(content) ? content : []) {
        if (b?.type === 'text') { if (!own) ended(b.text); }
        else if (b?.type === 'tool_use') {
          if (b.name === 'Bash' || b.name === 'PowerShell' || b.name === 'Monitor') commands.set(b.id, String(b.input?.command || ''));
          else if (/^(?:TaskOutput|TaskStop|KillBash|KillShell)$/.test(b.name)) {
            asks.set(b.id, String(b.input?.task_id || b.input?.shell_id || b.input?.bash_id || ''));
            if (b.name !== 'TaskOutput') stops.add(b.id);
          }
        } else if (b?.type === 'tool_result' && !b.is_error) {
          const told = o.toolUseResult;
          if (commands.has(b.tool_use_id)) {
            const text = resultText(b);
            const id = told?.backgroundTaskId || told?.taskId || (MOVED_SHELL_RE.exec(text) || MONITOR_SHELL_RE.exec(text))?.[1];
            if (id) running.set(String(id), commands.get(b.tool_use_id)!);
          } else if (asks.has(b.tool_use_id)
            && (stops.has(b.tool_use_id) || ENDED_STATUS_RE.test(String(told?.task?.status || STATUS_TAG_RE.exec(resultText(b))?.[1] || '')))) {
            running.delete(asks.get(b.tool_use_id)!);
          }
        }
      }
    }
  } catch { return []; }
  return [...running].map(([id, command]) => ({ id, command }));
}

// The text that holds a hand-back once per seat and shell while it runs and the report does not name it, else ''. It
// stops nothing. A marker that cannot be written holds nothing: the hold would come back on every try.
export function leftoverHoldText(ctx: StopContractContext): string {
  try {
    const { transcript_path: main, session_id: sid, agent_id: agent, tool_input: input } = ctx.payload;
    const file = (require('./agent-cap.mts') as typeof import('./agent-cap.mts')).subagentTranscript(main, sid, agent);
    const report = String(input?.message || '');
    const left = file ? leftoverShells(file).filter((s) => !new RegExp(`(?<![\\w-])${s.id}(?![\\w-])`).test(report)) : [];
    const safe = (s: unknown) => String(s).replace(/[^a-zA-Z0-9-]/g, '_').slice(-80);
    const untold = left.filter((s) => {
      try {
        fs.writeFileSync(`${ctx.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir()}/guard-stop-leftover-${safe(agent)}-${safe(s.id)}.told`, new Date().toISOString(), { flag: 'wx' });
        return true;
      } catch { return false; }
    });
    if (!untold.length) return '';
    const { redactShapes } = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    return untold.map((s) => `This seat started a shell that still runs: ${s.id} - ${redactShapes(s.command).replace(/\s*[\r\n]+\s*/g, ' ').slice(0, 200)}.\n`).join('')
      + 'Stop it (TaskStop, or end its process), or name it in your report if it must stay up. Then hand back again.\n';
  } catch { return ''; }
}

function readLaunches(ctx: StopContractContext): LaunchScan | null {
  const p = ctx.payload.transcript_path;
  if (!p) return null;
  let text;
  let truncated;
  try {
    const tail = readTail(p, 8 * 1024 * 1024);
    text = tail.text;
    truncated = tail.start > 0;
  } catch { return null; }
  const launched = new Map<string, { name: string, input: ToolInput, at: number }>(); // tool_use id -> { name, input }
  const live: Launch[] = [];            // { ids: Set, monitor }
  const seen = new Set<string>();     // every launch's ids, live or ended
  const noticed = new Set<string>();  // every id a notice named
  let inherited = false;
  const resultText = (c: unknown) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '');
  for (const line of text.split('\n')) {
    if (!line) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; } // the partial first line of the window
    if (!o || typeof o !== 'object') continue;
    const content = o.message && o.message.content;
    if (o.type === 'assistant') {
      if (!Array.isArray(content)) continue;
      for (const b of content) {
        if (!b || b.type !== 'tool_use') continue;
        if (/^(?:Agent|Task|Bash|PowerShell|Monitor|SendMessage)$/.test(b.name)) launched.set(b.id, { name: b.name, input: b.input || {}, at: Date.parse(o.timestamp) });
        if (/^(?:TaskStop|KillShell|KillBash)$/.test(b.name)) {
          const named = JSON.stringify(b.input || {});
          for (let i = live.length - 1; i >= 0; i--) if ([...(live[i]?.ids ?? [])].some((id) => named.includes(id))) live.splice(i, 1);
        }
      }
      continue;
    }
    if (o.type === 'user' && Array.isArray(content)) {
      for (const b of content) {
        if (!b || b.type !== 'tool_result') continue;
        if (b.is_error) continue;
        const launch = launched.get(b.tool_use_id);
        if (!launch) continue;
        const { name, input, at } = launch;
        const r = resultText(b.content);
        const meta = o.toolUseResult && typeof o.toolUseResult === 'object' ? o.toolUseResult : {};
        let taskId: string | null | undefined = null;
        if (/^(?:Agent|Task)$/.test(name)) {
          if (!(meta.status === 'async_launched' || meta.isAsync === true || input.run_in_background === true || /\bAsync agent launched\b/i.test(r))) continue;
          taskId = meta.agentId || (/\bagentId:\s*([\w-]+)/.exec(r) || [])[1];
        } else if (name === 'SendMessage') {
          taskId = meta.resumedAgentId || input.to;
          if (meta.success === false || !taskId || !(seen.has(taskId) || noticed.has(taskId))) continue;
        } else if (name === 'Monitor') {
          taskId = meta.taskId || (/\bMonitor started \(task ([\w-]+)/.exec(r) || [])[1];
          if (!taskId) continue;
        } else {
          if (input.run_in_background !== true) continue;
          const command = String(input.command || '');
          if (serverShell(ctx, command)) continue;
          taskId = meta.backgroundTaskId || (/running in background with ID:\s*([\w-]+)/i.exec(r) || [])[1];
        }
        const entry: Launch = { ids: new Set([b.tool_use_id, taskId].filter(Boolean)), monitor: name === 'Monitor', name, input, at };
        live.push(entry);
        for (const id of entry.ids) seen.add(id);
      }
    }
    if (!line.includes('<task-notification>')) continue;
    // A notice is read only where the harness delivers one - a user row's own text, a queued_command attachment
    // (absorbed mid-turn), a queue operation - never a tool result or a prompt snapshot quoting one. An `enqueue` row
    // is the notice queued, not yet delivered: the close written after it still waits on that work (5e550073, the
    // 'still running' close sat between the enqueue and the delivered row).
    const att = o.type === 'attachment' && o.attachment && o.attachment.type === 'queued_command' ? o.attachment.prompt : '';
    const note = o.type === 'user' ? (typeof content === 'string' ? content : Array.isArray(content) ? content.filter((x) => x && x.type === 'text').map((x) => x.text || '').join('\n') : '')
      : o.type === 'queue-operation' ? (o.operation === 'enqueue' ? '' : o.content) : att;
    if (typeof note !== 'string') continue;
    for (const n of note.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
      const body = n[1] ?? '';
      const ids = [/<task-id>([^<]+)<\/task-id>/.exec(body), /<tool-use-id>([^<]+)<\/tool-use-id>/.exec(body)].flatMap((m) => (m ? [(m[1] ?? '').trim()] : []));
      const ended = /<status>[^<]+<\/status>/.test(body);
      if (ended && ids.length && !ids.some((id) => seen.has(id))) inherited = true;
      for (const id of ids) noticed.add(id);
      const expired = MONITOR_END_RE.test((/<event>([\s\S]*?)<\/event>/.exec(body) || [])[1] || '');
      for (let i = live.length - 1; i >= 0; i--) {
        if ((ended || (expired && live[i]?.monitor)) && ids.some((id) => live[i]?.ids.has(id))) live.splice(i, 1);
      }
    }
  }
  const nowMs = Date.now();
  return { live: live.filter((l) => !(/^(?:Bash|PowerShell)$/.test(l.name) && backgroundStale(l.input, l.at, nowMs))), truncated, inherited };
}

export function ownWorkRunning(ctx: StopContractContext, closeTail: string, tail: string) {
  // under auto-run live work is read first: a hand-back beside it asks nobody, and the work's notice wakes the run
  if (autoHolds(ctx) && liveBackgroundWork(ctx) === true) return true;
  const held = closeTail.replace(DIFF_HOLD_RE, ' ');
  // the forward read, as the done half's own: a parenthetical aside or a past report is no hand-back over the work in
  // flight ('(the routing fix already shipped, so only the default flip is yours)' beside three running fix agents -
  // retune 3.7.1), and the items are the ones the done half reads (pendingProse keeps every index)
  if (handsBackAhead(held)) return false;
  const items = pendingItems(pendingProse(held));
  // only the hold line stood for 'pending' - with nothing else named, the close reports on the work in flight
  const holdOnly = held !== closeTail && items.length === 0;
  // ...and an item whose own sentence names the wait it is held behind ('Not run: the integration suite, waiting on the
  // Docker daemon' over a running poll - audit 2026-10-20 C02, 5e550016) is that wait's status, not a step of its own
  const waitIn = (m: RegExpExecArray) => items.some((o) => o !== m && itemIsAWait(held, o) && sentenceAt(held, o.index) === sentenceAt(held, m.index));
  // ...and a sentence opening 'After that' / 'Then' after a named wait is that wait's sequel ('Waiting on three fix
  // agents ... After that: the full npm test, one fresh review, then the push' - retune 3.7.1, 1 corpus close)
  const afterWait = (m: RegExpExecArray) => AFTER_WAIT_RE.test(sentenceAt(held, m.index)) && items.some((o) => o.index < m.index && itemIsAWait(held, o));
  const waits = items.length > 0 && items.every((m) => itemIsAWait(held, m) || GATED_STEP_RE.test(sentenceAt(held, m.index)) || waitIn(m) || afterWait(m));
  if (!holdOnly && !waits) return false;
  const live = liveBackgroundWork(ctx);
  if (live === true) return true;
  // With the registry and the transcript unread, the close's own named wait on work is taken at its word, as the judge
  // takes it ('I'm waiting for its sign-off' from a resumed verifier seat, 'Waiting on three fix agents' - retune 3.7.1).
  if (live === null) return RUNNING_NOUN_RE.test(tail) || (ctx.BACKGROUND_RE.test(tail) && WAKE_RE.test(tail)) || items.some((m) => itemIsAWait(held, m));
  return false;
}

export function turnPrompt(ctx: StopContractContext) {
  try {
    const p = ctx.payload.transcript_path;
    if (!p) return '';
    const lines = readTail(p, 1024 * 1024).text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const rowLine = lines[i] ?? '';
      if (!rowLine.includes('"user"')) continue;
      let o;
      try { o = JSON.parse(rowLine); } catch { continue; }
      if (!o || o.type !== 'user' || !o.message || !isTypedTurn(o)) continue;
      const c = o.message.content;
      const t = typeof c === 'string' ? c : c.filter((b: Block | null) => b && b.type === 'text').map((b: Block) => b.text || '').join('\n');
      if (/^\s*<(?:task-notification|local-command-stdout|local-command-caveat)>/.test(t)) continue;
      return t;
    }
  } catch { /* unreadable - no prompt */ }
  return '';
}

export function answersOthersOpen(ctx: StopContractContext, closeTail: string) {
  if (handsBackAhead(closeTail) || OFFER_TAIL_RE.test(closeTail.trim().split(/\n/).pop() ?? '')) return false;
  const items = pendingItems(closeTail);
  if (!items.length || !items.every((m) => {
    if (/^(?:awaiting|waiting (?:on|for))$/i.test(m[0])) {
      const object = closeTail.slice(m.index + m[0].length).trim();
      if (THIRD_PARTY_RE.test(object)) return true;
    }
    // the item's own clause: 'Waiting on the customer for the ids, and the next step is task 5' names the model's step
    const sentence = sentenceAt(closeTail, m.index).split(/,\s+(?:and|but|then|while)\s+|;\s*/).find((c) => c.includes(m[0])) || '';
    return DEFERRED_RE.test(sentence) || ctx.THIRD_PARTY_WAIT_RE.test(sentence);
  })) return false;
  return /\?\s*$/.test(turnPrompt(ctx).trim());
}

function substitutionsRead(ctx: StopContractContext, cmd: string, depth: number): string | null {
  let out = '';
  let dq = false;
  for (let i = 0; i < cmd.length; i += 1) {
    const ch = cmd[i];
    if (ch === "'" && !dq) { const j = cmd.indexOf("'", i + 1); if (j < 0) return null; out += cmd.slice(i, j + 1); i = j; continue; }
    if (ch === '"') dq = !dq;
    if (ch === '`') {
      const j = cmd.indexOf('`', i + 1);
      if (j < 0 || !readOnlyCommand(ctx, cmd.slice(i + 1, j), depth + 1)) return null;
      out += 'SUBST'; i = j; continue;
    }
    if (ch === '$' && cmd[i + 1] === '(') {
      const arith = cmd[i + 2] === '(';
      let level = 0;
      let j = i + 1;
      for (; j < cmd.length; j += 1) { if (cmd[j] === '(') level += 1; else if (cmd[j] === ')' && --level === 0) break; }
      if (j >= cmd.length) return null;
      if (!arith && !readOnlyCommand(ctx, cmd.slice(i + 2, j), depth + 1)) return null;
      out += 'SUBST'; i = j; continue;
    }
    out += ch;
  }
  return out;
}

export function readOnlyCommand(ctx: StopContractContext, command: unknown, depth = 0): boolean {
  const raw = String(command || '');
  if (!ctx.shellWrites || !raw.trim() || depth > 3 || /[<>]\(/.test(raw)) return false;
  const cmd = substitutionsRead(ctx, raw, depth);
  if (cmd === null) return false;
  const scan = ctx.shellWrites.scanShell(cmd);
  // `$null` is PowerShell's null device, in any letter case
  if (scan.targets.some((t) => !/^(?:\/dev\/null|\$[Nn][Uu][Ll][Ll])$/.test(t.raw)) || (scan.unread && scan.unread.length)) return false;
  const chars = scan.command.split('');
  for (const [a, b] of scan.quoted) for (let i = a; i < b; i += 1) if (chars[i] !== '\n') chars[i] = ' ';
  return chars.join('').replace(/\d*[<>]&\d*-?|&>>?|[\d*]*>>?\s*(?:\/dev\/null|\$[Nn][Uu][Ll][Ll]\b)/g, ' ').split(/&&|\|\||[;|&\n]/).every((seg) => {
    let s = seg.trim();
    while (SHELL_GRAMMAR_RE.test(s)) s = s.replace(SHELL_GRAMMAR_RE, '');
    if (/^(?:done|fi|esac|\}|\)|break|continue|true|false|:)?$/.test(s) || /^for\s+\w+(?:\s+in\b|$)/.test(s)) return true;
    if (/^set(?:\s+[-+](?:[a-zA-Z]+|o\s+\w+))*$/.test(s)) return true;
    if (/^(?:\w+=\S*\s*)+$/.test(s)) return true; // assignments alone; a substitution in one was judged above
    const words = s.replace(/^(?:\w+=\S*\s+)+/, '').split(/\s+/).filter(Boolean);
    // a system binary spelled by its path is that binary (`/usr/bin/grep`); a project script is not
    const head = (words[0] || '').replace(/^\/(?:usr\/(?:local\/)?)?bin\/|^\/opt\/homebrew\/bin\//, '');
    if (!head) return true;
    if (head === '[' || head === '[[' || head === 'test' || head === 'seq') return true;
    if (head === 'git') {
      let i = 1;
      while (i < words.length && (words[i] ?? '').startsWith('-')) i += /^(?:-C|-c|--git-dir|--work-tree)$/.test(words[i] ?? '') ? 2 : 1;
      const sub = words[i] || '';
      if (GIT_SAFE_SUB.test(sub) || GIT_LIST_SUB.test(words.slice(i).join(' '))) return true;
      const form = GIT_LIST_FORM[sub];
      return !!form && words.slice(i + 1).every((w) => form.test(w));
    }
    if (head === 'sed') return !words.some((w) => /^-[a-zA-Z]*i|^--in-place/.test(w));
    if (head === 'find') return !words.some((w) => /^-(?:delete|exec|execdir|ok|okdir|fprint\w*|fls)$/.test(w));
    // a script block or a parenthesis after a cmdlet can hold any command
    return READ_HEAD_RE.test(head) && !(head.includes('-') && /[({]/.test(s));
  });
}
