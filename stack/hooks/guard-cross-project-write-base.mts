// guard-cross-project-write-base.mts - what the parts of guard-cross-project-write-command.mts reach without the command: its two helper modules (each
// required once, the same on every load since the module is cached) and the path helpers and read-half guards that hold no state of their own.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { withoutDataAlias } from './layout-data-volume.mts';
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
// A shell word is opened as the system walks it, so a `..` behind a link is the parent of where the link leads. `logical`
// is a `cd` operand, which the shell folds as text while the folded folder exists; Windows and the file tools fold every
// path. The walked place is taken only for a word whose text is inside the project, in a folder that is really there, and that
// leads out of it, to another place than its text: a word whose text is or leads outside keeps the answer of its text.
export function resolveTarget(p: string, base?: string | null | undefined, logical = false): string {
  const n = guardCrossProjectWriteState.nativePath(p);
  const root = guardCrossProjectWriteState.ROOT;
  const folded = path.isAbsolute(n) ? n : path.resolve(base || root, n);
  if (!SHELL_TOOLS.test(String(guardCrossProjectWriteState.tool))) return folded;
  const walked = walkedPath(path.isAbsolute(n) ? n : `${base || root}/${n}`);
  if (walked === null) return folded;
  const text = path.resolve(folded);
  const textPlace = path.join(real(path.dirname(text)), path.basename(text));
  const inProject = (place: string) => fold(`${place}${path.sep}`).startsWith(fold(`${root}${path.sep}`));
  if ((logical && fs.existsSync(text)) || !inProject(textPlace) || inProject(walked) || real(walked) === real(text)) return folded;
  return walked;
}
const SHELL_TOOLS = /^(?:Bash|Monitor)$/;
// Where a POSIX path with a `..` behind a link leads; null where the text says the same: on Windows, with no such `..`,
// through `node_modules`, and at a link nothing resolves. The last part is left as it is, a link or not.
function walkedPath(full: string): string | null {
  const parts = full.split('/').filter((part) => part !== '' && part !== '.');
  if (process.platform === 'win32' || !parts.includes('..') || parts.includes('node_modules')) return null;
  let at = '/';
  let linked = false;
  let turned = false;
  for (const [i, part] of parts.entries()) {
    if (part === '..') { at = path.dirname(at); turned ||= linked; continue; }
    at = path.join(at, part);
    if (i === parts.length - 1) break;
    try { if (fs.lstatSync(at).isSymbolicLink()) { at = fs.realpathSync.native(at); linked = true; } }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null; }
  }
  return turned && !at.split(path.sep).includes('node_modules') ? at : null;
}
// crossRead is null only without cross-read.mts, and the read half is off then (readHalfOff): every caller of this runs with it loaded.
export function crossReader(): CrossRead
{
  if (!crossRead) throw new TypeError('cross-read.mts did not load');
  return crossRead;
}
