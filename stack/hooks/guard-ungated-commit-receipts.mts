// guard-ungated-commit-receipts.mts - what a receipt says of its route, its files and its turn, and the one module other guards read the commit
// gate's consent through. A part of guard-ungated-commit-command.mts.
import path from 'node:path';
import { createRequire } from 'node:module';
import { CHANGELOG_NAME, CODE_SHAPED_TEXT, DOCS_CODE_EXTENSIONS, PROSE_EXTENSIONS } from './guard-ungated-commit-constants.mts';
import { LINE_BREAKS, SPACE_RUN } from './guard-ungated-commit-consent-constants.mts';
import { straightText } from './guard-ungated-commit-consent.mts';
import type { Prelude, TurnView } from './guard-ungated-commit-types.mts';
// The names the stop contract reads through this module (guard-stop-contract-steps-4.mts commitGateReader).
export { consentIn } from './guard-ungated-commit-consent.mts';
export { consentSaid, trivialConsent, typedRowText, unreadTypedLine } from './guard-ungated-commit-turns.mts';
const require = createRequire(import.meta.url);

// The part's key words with any run of non-word characters between them, whole words only: the key holds letters and digits.
export const partPlace = (part: string) => new RegExp(`(?<![\\p{L}\\p{N}])${part.split(' ').join('[^\\p{L}\\p{N}]+')}(?![\\p{L}\\p{N}])`, 'giu');
// A line break ends a sentence here, since the clause reader would otherwise run two lines into one.
export const turnView = (text: unknown, gate: string | undefined): TurnView => ({ raw: straightText(String(text).replace(SPACE_RUN, ' ').replace(LINE_BREAKS, '. ')), gate, clean: null, bounds: null });

// The receipt writer as a result line (8889292a), said once for every refusal that names it.
export const receiptRoute = (n: number) => (n > 1
  ? 'write the receipt with the checkpoint\'s receipt.js in its own call after the reviews, its output shown and no seat they sent still running: that call\'s `wrote` line is their result line; then commit in the next call'
  : 'write the receipt with the checkpoint\'s receipt.js in its own call after the review, its output shown and no seat it sent still running: that call\'s `wrote` line is its result line; then commit in the next call');

const proseFile = (file: unknown) => {
  const rel = String(file).replace(/\\/g, '/');
  const name = path.posix.basename(rel);
  const extension = path.posix.extname(name).toLowerCase();
  if (CODE_SHAPED_TEXT.test(name)) return false;
  if (CHANGELOG_NAME.test(name)) return extension === '' || PROSE_EXTENSIONS.includes(extension);
  if (rel.startsWith('docs/')) return !DOCS_CODE_EXTENSIONS.includes(extension);
  return PROSE_EXTENSIONS.includes(extension);
};
export const proseOnly = (files: string[]) => files.every(proseFile);
// The paths a spec: line names (`spec: 2 files - src/a.cs, src/b.cs`), as written: a word carrying a `/` or a file
// extension. A count-only spec (`spec: 3 files - the fixtures`) names none.
export function specPaths(spec: unknown) {
  return String(spec || '').split(/[\s,;()]+/).map((w) => w.replace(/^[`'"]+|[`'".:]+$/g, ''))
    .filter((w) => w && !/^\d+$/.test(w) && (/[\w*-]\/[\w*.-]|\/$/.test(w) || /^[\w.*-]+\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(w)));
}

export function prelude(): Prelude { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts') as unknown as Prelude); }
// A prompt the harness wrote (hook-prelude.mts harnessPrompt); an install without the prelude judges by the gate's own openers alone.
export function harnessRow(text: string) { try { return prelude().harnessPrompt(text) === true; } catch { return false; } }
