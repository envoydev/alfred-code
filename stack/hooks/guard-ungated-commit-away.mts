// guard-ungated-commit-away.mts - the typed `auto-run on away` as the user's word for local commits. The word is proven from the vouched mode file, so it
// holds in a new session with no typed row, and it opens one closed shape of call in this project's repository. Every other call, and every read that
// fails, is refused. A part of guard-ungated-commit-command.mts.
import fs from 'node:fs';
import path from 'node:path';
import type { UngatedCommitContext } from './guard-ungated-commit-context.mts';
import {
  ADD_FLAGS, AWAY_NO_COMMITS, AWAY_WORDS, AWAY_WRITE_THIS, CDPATH_SEARCHED, COMMIT_LONG_FLAGS, COMMIT_LONG_VALUES, COMMIT_SHORT_FLAGS, HEREDOC_MESSAGE,
  HEREDOC_MESSAGE_END, HEREDOC_OPEN, PAREN_THEN_LIVE, PLAIN_CHAR, READ_PROGRAMS, READ_SUBCOMMANDS, READ_WRITES, SMART_QUOTE,
} from './guard-ungated-commit-away-constants.mts';
import { MCP_COMMIT_TOOL } from './guard-ungated-commit-constants.mts';
import { consentIn, readTurn } from './guard-ungated-commit-consent.mts';
import { LONG_ROW } from './guard-ungated-commit-gate-constants.mts';
import { readGitText, repositoryOf, topOf } from './guard-ungated-commit-git.mts';
import { lastWordOnCommitIsNo } from './guard-ungated-commit-newest-word.mts';
import { isBelow, realPathOr, slashed } from './guard-ungated-commit-places.mts';
import { prelude } from './guard-ungated-commit-receipts.mts';
import { transcriptScan } from './guard-ungated-commit-scan.mts';
import { refusesCommit } from './guard-ungated-commit-turns.mts';

// A word as the shell hands it on; `message` is the commit message a quoted heredoc holds.
type Word = { text: string, message?: boolean };
// `and`: `&&` joins it to the next one.
type Statement = { words: Word[], heredoc: boolean, piped: boolean, and: boolean };
type Found = { dir: string, amend: boolean };

// Where the heredoc body that starts at `from` ends: past its delimiter line, or -1. A line that only starts like the delimiter may end it in some shell.
function heredocEnd(text: string, from: number, delimiter: string): number {
  for (let at = from; at <= text.length;) {
    const next = text.indexOf('\n', at);
    const line = text.slice(at, next < 0 ? text.length : next);
    if (line === delimiter) return next < 0 ? text.length : next + 1;
    if (line.startsWith(delimiter) || next < 0) return -1;
    at = next + 1;
  }
  return -1;
}

// The statements of a command made of plain words, quotes, `&&`, `;`, line ends, pipes and quoted heredocs; null for anything else.
function statementsOf(command: string, posix: boolean): Statement[] | null {
  const out: Statement[] = [];
  let words: Word[] = [];
  let word: Word | null = null;
  let heredoc = '';
  let holds = false;
  let piped = false;
  const endWord = () => { if (word) words.push(word); word = null; };
  const add = (text: string) => { word ??= { text: '' }; word.text += text; };
  const endStatement = (pipe: boolean, and: boolean = false): boolean => {
    endWord();
    if (!words.length) return false;
    out.push({ words, heredoc: holds, piped: piped || pipe, and });
    words = []; holds = false; piped = pipe;
    return true;
  };
  for (let i = 0; i < command.length; i++) {
    const char = command[i] as string;
    const rest = command.slice(i);
    if (char === ' ' || char === '\t') endWord();
    else if (char === '\n') {
      endWord();
      if (heredoc) {
        const end = heredocEnd(command, i + 1, heredoc);
        if (end < 0) return null;
        heredoc = ''; i = end - 1;
      }
      // a line that ends on `&&` or `|` goes on, and a blank line is nothing
      if (words.length) endStatement(false);
    } else if (char === ';') {
      if (heredoc || !endStatement(false)) return null;
    } else if (rest.startsWith('&&') || (char === '|' && !rest.startsWith('||'))) {
      if (!endStatement(char === '|', char === '&')) return null;
      i += char === '|' ? 0 : 1;
    } else if (char === '<') {
      const open = HEREDOC_OPEN.exec(rest);
      if (!posix || !open || heredoc || word) return null;
      heredoc = (open[1] ?? open[2]) as string; holds = true; i += open[0].length - 1;
    } else if (char === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) return null;
      add(command.slice(i + 1, end)); i = end;
    } else if (char === '"') {
      const message = HEREDOC_MESSAGE.exec(rest);
      if (message) {
        const end = heredocEnd(command, i + message[0].length, message[1] as string);
        const close = end < 0 ? null : HEREDOC_MESSAGE_END.exec(command.slice(end));
        if (!posix || !close || word || heredoc || PAREN_THEN_LIVE.test(command.slice(i + message[0].length, end))) return null;
        word = { text: '', message: true }; i = end + close[0].length - 1;
        continue;
      }
      add('');
      for (i++; command[i] !== '"'; i++) {
        const inner = command[i];
        if (inner === undefined || inner === '$' || inner === '`' || (inner === '\\' && !posix)) return null;
        if (inner === '\\' && (command[i + 1] === '"' || command[i + 1] === '\\')) i++;
        add(command[i] as string);
      }
    // PowerShell makes a list of a comma's two sides, whose items reach git as words of their own, and splats a leading `@`
    } else if (PLAIN_CHAR.test(char) && !(!word && (char === '~' || (char === '@' && !posix))) && !(char === ',' && !posix)) add(char);
    else return null;
  }
  endWord();
  if (heredoc || (words.length && !endStatement(false))) return null;
  return out;
}

