// shell-writes-runner.mts - the sensitive runner's line (runnerLine) and the word it reads as written (verbatimWord).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { Cand, Parsed, RunnerLine, Tok } from './shell-writes-types.mts';
import { runnerQuote } from './shell-writes-quote.mts';
import { DQ_ESCAPE } from './shell-writes-scripts-constants.mts';

export const verbatimWord = (t: Tok | null | undefined, P: Parsed): boolean => !!t && (t.raw[0] === "'" || (t.raw[0] === '"' && !DQ_ESCAPE.test(t.raw)))
  && P.spans.some((s) => s[0] === t.s && s[1] === t.e);
// THE SENSITIVE RUNNER (audit 2026-10-30 HK-01, the BLOCKER): `node <path>/guard-secret-value.js --with-sensitive --
// "<command line>"` - the route alfred-security.md mandates and every session's `Sensitive data:` line prints - runs its line
// through a shell (`spawn(line, { shell: true })`: sh, cmd.exe on Windows) with the store's values in its environment, and
// no guard read that line: `rm -rf ~`, a force push to main, `cat .env`, a write outside the project and an ungated commit
// all ran through it. It is a carried script here, like `sh -c`, so every guard reading this module judges the line: one
// word after `--` (or after the flag) is the line itself, several words are one command line, each quoted for the shell -
// the runner's own rule. The runner masks only the store's exact values in what the line prints; it never made the line
// safe. Returns { text, at, end, mapped } for the call `c`, or null.
// The script word is the one right before `--with-sensitive`, whatever its spelling: node's own options may take a
// separate value (`--disable-warning X`, `--report-dir X`, `--openssl-config X` - no table of them stays complete), and
// the script may be a variable or a substitution (`node "$G"`, `node "$(ls ... | tail -1)"`) - each passed unjudged
// behind a basename test (final review 2026-10-30, FB). Another script given `--with-sensitive` is judged too: a line
// judged that never ran through a shell costs a block, a runner missed ran its line unread.
export function runnerLine(c: Cand, P: Parsed, bound: (t: Tok | undefined) => string | null = () => null): RunnerLine | null {
  if (c.name !== 'node' && c.name !== 'nodejs') return null;
  const argv = c.argv;
  let k = -1;
  for (let j = 0; j + 1 < argv.length; j++) {
    if (/^-(?:e|p|pe|-eval|-print)$|^--(?:eval|print)=/.test(argv[j] as string)) return null; // an inline script is the runtime reader's
    if (argv[j + 1] === '--with-sensitive' && !/^-./.test(argv[j] as string)) { k = j; break; }
  }
  if (k < 0) return null;
  let from = k + 2;
  if (argv[from] === '--') from++;
  const words = argv.slice(from);
  if (!words.length) return null;
  // an unquoted word is passed as the outer shell expands it (`~`, `$HOME`), which the line's own shell expands alike;
  // a quoted one reaches the runner as text and is quoted again for its shell
  if (words.length > 1) return { text: c.args.slice(from).map((t: Tok, i: number) => (/^[^'"\\]*$/.test(t.raw) ? t.raw : runnerQuote(words[i] as string))).join(' '), mapped: false };
  const t = c.args[from] as Tok;
  const named = bound(t);
  if (named !== null) return { text: named, mapped: false, bound: true };
  return verbatimWord(t, P) ? { text: t.raw.slice(1, -1), at: t.s + 1, end: t.e - 1, mapped: true } : { text: words[0] as string, mapped: false };
}
