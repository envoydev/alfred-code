import fs from 'node:fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import type { Context, DocDef, HookInput, Marks, Prelude, RecordFiles, ToolInput } from './preferences-session-types.mts';
import { fold, real, relOf, safe } from './preferences-session-paths.mts';
import { dataRootRel, layout, prelude } from './preferences-session-base.mts';
import { ALL_DOCS, PREFS } from './preferences-session-consts.mts';
import { docPathOf, readDoc } from './preferences-session-docs.mts';


// ---- the record ---------------------------------------------------------------------------------------------------
// One file per actor, so parallel seats never drop each other's marks; the OS temp dir stands in when the data root
// cannot take it.
export function recordFiles(ctx: Context, sid: unknown, actor: unknown): string[] {
  const name = `preferences-${safe(sid)}-${safe(actor)}.json`;
  const primary = layout ? layout.statePath(ctx.home, 'sessions', name) : path.resolve(ctx.home, dataRootRel(), 'state', 'sessions', name);
  const key = crypto.createHash('sha1').update(ctx.home).digest('hex').slice(0, 12);
  return [primary, path.join(os.tmpdir(), `alfred-code-preferences-${key}-${safe(sid)}-${safe(actor)}.json`)];
}
export function loadMarks(files: string[]): Marks {
  const marks: Marks = {};
  for (const f of files.slice().reverse()) {
    try {
      const v = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(marks, v);
    } catch { /* absent or garbage: no record, so the hold hands the docs over again */ }
  }
  return marks;
}
export function saveMarks(files: RecordFiles, marks: Marks): boolean {
  if (files.strip) marks = Object.fromEntries(Object.entries(marks).filter(([k]) => !(files.strip as string[]).includes(k)));
  for (const file of files) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(marks));
      fs.renameSync(tmp, file);
      try { (prelude() as Prelude).sweepStale(path.dirname(file), file === files[0] ? 'preferences-' : 'alfred-code-preferences-'); } catch { /* no prelude: no sweep */ }
      return true;
    } catch { /* the next place */ }
  }
  return false;
}
export const dropRecord = (files: string[]) => { for (const f of files) { try { fs.rmSync(f, { force: true }); } catch {} } };
// A hold's row is written after its verdict and carries the decision, the class and the run (verdictFields); a row naming a
// `mode` (a context hand-over, a probe) is a measurement and carries none.
export function blockRow(ctx: Context, input: HookInput, kind: string, reason: unknown, extra: { mode?: string, member?: string } = {}) {
  try {
    const home = ctx.ledger || ctx.home;
    if (ctx.member) extra = { member: ctx.member, ...extra };
    const dir = layout ? layout.statsPath(home, ['hook-blocks']) : path.resolve(home, dataRootRel(), 'statistics', 'hook-blocks');
    fs.mkdirSync(dir, { recursive: true });
    const fields = extra.mode ? {} : verdictFieldsOf();
    fs.appendFileSync(path.join(dir, `${safe(input.session_id)}.jsonl`), `${JSON.stringify({ ts: new Date().toISOString(), hook: 'preferences-session.js', event: input.hook_event_name || '', tool: input.tool_name || '', ...extra, kind, reason: (String(reason).split('\n')[0] as string).slice(0, 200), ...fields })}\n`);
  } catch {}
}
function verdictFieldsOf() {
  try { return (prelude() as Prelude).verdictFields(); } catch { return {}; }
}

// ---- what a call does ---------------------------------------------------------------------------------------------
export const docOfPath = (ctx: Context, abs: string): DocDef | null => {
  const P = fold(real(abs));
  const rel = relOf(ctx, abs);
  const own = ALL_DOCS.find((d) => ctx.prefsDirs.some((dir) => fold(real(path.join(dir, d.file))) === P)
    || (rel !== null && fold(rel) === fold(`${ctx.docsRel}/${PREFS}/${d.file}`)));
  if (own) return own;
  // R4b: an ancestor's copy marks a doc only where it is the copy that applies - this project holds none of its own.
  const base = path.basename(P);
  return ALL_DOCS.find((d) => {
    if (fold(d.file) !== base) return false;
    const at = docPathOf(ctx, d);
    return Boolean(at) && fold(real((at as string))) === P;
  }) || null;
};
// What a Read marks: the doc when the read reaches all of it (no range, or a range from line 1 past its last line).
export function readMarks(ctx: Context, t: ToolInput, cwd: string): string[] {
  const d = typeof t.file_path === 'string' && t.file_path ? docOfPath(ctx, path.resolve(cwd, t.file_path)) : null;
  if (!d) return [];
  const offset = Number(t.offset) || 0;
  if (offset > 1) return [];
  if (t.limit === undefined || t.limit === null) return [d.key];
  const doc = readDoc(ctx, d);
  return doc && Number(t.limit) >= doc.text.split('\n').length ? [d.key] : [];
}
