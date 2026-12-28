// guard-ungated-commit-shape.mts - how the acts of one command stand to each other: what runs before a merge or beside it, whether a push is the command's one act, and the
// substitutions the shared reader never opened. What the hook is for: see guard-ungated-commit-command.mts.
import type { Call, Cmd, Heredoc, Word } from './guard-ungated-commit-types.mts';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import { DRY_RUN_READERS, GIT_READS, LOOP_WORDS, MERGE_PIPE_TOOLS, MERGE_TEXT_TOOLS } from './guard-ungated-commit-constants.mts';
import { DEV_NULL } from './guard-ungated-commit-gate-constants.mts';
import { gitReadList, gitReadSubstitution, plainCall, pushPlain, targetText, writesNothing } from './guard-ungated-commit-git-words.mts';

// The text of the simple command a call stands in, one line - what a denial names.
export const actText = (ctx: UngatedCommitContext, c: Call): string => ctx.command.slice(c.at, c.stop).trim().replace(/\s+/g, ' ');

// The shape both one-act rules read: a loop runs its body again after what follows, and a part sent to the background
// runs beside what follows it.
// The seventh review (2026-11-05): a loop keyword need not lead its command (`{ until ...`, `! until`, `time until`), and a
// `&` after a subshell's `)` ends no list element - so both read the text: any word that is a loop keyword, and any lone
// `&` outside quotes, heredoc bodies and comments.
const wordAt = (ctx: UngatedCommitContext, k: Cmd, i: number = 0) => (k.words[i] ? ctx.command.slice(k.words[i].s, k.words[i].e) : '');

const loops = (ctx: UngatedCommitContext, cmds: Cmd[]) => cmds.find((k) => k.words.some((w) => LOOP_WORDS.has(ctx.command.slice(w.s, w.e))));

const bare = (ctx: UngatedCommitContext): string => { if (ctx.bareText === null) { try { ctx.bareText = ctx.sw.blankComments(ctx.sw.blankHeredocs(ctx.command)); } catch { ctx.bareText = ctx.command; } } return ctx.bareText; };

const backgrounds = (ctx: UngatedCommitContext): boolean => {
  const t = bare(ctx);
  const spans = ctx.sw.quotedSpans(t);
  for (let i = t.indexOf('&'); i >= 0; i = t.indexOf('&', i + 1)) {
    const prev = t[i - 1] || '', next = t[i + 1] || '';
    if (prev === '&' || next === '&' || next === '>' || prev === '>' || prev === '<' || prev === '|' || prev === '\\') continue;
    if (!spans.some(([a, b]) => i > a && i < b)) return true;
  }
  return false;
};

