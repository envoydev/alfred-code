// guard-stop-contract-turn-work.mts - what the turn did: its source edits and runs in order, and whether it owes an `Execution:` line.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import fs from 'node:fs';
import path from 'node:path';
import type { Edit, MessageRow, Run, ShellStep } from './guard-stop-contract-types.mts';
import { readTail } from './guard-stop-contract-io.mts';
import { ignoredEdits } from './guard-stop-contract-machine.mts';
import { buildTestKind, buildTestRun, stripWrappers } from './guard-stop-contract-work.mts';
import { DISPATCH_TOOL_RE, DONE_GATE_SKILL_RE, EDIT_TOOL_RE, GIT_OWN_RE, MAKES_WHAT_RE, NAV_EDIT_RE, NG_RED_RE, NO_CONTENT_VERB_RE, NOT_A_RUN_CMD_RE, PROSE_FILE_RE, RED_SUMMARY_RE, RUN_OUTPUT_RE, RUN_WRAPPER_RE, SHELL_TOOL_RE, SKIP_MARKER_RE, SKIPPED_RE } from './guard-stop-contract-work-constants.mts';
import { isTypedTurn } from './guard-stop-contract-rows.mts';
import type { StopContractContext } from './guard-stop-contract-context.mts';
import { projectRoot } from './guard-stop-contract-state.mts';
import { EXECUTION_LINE_RE, NOT_A_RUN_RE, READ_BYTES, RUN_OUTPUT_CHARS, STRATEGY_SKILL_RE } from './guard-stop-contract-turn-constants.mts';

