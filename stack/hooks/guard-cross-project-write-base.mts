// guard-cross-project-write-base.mts - what the parts of guard-cross-project-write-command.mts reach without the command: its two helper modules (each
// required once, the same on every load since the module is cached) and the path helpers and read-half guards that hold no state of their own.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { withoutDataAlias } from './data-volume.mts';
import { guardCrossProjectWriteState } from './guard-cross-project-write-state.mts';
import type { CrossRead, ReadHit, ReadHitList } from './guard-cross-project-write-types.mts';
const require = createRequire(import.meta.url);
export let layout: typeof import('./layout.mts') | null = null;
try { layout = require('./layout.mts') as typeof import('./layout.mts'); } catch { /* an older copy route: no layout reader */ }
export let crossRead: CrossRead | null = null;
try { crossRead = require('./cross-read.mts') as typeof import('./cross-read.mts'); } catch { /* an older copy route: no read half */ }
export const hasReadHits = (hits: ReadHit[] | null): hits is ReadHitList => hits !== null && hits.length > 0;
// The NATIVE realpath returns the on-disk letter case (and a Windows 8.3 short name in full); the JS one keeps
// the case it is given, so `c:\...\proj\x.ts` against a root spelled `C:\...` read as outside (2.1.5 M9). A path
// that does not exist yet has no on-disk case, so on win32 the compare below folds case as well. realpath keeps macOS's
// data-volume spelling, so it is taken off here: every compare reads one spelling of a place.
export const real = (p: string): string => { try { return withoutDataAlias((fs.realpathSync.native || fs.realpathSync)(p)); } catch { return withoutDataAlias(path.resolve(p)); } };
export const fold = (p: unknown): string => (process.platform === 'win32' ? String(p).toLowerCase() : String(p));
// A call reached without layout.mts fails as a call on null always did: the TypeError is caught where the old code caught it.
export function layoutReader(): typeof import('./layout.mts')
{
  if (!layout) throw new TypeError('layout.mts did not load');
  return layout;
}
export function resolveTarget(p: string, base?: string | null | undefined): string {
  const n = guardCrossProjectWriteState.nativePath(p);
  if (path.isAbsolute(n)) return n;

  return path.resolve(base || guardCrossProjectWriteState.ROOT, n);
}
// crossRead is null only without cross-read.mts, and the read half is off then (readHalfOff): every caller of this runs with it loaded.
export function crossReader(): CrossRead
{
  if (!crossRead) throw new TypeError('cross-read.mts did not load');
  return crossRead;
}
