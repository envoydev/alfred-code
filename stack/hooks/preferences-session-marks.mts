import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Context, HookInput, Marks, Prelude, RecordFiles, RowExtra } from './preferences-session-types.mts';
import { dataRootRel, layout, prelude } from './preferences-session-base.mts';
import { safe } from './preferences-session-text.mts';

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
  const strip = files.strip || [];
  const kept = Object.fromEntries(Object.entries(marks).filter(([key]) => !strip.includes(key)));
  for (const file of files) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(kept));
      fs.renameSync(tmp, file);
      try { (prelude() as Prelude).sweepStale(path.dirname(file), file === files[0] ? 'preferences-' : 'alfred-code-preferences-'); } catch { /* no prelude: no sweep */ }
      return true;
    } catch { /* the next place */ }
  }
  return false;
}
export function dropRecord(files: string[]): void {
  for (const f of files) { try { fs.rmSync(f, { force: true }); } catch { /* not there, or not ours to remove: the marks then stay */ } }
}
// The mark keys not yet in the record, written to it.
export function addMarks(files: RecordFiles, marks: Marks, keys: readonly string[]): void {
  const fresh = keys.filter((key) => !marks[key]);
  if (!fresh.length) return;
  for (const key of fresh) marks[key] = true;
  saveMarks(files, marks);
}

// A hold's row is written after its verdict and carries the decision, the class and the run (verdictFields); a row naming a
// `mode` (a context hand-over, a probe) is a measurement and carries none.
export function blockRow(ctx: Context, input: HookInput, kind: string, reason: unknown, extra: RowExtra = {}): void {
  try {
    const home = ctx.ledger || ctx.home;
    const dir = layout ? layout.statsPath(home, ['hook-blocks']) : path.resolve(home, dataRootRel(), 'statistics', 'hook-blocks');
    fs.mkdirSync(dir, { recursive: true });
    const fields = extra.mode ? {} : verdictFieldsOf();
    const row = {
      ts: new Date().toISOString(), hook: 'preferences-session.js', event: input.hook_event_name || '', tool: input.tool_name || '',
      ...(ctx.member ? { member: ctx.member } : {}), ...extra, kind, reason: String(reason).replace(/\n[\s\S]*$/, '').slice(0, 200), ...fields,
    };
    fs.appendFileSync(path.join(dir, `${safe(input.session_id)}.jsonl`), `${JSON.stringify(row)}\n`);
  } catch { /* no row: the hold stands without its measurement */ }
}
function verdictFieldsOf(): Record<string, unknown> {
  try { return (prelude() as Prelude).verdictFields(); } catch { return {}; /* no prelude: a row with no verdict */ }
}