// A shell call, as ordered steps: { index, run } for a segment that ran something, { index, file,
// make, del, mkdir } for a written path, resolved from `root` through the call's own `cd`s - `make` a
// whole-file write, `del` a removal (`rm`, a move's source), `mkdir` a directory made (no edit, only
// what a later removal can undo). Without shell-writes.mts beside the hook, the whole call is one run.
function shellSteps(ctx: StopContractContext, command: unknown, root: string): ShellStep[] {
  const cmd = String(command || '');
  if (!ctx.shellWrites) return cmd.trim() ? [{ index: 0, run: cmd.trim().replace(/\s+/g, ' ').slice(0, 60) }] : [];
  const scan = ctx.shellWrites.scanShell(cmd);
  const chars = scan.command.split('');
  for (const [a, b] of scan.quoted) for (let i = a; i < b; i += 1) if (chars[i] !== '\n') chars[i] = ' ';
  const masked = chars.join('').replace(/\d*[<>]&\d*-?|&>>?/g, (m: string) => ' '.repeat(m.length));
  const cuts: Array<{ index: number, 0: string }> = [...masked.matchAll(/&&|\|\||[;|&\n]/g)];
  const out: ShellStep[] = [];
  let from = 0;
  for (const cut of cuts.concat([{ index: masked.length, 0: '' }])) {
    const at = from;
    const end = cut.index;
    from = cut.index + cut[0].length;
    const text = masked.slice(at, end);
    if (!text.trim()) continue;
    const mine = scan.targets.filter((t) => t.index >= at && t.index < end);
    const kind = buildTestKind(text);
    const head = stripWrappers(text.trim().replace(/^[({]+\s*/, ''), RUN_WRAPPER_RE);
    const word = head.split(/\s+/)[0] || '';
    const edits = mine.some((t) => t.what === 'an in-place edit' || t.what === 'an interpreter write');
    if (kind || (!edits && word && !NOT_A_RUN_RE.test(word) && !NOT_A_RUN_CMD_RE.test(head))) {
      out.push({ index: at, run: kind || scan.command.slice(at, end).trim().replace(/\s+/g, ' ').slice(0, 60) });
      continue; // a run's own redirection is its output, never an edit
    }
    for (const t of mine) {
      const mkdir = t.verb === 'mkdir';
      if ((NO_CONTENT_VERB_RE.test(t.verb) && !mkdir) || /^a git write/.test(t.what)) continue;
      const raw = scan.expandVars(t.raw);
      if (ctx.shellWrites.isVar(raw) || raw.startsWith('~')) continue;
      const base = ctx.shellWrites.anchorAt(scan.cds, t.index, root);
      if (base === null && !path.isAbsolute(raw)) continue; // relative to a cd it cannot follow
      out.push({ index: t.index, file: path.resolve(base || root, raw), make: MAKES_WHAT_RE.test(t.what),
        del: t.verb === 'rm' || /^a move OUT/.test(t.what), mkdir });
    }
  }
  return out.sort((x, y) => x.index - y.index);
}

// The rows of a transcript text that carry a message, oldest first.
function messageRows(text: string): MessageRow[] {
  return text.split('\n').flatMap((line) => {
    if (!line.trim()) return [];
    try { const o = JSON.parse(line); return o && o.message ? [o] : []; } catch { return []; } // the window's partial first line
  });
}

// Where the newest prompt the user typed stands in `rows`; -1 where none does.
const typedRowAt = (rows: MessageRow[]): number => rows.findLastIndex((row) => row.type === 'user' && !row.isCompactSummary && isTypedTurn(row));

// The turn's name in a once-per-turn marker, from the row that opened it.
const turnKeyOf = (typed: MessageRow | undefined): string => (typed ? String(typed.uuid || typed.timestamp || 'turn') : 'noturn');

// The turn's source edits and runs, in order, after its last TYPED row.
export function turnWork(ctx: StopContractContext) {
  const p = ctx.payload.transcript_path;
  if (!p) return null;
  const { text: tail, start } = readTail(p, READ_BYTES.work);
  let rows = messageRows(tail);
  let b = typedRowAt(rows);
  if (b < 0 && start > 0) { rows = messageRows(readTail(p, READ_BYTES.wide).text); b = typedRowAt(rows); }
  const turn = rows.slice(b + 1);
  const results = new Map<string, { error: boolean, text: string }>();
  for (const o of turn) {
    const c = o.type === 'user' && Array.isArray(o.message.content) ? o.message.content : [];
    for (const blk of c) {
      if (!blk || blk.type !== 'tool_result') continue;
      const text = typeof blk.content === 'string' ? blk.content
        : Array.isArray(blk.content) ? blk.content.map((x: { text?: unknown } | null) => (x && typeof x.text === 'string' ? x.text : '')).join('\n') : '';
      results.set(blk.tool_use_id, { error: blk.is_error === true, text });
    }
  }
  const root = path.resolve(projectRoot(ctx));
  let realRoot = root;
  try { realRoot = fs.realpathSync(root); } catch { /* compare the spelled root only */ }
  const relIn = (base: string, f: string) => { const rel = path.relative(base, f); return rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel) ? rel : null; };
  const sourceEdit = (file: unknown) => {
    if (typeof file !== 'string' || !file || PROSE_FILE_RE.test(file)) return null;
    const f = path.resolve(root, file);
    for (const base of [root, realRoot]) {
      const rel = relIn(base, f);
      if (!rel) continue;
      if (rel.split(/[\\/]/)[0] === '.claude' || GIT_OWN_RE.test(rel) || relIn(path.resolve(base, ctx.docsRootEnv()), f)) return null;
      return rel;
    }
    return null;
  };
  // A red run RAN ('Exit code N'); a denial, a rejection or a timeout did not. A missing result counts
  // as a run (the transcript can lag, and the gate fails open) but never as an edit.
  const ranCode = (res: { error: boolean, text: string }) => /^\s*(?:Error:\s*)?Exit code -?\d+/i.test(res.text);
  let at = 0;
  const edits: Edit[] = []; // { at, rel, file, make, del, mkdir }, in order
  let lastRun: Run | null = null;
  let skill = false;
  const red: string[] = [];      // build / test runs of this turn that went red (the RUNNERS list's runners)
  const skipped: string[] = [];  // ... and those whose summary reports a skipped test
  let skipEdit = false; // a source edit this turn that ADDED a skip marker
  for (const o of turn) {
    const c = o.type === 'assistant' && Array.isArray(o.message.content) ? o.message.content : [];
    for (const blk of c) {
      if (!blk || blk.type !== 'tool_use') continue;
      at += 1;
      const res = results.get(blk.id);
      const input = blk.input || {};
      const name = String(blk.name);
      if (name === 'Skill') {
        if (res && !res.error && DONE_GATE_SKILL_RE.test(String(input.skill || ''))) skill = true;
      } else if (EDIT_TOOL_RE.test(name)) {
        const file = input.file_path || input.notebook_path;
        const rel = res && !res.error ? sourceEdit(file) : null;
        if (rel) edits.push({ at, rel, file: path.resolve(root, file), make: name === 'Write' });
        const multi = Array.isArray(input.edits) ? input.edits : [];
        const added = [input.new_string, input.content, ...multi.map((e: { new_string?: unknown } | null) => e && e.new_string)].filter((x) => typeof x === 'string').join('\n');
        const removed = [input.old_string, ...multi.map((e: { old_string?: unknown } | null) => e && e.old_string)].filter((x) => typeof x === 'string').join('\n');
        if (rel && SKIP_MARKER_RE.test(added) && !SKIP_MARKER_RE.test(removed)) skipEdit = true;
      } else if (NAV_EDIT_RE.test(name)) {
        const rel = res && !res.error && input.relative_path ? sourceEdit(String(input.relative_path)) : null;
        if (rel) edits.push({ at, rel, file: path.resolve(root, String(input.relative_path)) });
      } else if (DISPATCH_TOOL_RE.test(name)) {
        if (!res || !res.error) lastRun = { at, kind: `the dispatched ${input.subagent_type || 'agent'}` };
      } else if (ctx.shellWrites ? ctx.shellWrites.isShellTool(name) : SHELL_TOOL_RE.test(name)) {
        // The whole shell route (R8): Monitor runs its command under Bash's rules.
        if (res && res.error && !ranCode(res)) continue;
        const command = String(typeof input === 'string' ? input : input.command || '');
        const bt = res ? buildTestRun(command) : null;
        if (bt && res) {
          const out = res.text.slice(-RUN_OUTPUT_CHARS);
          if ((res.error && ranCode(res)) || RED_SUMMARY_RE.test(out) || (/^(?:ng|nx) /.test(bt.kind) && NG_RED_RE.test(out))) red.push(bt.kind);
          if (SKIPPED_RE.test(out)) skipped.push(bt.kind);
        }
        for (const step of shellSteps(ctx, command, root)) {
          const pos = at + (step.index + 1) / (command.length + 2);
          if (step.run) lastRun = { at: pos, kind: step.run };
          else if (res && step.file !== undefined && !RUN_OUTPUT_RE.test(step.file)) {
            const rel = sourceEdit(step.file);
            if (rel) edits.push({ at: pos, rel, file: step.file, make: step.make, del: step.del, mkdir: step.mkdir });
          }
        }
      }
    }
  }
  // A removal of a path this turn made (or of one inside a directory it made) undoes that path's
  // writes: neither they nor the removal changed the tree. Any other removal is an edit.
  const inside = (p: string, dir: string) => p === dir || p.startsWith(dir + path.sep);
  const made: string[] = [];
  let kept: Edit[] = [];
  for (const e of edits) {
    if (e.del && made.some((m) => inside(e.file, m))) { kept = kept.filter((k) => !inside(k.file, e.file)); continue; }
    if (e.make || e.mkdir) made.push(e.file);
    if (!e.mkdir) kept.push(e);
  }
  const lastRunAt = lastRun ? lastRun.at : null;
  const since = lastRunAt !== null ? kept.filter((e) => e.at > lastRunAt) : kept;
  const ignored = since.length ? ignoredEdits(root, since) : new Set<Edit>();
  const left = since.filter((e) => !ignored.has(e));
  const lastEdit = left.length ? left[left.length - 1] : null;
  return { turnKey: turnKeyOf(rows[b]), lastEdit, lastRun,
    lastKept: kept.length ? kept[kept.length - 1] : null, skill, red, skipped, skipEdit };
}

// The EXECUTION-LINE probe's read (audit 2026-10-10, T4 cross-track, 5e550006: habits-execution-strategy loaded and no
// `Execution:` line after it - the skill's own sign of a skip). Did this turn load the skill, and does any text it wrote
// after the load - prose or an ask's question - carry the line? A tail without the skill's name reads no row.
export function execLineMissed(ctx: StopContractContext) {
  const p = ctx.payload.transcript_path;
  if (!p) return null;
  const raw = readTail(p, READ_BYTES.work).text;
  if (!raw.includes('habits-execution-strategy')) return null;
  const rows = messageRows(raw);
  const b = typedRowAt(rows);
  let loaded = false;
  let text = '';
  for (const o of rows.slice(b + 1)) {
    if (o.type !== 'assistant' || !Array.isArray(o.message.content)) continue;
    for (const blk of o.message.content) {
      if (!blk) continue;
      if (loaded && blk.type === 'text') text += `\n${blk.text || ''}`;
      if (blk.type !== 'tool_use') continue;
      const input = blk.input || {};
      if (loaded && blk.name === 'AskUserQuestion') {
        for (const q of input.questions || []) {
          text += `\n${(q && q.question) || ''}`;
          // the verdict rides the flow's MODE ask (habits-execution-strategy: 'the line rides the flow's mode ask'): an ask
          // whose options name the execution mode carries it - 2 of 2 conforming task-solve runs logged a miss for it
          // (audit 2026-10-20 C08, 5e550129, 5e550087)
          if (q && Array.isArray(q.options) && q.options.some((o: { label?: unknown } | null) => o && /\b(?:in this session|inline|through the (?:agent )?seats|dispatch(?:ed)? (?:the )?(?:agent )?seats?|subagents?|worktrees?)\b/i.test(String(o.label || '')))) text += '\nExecution: the mode ask';
        }
      }
      if (blk.name === 'Skill' && STRATEGY_SKILL_RE.test(String(input.skill || ''))) loaded = true;
    }
  }
  if (!loaded) return null;
  return { missed: !EXECUTION_LINE_RE.test(text), turnKey: turnKeyOf(rows[b]) };
}
