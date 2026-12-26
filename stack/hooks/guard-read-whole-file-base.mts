// guard-read-whole-file-base.mts - what guard-read-whole-file-command.mts and its parts share: its entry file's path, the data root it reads, the block exit, the variable test and the word readers.
// A part of that command: no value changes between runs, and the data root reads its environment at call time, so the part keeps no per-run state.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';
import type { Payload } from './guard-read-whole-file-types.mts';
const require = createRequire(import.meta.url);
export const ENTRY_FILE = fileURLToPath(new URL('./guard-read-whole-file.js', import.meta.url));
// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
export const dataRoot = (env = process.env) => { const raw = String(guardReadWholeFileState.envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
export const docsRootEnv = () => guardReadWholeFileState.envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;
// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2.
export function blockCall(input: Payload, cls: string, text: string, route?: unknown) {
  let code = 2;
  try { const p = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')); code = p.blockExitCode(input, p.askOrBlock(input, text, { guard: 'guard-read-whole-file', cls, route })); }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}
// `$VAR` / `${VAR}` that this hook cannot see through. The sibling guard's rule, applied here for
// the same reason: 6 of 12 measured denials in one project named a `$R/...` target, and judging a
// path whose value is unknown is guessing, not gating.
export const isVar = (s: string): boolean => /\$\{?[A-Za-z_]/.test(s);
// A stretch of a command as its words, each still as written: a quoted span and an escaped space belong to the word they
// stand in (`"my folder"/a.ts`, `my\ file.ts`). `wordOf` is the word the shell hands on; a quote left at an end belongs
// to a script around it (`bash -c "cat a.ts"`).
export const wordsIn = (text: string): string[] => text.match(/(?:[^\s"'\\]+|"[^"]*"|'[^']*'|\\\s|\S)+/g) || [];
export const wordOf = (w: unknown): string => String(w ?? '').replace(/"([^"]*)"|'([^']*)'|\\(\s)/g, (_m, d, s, e) => d ?? s ?? e).replace(/^["']|["']$/g, '');