// `git commit`'s words: the options by their whole names or in a short bundle, a message or a file, and literal paths. Null for any other word.
function commitShape(args: Word[], heredoc: boolean): { amend: boolean } | null {
  let amend = false;
  let stdin = false;
  for (let i = 0; i < args.length; i++) {
    const { text, message } = args[i] as Word;
    if (message) return null;
    if (text === '--') return args.slice(i + 1).some((w) => w.message) || heredoc !== stdin ? null : { amend };
    if (!text.startsWith('-')) continue;
    let name = '';
    let value: Word | undefined;
    if (text.startsWith('--')) {
      const eq = text.indexOf('=');
      name = eq < 0 ? text : text.slice(0, eq);
      if (COMMIT_LONG_FLAGS.has(name) && eq < 0) { amend ||= name === '--amend'; continue; }
      if (!COMMIT_LONG_VALUES.has(name)) return null;
      value = eq < 0 ? args[++i] : { text: text.slice(eq + 1) };
    } else {
      const bundle = text.slice(1);
      const rest = bundle.slice((COMMIT_SHORT_FLAGS.exec(bundle) as RegExpExecArray)[0].length);
      if (!rest) { if (!bundle) return null; continue; }
      if (rest[0] !== 'm' && rest[0] !== 'F') return null;
      name = rest[0] === 'm' ? '--message' : '--file';
      value = rest.length > 1 ? { text: rest.slice(1) } : args[++i];
    }
    if (!value || (value.message && name !== '--message')) return null;
    if (name === '--file' && value.text === '-') stdin = true;
  }
  return heredoc === stdin ? { amend } : null;
}

// The commits of a call that holds nothing but the closed shape, each with the folder it runs in; null for every other call.
function commitsOf(ctx: UngatedCommitContext): Found[] | null {
  const tool = String(ctx.payload.tool_name || '');
  if (MCP_COMMIT_TOOL.test(tool)) {
    const call = ctx.commitMatch?.call;
    return call ? [{ dir: ctx.callDir(call), amend: false }] : null;
  }
  const posix = tool === 'Bash';
  if (!posix && tool !== 'PowerShell') return null;
  const raw = String((ctx.payload.tool_input || {}).command || '');
  // PowerShell reads `\r\n` as a line end and parses nothing behind `--%`; a shell keeps `\r` as part of the word
  if (posix ? raw.includes('\r') : raw.includes('--%') || SMART_QUOTE.test(raw)) return null;
  const statements = statementsOf(posix ? raw : raw.replace(/\r\n/g, '\n'), posix);
  if (!statements) return null;
  // a `cd` that fails leaves the shell where it was, so one counts only first in a call that `&&` joins throughout
  const allJoined = statements.slice(0, -1).every((s) => s.and);
  const found: Found[] = [];
  let folder = ctx.gitCwd;
  const native = (word: string) => (ctx.nativePath as (p: string) => string)(word);
  for (const [nth, { words, heredoc, piped }] of statements.entries()) {
    const program = (words[0] as Word).text;
    let args = words.slice(1);
    if (words.some((w) => w.message) && program !== 'git') return null;
    if (READ_PROGRAMS.has(program)) { if (heredoc) return null; continue; }
    if (program === 'cd') {
      const to = args[0]?.text;
      if (nth || !allJoined || piped || heredoc || args.length !== 1 || !to || to.startsWith('-')) return null;
      if (process.env.CDPATH && !path.isAbsolute(native(to)) && CDPATH_SEARCHED.test(to)) return null;
      folder = path.resolve(folder, native(to));
      if (!fs.statSync(folder).isDirectory()) return null;
      continue;
    }
    if (program !== 'git') return null;
    let dir = folder;
    while (args[0]?.text === '-C' && args[1]) {
      // git changes folder physically, so `..` behind a link is read from where the link leads
      const to = native(args[1].text);
      dir = fs.realpathSync.native(path.isAbsolute(to) ? to : `${dir}${path.sep}${to}`);
      args = args.slice(2);
    }
    const sub = args[0]?.text ?? '';
    const own = args.slice(1);
    if (sub === 'commit') {
      const shape = piped ? null : commitShape(own, heredoc);
      if (!shape) return null;
      found.push({ dir, amend: shape.amend });
      continue;
    }
    if (heredoc || own.some((w) => w.message)) return null;
    if (sub === 'add') {
      if (piped || own.some((w) => (w.text.startsWith('-') ? w.text !== '--' && !ADD_FLAGS.has(w.text) : w.text.startsWith(':')))) return null;
    } else if (sub === 'branch') {
      if (own.length !== 1 || own[0]?.text !== '--show-current') return null;
    } else if (!READ_SUBCOMMANDS.has(sub) || own.some((w) => READ_WRITES.test(w.text))) return null;
  }
  return found.length ? found : null;
}

