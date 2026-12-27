// history-start.mts - what the start block reads from disk: the branch's newest records, where a plan stands, the open plan and one
// session's entry; history-block.mts renders it. Part of the history engine, copied beside history-command.mts (HOOK_ENGINES).
import fs from 'node:fs';
import path from 'node:path';
import { docsRootEnv, folderPlanOf, folderStatus, historyDir, legacyHistoryDir, planFile, planStatus, recordFile, scrub, scrubRuling } from './history-base.mts';
import { cutResume, flatPlanForms, planForms, renderBlock } from './history-block.mts';
import { COMPLETED_FORM, COPIED_FIND,DOCS_SCAN_MAX, PLAN_READ_MAX, RESUME_LINE, SEARCH_LINE } from './history-constants.mts';
import type { HistoryEntry } from './history-types.mts';

// An entry with nothing to tell - its transcript never yielded a row, and no commit, ruling or plan - is skipped: a
// session that never reached the model held one of the three slots and pushed out one with three rulings and a plan
// (audit 2026-10-10 C23, session 5e550132).
const emptyEntry = (e: HistoryEntry): boolean => e.offset === 0 && !(e.commits || []).length && !(e.rulings || []).length && !e.plan;
// The branch's newest records from state/history/, and - while that holds none of the branch (a project the update has
// not moved yet) - from the pre-2.8.0 <docs-path>/history/.
export function lastForBranch(root: string, branch: string | undefined, n: number, excludeSession?: string): HistoryEntry[] {
  const dirs = [...new Set([historyDir(root), legacyHistoryDir(root)])];
  for (const dir of dirs) {
    let files: string[] = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { continue; }
    const out: HistoryEntry[] = [];
    for (const f of files.map((f) => ({ f, m: fs.statSync(path.join(dir, f), { throwIfNoEntry: false })?.mtimeMs ?? 0 })).sort((a, b) => b.m - a.m)) {
      let e: HistoryEntry | null; try { e = JSON.parse(fs.readFileSync(path.join(dir, f.f), 'utf8')); } catch { continue; }
      if (!e || e.session === excludeSession || e.branch !== branch || emptyEntry(e)) continue;
      out.push(e);
      if (out.length >= n) break;
    }
    // Rulings and commit subjects are printed by the start block, `last` and `rulings`: an older record holds them raw.
    // One of another kind is read as none, so it never costs the block.
    if (out.length) return out.map((e) => ({ ...e, ...(e.rulings && { rulings: Array.isArray(e.rulings) ? e.rulings.filter(Boolean).map(scrubRuling) : [] }), ...(e.commits && { commits: Array.isArray(e.commits) ? e.commits.map(scrub) : [] }) }));
  }
  return [];
}
// A plan no longer on disk is left out: the block named a path an update had moved a minute before (audit 2026-10-10
// C23, session 5e550132), and a stale path reads as a file claim. With no root the plan is shown as recorded.
function planOnDisk(plan: string, root: string | null): boolean {
  if (!root) return true;
  try { return fs.existsSync(planFile(plan, root)); } catch { return true; }
}
// The plan's lines and whether its Completed: line is there; null with no root, no regular file, one over 1 MB or a read
// error - the one read planStates and openPlan share.
function planRead(plan: string, root: string | null): { lines: string[]; completed: boolean } | null {
  if (!root) return null;
  try {
    const file = planFile(plan, root);
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > PLAN_READ_MAX) return null;   // a fifo would hold the start until its timeout
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    return { lines, completed: lines.some((l) => /^Completed:\s*\S/.test(l)) };
  } catch { return null; }
}
// Where the plan stands NOW, read when the block renders (the user's run order, 2026-10-28: the plan moves on after the
// session ends): its habits-plan-writing cards done of all and its Resume: line, rewritten after every task tick, or
// completed once its Completed: line is there. The forms the block shows, fullest first - the trim takes the Resume: text
// before the count. Another plan format, no root, no regular file, an unreadable one or one over 1 MB shows none: the path alone.
function planStates(plan: string, root: string | null): string[] {
  if (!root) return [];
  try {
    if (folderPlanOf(plan)) {
      // PF1: the count and the Resume: text from status.json; not readable -> the path alone
      const st = folderStatus(plan, root);
      if (!st) return [];
      if (st.completedAt) return [COMPLETED_FORM];
      const S = planStatus();
      if (!S) return [];
      const { done, total } = S.counts(st);
      return planForms(done, total, scrub(`Resume: ${S.resumeText(st)}`));
    }
    // PF1 flat plan - until 4.0.0
    const read = planRead(plan, root);
    if (!read) return [];
    return read.completed ? [COMPLETED_FORM] : flatPlanForms(read.lines);
  } catch { return []; }
}
// The plan a resume picks up (the session status file, 2026-10-29): the newest record of the branch naming a plan inside
// the project that is on disk and not completed - the asking session's own included (A3) - with its Resume: text, the
// label dropped, scrubbed and cut. The plan chosen ends the search: no Resume: text there is null, never an older plan's.
export function openPlan(root: string, branch: string, count: number): { plan: string; resume: string; dir?: string } | null {
  try {
    for (const e of lastForBranch(root, branch, count)) {
      if (!e.plan) continue;
      const rel = String(e.plan).replace(/\\/g, '/');
      if (rel.startsWith('~/') || path.posix.isAbsolute(rel) || /^[A-Za-z]:\//.test(rel)) continue;
      const norm = path.posix.normalize(rel);
      if (norm === '..' || norm.startsWith('../')) continue;
      if (!fs.existsSync(path.resolve(root, rel))) continue;
      if (folderPlanOf(rel)) {
        // PF1: the folder plan's status decides; unreadable ends the search as an unreadable flat plan does
        const st = folderStatus(rel, root);
        if (!st) return null;
        if (st.completedAt) continue;
        const S = planStatus();
        if (!S) return null;
        const resume = cutResume(scrub(S.resumeText(st)));
        if (!resume) return null;
        return { plan: rel, resume, dir: `${path.posix.dirname(rel)}/` };
      }
      // PF1 flat plan - until 4.0.0
      const read = planRead(rel, root);
      if (!read) return null;
      if (read.completed) continue;
      const line = read.lines.find((l) => RESUME_LINE.test(l));
      const resume = cutResume(line ? scrub(line.replace(/^Resume:\s*/, '')) : '');
      if (!resume) return null;
      return { plan: rel, resume };
    }
    return null;
  } catch { return null; }
}
// A session's record as upsert writes it, its id sanitised the same way; null when absent or not a JSON object.
export function entryFor(root: string, sessionId: unknown): HistoryEntry | null {
  try {
    const e: unknown = JSON.parse(fs.readFileSync(recordFile(root, String(sessionId || '').replace(/[^\w.-]/g, '_')), 'utf8'));
    return e && typeof e === 'object' && !Array.isArray(e) ? e as HistoryEntry : null;
  } catch { return null; }
}
export function renderStartBlock(entries: HistoryEntry[], cap = 600, root: string | null = null): string {
  return renderBlock(entries, cap, (plan) => (planOnDisk(plan, root) ? { shown: true, states: planStates(plan, root) } : { shown: false, states: [] }));
}
// Whether the docs root holds a Markdown file, looking at no more than DOCS_SCAN_MAX entries.
function docsHeld(root: string): boolean {
  const queue = [path.resolve(root, docsRootEnv())];
  for (let seen = 0; queue.length && seen < DOCS_SCAN_MAX;) {
    const dir = queue.shift() as string;
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      seen++;
      if (entry.isDirectory()) queue.push(path.join(dir, entry.name));
      else if (/\.md$/i.test(entry.name)) return true;
    }
  }
  return false;
}
// Whether another session left a record that tells something, on any branch.
function recordsHeld(root: string, session: string): boolean {
  for (const dir of new Set([historyDir(root), legacyHistoryDir(root)])) {
    let files: string[] = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && f !== `${session}.json`); } catch { continue; }
    for (const f of files) {
      try { const e: HistoryEntry | null = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); if (e && !emptyEntry(e)) return true; } catch { /* a record that cannot be read tells nothing */ }
    }
  }
  return false;
}
// The start block with its search line, where there is something to search - the block itself, a doc or another record - and
// the project's copy of the engine, which the line runs, knows the verb. An update of the plugin alone leaves the copy old.
export function withSearchLine(root: string, block: string, session: string): string {
  if (!fs.existsSync(path.join(root, ...COPIED_FIND))) return block;
  if (!block && !docsHeld(root) && !recordsHeld(root, session)) return '';
  return [block, SEARCH_LINE].filter(Boolean).join('\n');
}
