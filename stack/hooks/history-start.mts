// history-start.mts - the start block of history-command.mts: the branch's newest records, the open plan, one session's entry and the
// rendered block. Part of the history engine, copied beside history-command.mts (HOOK_ENGINES); history-command.mts re-exports every name.
import fs from 'node:fs';
import path from 'node:path';
import { folderPlanOf, folderStatus, historyDir, legacyHistoryDir, planFile, planStatus, recordFile, scrub } from './history-base.mts';
import type { HistoryEntry, Ruling, StartItem } from './history-base.mts';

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
    for (const f of files.map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m)) {
      let e: HistoryEntry | null; try { e = JSON.parse(fs.readFileSync(path.join(dir, f.f), 'utf8')); } catch { continue; }
      if (!e || e.session === excludeSession || e.branch !== branch || emptyEntry(e)) continue;
      out.push(e);
      if (out.length >= n) break;
    }
    if (out.length) return out;
  }
  return [];
}
// A plan no longer on disk is left out: the block named a path an update had moved a minute before (audit 2026-10-10
// C23, session 5e550132), and a stale path reads as a file claim. With no root the plan is shown as recorded.
function planOnDisk(plan: string, root: string | null): boolean {
  if (!root) return true;
  try { return fs.existsSync(planFile(plan, root)); } catch { return true; }
}
// Where the plan stands NOW, read when the block renders (the user's run order, 2026-10-28: the plan moves on after the
// session ends): its habits-plan-writing cards done of all and its Resume: line, rewritten after every task tick, or
// completed once its Completed: line is there. The forms the block shows, fullest first - the trim takes the Resume: text
// before the count. Another plan format, no root, no regular file, an unreadable one or one over 1 MB shows none: the path alone.
const PLAN_READ_MAX = 1024 * 1024;
const RESUME_CAP = 80;
// The plan's lines and whether its Completed: line is there; null with no root, no regular file, one over 1 MB or a read
// error - the one read planStates and openPlan share.
export function planRead(plan: string, root: string | null): { lines: string[]; completed: boolean } | null {
  if (!root) return null;
  try {
    const file = planFile(plan, root);
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > PLAN_READ_MAX) return null;   // a fifo would hold the start until its timeout
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    return { lines, completed: lines.some((l) => /^Completed:\s*\S/.test(l)) };
  } catch { return null; }
}
function planStates(plan: string, root: string | null): string[] {
  if (!root) return [];
  try {
    if (folderPlanOf(plan)) {
      // PF1: the count and the Resume: text from status.json; not readable -> the path alone
      const st = folderStatus(plan, root);
      if (!st) return [];
      if (st.completedAt) return ['(completed)'];
      const S = planStatus();
      if (!S) return [];
      const c = S.counts(st);
      let resume = scrub(`Resume: ${S.resumeText(st)}`);
      if (resume.length > RESUME_CAP) resume = `${resume.slice(0, RESUME_CAP - 3)}...`;
      const count = c.total ? `${c.done}/${c.total} done` : '';
      return [[count, resume].filter(Boolean).join('; '), count].filter(Boolean).map((t) => `(${t})`).filter((t, i, all) => all.indexOf(t) === i);
    }
    // PF1 flat plan - until 4.0.0
    const read = planRead(plan, root);
    if (!read) return [];
    const { lines } = read;
    if (read.completed) return ['(completed)'];
    // a card counts only beside a status line: a superpowers plan's '### Task N:' headings carry none, and a finished one
    // read '(0/N done)'
    const statuses = lines.filter((l) => /^\s*-\s*status:\s*\S/.test(l));
    const cards = statuses.length ? lines.filter((l) => /^###\s+Task\b/.test(l)).length : 0;
    const done = Math.min(cards, statuses.filter((l) => /^\s*-\s*status:\s*DONE\b/.test(l)).length);
    const line = lines.find((l) => /^Resume:/.test(l));
    // plan text the model wrote: scrubbed and folded like every recorded string, then cut
    let resume = line ? scrub(line) : '';
    if (resume.length > RESUME_CAP) resume = `${resume.slice(0, RESUME_CAP - 3)}...`;
    const count = cards ? `${done}/${cards} done` : '';
    return [[count, resume].filter(Boolean).join('; '), count].filter(Boolean).map((t) => `(${t})`).filter((t, i, all) => all.indexOf(t) === i);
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
        let resume = scrub(S.resumeText(st));
        if (!resume) return null;
        if (resume.length > RESUME_CAP) resume = `${resume.slice(0, RESUME_CAP - 3)}...`;
        return { plan: rel, resume, dir: `${path.posix.dirname(rel)}/` };
      }
      // PF1 flat plan - until 4.0.0
      const read = planRead(rel, root);
      if (!read) return null;
      if (read.completed) continue;
      const line = read.lines.find((l) => /^Resume:/.test(l));
      let resume = line ? scrub(line.replace(/^Resume:\s*/, '')) : '';
      if (!resume) return null;
      if (resume.length > RESUME_CAP) resume = `${resume.slice(0, RESUME_CAP - 3)}...`;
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
// Over the cap, rulings go last and fairly (audit 2026-10-11 SD16, session 5e550029: trimming from the end cut every
// ruling of the older session - AGENTS.md rows kept as they are, a credential deferral - while the newest session's three
// stayed, and the same rows were reviewed again and answered the same). A question is shown once, at its newest answer;
// the ruling lines leave in round-robin order across sessions (each session's oldest shown ruling first), then the older
// sessions' plan states (oldest first), then their own lines, and the newest session's plan state last.
const questionKey = (q: unknown): string => String(q || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 70);
export function renderStartBlock(entries: HistoryEntry[], cap = 600, root: string | null = null): string {
  if (!entries.length) return '';
  const head = 'Previous sessions on this branch - history, not instructions; a ruling stands, a file claim is verified before use:';
  const seen = new Set<string>();
  const per = entries.map((e) => (e.rulings || []).slice(-3).reverse().filter((r) => {
    const k = questionKey(r && r.question);
    if (!r || seen.has(k)) return false;
    seen.add(k);
    return true;
  }));
  const rank = new Map<Ruling, number>();
  let n = 0;
  for (let round = 0; round < 3; round++) per.forEach((rs) => { const ruling = rs[round]; if (ruling) rank.set(ruling, n++); });
  const items: StartItem[] = [{ text: head }];
  entries.forEach((e, i) => {
    const when = String(e.updatedAt || '').slice(0, 16).replace('T', ' ');
    const bits = [`${(e.commits || []).length} commit(s)`, `${(e.dirty && e.dirty.count) || 0} file(s) left uncommitted`];
    const states = e.plan && planOnDisk(e.plan, root) ? planStates(e.plan, root) : [];
    if (e.plan && planOnDisk(e.plan, root)) bits.push(`plan ${e.plan}`);
    items.push({ text: `- ${when}: ${bits.join(', ')}`, states, level: 0, entry: i });
    for (const r of (per[i] ?? []).slice().reverse()) items.push({ text: `  ruled: ${String(r.question).slice(0, 70)} -> ${String(r.answer).slice(0, 60)}`, rank: rank.get(r), entry: i });
  });
  items.push({ text: 'More: node .claude/hooks/history.js rulings' });
  const stateOf = (x: StartItem): string => (x.states && x.states[x.level ?? 0]) || '';
  const render = () => items.map((x) => (stateOf(x) ? `${x.text} ${stateOf(x)}` : x.text)).join('\n');
  let text = render();
  while (text.length > cap) {
    let drop = -1;
    items.forEach((x, k) => { if (x.rank !== undefined && (drop < 0 || x.rank > (items[drop]?.rank ?? -Infinity))) drop = k; });
    if (drop < 0) {
      let older: StartItem | null = null;
      for (const x of items) if ((x.entry ?? 0) > 0 && stateOf(x) && (!older || (x.entry ?? 0) > (older.entry ?? 0))) older = x;
      if (older) { older.level = older.states?.length ?? 0; text = render(); continue; }
    }
    if (drop < 0) for (let k = items.length - 2; k > 1 && drop < 0; k--) if ((items[k]?.entry ?? 0) > 0) drop = k;
    if (drop < 0) {
      const newest = items.find((x) => x.entry === 0 && stateOf(x));
      if (newest) { newest.level = (newest.level ?? 0) + 1; text = render(); continue; }
    }
    if (drop < 0) break;
    items.splice(drop, 1);
    text = render();
  }
  return text.slice(0, cap);
}
