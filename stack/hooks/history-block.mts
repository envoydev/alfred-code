// history-block.mts - the text of the start block: a plan's forms, the lines of each earlier session, and the trim to the cap. Pure: records and
// plan lines in. Part of the history engine, copied beside history-command.mts (HOOK_ENGINES).

import { scrub } from './history-base.mts';
import { ANSWER_SHOWN, BLOCK_FOOT, BLOCK_HEAD, QUESTION_SHOWN, RESUME_CAP, RESUME_LINE, RULINGS_SHOWN } from './history-constants.mts';
import type { HistoryEntry, PlanShown, Ruling, StartItem } from './history-types.mts';

export const cutResume = (resume: string): string => (resume.length > RESUME_CAP ? `${resume.slice(0, RESUME_CAP - 3)}...` : resume);

// The forms of a plan that is under way, fullest first: its count and its Resume: text, then the count alone.
export function planForms(done: number, total: number, resume: string): string[] {
  const count = total ? `${done}/${total} done` : '';
  const forms = [[count, cutResume(resume)].filter(Boolean).join('; '), count];
  return [...new Set(forms.filter(Boolean).map((form) => `(${form})`))];
}

// The same forms from a one-file plan's lines. A card counts only beside a status line: a superpowers plan's '### Task N:' headings carry
// none, and a finished one read '(0/N done)'. The Resume: line is text the model wrote, so it is scrubbed like every recorded string.
export function flatPlanForms(lines: string[]): string[] {
  const statuses = lines.filter((line) => /^\s*-\s*status:\s*\S/.test(line));
  const cards = statuses.length ? lines.filter((line) => /^###\s+Task\b/.test(line)).length : 0;
  const done = Math.min(cards, statuses.filter((line) => /^\s*-\s*status:\s*DONE\b/.test(line)).length);
  const resume = lines.find((line) => RESUME_LINE.test(line));
  return planForms(done, cards, resume ? scrub(resume) : '');
}

const questionKey = (question: unknown): string => String(question || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, QUESTION_SHOWN);

// Each session's newest rulings, newest first; a question is shown once, at its newest answer.
function rulingsShown(entries: HistoryEntry[]): Ruling[][] {
  const seen = new Set<string>();
  return entries.map((entry) => (entry.rulings || []).slice(-RULINGS_SHOWN).reverse().filter((ruling) => {
    const key = questionKey(ruling && ruling.question);
    if (!ruling || seen.has(key)) return false;
    seen.add(key);
    return true;
  }));
}

// The order the rulings leave in, the highest first: round-robin across the sessions, each session's oldest shown one first.
function rulingRanks(shown: Ruling[][]): Map<Ruling, number> {
  const ranks = new Map<Ruling, number>();
  for (let round = 0; round < RULINGS_SHOWN; round++) {
    for (const rulings of shown) { const ruling = rulings[round]; if (ruling) ranks.set(ruling, ranks.size); }
  }
  return ranks;
}

// The block's lines, untrimmed: the head, each session's own line with its rulings under it, and the foot.
function startItems(entries: HistoryEntry[], planOf: (plan: string) => PlanShown): StartItem[] {
  const shown = rulingsShown(entries);
  const ranks = rulingRanks(shown);
  const items: StartItem[] = [{ text: BLOCK_HEAD }];
  entries.forEach((entry, i) => {
    const when = String(entry.updatedAt || '').slice(0, 16).replace('T', ' ');
    const bits = [`${(entry.commits || []).length} commit(s)`, `${(entry.dirty && entry.dirty.count) || 0} file(s) left uncommitted`];
    const plan = entry.plan ? planOf(entry.plan) : null;
    if (plan?.shown) bits.push(`plan ${entry.plan}`);
    items.push({ text: `- ${when}: ${bits.join(', ')}`, states: plan?.states ?? [], level: 0, entry: i });
    for (const ruling of (shown[i] ?? []).slice().reverse()) {
      items.push({ text: `  ruled: ${String(ruling.question).slice(0, QUESTION_SHOWN)} -> ${String(ruling.answer).slice(0, ANSWER_SHOWN)}`, rank: ranks.get(ruling), entry: i });
    }
  });
  items.push({ text: BLOCK_FOOT });
  return items;
}

const stateOf = (item: StartItem): string => (item.states && item.states[item.level ?? 0]) || '';
const textOf = (items: StartItem[]): string => items.map((item) => (stateOf(item) ? `${item.text} ${stateOf(item)}` : item.text)).join('\n');

// One step of the trim, false where nothing is left to take. Over the cap, rulings go last and fairly (audit 2026-10-11 SD16:
// trimming from the end cut every ruling of the older session - AGENTS.md rows kept as they are, a credential deferral - while the
// newest session's three stayed, and the same rows were reviewed again and answered the same): the ruling lines leave in the order
// of their rank, then the older sessions' plan states (oldest first), then their own lines, and the newest session's plan state last.
function trimOnce(items: StartItem[]): boolean {
  let ruling = -1;
  items.forEach((item, k) => { if (item.rank !== undefined && (ruling < 0 || item.rank > (items[ruling]?.rank ?? -Infinity))) ruling = k; });
  if (ruling >= 0) { items.splice(ruling, 1); return true; }
  let older: StartItem | null = null;
  for (const item of items) if ((item.entry ?? 0) > 0 && stateOf(item) && (!older || (item.entry ?? 0) > (older.entry ?? 0))) older = item;
  if (older) { older.level = older.states?.length ?? 0; return true; }
  for (let k = items.length - 2; k > 1; k--) if ((items[k]?.entry ?? 0) > 0) { items.splice(k, 1); return true; }
  const newest = items.find((item) => item.entry === 0 && stateOf(item));
  if (newest) { newest.level = (newest.level ?? 0) + 1; return true; }
  return false;
}

export function renderBlock(entries: HistoryEntry[], cap: number, planOf: (plan: string) => PlanShown): string {
  if (!entries.length) return '';
  const items = startItems(entries, planOf);
  let text = textOf(items);
  while (text.length > cap && trimOnce(items)) text = textOf(items);
  return text.slice(0, cap);
}
