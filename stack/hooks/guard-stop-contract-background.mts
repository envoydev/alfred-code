// guard-stop-contract-background.mts - the background work a session or a seat still has running.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import type { Launch, LaunchScan, ToolInput } from './guard-stop-contract-types.mts';
import { BACKGROUND_STALE_MS, ENDED_STATUS_RE, FINITE_WATCH_RE, LAUNCH_TOOL_RE, MONITOR_END_RE, MONITOR_SHELL_RE, MOVED_SHELL_RE, NEVER_ENDS_EXTRA_RE, NEVER_ENDS_RE, OWN_SCRIPT_RE, REPORTING_TASK_RE, SETTLED_STATUS, SHELL_ARITH_RE, SHELL_ASSIGN_RE, SHELL_FOLDER_RE, SHELL_VAR_RE, STATUS_TAG_RE, STOP_TOOL_RE, TOLD_COMMAND_CHARS } from './guard-stop-contract-background-constants.mts';
import { readTail } from './guard-stop-contract-io.mts';
import { LAUNCH_TAIL_BYTES } from './guard-stop-contract-rows-constants.mts';
import { resultText } from './guard-stop-contract-rows.mts';
import { logDir } from './guard-stop-contract-state.mts';
import { DISPATCH_TOOL_RE, SHELL_TOOL_RE } from './guard-stop-contract-work-constants.mts';
const require = createRequire(import.meta.url);

const serverText = (c: unknown) => String(c || '').replace(SHELL_ARITH_RE, ' ').replace(SHELL_ASSIGN_RE, ' ').replace(SHELL_VAR_RE, ' ')
  .replace(SHELL_FOLDER_RE, '$1.').replace(OWN_SCRIPT_RE, ' ');

// A background shell launched at `launchedAtMs` is stale past BACKGROUND_STALE_MS; a launch with no readable time is never
// stale. The call's `timeout` bounds a foreground call and no background shell (a 600000 ms ceiling at 15 min is no end), so a
// background launch ignores it; a launch that is no background one keeps its own timeout.
function backgroundStale(input: ToolInput | null | undefined, launchedAtMs: number, nowMs: number) {
  if (!Number.isFinite(launchedAtMs)) return false;
  const timeoutMs = input && input.run_in_background !== true && typeof input.timeout === 'number' && Number.isFinite(input.timeout) && input.timeout > 0 ? input.timeout : 0;
  return nowMs - launchedAtMs > (timeoutMs || BACKGROUND_STALE_MS);
}

const forgeActs = (ctx: StopContractContext, c: unknown) => { try { return ctx.forgeLib ? ctx.forgeLib.classifyCommand(String(c || ''), process.cwd()) : null; } catch { return null; } };

const finiteWatch = (ctx: StopContractContext, c: string) => { const acts = forgeActs(ctx, c); return acts ? acts.some((r) => r.concept === ctx.forgeLib?.CONCEPTS.WATCH) : FINITE_WATCH_RE.test(c); };

// A server or a watcher: it never ends, so no notice of its end will wake the session. A CI watch ends with its run.
const serverShell = (ctx: StopContractContext, c: string) => !finiteWatch(ctx, c) && (NEVER_ENDS_RE.test(serverText(c)) || NEVER_ENDS_EXTRA_RE.test(c));

// Whether the harness's task registry holds work that will end and report; null where the payload carries none.
export function registeredWork(ctx: StopContractContext) {
  if (ctx.payload.hook_event_name !== 'Stop' || !Array.isArray(ctx.payload.background_tasks)) return null;
  return ctx.payload.background_tasks.some((t) => {
    if (!t || typeof t !== 'object' || SETTLED_STATUS.test(String(t.status || ''))) return false;
    const type = String(t.type || '').toLowerCase();
    if (type === 'shell') return !serverShell(ctx, String(t.command || ''));
    return REPORTING_TASK_RE.test(type);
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
  return !!scan && scan.live.some((l) => DISPATCH_TOOL_RE.test(l.name) && re.test(String(l.input.subagent_type || '')));
}

// Whether work this session launched is still out: true, false, or null where it cannot be told.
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
          if (SHELL_TOOL_RE.test(b.name) || b.name === 'Monitor') commands.set(b.id, String(b.input?.command || ''));
          else if (b.name === 'TaskOutput' || STOP_TOOL_RE.test(b.name)) {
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
        fs.writeFileSync(`${logDir(ctx)}/guard-stop-leftover-${safe(agent)}-${safe(s.id)}.told`, new Date().toISOString(), { flag: 'wx' });
        return true;
      } catch { return false; }
    });
    if (!untold.length) return '';
    const { redactShapes } = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    return untold.map((s) => `This seat started a shell that still runs: ${s.id} - ${redactShapes(s.command).replace(/\s*[\r\n]+\s*/g, ' ').slice(0, TOLD_COMMAND_CHARS)}.\n`).join('')
      + 'Stop it (TaskStop, or end its process), or name it in your report if it must stay up. Then hand back again.\n';
  } catch { return ''; }
}

// Reads the launches of launchScan out of the newest LAUNCH_TAIL_BYTES of the transcript.
function readLaunches(ctx: StopContractContext): LaunchScan | null {
  const p = ctx.payload.transcript_path;
  if (!p) return null;
  let text;
  let truncated;
  try {
    const tail = readTail(p, LAUNCH_TAIL_BYTES);
    text = tail.text;
    truncated = tail.start > 0;
  } catch { return null; }
  const launched = new Map<string, { name: string, input: ToolInput, at: number }>(); // tool_use id -> { name, input }
  const live: Launch[] = [];            // { ids: Set, monitor }
  const seen = new Set<string>();     // every launch's ids, live or ended
  const noticed = new Set<string>();  // every id a notice named
  let inherited = false;
  const lines = (c: unknown) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '');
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
        if (LAUNCH_TOOL_RE.test(b.name)) launched.set(b.id, { name: b.name, input: b.input || {}, at: Date.parse(o.timestamp) });
        if (STOP_TOOL_RE.test(b.name)) {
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
        const r = lines(b.content);
        const meta = o.toolUseResult && typeof o.toolUseResult === 'object' ? o.toolUseResult : {};
        let taskId: string | null | undefined = null;
        if (DISPATCH_TOOL_RE.test(name)) {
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
  return { live: live.filter((l) => !(SHELL_TOOL_RE.test(l.name) && backgroundStale(l.input, l.at, nowMs))), truncated, inherited };
}
