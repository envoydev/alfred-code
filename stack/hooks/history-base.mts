// history-base.mts - the base of history-command.mts: the data and docs root readers, the layout module binding, the plan-status
// reader, the record paths and the scrub. Part of the history engine, copied beside history-command.mts (HOOK_ENGINES).
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { SAID_CAP, TEXT_CAP } from './history-constants.mts';
import { masked, maskedAnswer, maskedTurn } from './history-mask.mts';
import type { HistoryEntry, Ruling } from './history-types.mts';
import type { Status } from './plan-status-command.mts';

const require = createRequire(import.meta.url);
type LayoutModule = typeof import('./layout.mts');
type PlanStatusModule = typeof import('./plan-status-command.mts');
// The stack's setting ALFRED_CODE_<suffix>, '' read as unset. This engine ships alone (copied beside
// history-session.js, without hook-prelude.mts), so its own copy of envOf is inline rather than
// required - pinned with the hooks' copy as env-reader (meta/shared-rules.json).
const envOf: (env: NodeJS.ProcessEnv, suffix: string) => string | undefined = function envOf(env, suffix)
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
};
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
export const docsRootEnv = () => envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;
// 2.8.0: the records live in <data root>/state/history/ (layout.mts, copied beside this engine); the pre-2.8.0
// <docs-path>/history/ is still read for the 2.x line, and is the only home when layout.mts is not there.
export let layout: LayoutModule | null = null;
try { layout = require('./layout.mts') as LayoutModule; } catch { /* an older copy route: the pre-2.8.0 history/ */ }
// PF1 (D12, D15): a folder plan's state is read from its status.json through the writer script, required on first use;
// a script that did not load answers as an unreadable status - the path alone, no hold, no write.
let planStatusMod: PlanStatusModule | null | undefined;
export const planStatus = (): PlanStatusModule | null => { if (planStatusMod === undefined) { try { planStatusMod = require('./plan-status-command.mts') as PlanStatusModule; } catch { planStatusMod = null; } } return planStatusMod; };
// A path as a folder plan's Markdown (<id>/<id>.md under plans/), else null.
export function folderPlanOf(file: unknown) {
  if (!layout || !layout.planOf) return null;
  const p = layout.planOf(String(file));
  if (!p || p.shape !== 'folder') return null;
  const norm = (x: unknown) => String(x).replace(/\\/g, '/');
  return norm(file).endsWith(`/${p.id}/${p.id}.md`) || norm(file) === `${p.id}/${p.id}.md` ? p : null;
}
// The folder plan's status, or null when the script, the file or its shape is not there.
export function folderStatus(plan: string, root: string | null): Status | null {
  const S = planStatus();
  if (!S || !root) return null;
  const read = S.readStatus(path.dirname(planFile(plan, root)));
  return read && read.ok ? read.status : null;
}
export const legacyHistoryDir = (root: string): string => path.resolve(root, docsRootEnv(), 'history');
export const historyDir = (root: string): string => (layout ? path.dirname(layout.statePath(root, 'history', 'x.json')) : legacyHistoryDir(root));
// A session's record: where it already is (a session an older hook started keeps its legacy one), else the new home.
export const recordFile = (root: string, session: string): string => (layout ? layout.findState(root, 'history', `${session}.json`) : path.join(legacyHistoryDir(root), `${session}.json`));
// A recorded text: masked first (history-mask.mts), then its white space folded and cut at TEXT_CAP.
export const scrub = (text: unknown): string => masked(text).replace(/\s+/g, ' ').trim().slice(0, TEXT_CAP);
// A chat turn's text, under the turn's own rule, with its lines kept so that the one that matched can be shown.
export const scrubTurn = (text: unknown, cap: number): string => maskedTurn(text).replace(/[^\S\n]+/g, ' ').replace(/ ?\n\s*/g, '\n').trim().slice(0, cap);
export const scrubRuling = (ruling: Ruling): Ruling => ({ ...ruling, question: scrub(ruling.question), answer: scrub(maskedAnswer(ruling.answer)) });
// A record with everything it holds of the chat masked: one an earlier version wrote holds it raw.
export function cleaned<T extends Partial<HistoryEntry>>(entry: T): T {
  const out: T = { ...entry };
  if (Array.isArray(out.rulings)) out.rulings = out.rulings.filter(Boolean).map(scrubRuling);
  if (Array.isArray(out.turns)) out.turns = out.turns.filter(Boolean).map((turn) => ({ ...turn, asked: scrubTurn(turn.asked, TEXT_CAP), said: scrubTurn(turn.said, SAID_CAP) }));
  if (Array.isArray(out.commits)) out.commits = out.commits.map(scrub);
  return out;
}
// A plan as the record names it - project-relative, or `~/` under the home directory - as a path on disk.
export const planFile = (plan: string, root: string): string => (String(plan).startsWith('~/') ? path.join(os.homedir(), String(plan).slice(2)) : path.resolve(root, String(plan)));