// The first command substitution the shell runs that the shared reader never opened - inside `${X:-$(...)}`, `$(( $(...) ))`
// or an unquoted heredoc body (the seventh review, 2026-11-05) - at its `$(` or backtick, or -1. Single-quoted text, a
// quoted heredoc's body and a comment are literal (heredoc bodies are blanked before comments are found, so a body's `#`
// is no comment); arithmetic `$((` and a file read `$(< f)` run nothing. `gitNamed` keeps only one whose own text, up to
// its closing `)` or backtick, names git.
export function unopenedAt(ctx: UngatedCommitContext, gitNamed: boolean = false): number {
  if (!ctx.parsed) return -1;
  let docs: Heredoc[] = [];
  let noDocs = ctx.command;
  try { docs = ctx.sw.heredocsOf(ctx.command); noDocs = ctx.sw.blankHeredocs(ctx.command); } catch { docs = []; }
  const t = bare(ctx);
  const comment = (i: number) => noDocs[i] !== t[i];
  const singles = ctx.sw.quotedSpans(t).filter(([a]) => t[a] === "'");
  const literal = (i: number) => comment(i) || singles.some(([a, b]) => i > a && i < b)
    || docs.some((h) => i >= h.bodyStart && i < h.bodyEnd && /['"\\]/.test(ctx.command.slice(h.index + 2, h.openEnd)));
  const starts = new Set(ctx.parsed.cmds.filter((k) => k.words.length).map((k) => k.words[0].s));
  const opened = (p: number) => { let q = p; while (q < ctx.command.length && /[\s(]/.test(ctx.command[q] ?? '')) q++; return starts.has(q) || ctx.command[q] === '<'; };
  const closeOf = (open: number, tickOpen: boolean) => {
    if (tickOpen) { let j = open; while (j < ctx.command.length && !(ctx.command[j] === '`' && ctx.command[j - 1] !== '\\')) j++; return j; }
    let depth = 1, j = open;
    for (; j < ctx.command.length && depth; j++) { if (ctx.command[j] === '(') depth++; else if (ctx.command[j] === ')') depth--; }
    return j;
  };
  let tick = false;
  for (let i = 0; i < ctx.command.length; i++) {
    const c = ctx.command[i];
    if (c !== '\\' && c !== '$' && c !== '`') continue;
    if (literal(i)) continue;
    if (c === '\\') { i++; continue; }
    let open = -1;
    if (c === '$' && ctx.command[i + 1] === '(' && ctx.command[i + 2] !== '(') open = i + 2;
    else if (c === '`') { tick = !tick; if (tick) open = i + 1; }
    if (open < 0 || opened(open)) continue;
    if (!gitNamed) return i;
    const end = closeOf(open, c === '`');
    const closed = c === '`' || ctx.command[end - 1] === ')';
    const body = ctx.command.slice(open, closed && c !== '`' ? end - 1 : end);
    // the reader opens no substitution inside `NAME=( ... )`: one that lists git reads alone is read here
    if (/\bgit\b/.test(body) && !(closed && (gitReadSubstitution(body) || gitReadList(body)))) return i;
  }
  return -1;
}

// `xargs -I {}` / `-i` / `--replace`: the subcommand word may be the replace-string, so the call's subcommand is the input's
export const xargsReplaces = (ctx: UngatedCommitContext, c: Call): boolean => {
  if (!c.xargs || !ctx.parsed) return false;
  const k = ctx.parsed.cmds.filter((x) => x.words.length && x.words[0].s <= c.at).pop();
  if (!k) return true;
  const before = k.words.filter((w) => w.s < c.at).map((w) => ctx.command.slice(w.s, w.e));
  const from = before.lastIndexOf('xargs');
  return before.slice(from + 1).some((w) => /^-(?!-)\S*[Ii]/.test(w) || /^--re/.test(w));
};

const plainRead = (ctx: UngatedCommitContext, k: Cmd) => {
  const x = ctx.calls.find((y) => y.at === k.words[0].s);
  return !!x && GIT_READS.has(x.sub) && plainCall(x) && !x.argv.some((w) => /^--output(=|$)/.test(w))
    && (k.redirs || []).every((r) => (/^[<>]&$/.test(r.op) ? /^(\d+|-)$/.test(targetText(r.target)) : targetText(r.target) === DEV_NULL));
};

// A push the gate may let out ungated (a certain dry run, nothing ahead) is the command's ONE push: a literal `git push`
// with certain words (forge.mts pushPlain - no program named, no abbreviation), nothing in front of `git` (a variable,
// `env`), no call-level setting or other checkout; no other push or git call whose subcommand the shell builds anywhere;
// before it only plain git reads; nothing inside its words or beside it, no loop, no background part, no carried script
// and nothing the reader could not read. The sixth review (2026-11-05): `git push -n origin x; git push -f origin wip:x`,
// a level push before another, `GIT_SSH_COMMAND=... git push -n` and `git config remote.origin.push ... && git push` each
// went out with no receipt. A dry run (`piped`) may also feed a `tail` or `head` that writes nothing: its output cut.
export const pushAlone = (ctx: UngatedCommitContext, c: Call | undefined | null, piped = false): boolean => {
  if (!c || c.sub !== 'push' || !plainCall(c) || !pushPlain(c.argv) || !ctx.parsed || ctx.parsed.tooDeep || ctx.gitRead.unreadAt >= 0 || ctx.gitRead.regions.length !== 1) return false;
  if (unopenedAt(ctx) >= 0) return false;
  if (ctx.calls.some((x) => x !== c && (x.sub === 'push' || x.opaque || (x.xargs && (!x.sub || xargsReplaces(ctx, x)))))) return false;
  const cmds = ctx.parsed.cmds.filter((k) => k.words.length);
  const own = cmds.find((k) => k.words[0].s === c.at);
  if (!own || loops(ctx, cmds) || backgrounds(ctx)) return false;
  const reader = (k: Cmd) => piped && k.elem.from === own.elem.from && k.elem.to === own.elem.to && (k.words[0] as Word).s > (own.words[own.words.length - 1] as Word).e
    && DRY_RUN_READERS.has(wordAt(ctx, k)) && writesNothing(k);
  return cmds.every((k) => k === own || reader(k) || (k.elem.to <= own.elem.from && plainRead(ctx, k)) || k.elem.from >= own.elem.to);
};

// Is the command the push `c` and at most a `tail` or `head` cutting its output, with nothing before or behind it?
export const deletionAlone = (ctx: UngatedCommitContext, c: Call | undefined | null): boolean => {
  if (!pushAlone(ctx, c, true)) return false;
  const cmds = (ctx.parsed?.cmds || []).filter((k) => k.words.length);
  const own = cmds.find((k) => (k.words[0] as Word).s === (c as Call).at) as Cmd;
  return cmds.every((k) => k.elem.from === own.elem.from && k.elem.to === own.elem.to);
};

// a `cd` whose one folder is written out: a built one could move the commit to a repository the gate did not read
const literalCd = (ctx: UngatedCommitContext, k: Cmd) => wordAt(ctx, k) === 'cd' && k.words.length === 2 && !/^-|[$`*?[{(]/.test(wordAt(ctx, k, 1)) && writesNothing(k);

// Does nothing run before the commit `call` that could move the index, and nothing run it again? Only `cd` and plain git
// reads may stand before it, and inside its own words only `cat`, `echo`, `printf` or a plain git read building its message.
export function commitStandsAlone(ctx: UngatedCommitContext, call: Call): boolean {
  if (!plainCall(call) || !ctx.parsed || ctx.parsed.tooDeep || ctx.gitRead.unreadAt >= 0 || unopenedAt(ctx) >= 0) return false;
  const cmds = ctx.parsed.cmds.filter((k) => k.words.length);
  // the call opens its command: an assignment or a wrapper in front of `git` may name another index
  const own = cmds.find((k) => (k.words[0] as Word).s === call.at);
  if (!own || loops(ctx, cmds) || backgrounds(ctx)) return false;
  return cmds.every((k) => {
    if (k === own || k.elem.from >= own.elem.to) return true;
    const s = (k.words[0] as Word).s;
    if (s > (own.words[0] as Word).s && s < own.elem.to) return (MERGE_TEXT_TOOLS.has(wordAt(ctx, k)) && writesNothing(k)) || plainRead(ctx, k);
    return k.elem.to <= own.elem.from && (plainRead(ctx, k) || literalCd(ctx, k));
  });
}

// What runs before the merge at `at` or beside it in this command - its text and how - or null when nothing does (R015's
// sixth review). Before it: any command the shell runs first but a plain git read (a carried script runs where its carrier
// stands, gitText orderOf), or one inside its own words (a substitution) other than `cat`, `echo`, `printf` or a plain
// git read building its text;
// beside it: a pipeline peer or a command sent to the background; around it: a loop, which runs it again after what follows.
export function runsFirst(ctx: UngatedCommitContext, at: number): string | null {
  if (!ctx.parsed || ctx.parsed.tooDeep || ctx.gitRead.unreadAt >= 0 || unopenedAt(ctx) >= 0) return 'part of this command is one the hook could not read';
  const cmds = ctx.parsed.cmds.filter((k) => k.words.length);
  const textOf = (k: Cmd) => `\`${ctx.command.slice(k.words[0].s, (k.words[k.words.length - 1] as Word).e).replace(/\s+/g, ' ').slice(0, 80)}\``;
  const own = cmds.filter((k) => k.words[0].s <= at && at < k.elem.to).pop();
  if (!own) return 'the hook could not place the merge in this command';
  // only variable assignments may stand in front of the merge on its own line: a wrapper (`setsid -f`, `time`, `nohup`) can
  // fork it or run it again (the seventh review)
  const wrap = own.words.filter((w) => w.s < at && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(ctx.command.slice(w.s, w.e)));
  if (wrap.length) return `it runs under \`${wrap.map((w) => ctx.command.slice(w.s, w.e)).join(' ').slice(0, 60)}\``;
  const loop = loops(ctx, cmds);
  if (loop) return `${textOf(loop)} loops, so what follows the merge can run before it again`;
  if (backgrounds(ctx)) return 'the command sends a part of it to the background';
  for (const k of cmds) {
    if (k === own) continue;
    const s = k.words[0].s;
    const within = s > own.words[0].s && s < own.elem.to;
    if (within && ((MERGE_TEXT_TOOLS.has(wordAt(ctx, k)) && writesNothing(k)) || plainRead(ctx, k))) continue; // building its text: `cat`, `echo`, `printf`, a git read
    if (k.elem.from === own.elem.from && k.elem.to === own.elem.to) {
      // an output filter reading the merge's output after it in the pipeline (`| tail -5`) moves nothing
      if (s > (own.words[own.words.length - 1] as Word).e && MERGE_PIPE_TOOLS.has(wordAt(ctx, k)) && writesNothing(k)) continue;
      return `${textOf(k)} runs beside it in a pipeline`;
    }
    if (within) return `${textOf(k)} runs inside its words`;
    if (ctx.gitRead.orderOf(s, at) < 0 && !plainRead(ctx, k)) return `${textOf(k)} runs before it in this command`;
  }
  return null;
}
