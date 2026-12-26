// docs-session-start.mts - the SessionStart route: the compaction note, the start block, the slow-run probe and the stranded-root fold.
// A part of docs-session-command.mts.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'path';
import { docsSessionState } from './docs-session-state.mts';
import type { Docs, HookInput, State } from './docs-session-types.mts';
import { layout } from './docs-session-base.mts';
import { HOOK_BUDGET_MS, LEGACY_DOCS_ROOT, READ } from './docs-session-constants.mts';
import { budgetLeft, docsOff, docsRootEnv, gateOf, gitAnswered, gitSafe, gitTimeout, phase, saveState, toPosix } from './docs-session-store.mts';
import { docsLogFile, emit, log, orientation, workspaceDocsLines } from './docs-session-record.mts';
import { durableDocFiles } from './docs-session-ledger.mts';
import { blockRow } from './docs-session-writes.mts';
const COMPACT_NOTE_IDS = 6;
// The merged branches named in the start block, and the ids and conflicts named per branch: six, then a count, as the
// block's other lists are cut (audit 2026-10-20, the hooks track's minor list).
const MERGED_NAMED = 6;
// THE TIME BUDGET (card items 1, 2 and 9, 2026-11-23): Claude Code cancels this hook at its 10s timeout and drops all it
// would have said. On the events it runs as its own process, git work stops at HOOK_BUDGET_MS from the process start -
// node's own start included - and the start block goes out without the git-derived lines. A run past SLOW_MS, or one the
// budget cut, writes one probe row naming this script, the event and where the time went, since a cancelled hook leaves
// only 'command hook N' in the transcript.
const SLOW_MS = 3000;
// The work a start does with git once the snapshot is taken - repairing and promoting branch versions - starts only with
// this much of the budget left, so a git answer cut short never decides a promotion.
const PROMOTE_FLOOR_MS = 2500;
const OUT_OF_TIME_LINE = `The docs hook ran out of its time on this start (a slow checkout): branch versions, conflicts and staleness were left out - \`${READ} status\` lists them.`;
// A4: the note a compact start carries in place of a re-armed hold: the sections this actor read before the compaction,
// at most COMPACT_NOTE_IDS of them with a count for the rest, and what to do before a change they cover.
function compactNote(ids: string[]): string {
  const named = [...new Set(ids)];
  const list = `${named.slice(0, COMPACT_NOTE_IDS).join(', ')}${named.length > COMPACT_NOTE_IDS ? ` (+${named.length - COMPACT_NOTE_IDS} more)` : ''}`;
  return `A compaction dropped the text of the docs this session read: ${list}. Their read marks stay, so no hold repeats - `
    + `read a section again (\`${READ} show <file>#<id>\`) before you change what it documents.`;
}
const ranOutOfTime = (docs: Docs): boolean => typeof docs.outOfTime === 'function' && docs.outOfTime();
export function sessionStart(input: HookInput, root: string, docs: Docs, state: State) {
  // A snapshot the budget cut short is none (docs.js snapshot): the next start - a compaction or resume, on a cache
  // warmed by this one - takes it again, where a cancelled hook used to leave nothing and every later start was
  // cancelled the same way (A2).
  if (!state.snapshot) { try { state.snapshot = phase('snapshot', () => docs.snapshot()); } catch {} saveState(input.session_id, state); }
  // A /clear starts a new conversation: this actor's gate holds again (a seat's own run of this hook, with its agent_id,
  // re-arms only that seat's gate). A compaction keeps the read marks (A4, session audit 2026-11-27): the first-change hold
  // fires once per session, and the start adds a note naming what was read, in place of a second hold.
  const gate = gateOf(state, input);
  const readBefore = input.source === 'compact' ? gate.consults.filter((c) => typeof c === 'string' && c) : [];
  if (input.source === 'clear') {
    Object.assign(gate, { consults: [], holds: 0, candidates: false });
    saveState(input.session_id, state);
  }
  // Repair the branch snapshots BEFORE looking for merged branches, so a snapshot repaired here is promotable in
  // this session and not only the next one.
  const promoting = budgetLeft() >= PROMOTE_FLOOR_MS && !ranOutOfTime(docs);
  if (promoting) try { phase('refresh', () => docs.refreshBaseMeta()); } catch {}
  let promoted: ReturnType<Docs['autoPromote']> = [];
  if (promoting) try { promoted = phase('promote', () => docs.autoPromote()); } catch {}
  // A row with changed=false is a standing, already-reported conflict - skip it, or it would be re-logged and
  // re-announced at every session start.
  const landed = promoted.filter((p) => p.changed);
  for (const p of landed) log(root, input, { event: 'promote', branch: p.branch, how: p.how, results: p.results });
  if (docsOff('block')) return;
  let st = null;
  if (!ranOutOfTime(docs)) try { st = phase('status', () => docs.status()); } catch {}
  // A status read past the budget is a guess: its branch and conflict lines are dropped, and the session told why.
  if (ranOutOfTime(docs)) st = null;
  const lines = orientation(root, docs);
  const extra = workspaceDocsLines(input, root, docs);
  for (const p of landed.slice(0, MERGED_NAMED)) {
    const ok = p.results.filter((x) => x.result !== 'conflict');
    const bad = p.results.filter((x) => x.result === 'conflict');
    // The ids, the way the branch-override line beside it names its own: a count tells the session that something
    // it has not read just changed, and nothing about what to read. Six ids, then a count - the block is paid for
    // by every session. The conflicts and the branches are cut the same way (B2-DS1): past 10,000 characters Claude
    // Code hands the session a file path and a 2,000-character preview of the block (code.claude.com/docs/en/hooks).
    const names = ok.length ? ` and now hold its decisions: ${ok.slice(0, MERGED_NAMED).map((x) => x.id).join(', ')}${ok.length > MERGED_NAMED ? ` (+${ok.length - MERGED_NAMED} more)` : ''}` : '';
    const steps = bad.slice(0, MERGED_NAMED).map((x) => `${x.id} (\`${READ} show ${x.id} --conflict ${p.branch}\`, then \`${READ} set ${x.id}\`)`).join(', ');
    const rest = bad.length > MERGED_NAMED ? ` (+${bad.length - MERGED_NAMED} more, each with the same two steps)` : '';
    extra.push(`Branch ${p.branch} was merged: ${ok.length} doc section(s) folded into mainline${names}.${bad.length ? ` To reconcile: ${steps}${rest}.` : ''}`);
  }
  if (landed.length > MERGED_NAMED) extra.push(`${landed.length - MERGED_NAMED} more merged branch(es) were folded in: their 'promote' rows in ${toPosix(path.relative(root, docsLogFile(root)))} name each section and each conflict.`);
  if (st && st.detached) extra.push('Detached HEAD: the docs are read-only until a branch is checked out.');
  // The declared mode wins over what git does, so where the two disagree the session is told before it writes a doc:
  // one line, the engine's own wording, and nothing at all when the install declares nothing or the two agree.
  if (st && st.mismatch) extra.push(st.mismatch);
  // Branch versions nothing can reach under git versioning. Only `docs.js status` knew, and nothing runs that by
  // itself - so a decision written under the overlay model sat unreadable and unmentioned, session after session.
  // Nothing sweeps them either - the 30-day sweep stands down under git versioning - so this line comes back every
  // session. It is a prompt only if it names the command that ends it, with the branch filled in; a placeholder
  // would make it a nag. The field is guarded like its neighbours: an older engine beside this hook returns a
  // status without it, and an unguarded read would throw away the whole block.
  if (st && st.stranded && st.stranded.length) extra.push(`Doc versions stranded by this install's git versioning: ${st.stranded.slice(0, 6).join(', ')}${st.stranded.length > 6 ? ` (+${st.stranded.length - 6} more)` : ''} - nothing reads or promotes .branches/ any more, and this line returns every session until they are gone: re-apply what is still wanted with \`${READ} set <file>#<id>\`, then end it with \`${READ} prune ${st.stranded[0]}\`${st.stranded.length > 1 ? ' (one prune per name)' : ''}.`);
  const repair = integrityLine(docs);
  if (repair) extra.push(repair);
  if (ranOutOfTime(docs) || !promoting) extra.push(OUT_OF_TIME_LINE);
  if (st && st.overrides.length) extra.push(`You are on branch ${st.branch}. ${st.overrides.length} doc section(s) hold this branch's own decisions and replace mainline's in every read: ${st.overrides.slice(0, 6).join(', ')}${st.overrides.length > 6 ? ` ... (\`${READ} status\`)` : ''}.`);
  // Each list is cut at six names with a count and the command that lists the rest (audit 2026-10-20, the hooks track's
  // minor list: three lists here had no cap, so a long-lived branch could push the read lines past the start cap).
  const six = (list: string[]): string => `${list.slice(0, 6).join(', ')}${list.length > 6 ? ` (+${list.length - 6} more: \`${READ} status\`)` : ''}`;
  if (st && st.conflicts.length) extra.push(`Conflicts: ${six(st.conflicts)} - mainline changed lines this branch also changed; \`${READ} show <id> --conflict\` shows both, \`${READ} set <id>\` saves the reconciled text.`);
  if (st && st.mainline && st.deletedUnmerged.length) extra.push(`Doc versions of deleted branches never detected as merged: ${six(st.deletedUnmerged)} - \`${READ} promote <branch>\` folds one in, \`${READ} prune <branch>\` drops it.`);
  if (st && st.mainline && st.liveOnMainline && st.liveOnMainline.length) extra.push(`Doc versions of branches sitting on mainline with no proof they merged: ${six(st.liveOnMainline)} - one that was merged fast-forward looks exactly like one that only caught up, so nothing was folded in; if it landed, \`${READ} promote <branch>\`.`);
  if (st && st.outgrown) extra.push(`${st.outgrown} section(s) describe code that changed since they were written - each says so when opened, and the code wins there.`);
  if (st && Array.isArray(st.addedSince) && st.addedSince.length) extra.push(`Sections with no covers line, captured before files were added: ${six(st.addedSince)} - each may not describe the code added since; \`${READ} stale\` lists the files.`);
  // With no doc file to read by section (a provisional orientation alone, or a domain whose every file is protected),
  // the gate has nothing to hand over - it stands down, so the line announcing it goes too.
  let readable = true;
  try { readable = durableDocFiles(docs).length > 0; } catch {}
  // ... and so does a line no section answers (audit 2026-11-03 SYS-04: a fresh install's preferences seed alone named
  // 'the section covering the file'). An engine copy older than the probe keeps the line.
  let watched = true;
  try { if (typeof docs.watchesSourceRoot === 'function') watched = docs.watchesSourceRoot(); } catch {}
  if (!docsOff('gate') && readable && watched && readBefore.length) {
    extra.push(compactNote(readBefore));
  } else if (!docsOff('gate') && readable && watched) {
    let roots = ['src', 'tests'];
    try { roots = docs.loadWatch().sourceRoots; } catch {}
    extra.push(`Before your first change under ${roots.map((x) => `${x}/`).join(' or ')}, read the section covering the file.`);
  }
  emit('SessionStart', [...lines, ...(extra.length ? ['', ...extra] : [])].join('\n'));
}
export function slowRow() {
  if (docsSessionState.DEADLINE === null || !docsSessionState.RUN) return;
  const totalMs = Date.now() - docsSessionState.OWN_START;
  const cut = Boolean(docsSessionState.DOCS && ranOutOfTime(docsSessionState.DOCS));
  if (totalMs < SLOW_MS && !cut) return;
  blockRow(docsSessionState.RUN.root, docsSessionState.RUN.input, `probe: slow - docs-session.js ran ${totalMs}ms on ${docsSessionState.RUN.input.hook_event_name}${cut ? ', its git work cut by the time budget' : ''}`,
    { mode: 'probe', kind: 'slow', detail: { total_ms: totalMs, budget_ms: HOOK_BUDGET_MS, cut, phases: docsSessionState.PHASES } });
}
// A docs move can leave the old default behind holding hook state: the move's own tool call
// ends in PostToolUse hooks that still read the session's old docs root, and their recursive mkdir rebuilds the
// folder the move just emptied (2.2.0 upgrade: one monitor row in .claude/docs/flow). The next session start folds
// it into the live root - a .jsonl appends, any other file moves when the live root lacks it and is dropped when it
// holds one, the newer copy - then removes the emptied folders. Only a root holding nothing but hook state and OS
// litter is touched: one doc, one other entry or one file git tracks there leaves all of it where it is.
const STATE_DIRS = new Set(['flow', 'hook-blocks', 'history', 'tools-usage']);
const STATE_FILES = new Set(['docs-log.jsonl']);
const OS_LITTER = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
export function sweepStrandedRoot(root: string): number | null {
  const from = path.resolve(root, LEGACY_DOCS_ROOT);
  const to = path.resolve(root, docsRootEnv());
  const inside = (a: string, b: string): boolean => { const rel = path.relative(a, b); return !rel || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
  if (inside(from, to) || inside(to, from)) return null;
  let entries;
  try { entries = fs.readdirSync(from, { withFileTypes: true }); } catch { return null; }
  // A case-insensitive file system answers both spellings of one folder: the same inode is the same root.
  try { const a = fs.statSync(from); const b = fs.statSync(to); if (a.ino === b.ino && a.dev === b.dev) return null; } catch { /* no live root yet */ }
  const state = (e: import('fs').Dirent): boolean => (e.isDirectory() && STATE_DIRS.has(e.name)) || (e.isFile() && (STATE_FILES.has(e.name) || OS_LITTER.has(e.name)));
  if (!entries.every(state)) return null;
  try {
    const tracked = execFileSync(...gitSafe(['ls-files', '-z', '--', LEGACY_DOCS_ROOT], { cwd: root, timeout: gitTimeout() || 1, stdio: ['ignore', 'pipe', 'ignore'] }));
    if (tracked.length) return null;
  } catch (error) { if (!gitAnswered(error)) return null; /* no repo: nothing is tracked */ }
  let files = 0;
  // Where a stranded entry goes: its 2.8.0 home (layout.mts) - a receipt in state/approvals/, other flow/ scratch in
  // state/sessions/, a session record in state/history/, a ledger in statistics/ - read the way the hooks read it
  // (findState / findStats: the live copy a pre-2.8.0 docs root still holds wins), so the fold never writes the docs root's
  // retired flow/ or hook-blocks/. Without layout.mts beside this hook, the pre-2.8.0 docs root as before.
  const homeOf = (top: string | null | undefined, name: string): string => {
    if (!layout) return path.join(to, ...(top ? [top] : []), name);
    if (top === 'flow') return layout.findState(root, layout.flowKind(name), name);
    if (top === 'history') return layout.findState(root, 'history', name);
    return layout.findStats(root, top ? [top, name] : [name]);
  };
  const fold = (src: string, dst: string | null, top: string | null | undefined) => {
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const a = path.join(src, e.name);
      // the stranded root's own entries are the state folders; one level down each entry takes its layout home
      const b = top === undefined ? (e.isDirectory() ? null : homeOf('', e.name)) : top === null ? path.join((dst as string), e.name) : homeOf(top, e.name);
      if (e.isDirectory()) { fold(a, b, top === undefined ? e.name : null); fs.rmdirSync(a); continue; }
      // unlinkSync: the entry is no folder here, and rmSync gets a link wrong on Node 23.6.0 to 24.0.0
      if (!e.isFile() || OS_LITTER.has(e.name)) { try { fs.unlinkSync(a); } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; } continue; }
      files++;
      if (b === null) continue;
      if (!fs.existsSync(b)) { fs.mkdirSync(path.dirname(b), { recursive: true }); fs.renameSync(a, b); continue; }
      if (e.name.endsWith('.jsonl')) fs.appendFileSync(b, `\n${fs.readFileSync(a, 'utf8')}`);
      fs.rmSync(a, { force: true });
    }
  };
  try { fold(from, to, undefined); fs.rmdirSync(from); } catch { return null; /* a partial fold leaves the rest for the next start */ }
  return files;
}
// After a git merge of committed docs, or a hand edit: the two breakages that make a doc untrustworthy to read.
// Read by the engine's own integrity pass - the two checks alone, one parse per file: the whole lint re-parsed every
// doc per watch id (492ms at 40 docs, 2,301ms at 100, audit 2026-10-08). An older engine beside this hook has none.
export function integrityLine(docs: Docs): string {
  let broken: string[] = [];
  try { broken = typeof docs.integrity === 'function' ? docs.integrity() : docs.lint().problems.filter((p) => /^(merge conflict markers|duplicate id)/.test(p)); } catch {}
  return broken.length ? `The docs need a repair before they are trusted: ${broken.slice(0, 3).join('; ')}${broken.length > 3 ? ` (+${broken.length - 3} more: \`${READ} lint\`)` : ''}.` : '';
}
