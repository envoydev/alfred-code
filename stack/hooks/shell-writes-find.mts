// shell-writes-find.mts - what a `find` deletes or edits under its start points, for the scan that asks for it (`finds`).
// A part of shell-writes.mts, loaded once beside it: `writesOf` (shell-writes-rules.mts) calls `findTargets` after its own
// rules and hands itself in, so the two files import each other in one direction.
import type { Cmd, WritesOpts, WriteTarget } from './shell-writes-constants.mts';
import { dequote } from './shell-writes-quote.mts';
import { normCmd, parseShell, type Tok } from './shell-writes-walk.mts';
import { Cand, commandIndex } from './shell-writes-words.mts';

type Writes = (cmd: Cmd, c: Cand, out: WriteTarget[], opts?: WritesOpts) => void;

const FIND_VERBS = new Set(['find', 'gfind']);
// The options GNU and BSD `find` take before the start points, BSD's grouped (`-EX`); `-D` and BSD's `-f` take the next
// word, which for `-f` is a start point.
const FIND_LEADING = /^(?:-[HLPEXdsx]+|-O\d*|--)$/;
const FOLLOWS = /^-[HLPEXdsx]*[HL]/;
// The tests whose value is the next word, so a `-delete` there is a name and no action.
const TAKES_WORD = new Set(['-name', '-iname', '-path', '-ipath', '-wholename', '-regex', '-iregex', '-newer']);
// A start point the reader cannot know: a variable or a substitution.
const UNREADABLE = /[$`]/;
// The wrappers stripped from the command of an exec action, as from any command word.
const EXEC_WRAPPERS = new Set(['sudo', 'env', 'nice', 'command', 'nohup', 'time']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
const SCRIPT_FLAG = /^-[a-zA-Z]*c$/;
const WRITE_OPERATORS = new Set(['>', '>>', '>|', '&>', '&>>', '<>']);

const startsOf = new WeakMap<Cand, string[]>();
const pushed = new WeakMap<Cmd, Set<string>>();

// The folders a `find` searches: the words after its leading options up to the first expression word, `.` when none. A `.`
// is written `./` and, under `-L` or `-H`, every start takes a trailing slash: a guard then follows a link it names.
function findStarts(c: Cand): string[] {
  const known = startsOf.get(c);
  if (known) return known;
  const argv = c.argv;
  const starts: string[] = [];
  let follow = argv.includes('-follow');
  let i = 0;
  for (; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '-D') { i++; continue; }
    if (a === '-f') { if (i + 1 < argv.length) starts.push(argv[++i] as string); continue; }
    if (!FIND_LEADING.test(a)) break;
    if (FOLLOWS.test(a)) follow = true;
  }
  for (; i < argv.length && !/^[-()!]/.test(argv[i] as string); i++) starts.push(argv[i] as string);
  const all = [...new Set((starts.length ? starts : ['.']).map((start) => (start === '.' ? './' : start)))];
  const out = follow ? all.map((start) => (start.endsWith('/') ? start : `${start}/`)) : all;
  startsOf.set(c, out);
  return out;
}
function deletes(argv: string[]): boolean {
  for (let i = 0; i < argv.length; i++) {
    if (TAKES_WORD.has(argv[i] as string)) i++;
    else if (argv[i] === '-delete') return true;
  }
  return false;
}
const keyOf = (target: WriteTarget): string => `${target.verb}\0${target.what}\0${target.covers ? 1 : 0}\0${target.raw}`;
// Whether this command has already had `key`: however many exec actions name one path, it is judged once.
function seenIn(cmd: Cmd, key: string): boolean {
  let seen = pushed.get(cmd);
  if (!seen) pushed.set(cmd, (seen = new Set()));
  if (seen.has(key)) return true;
  seen.add(key);
  return false;
}
function pushOnce(cmd: Cmd, out: WriteTarget[], target: WriteTarget): void {
  if (!seenIn(cmd, keyOf(target))) out.push(target);
}
// The command an exec action runs, past its wrappers, and what that command writes.
function unwrapped(cmd: Cmd, c: Cand, writes: Writes, out: WriteTarget[]): Cand {
  if (!EXEC_WRAPPERS.has(c.name)) return c;
  const words = [c.word, ...c.argv];
  const length = words.length;
  const at = commandIndex(words);
  if (at <= 0 || at >= words.length || words.length !== length) return c;
  const word = words[at] as string;
  const inner = new Cand(cmd, c.at + at, word, normCmd(word), 'find', c.chain);
  inner.args = c.args.slice(at);
  writes(cmd, inner, out, {});
  return inner;
}
// `sh -c '<script>'` run by an exec action: each write of the script to a `{}` or a variable is a write under the start
// points, since either may be the path `find` hands it.
function scriptTargets(c: Cand, writes: Writes, index: number): WriteTarget[] {
  if (!SHELLS.has(c.name) || !c.argv.some((a) => a.includes('{}'))) return [];
  const flag = c.argv.findIndex((a) => SCRIPT_FLAG.test(a));
  const script = flag < 0 ? undefined : c.argv[flag + 1];
  if (script === undefined) return [];
  const found: WriteTarget[] = [];
  for (const cmd of parseShell(script).cmds) {
    for (const r of cmd.redirs) if (r.target && WRITE_OPERATORS.has(r.op)) found.push({ raw: dequote(r.target.raw), index, what: 'a shell redirection', verb: '>' });
    for (const inner of cmd.cands) writes(cmd, inner, found, {});
  }
  return found.filter((t) => t.raw.includes('{}') || t.raw.includes('$')).map((t) => ({ ...t, index, raw: t.raw.includes('{}') ? t.raw : '{}' }));
}
// What a `find` writes that its command words do not name: `-delete` removes under each start point, and a `{}` in the
// targets of an exec action's command (from `first` on) is a path under one, so it is judged once per start point. Where a
// start point cannot be read, the `{}` target stays beside them, judged where the shell stands.
export function findTargets(cmd: Cmd, c: Cand, out: WriteTarget[], first: number, writes: Writes): void {
  if (FIND_VERBS.has(c.name) && deletes(c.argv)) {
    for (const raw of findStarts(c)) pushOnce(cmd, out, { raw, index: (cmd.words[c.at] as Tok).s, what: 'a filesystem change', verb: 'rm', argv: c.argv });
  }
  if (c.via !== 'find') return;
  let owner: Cand | undefined;
  for (const other of cmd.cands) {
    if (other.at >= c.at) break;
    if (FIND_VERBS.has(other.name)) owner = other;
  }
  if (!owner) return;
  const starts = findStarts(owner);
  const mine = out.splice(first);
  const run = unwrapped(cmd, c, writes, mine);
  mine.push(...scriptTargets(run, writes, (cmd.words[c.at] as Tok).s));
  const unknown = starts.some((start) => UNREADABLE.test(start));
  for (const target of mine) {
    if (!target.raw.includes('{}')) { out.push(target); continue; }
    if (seenIn(cmd, `template\0${owner.at}\0${keyOf(target)}`)) continue;
    if (unknown) pushOnce(cmd, out, target);
    for (const start of starts) pushOnce(cmd, out, { ...target, raw: target.raw.split('{}').join(start) });
  }
}
