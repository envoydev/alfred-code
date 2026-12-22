// shell-writes-find.mts - what a `find` deletes or edits under its start points, for the scan that asks for it (`finds`).
// A part of shell-writes.mts, loaded once beside it: `writesOf` (shell-writes-rules.mts) calls `findTargets` after its own
// rules and hands itself in, so the two files import each other in one direction.
import { type Cmd, FOLLOWS_AND_WRITES, MAX_TARGETS, TOO_MANY_TARGETS, type WritesOpts, type WriteTarget } from './shell-writes-constants.mts';
import { SHELLS } from './shell-writes-carried.mts';
import { dequote } from './shell-writes-quote.mts';
import { normCmd, parseShell, type Tok, WRAPPERS } from './shell-writes-walk.mts';
import { Cand, commandIndex } from './shell-writes-words.mts';

type Writes = (cmd: Cmd, c: Cand, out: WriteTarget[], opts?: WritesOpts) => void;

const FIND_VERBS = new Set(['find', 'gfind']);
// The options GNU and BSD `find` take before the start points, BSD's grouped (`-EX`); `-D` and BSD's `-f` take the next
// word, which for `-f` is a start point.
const FIND_LEADING = /^(?:-[HLPEXdsx]+|-O\d*|--)$/;
const FOLLOWS = /^-[HLPEXdsx]*[HL]/;
// The primaries whose value is the next word, so a value is never read as an action or a test (`-fprintf` takes two).
const TAKES_WORD = /^-(?:i?name|i?path|i?wholename|i?regex|i?lname|[acm]?newer|newer[aBcm][aBcmt]|user|group|uid|gid|perm|size|x?type|[acmB](?:time|min)|used|links|inum|samefile|(?:max|min)depth|printf|fprint0?|fls|fstype|context|flags|regextype|files0-from|D|f)$/;
const ACTION = /^-(?:exec|execdir|ok|okdir)$/;
const IN_FOLDER = /^-(?:execdir|okdir)$/;
// A start point the reader cannot know: a variable or a substitution.
const UNREADABLE = /[$`]/;
const SCRIPT_FLAG = /^-[a-zA-Z]*c$/;
const SPLIT_FLAG = /^(?:-[A-Za-z0-9]*S|--split-string)/;
const WRITE_OPERATORS = new Set(['>', '>>', '>|', '&>', '&>>', '<>']);
// A word of a script that starts with what `find` hands it: the path (`{}`, `$0`, `$1`, `$@`, `$*`, `${1...}`, fish's
// `$argv`) or its folder.
const HANDED = /^(?:\{\}|\$(?:[@*]|[01](?!\d)|argv\b)|\$\{(?:[@*]|[01](?!\d))|(?:\$\(|`)\s*dirname\s+(?:--\s+)?"?\$\{?[01@])/;
const VARIABLE = /^\$\{?([A-Za-z_]\w*)/;
const ASSIGNMENT = /^([A-Za-z_]\w*)=([\s\S]*)$/;
const RELATIVE = /^[^/~$`{]/;
const CD_NAMES = new Set(['cd', 'pushd']);
const SPLIT_STRING = 'an `env -S` string inside a find action';
const TOO_DEEP = 'a script nested too deep inside a find action';

const startsOf = new WeakMap<Cand, { starts: string[]; follows: boolean }>();
const pushed = new WeakMap<Cmd, Set<string>>();

// The words of a `find` that are its own: no primary's value and nothing inside an exec action.
function expression(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    out.push(a);
    if (ACTION.test(a)) { while (i + 1 < argv.length && argv[i + 1] !== ';' && argv[i + 1] !== '+') i++; }
    else if (a === '-fprintf') i += 2;
    else if (TAKES_WORD.test(a)) i++;
  }
  return out;
}
// The folders a `find` searches: the words after its leading options up to the first expression word, `.` when none. A `.`
// is written `./` and, under `-L`, `-H` or `-follow`, every start takes a trailing slash: a guard then follows a link it
// names.
function findStarts(c: Cand): { starts: string[]; follows: boolean } {
  const known = startsOf.get(c);
  if (known) return known;
  const argv = c.argv;
  const starts: string[] = [];
  let follows = expression(argv).includes('-follow');
  let i = 0;
  for (; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '-D') { i++; continue; }
    if (a === '-f') { if (i + 1 < argv.length) starts.push(argv[++i] as string); continue; }
    if (!FIND_LEADING.test(a)) break;
    if (FOLLOWS.test(a)) follows = true;
  }
  for (; i < argv.length && !/^[-()!]/.test(argv[i] as string); i++) starts.push(argv[i] as string);
  const all = [...new Set((starts.length ? starts : ['.']).map((start) => (start === '.' ? './' : start)))];
  const out = { starts: follows ? all.map((start) => (start.endsWith('/') ? start : `${start}/`)) : all, follows };
  startsOf.set(c, out);
  return out;
}
const keyOf = (target: WriteTarget): string => `${target.verb}\0${target.what}\0${target.covers ? 1 : 0}\0${target.raw}\0${target.unread ?? ''}`;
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
// What this file cannot read, carried among the targets to the scan, which reports it as unread.
const unreadMark = (index: number, why: string): WriteTarget => ({ raw: '', index, what: '', verb: '', unread: why });
// Whether the targets are past the cap: whoever stops here leaves a mark, so what was left is never taken for read.
function full(out: WriteTarget[], index: number): boolean {
  if (out.length <= MAX_TARGETS) return false;
  out.push(unreadMark(index, TOO_MANY_TARGETS));
  return true;
}
function deleteTargets(cmd: Cmd, c: Cand, out: WriteTarget[]): void {
  if (!FIND_VERBS.has(c.name) || !expression(c.argv).includes('-delete')) return;
  const index = (cmd.words[c.at] as Tok).s;
  const { starts, follows } = findStarts(c);
  if (follows) pushOnce(cmd, out, unreadMark(index, FOLLOWS_AND_WRITES));
  for (const raw of starts) pushOnce(cmd, out, { raw, index, what: 'a filesystem change', verb: 'rm', argv: c.argv });
}
// The command an exec action runs, past its wrappers, and what that command writes.
function unwrapped(cmd: Cmd, c: Cand, writes: Writes, out: WriteTarget[]): Cand {
  if (!WRAPPERS.has(c.name)) return c;
  const words = [c.word, ...c.argv];
  if (words.some((w) => normCmd(w) === 'env') && words.some((w) => SPLIT_FLAG.test(w))) {
    out.push(unreadMark((cmd.words[c.at] as Tok).s, SPLIT_STRING));
    return c;
  }
  const at = commandIndex(words);
  if (at <= 0 || at >= words.length) return c;
  const word = words[at] as string;
  const inner = new Cand(cmd, c.at + at, word, normCmd(word), 'find', c.chain);
  inner.args = c.args.slice(at);
  writes(cmd, inner, out, {});
  deleteTargets(cmd, inner, out);
  return inner;
}
// The script of a shell's `-c`, or none.
function scriptOf(c: Cand): string | undefined {
  if (!SHELLS.has(c.name)) return undefined;
  const flag = c.argv.findIndex((a) => SCRIPT_FLAG.test(a));
  return flag < 0 ? undefined : c.argv[flag + 1];
}
// What a script run for a `find`'s matches writes. A target that starts with what `find` hands over (HANDED, a name bound
// to it by an assignment or a loop, or any relative path after a `cd` into it) is `{}`; every other is judged as written.
// A script inside it is read once more (`nest`); deeper is unread.
function scriptTargets(script: string, writes: Writes, index: number, nest: number): WriteTarget[] {
  if (nest > 1) return [unreadMark(index, TOO_DEEP)];
  const out: WriteTarget[] = [];
  const bound = new Set<string>();
  const handed = (word: string): boolean => HANDED.test(word) || bound.has(VARIABLE.exec(word)?.[1] ?? '');
  let moved = false;
  for (const cmd of parseShell(script).cmds) {
    for (const word of cmd.words) {
      const set = ASSIGNMENT.exec(word.raw);
      if (set && handed(dequote(set[2] as string))) bound.add(set[1] as string);
    }
    const found: WriteTarget[] = [];
    for (const r of cmd.redirs) if (r.target && WRITE_OPERATORS.has(r.op)) found.push({ raw: dequote(r.target.raw), index, what: 'a shell redirection', verb: '>' });
    for (const inner of cmd.cands) {
      const argv = inner.argv;
      if (inner.name === 'for' && (argv[1] !== 'in' || argv.slice(2).some(handed))) bound.add(argv[0] ?? '');
      if (CD_NAMES.has(inner.name)) {
        const to = argv.find((a) => !a.startsWith('-')) ?? '';
        if (handed(to)) moved = true; else if (/^[/~]/.test(to)) moved = false;
      }
      writes(cmd, inner, found, { finds: true, nest: nest + 1 });
      const nested = inner.via === 'find' ? undefined : scriptOf(inner);
      if (nested !== undefined) found.push(...scriptTargets(nested, writes, index, nest + 1));
    }
    for (const t of found) out.push(t.unread ? { ...t, index } : { ...t, index, raw: handed(t.raw) || (moved && RELATIVE.test(t.raw)) ? '{}' : t.raw });
    if (full(out, index)) break;
  }
  return out;
}
// What a `find` writes that its command words do not name: `-delete` removes under each start point, and a `{}` in the
// targets of an exec action's command (from `first` on) is a path under one, so it is judged once per start point. Under
// `-execdir` a relative target is under one too. Where a start point cannot be read, the `{}` target stays beside them,
// judged where the shell stands.
export function findTargets(cmd: Cmd, c: Cand, out: WriteTarget[], first: number, writes: Writes, nest = 0): void {
  deleteTargets(cmd, c, out);
  if (c.via !== 'find') return;
  let owner: Cand | undefined;
  for (const other of cmd.cands) {
    if (other.at >= c.at) break;
    if (FIND_VERBS.has(other.name)) owner = other;
  }
  if (!owner) return;
  const { starts, follows } = findStarts(owner);
  const index = (cmd.words[c.at] as Tok).s;
  const mine = out.splice(first);
  const run = unwrapped(cmd, c, writes, mine);
  // only a script that was handed a match: `{}` among its words
  const script = run.argv.some((a) => a.includes('{}')) ? scriptOf(run) : undefined;
  if (script !== undefined) for (const t of scriptTargets(script, writes, index, nest)) mine.push(t);
  const inFolder = IN_FOLDER.test(dequote(cmd.words[c.at - 1]?.raw ?? ''));
  const unknown = starts.some((start) => UNREADABLE.test(start));
  for (const each of mine) {
    if (full(out, index)) return;
    const target = inFolder && !each.unread && RELATIVE.test(each.raw) ? { ...each, raw: `{}/${each.raw}` } : each;
    if (!target.raw.includes('{}')) { pushOnce(cmd, out, target); continue; }
    if (seenIn(cmd, `template\0${owner.at}\0${keyOf(target)}`)) continue;
    if (follows) pushOnce(cmd, out, unreadMark(index, FOLLOWS_AND_WRITES));
    if (unknown) pushOnce(cmd, out, target);
    for (const start of starts) {
      if (full(out, index)) return;
      pushOnce(cmd, out, { ...target, raw: target.raw.split('{}').join(start) });
    }
  }
}