// The project's own repository, a linked worktree of it, or a repository inside the project folder.
function ofProject(ctx: UngatedCommitContext, dir: string): boolean {
  if (!ctx.projectDir) return false;
  const own = repositoryOf(ctx, ctx.projectDir);
  const there = repositoryOf(ctx, dir);
  if (own && there === own) return true;
  const top = topOf(ctx, dir);
  return !!there && !!top && isBelow(slashed(path.relative(realPathOr(ctx.projectDir), top)));
}

// A commit a remote holds. A read that fails counts as held.
function pushed(ctx: UngatedCommitContext, dir: string): boolean {
  try { return readGitText(ctx, ['branch', '-r', '--contains', 'HEAD'], { cwd: dir }).trim() !== ''; } catch { return true; }
}

// Does a no of the user's still stand? The switch the user typed is their newest word for commits, so only what came after it is read; a turn that
// cannot be read, or one too long to hold as read, is a no until a later consent.
function takenBack(ctx: UngatedCommitContext): boolean {
  const scan = transcriptScan(ctx);
  const at = scan.typedRaw.findLastIndex((t) => !t.notice && !t.unread && AWAY_WORDS.test((t.said ?? t.text).trim()));
  const since = scan.typedRaw[at]?.ts || -1;
  ctx.awaySince = since;
  if (lastWordOnCommitIsNo(ctx, since)) return true;
  for (const turn of scan.typedRaw.slice(at + 1).reverse()) {
    if (turn.notice || turn.unread) continue;
    const said = turn.said ?? turn.text;
    if (said.length >= LONG_ROW) return true;
    const no = refusesCommit(said) || AWAY_NO_COMMITS.test(said);
    if (!no && readTurn(turn.text, 'COMMIT-GATE').asks) return false;
    if (no) return !scan.answers.some((a) => a.user && a.ts > (turn.ts || Infinity) && a.labels.some((label) => consentIn(label, 'COMMIT-GATE')));
  }
  return false;
}

// Why the typed `auto-run on away` does not open this commit, or null where it does. `shown` is the receipt's quote as a refusal prints it.
export function awayRefusal(ctx: UngatedCommitContext, shown: string): string | null {
  let typed: string | undefined;
  try { typed = prelude().typedPresence?.(ctx.payload); } catch { typed = ''; }
  if (typed !== 'away') return `the authorized: quote (${shown}) counts only while auto-run on away stands as the user typed it`;
  let commits: Found[] | null = null;
  try { commits = commitsOf(ctx); } catch { commits = null; }
  if (!commits) return `auto-run on away covers git commit alone - make the call git add and git commit with literal arguments, beside nothing but a cd or a git read.\n${ctx.payload.tool_name === 'PowerShell' ? AWAY_WRITE_THIS.replace(' (or -F - <<\'E\')', '') : AWAY_WRITE_THIS}`;
  try {
    if (!commits.every((c) => ofProject(ctx, c.dir))) return 'auto-run on away covers a commit in this project\'s own repository only';
  } catch { return 'auto-run on away covers a commit in this project\'s own repository only, and git could not say which one this is'; }
  if (commits.some((c) => c.amend && pushed(ctx, c.dir))) return 'auto-run on away covers no amend of a pushed commit - make a new commit';
  return takenBack(ctx) ? `the authorized: quote (${shown}) was taken back by a newer answer of the user - ask again before the commit; auto-run on away typed again gives the word back` : null;
}
