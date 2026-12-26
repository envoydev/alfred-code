import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Context, HookInput, Marks, Prelude, RecordFiles, RowExtra } from './preferences-session-types.mts';
import { dataRootRel, layout, prelude } from './preferences-session-base.mts';
import { LOCK_POLL_MS, LOCK_STALE_MS, LOCK_WAIT_MS } from './preferences-session-consts.mts';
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

// One message's parallel Reads run their PreToolUse hooks at once, so two calls could each load the record before either
// saved it and hand a judge the same docs twice (or drop each other's read marks). A PreToolUse call's load - decide - save
// runs under a lock beside the record: a second call waits for the first's save.
let heldLock: { lock: string; id: string } | null = null;
const pause = (ms: number): void => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* no wait: try again at once */ } };
const codeOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | undefined)?.code;
export function lockRecord(files: string[]): boolean {
  const id = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  for (const file of files) {
    const lock = `${file}.lock`;
    try { fs.mkdirSync(path.dirname(lock), { recursive: true }); } catch { continue; }
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try { fs.writeFileSync(lock, id, { flag: 'wx' }); heldLock = { lock, id }; return true; }
      catch (err) {
        if (codeOf(err) !== 'EEXIST') break;   // this place takes no lock: the next one
        // The entry itself is read, never what it links to: a link to nothing is held to the create above and gone to a stat.
        let age = 0;
        try { age = Date.now() - fs.lstatSync(lock).mtimeMs; } catch { /* released meanwhile: tried again until the deadline */ }
        if (age > LOCK_STALE_MS) { try { fs.unlinkSync(lock); } catch (gone) { if (codeOf(gone) !== 'ENOENT') break; } continue; }   // one that cannot go: the next place
        if (Date.now() > deadline) return false;
        pause(LOCK_POLL_MS);
      }
    }
  }
  return false;
}
export function releaseRecord(): void {
  if (!heldLock) return;
  const { lock, id } = heldLock;
  heldLock = null;
  try { if (fs.readFileSync(lock, 'utf8') === id) fs.rmSync(lock, { force: true }); } catch { /* gone already */ }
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
