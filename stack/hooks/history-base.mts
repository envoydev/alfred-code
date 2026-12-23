// history-base.mts - the base of history-command.mts: the types, the data and docs root readers, the layout module binding, the plan-status
// reader, the record paths and the scrub. Part of the history engine, copied beside history-command.mts (HOOK_ENGINES); history-command.mts
// re-exports every name it exported.
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import type { Status } from './plan-status-command.mts';

const require = createRequire(import.meta.url);
type LayoutModule = typeof import('./layout.mts');
type PlanStatusModule = typeof import('./plan-status-command.mts');
export interface Ruling { ts: string; question: string; answer: string }
export interface Stamp { name: string; ageMin: number }
// A session's record as upsert writes it; a record an older release wrote, or a test wrote by hand, holds fewer fields.
export interface HistoryEntry
{
  session: string;
  branch: string;
  startedAt?: string;
  startSha?: string;
  headSha?: string;
  offset?: number;
  rulings?: Ruling[];
  plan?: string | null;
  commits?: string[];
  dirty?: { count: number; files: string[] };
  stamps?: Stamp[];
  blocks?: Record<string, number>;
  updatedAt?: string;
}
export type Tracked = HistoryEntry & { rulings: Ruling[] };
// The members of a transcript row this file reads.
export interface ToolBlock { type?: string; name?: string; input?: { file_path?: unknown; command?: unknown } }
export interface TranscriptRow { timestamp?: string; cwd?: string; toolUseResult?: { answers?: unknown }; message?: { content?: unknown } }
export interface StopPayload { session_id?: unknown; transcript_path?: unknown; cwd?: unknown }
export interface StartItem { text: string; states?: string[]; level?: number; entry?: number; rank?: number | undefined }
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
// pinned copy of guard-secret-value.js SECRET_SHAPE, no g flag (shared-rules: credential-literal-shapes)
const SECRET_SHAPE = /\b(sntryu_[0-9a-f]{16,}|ctx7sk-[0-9a-f-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|glpat-[0-9A-Za-z_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ(?<!\beyJ[A-Za-z0-9_-]*?eyJ)[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
const TEXT_CAP = 300;
export const scrub = (text: unknown): string => String(text == null ? '' : text).replace(new RegExp(SECRET_SHAPE.source, 'g'), '[redacted]').replace(/\s+/g, ' ').trim().slice(0, TEXT_CAP);
// A plan as the record names it - project-relative, or `~/` under the home directory - as a path on disk.
export const planFile = (plan: string, root: string): string => (String(plan).startsWith('~/') ? path.join(os.homedir(), String(plan).slice(2)) : path.resolve(root, String(plan)));
