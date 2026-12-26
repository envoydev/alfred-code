// docs-session-writes.mts - the judges of a write: a shell command's path words, the sections a session consulted, the ledger rows of a block, the plan close and the plan-folder write.
// A part of docs-session-command.mts.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'os';
import path from 'path';
import { docsSessionState } from './docs-session-state.mts';
import type { HookInput, Docs, Prelude, Layout, PlanStatusEngine } from './docs-session-types.mts';
import { layout } from './docs-session-base.mts';
import { createRequire } from 'node:module';
import { INLINE_FLAG } from './docs-session-constants.mts';
import { docsRootEnv, toPosix } from './docs-session-store.mts';
import { log } from './docs-session-record.mts';
import { isRecomputedRef } from './docs-session-ledger.mts';
import { blockWrite, isUnknown, removedTargets, writeTargets } from './docs-session-seats.mts';
const require = createRequire(import.meta.url);
// The path words a stdin-script interpreter call names after its flags (`python3 -I - <path> <<'EOF'`): the heredoc body is
// not an argument, so a 'tests/' inside it names no path. A call with an inline script (`-e`, `-c`) names none here.
export function interpreterPathWords(command: string): string[] {
  if (!docsSessionState.shellReader || typeof docsSessionState.shellReader.commandWords !== 'function') return [];
  const words: string[] = [];
  for (const w of docsSessionState.shellReader.commandWords(command)) {
    if (w.argv.some((a) => INLINE_FLAG.test(a))) return [];
    // L1-17: a `--name=value` flag names its value as the next word would
    words.push(...w.argv.map((a) => (a.startsWith('--') ? a.replace(/^--[^=\s]*=/, '') : a))
      .filter((a) => !a.startsWith('-') && /[\\/]/.test(a) && !/^[a-z][\w+.-]*:\/\//i.test(a)));
  }
  return words;
}
export const relative = (root: string, paths: string[]): string[] => [...new Set(paths.map((p) => toPosix(path.relative(root, path.resolve(root, p.replace(/^['"]|['"]$/g, ''))))).filter((p) => p && !p.startsWith('..')))];
// Only reading a section's text is a consult: `where`, `toc` and listings point at sections without reading them.
// `docRoots` is a LIST now, one entry per domain (each domain's own root, project-relative) - a project can be
// documented in preferences/ or awareness/ alone, and a read under any one of them is a real consult, not
// just one under architecture/. Deliberately NOT the whole docs root: DOCS_ROOT also holds work/, quality/
// and .branches/ (the hooks' ledgers before 2.8.0), none of which is a section covering a file, and crediting
// any of them would turn the gate off by accident for a session that merely happens to touch one. A branch
// override under .branches/ is not credited either, on the same reasoning - it mixes real override text
// (<id>.md) with pure internal state (BASE.json, .base/, .conflict markers), and the intended way to read an
// override is `docs.js show <ref>`, which the `show` branch below credits wherever the text physically lives.
// Stricter since the audit of 2026-10-08, which unlocked the hold with a Glob of `references/`, an `ls`, a Read of
// `watch.json`, `echo "docs.js show x"` and a show of a ref that does not exist - none of them read a section:
// a `show` counts only where the shell RUNS it (a quoted string holding spaces is text) and only for a ref the engine
// resolves; a file read counts only for a doc file (`.md`), by Read or Grep, or by a shell command that READS (a reading
// verb, no write) - never a listing.
// A plan's Markdown under a plans folder: the flat `<name>.md`, or `<id>/<id>.md` of a plan folder.
const PLAN_MARKDOWN = /^(?:[^/]+|([^/]+)\/\1)\.md$/i;
const SHELL_READ_VERB = /(?:^|[\s;&|(])(?:cat|head|tail|sed|awk|grep|rg|less|more|bat|nl|type|get-content|gc|select-string)\b/i;
export function consultedBy(input: HookInput, paths: string[], docRoots: string[], docs: Docs, plansRels: string[] = []): string[] {
  const name = input.tool_name || '';
  const t = input.tool_input || {};
  const command = typeof t.command === 'string' ? t.command : '';
  let run = command;
  try {
    if (docsSessionState.shellReader && typeof docsSessionState.shellReader.quotedSpans === 'function') {
      const chars = command.split('');
      for (const [a, b] of docsSessionState.shellReader.quotedSpans(command)) if (/\s/.test(command.slice(a, b))) for (let i = a; i < b && i < chars.length; i++) chars[i] = ' ';
      run = chars.join('');
    }
  } catch { run = command; }
  // the quotes left stand around one word each: a ref is often quoted for its '#'
  const shows = run.replace(/["']/g, '');
  if (/docs\.js[ \t]+show[ \t]/.test(shows)) {
    const resolves = (r: string): boolean => {
      if (!docs || typeof docs.findFile !== 'function') return true;
      try { if (!docs.findFile(r.split('#')[0])) return false; } catch { return false; }
      try { return !r.includes('#') || typeof docs.askRef !== 'function' || !!docs.askRef(r); } catch { return true; }
    };
    return (shows.match(/docs\.js[ \t]+show[ \t]+[\w#.\/-]+(?:[ \t]+[\w#.\/-]+)*/g) || [])
      .flatMap((r) => r.split(/[ \t]+/).slice(2))
      // a path under the docs root resolves like its ref (docs.js stripDocsRoot, audit 2026-10-20 C27)
      .filter((r) => !r.startsWith('-') && /^[\w./][\w.\/-]*(#[\w-]+)?$/.test(r))
      .filter(resolves)
      .filter((r) => !isRecomputedRef(docs, r));
  }
  if (/docs\.js[ \t]+(toc|where|files|status|lint|watch|stale)\b/.test(command)) return [];
  const underDocs = (p: string): boolean => docRoots.some((d) => p === d || p.startsWith(`${d}/`));
  const reads = /^Read$/.test(name) || (docsSessionState.isShellTool(name) && !writeTargets(command).length && SHELL_READ_VERB.test(run));
  // a Grep reads the text of what it searches, a doc folder included; a Read or a shell read names its file
  const hits = paths.filter((p) => underDocs(p) && (name === 'Grep' ? !/\.(?:json|jsonl)$/i.test(p) : /\.md$/i.test(p)));
  if (hits.length && (name === 'Grep' || reads)) return hits;
  // A resume reads its plan, and the plan's `Oriented:` line names the sections the design read: those sections count as
  // read, so the first edit of a /clear resume is not held for docs the plan already carries (audit 2026-10-20 C25,
  // 5e550107 / 5e550079 / 5e550076: 3 of 3 resumes of one story opened on that hold). A plan naming none earns nothing.
  if (plansRels.length && reads) {
    const plans = paths.filter((p) => /\.md$/i.test(p) && plansRels.some((d) => p.startsWith(`${d}/`) && PLAN_MARKDOWN.test(p.slice(d.length + 1))));
    return plans.flatMap((p) => orientedRefs(path.resolve(process.env.CLAUDE_PROJECT_DIR || '.', p), docs));
  }
  return [];
}
function orientedRefs(abs: string, docs: Docs): string[] {
  if (!docs || typeof docs.askRef !== 'function') return [];
  let text = '';
  try {
    const fd = fs.openSync(abs, 'r');
    try { const buf = Buffer.alloc(64 * 1024); text = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0)); } finally { fs.closeSync(fd); }
  } catch { return []; }
  const out = new Set<string>();
  for (const m of text.matchAll(docsSessionState.ORIENTED_LINE)) {
    for (const r of (m[1] as string).match(/[A-Za-z][\w.\/-]*#[\w-]+/g) || []) {
      try { if (docs.askRef(r) && !isRecomputedRef(docs, r)) out.add(r); } catch { /* an unresolved name earns nothing */ }
    }
  }
  return [...out];
}
// No domain declares a watch entry or a new-module rule, so no change can hit one: watchHits() would return nothing.
export function noWatch(docs: Docs): boolean {
  try { const w = docs.loadWatch(); return !w.watch.length && !w.newModule.length; } catch { return false; }
}
// A skip with nobody at the terminal is one `mode: unattended` row in the hook-blocks ledger, as every other asking hook
// writes it - it went to docs-log.jsonl alone, which the block-rate tally never reads (audit 2026-10-08).
// One row per kind per session (audit 2026-10-20 H11: a row on every Stop and every held write - 145 rows, 61 in one
// session - said nothing the first did not): an exclusive marker in the hook temp dir claims the kind; a marker that
// already stands skips the row, and a dir that takes no marker writes it, the old behaviour.
export function unattendedRow(root: string, input: HookInput, kind: string) {
  try {
    let prelude: Prelude | null = null;
    try { prelude = (require('./hook-prelude.mts') as Prelude); } catch { /* no prelude */ }
    const dir = (prelude && typeof prelude.envOf === 'function' && prelude.envOf(process.env, 'HOOK_LOG_DIR')) || os.tmpdir();
    const part = (v: unknown): string => String(v || '').replace(/[^\w.-]/g, '_').slice(-80);
    try {
      fs.writeFileSync(path.join(dir, `alfred-docs-unattended-${part(input.session_id || 'nosession')}-${part(kind)}`), new Date().toISOString(), { flag: 'wx' });
      if (prelude && typeof prelude.sweepStale === 'function') prelude.sweepStale(dir, 'alfred-docs-unattended-');
    } catch (e) { if (e && (e as NodeJS.ErrnoException).code === 'EEXIST') return; }
  } catch {}
  blockRow(root, input, `${kind} skipped - nobody at the terminal`, { mode: 'unattended', kind });
}
function verdictFieldsOf(): object {
  try { return (require('./hook-prelude.mts') as Prelude).verdictFields(); } catch { return {}; }
}
// A block row written after its verdict carries the decision, the class and the run (verdictFields); a row naming a `mode` is a
// measurement and carries none, and a Stop hold, which no ask or deny answers, finds none set.
export function blockRow(root: string, input: HookInput, reason: string, extra: { mode?: string, kind?: string, detail?: unknown } = {}) {
  try {
    const home = docsSessionState.HOME || root;
    const dir = layout ? layout.statsPath(home, ['hook-blocks']) : path.resolve(home, docsRootEnv(), 'hook-blocks');
    fs.mkdirSync(dir, { recursive: true });
    const row: Record<string, unknown> = { ts: new Date().toISOString(), hook: 'docs-session.js', event: input.hook_event_name || '', tool: input.mcpTool || input.tool_name || '', ...(extra.mode ? {} : verdictFieldsOf()), ...extra };
    if (docsSessionState.MEMBER_REL) row.member = docsSessionState.MEMBER_REL;
    const file = path.join(dir, `${String(input.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`);
    fs.appendFileSync(file, `${JSON.stringify({ ...row, reason: (String(reason).split('\n')[0] as string).slice(0, 200) })}\n`);
  } catch {}
}
function closeMarker(input: HookInput, abs: string): string {
  const id = `${input.session_id || 'nosession'}-${input.agent_id || 'main'}`.replace(/[^\w.-]/g, '_');
  const h = createHash('sha1').update(abs).digest('hex').slice(0, 12);
  return path.join(os.tmpdir(), `alfred-close-${id}-${h}`);
}
export function markClose(input: HookInput, abs: string) {
  try {
    const size = input.transcript_path ? fs.statSync(input.transcript_path).size : 0;
    fs.writeFileSync(closeMarker(input, abs), String(size));
  } catch { /* no marker: the stamp guard judges as before */ }
  // Nothing removes a marker once its close is over: the state hygiene rule's 7-day sweep of the prefix (B2-DS2,
  // .claude/rules/repo-hooks.md 'STATE HYGIENE'), spelled out so the store drift test maps it to the tmp row.
  try { (require('./hook-prelude.mts') as Prelude).sweepStale(os.tmpdir(), 'alfred-close-'); } catch { /* no prelude: no sweep */ }
}
export function closeStillOpen(input: HookInput, abs: string): boolean {
  let at;
  try { at = parseInt(fs.readFileSync(closeMarker(input, abs), 'utf8'), 10); } catch { return false; }
  if (!Number.isFinite(at) || typeof input.transcript_path !== 'string' || !input.transcript_path) return false;
  let tail;
  try {
    const fd = fs.openSync(input.transcript_path, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      if (size < at || size - at > 8 * 1024 * 1024) return false;
      const buf = Buffer.alloc(size - at);
      fs.readSync(fd, buf, 0, buf.length, at);
      tail = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch { return false; }
  const asks = new Set();
  for (const line of tail.split('\n')) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    const c = o && o.message && o.message.content;
    if (o.type === 'assistant' && Array.isArray(c)) for (const b of c) { if (b && b.type === 'tool_use' && b.name === 'AskUserQuestion') asks.add(b.id); }
    if (o.type !== 'user' || o.isMeta) continue;
    if (typeof c === 'string' ? !/^\s*(?:Stop hook feedback:|<task-notification>)/.test(c) : Array.isArray(c) && c.some((b) => b && b.type === 'text' && !/^\s*(?:Stop hook feedback:|<system-reminder>)/.test(b.text || ''))) return false;
    if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result' && asks.has(b.tool_use_id))) return false;
  }
  return true;
}
// Ruling S3 (the user's, 2026-10-20): an AskUserQuestion closed by Claude Code's idle timeout is no answer. The answer
// hook writes this session's timeout marker on such a close and removes it on the next answered ask or typed prompt;
// while it stands, writing an APPROVED / AUTO line into the APPROVAL stamp (`<data root>/state/approvals/`, or the
// pre-2.8.0 `<docs-path>/flow/` a 2.7.0 skill copy names) - a file tool or a shell write that
// carries the word - is denied, so no stamp records an approval nobody gave (the dispatch guard holds the gated
// dispatch too). A seat's call, a delete of the stamp, and any other flow file pass.
export function stampAfterTimeoutWrite(input: HookInput, root: string): boolean {
  if (input.agent_id) return false;
  let marker = '';
  try { const pre = require('./hook-prelude.mts') as Prelude; if (typeof pre.askTimeoutMarker === 'function') marker = pre.askTimeoutMarker(input.session_id); } catch { return false; }
  if (!marker || !fs.existsSync(marker)) return false;
  const name = input.tool_name || '';
  const t = input.tool_input || {};
  const real = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return p; } };
  const stamps = ([layout && layout.statePath(root, 'approvals', 'APPROVAL'), path.resolve(root, docsRootEnv(), 'flow', 'APPROVAL')]
    .filter(Boolean) as string[]).map((f) => path.resolve(real(path.dirname(f)), path.basename(f)));
  // a plan's own stamp, <data root>/state/approvals/<plan id>/APPROVAL (per-plan approvals, 2026-10-20) - its folder may
  // not exist yet, so it is judged by its parent's real path
  const approvalsDir = layout ? real(layout.statePath(root, 'approvals', '')) : null;
  const planStamp = (at: string): boolean => Boolean(approvalsDir) && path.basename(at) === 'APPROVAL' && Boolean((layout as Layout).PLAN_ID)
    && (layout as Layout).PLAN_ID.test(path.basename(path.dirname(at))) && real(path.dirname(path.dirname(at))) === approvalsDir;
  let stamp = (stamps[0] as string);
  const isStamp = (abs: string): boolean => { const at = path.resolve(real(path.dirname(abs)), path.basename(abs)); if (!stamps.includes(at) && !planStamp(at)) return false; stamp = at; return true; };
  const STAMP_WORD = /^\s*(?:APPROVED|AUTO)\b/m;
  let hit = false;
  if (/^(?:Edit|Write|MultiEdit)$/.test(name) && typeof t.file_path === 'string' && isStamp(path.resolve(root, t.file_path))) {
    const added = name === 'Write' ? String(t.content || '') : (name === 'Edit' ? [t] : Array.isArray(t.edits) ? t.edits : []).map((e) => String((e && e.new_string) || '')).join('\n');
    hit = STAMP_WORD.test(added);
  } else if (docsSessionState.isShellTool(name) && typeof t.command === 'string' && /\b(?:APPROVED|AUTO)\b/.test(t.command)) {
    const base = typeof input.cwd === 'string' && input.cwd ? input.cwd : root;
    hit = writeTargets(t.command).some((w) => !isUnknown(w) && isStamp(path.resolve(base, w.replace(/^['"]|['"]$/g, ''))));
  }
  if (!hit) return false;
  const rel = toPosix(path.relative(root, stamp));
  const reason = `Blocked: the question timed out - re-ask. ${rel} would record an approval, but the last AskUserQuestion\n`
    + "was closed by Claude Code's idle timeout ('No response after ...'), so nobody answered it. Re-ask through ONE\n"
    + 'AskUserQuestion when the user is back and write the stamp from their answer.';
  log(root, input, { event: 'stamp-after-timeout', target: rel });
  blockWrite(input, reason, 're-ask through ONE AskUserQuestion when the user is back, and write the stamp from their answer');
  blockRow(root, input, reason);
  return true;
}
const planStatusEngine = () => { if (docsSessionState.planStatusMod === undefined) { try { docsSessionState.planStatusMod = require('./plan-status-command.mts') as PlanStatusEngine; } catch { docsSessionState.planStatusMod = null; } } return docsSessionState.planStatusMod; };
export function planFolderWrite(input: HookInput, root: string): boolean {
  try {
    if (!layout || typeof layout.planOf !== 'function') return false;
    const name = input.tool_name || '';
    const t = input.tool_input || {};
    const targets = [];
    const removed = new Set();
    const rewritten = new Set();
    if (/^(?:Edit|Write|MultiEdit|NotebookEdit)$/.test(name)) {
      for (const p of [t.file_path, t.notebook_path]) if (typeof p === 'string' && p) targets.push(path.resolve(root, p));
    } else if (docsSessionState.isShellTool(name) && typeof t.command === 'string') {
      const base = typeof input.cwd === 'string' && input.cwd ? input.cwd : root;
      for (const w of writeTargets(t.command)) if (!isUnknown(w)) targets.push(path.resolve(base, w.replace(/^['"]|['"]$/g, '')));
      const { removes, others } = removedTargets(t.command);
      for (const r of removes) removed.add(path.resolve(base, r));
      for (const w of others) rewritten.add(path.resolve(base, w));
    }
    for (const abs of targets) {
      const plan = layout.planOf(abs);
      if (!plan || plan.shape !== 'folder') continue;
      // A command removing the whole plan - its json beside its Markdown or its folder, and writing neither back - drops a
      // plan, never forges its state (session 5e550002, 2026-11-25: a scrapped plan folder could not be removed at all).
      // The Markdown alone keeps its approved-plan check (review 2026-11-27).
      if (/^(?:status|scoring)\.json$/.test(path.basename(abs)) && removed.has(abs) && !rewritten.has(abs)
        && (removed.has(path.join(plan.dir, `${plan.id}.md`)) || removed.has(path.resolve(plan.dir)))) continue;
      // only a folder under a docs root's work/plans (this project's or a member's): a project's own plans/<x>/ is no plan (final review, finding 5)
      if (!toPosix(path.dirname(plan.dir)).endsWith('/work/plans')) continue;
      const md = path.join(plan.dir, `${plan.id}.md`);
      const base = path.basename(abs);
      const relDir = `${toPosix(path.relative(root, plan.dir))}/`;
      const rel = toPosix(path.relative(root, abs));
      let reason = null;
      let route = '';
      let event = null;
      if (base === 'status.json' || base === 'scoring.json') {
        let isFile = false;
        try { isFile = fs.statSync(md).isFile(); } catch { /* no Markdown: no plan */ }
        if (!isFile) continue;
        reason = base === 'status.json'
          ? `Blocked: ${rel} is written by plan-status.js only, never by hand. Record it through the script: node .claude/hooks/plan-status.js <verb> --plan ${relDir} (start, done, block, decide, deviate, add-task, cursor - text on stdin).`
          : `Blocked: ${rel} is written by scorecard.js only, never by hand. It is rewritten when a grading run releases.`;
        route = base === 'status.json' ? `record the change through node .claude/hooks/plan-status.js <verb> --plan ${relDir}`
          : 'leave this file as it is: the grading run writes it when it releases';
        event = 'plan-json-write';
      } else if (base === `${plan.id}.md`) {
        const S = planStatusEngine();
        const read = S ? S.readStatus(plan.dir) : null;
        if (!read || !read.ok || !read.status.approvedAt || read.status.reopenedAt) continue;
        // a completed plan takes no writing verb at all (the engine: 'new scope is a new plan'), so none is named
        if (read.status.completedAt) reason = `Blocked: ${rel} was completed (${read.status.completedAt}) - a completed plan is a record, never edited. New scope starts a new plan folder.`;
        else reason = `Blocked: ${rel} was approved (${read.status.approvedAt}) - the approved plan is not edited. Record a decision (decide), a deviation (deviate) or an added task (add-task) through node .claude/hooks/plan-status.js, or reopen the design on the user's answer (redesign).`;
        route = read.status.completedAt ? 'start the new scope in a new plan folder'
          : `record the change through node .claude/hooks/plan-status.js (decide, deviate or add-task) --plan ${relDir}`;
        event = 'approved-plan-write';
      } else continue;
      log(root, input, { event, target: rel });
      blockWrite(input, reason, route);
      blockRow(root, input, reason);
      return true;
    }
  } catch { /* fail-open */ }
  return false;
}
