// shell-writes-lex.mts - the lexer core: quotes, comments, heredocs and expansion regions in one pass (lexCore, lexShell).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { Heredoc, LexFrame, LexMemo, LexResult, LexSnap, Pending, Span, Sub } from './shell-writes-types.mts';
import { CMD_BEFORE, CMD_KEYWORD_BEFORE, COMMENT_AFTER, LEX_SPECIAL, WORD_END } from './shell-writes-constants.mts';
import { ansiCloseFrom, ansiQuoteAt, heredocWord, stringEnd } from './shell-writes-ends.mts';

// ---- the lexer: quotes, comments, heredocs and expansion regions in ONE pass ----------------------------------------
// Three scanners read quoting their own way until the eighth R015 review (2026-11-05) - heredocsOf, blankComments and
// quotedSpans - and every place one disagreed with bash hid a command from every guard. One pass now reads them all, as
// bash does, with a stack of contexts - the top, a `$( )`, a backtick, a `${ }`, an arithmetic `$(( ))` / `(( ))` /
// `$[ ]` - each with its own quote state, open `(` / `{` / `[` count and open `case` count:
//  - a `$((` or `((` is arithmetic only when the group its second `(` opens closes right before a `)`; when it closes on
//    anything else the region is read again as a substitution holding a subshell (`$((git push) )`), each open decided
//    once, and past a re-read budget every later one reads as a substitution - parsed as commands, never hidden;
//  - a backtick ends at the first unescaped backtick, inside quotes too (bash; zsh honours the quotes, and bash's
//    reading shows more), and a comment inside one ends there;
//  - a `case` word opens arms whose `)` close nothing; `esac` closes it wherever it stands (`in esac`, `a) esac`);
//  - a heredoc's delimiter is a shell WORD (`END-X`, `E"O"F`, `'1'`), its body starts after the first unquoted newline
//    past its opener, several openers on a line take their bodies in turn, and an opener in quotes, a comment, `${ }`
//    or arithmetic, or a here-string, is none. A terminator line matches with blanks around it - looser than bash, so a
//    body may end early and its rest read as commands, never the other way. A body with no terminator line runs to the
//    end of the text (bash and zsh read it so) - inside a backtick, to the backtick; inside a `$( )` the shells disagree
//    (bash 3.2 ends it at the `)`, bash 5 and zsh run it on), so its opener is `unsure`: unread to every guard.
// It yields:
//  - `spans`: quoted spans [start, end) with their quotes; a substitution inside double quotes pauses the span around it;
//  - `comments`: [start, end) of each comment (a `#` at a word start - not in `a#b`, `$#`, `${#x}`, after a substitution's
//    `)` or a backtick), and a PowerShell `<# ... #>` block in a shell context (the PowerShell route shares this parser);
//  - `docs`: each heredoc - `index` (its `<<`), `delim`, `strip`, `openEnd`, `lineStart` / `lineEnd`, `bodyStart` /
//    `bodyEnd` (up to the terminator line) and `end` (the end of the terminator line);
//  - `regions`: the open index of each `${ }`, arithmetic `$(( ))` / `(( ))` and `$[ ]` -> the index of its last char,
//    so the parser reads each as one word part and still opens the substitutions inside it;
//  - `close`: the text that shuts what the end leaves open - a body running to the end (its terminator line), a quote, a
//    `${ }` / `$[ ]`, a trailing backslash - so a script joined after it (gitText's carried ones) is read as commands.
// `subs` lists each `$( )` / backtick no other substitution holds - { open, close, kind }, one left open running to the
// end. `lexShell(body, true)` reads an UNQUOTED heredoc body the way bash expands it before its command reads it (only
// `\`, `$` and the backtick are special there), and `carriedOf` carries each of its `subs` as a script.
// A HEREDOC BODY is data, not shell: a plan that DESCRIBES a command is inert text.
// `eof` false reads a text whose heredoc bodies were BLANKED (blankComments, quotedSpans, parseShell): there a missing
// terminator line was blanked with its body, so an opener with none opens nothing - read as the raw text ran to its end,
// the joined carried scripts after it went unread (the fuzzer's second pass, 2026-11-05).
const lexMemo = [0, 1, 2].map((): LexMemo => ({ text: null, out: null })); // one per mode
export function lexShell(raw: unknown, doc = false, eof = true): LexResult {
  const text = String(raw || '');
  const memo = lexMemo[doc ? 1 : eof ? 0 : 2] as LexMemo;
  let out = memo.out;
  if (memo.text !== text || out === null) { out = lexCore(text, doc, eof); memo.out = out; memo.text = text; }
  return out;
}
// The lexer itself, unmemoised: a word's own read (`dequote`) never evicts the command's.
export function lexCore(text: string, doc: boolean, eof = true): LexResult {
  const n = text.length;
  const spans: Span[] = [];
  const comments: Span[] = [];
  const docs: Heredoc[] = [];
  const regions = new Map<number, number>();
  const regionOrder: number[] = [];
  const subs: Sub[] = [];
  const allSubs: Span[] = []; // every `$( )` and backtick at any depth, [open, close]: a word's own substitutions, without a re-lex
  let unsure = -1; // a heredoc opener with no terminator line inside a `$( )`
  let doubt = -1; // the first place the reading stopped trusting itself: unread to every guard, never guessed
  let doubtWhy = '';
  const doubtAt = (at: number, why: string): void => { if (doubt < 0 || at < doubt) { doubt = at; doubtWhy = why; } };
  const BUDGET_WHY = 'arithmetic read again past the re-read budget';
  // a substitution that outlives the backtick or string around it leaves that limit behind the scan: the reading has
  // parted from bash, so where the limit is asked for it is unread from there and goes on to the text's end
  const PARTED_WHY = 'a substitution that runs past the backtick or string it stands in';
  const ROUNDS_WHY = 'a reading that does not end';
  let rounds = 6 * n + 1000; // the last stop: every round moves on, but for a re-read, which has its own budget
  // dash (sh on Debian and Ubuntu) reads `$[` as text, bash and zsh as arithmetic: a separator in it, or no `]`, splits
  // the command in dash alone (the eighth fuzz pass)
  const DASH_WHY = 'a $[ holding a separator or never closed: dash reads it as text, bash and zsh as arithmetic';
  // a doubt that outlives a rollback: what made it is in the text whichever way the region is read again
  let sticky = -1;
  let stickyWhy = '';
  // A quote at an arithmetic frame's own level: bash reads a quote, zsh (which scans `$((` as a double-quoted string) a
  // character. They end the scan apart when the quoted text holds a paren, a backtick, a backslash, a line or an
  // expansion, or never closes (the seventh fuzz pass: 173 cases pushed in zsh alone).
  const arithQuote = (i: number, q: string): void => {
    const close = text.indexOf(q, i + 1);
    const span = text.slice(i + 1, close < 0 ? n : close);
    if ((close < 0 || /[()`\\\n]|\$[({[]/.test(span)) && (sticky < 0 || i < sticky)) { sticky = i; stickyWhy = 'a quote in an arithmetic scan: bash reads a quote, zsh a character'; }
  };
  let caseCount = 0; // the `case` words counted so far: an arithmetic frame holds one when the count grew since it opened
  let btDepth = 0; // the backtick frames open
  let subDepth = 0; // the `$( )` and backtick frames open
  const forced = new Set<number>(); // an arithmetic open read again as a substitution
  let reread = 0; // characters read again; past 4n every later `$((` / `((` reads as a substitution
  // `lim`: where the innermost backtick or string around the frame ends; `sframe`: that frame (a heredoc in it ends there)
  const newFrame = (kind: string, open: number): LexFrame => ({ kind, open, q: null, ansi: false, start: 0, parens: 0, cases: 0, snap: null, lim: n, sframe: null, end: undefined, cased0: 0 });
  const frames: LexFrame[] = [newFrame('top', -1)];
  let f = frames[0] as LexFrame;
  if (doc) f.q = 'H'; // the body of an unquoted heredoc
  let escaped = -1; // the index the last backslash escaped (ansiQuoteAt)
  let opClose = -1; // the last `)` that closed a subshell or a case pattern: a `#` after it starts a comment
  let blockEnds = true; // false once no `#>` is left
  let pending: Pending[] = []; // heredoc openers waiting for the end of their command line
  let lines: Map<string, number[]> | null = null; // a terminator line's text (blanks trimmed) -> the start of every such line, in order
  let lastCase = -1; // the word caseWord read last (a word is reached from more than one side)
  let nextBt = -1; // the next unescaped backtick at or after the scan point
  const lineEndAt = (pos: number): number => { const e = text.indexOf('\n', pos); return e < 0 ? n : e; };
  const firstAtOrAfter = (list: number[], pos: number): number => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((list[mid] as number) < pos) lo = mid + 1; else hi = mid; }
    return lo < list.length ? (list[lo] as number) : -1;
  };
  const backtickFrom = (pos: number): number => {
    if (nextBt >= pos) return nextBt;
    let j = text.indexOf('`', pos);
    while (j > 0 && text[j - 1] === '\\') j = text.indexOf('`', j + 1);
    nextBt = j < 0 ? n : j;
    return nextBt;
  };
  const inBacktick = () => btDepth > 0;
  const shellFrame = () => f.kind === 'top' || f.kind === '$(' || f.kind === '`';
  // The frame's limit as it stands ahead of `at`. The frame keeps its own, so a rollback that drops the doubt finds it again.
  const limitAt = (at: number): number => {
    if (f.lim > at) return f.lim;
    doubtAt(at, PARTED_WHY);
    return n;
  };
  const push = (kind: string, at: number, snap?: LexSnap): void => {
    if (f.q && f.q !== 'H') spans.push([f.start, at]); // the quote around a substitution pauses at it
    const parent = f;
    f = newFrame(kind, at);
    f.snap = snap || null;
    f.lim = parent.lim;
    f.sframe = parent.sframe;
    if (kind === '`') { btDepth++; f.lim = Math.min(f.lim, backtickFrom(at + 1)); f.sframe = f; }
    if (kind === 'arith') f.cased0 = caseCount;
    frames.push(f);
    if (kind === '$(' || kind === '`') subDepth++;
  };
  const pop = (at: number, region?: boolean): void => {
    if (frames.length < 2) return;
    const done = frames.pop() as LexFrame;
    if (done.kind === '`') btDepth--;
    if ((done.kind === '$(' || done.kind === '`') && pending.length && (pending[pending.length - 1] as Pending).index > done.open) {
      // a heredoc opened in it with no body yet has none: a backtick or a `$((` read as a string ends there in every
      // shell, a `$( )` in zsh and bash 3.2 - bash 5 reads its body from the next lines, so that one is unread
      if (done.sframe !== done) doubtAt((pending.find((p) => p.index > done.open) as Pending).index, 'a heredoc opened in a $( ) that closes on its line: zsh and bash 3.2 give it no body, bash 5 reads the next lines');
      pending = pending.filter((p) => p.index < done.open);
    }
    if (done.end !== undefined && at !== done.end) doubtAt(done.open, 'a $(( read again ends where bash does not');
    if (done.kind === '$(' || done.kind === '`') allSubs.push([done.open, at]);
    if (region) { regions.set(done.open, at); regionOrder.push(done.open); }
    if ((done.kind === '$(' || done.kind === '`') && --subDepth === 0) subs.push({ open: done.open, close: at, kind: done.kind });
    f = frames[frames.length - 1] as LexFrame;
    if (f.q) f.start = at + 1; // and resumes after it
  };
  const snapshot = (at: number): LexSnap => ({ at, spans: spans.length, comments: comments.length, docs: docs.length, subs: subs.length, allSubs: allSubs.length, unsure, doubt, doubtWhy, pending: pending.slice(), escaped, opClose, depth: frames.length, subDepth, btDepth });
  // the arithmetic frame on top closed on something but `)`: read its region again as a substitution
  const rollback = (): number => {
    const s = f.snap as LexSnap;
    spans.length = s.spans; comments.length = s.comments; docs.length = s.docs; subs.length = s.subs; allSubs.length = s.allSubs; unsure = s.unsure; doubt = s.doubt; doubtWhy = s.doubtWhy; btDepth = s.btDepth;
    pending = s.pending; escaped = s.escaped; opClose = s.opClose;
    frames.length = s.depth;
    f = frames[frames.length - 1] as LexFrame;
    subDepth = s.subDepth; // the frames under the arithmetic one are the snapshot's: a recount walks every open frame
    while (regionOrder.length && (regionOrder[regionOrder.length - 1] as number) > s.at) regions.delete(regionOrder.pop() as number);
    forced.add(s.at);
    lastCase = -1; nextBt = -1;
    return s.at - 1;
  };
  const arithOpen = (at: number): boolean => !forced.has(at) && reread <= 4 * n;
  // the first non-blank past a blank run is found once per run (the twelfth review: from every blank, a heredoc body - blanked
  // to spaces - of one 118,000-character line took 11 s)
  let runFrom = -1;
  let runTo = -1;
  const caseWord = (at: number): void => {
    let j = at + 1;
    if (j >= runFrom && j <= runTo) j = runTo;
    else { runFrom = j; while (j < n && (text[j] === ' ' || text[j] === '\t')) j++; runTo = j; }
    if (j === lastCase) return;
    const w = text.startsWith('case', j) ? 'case' : text.startsWith('esac', j) ? 'esac' : null;
    if (!w || (j + 4 < n && !WORD_END.test(text[j + 4] as string))) return;
    lastCase = j;
    if (w === 'esac') { if (f.cases) f.cases--; return; }
    let k = j - 1;
    while (k >= 0 && (text[k] === ' ' || text[k] === '\t')) k--;
    if (k < 0 || CMD_BEFORE.has(text[k] as string) || CMD_KEYWORD_BEFORE.test(text.slice(Math.max(0, k - 5), k + 1))) {
      f.cases++;
      caseCount++; // an arithmetic frame open around it is read as a substitution: bash 5 does
    }
  };
  const bodies = (nl: number): number => { // the newline at `nl` ends the openers' command line: their bodies follow, in turn
    if (!lines) {
      lines = new Map();
      for (let s = 0; s < n;) {
        const e = lineEndAt(s);
        const key = text.slice(s, e).replace(/\r$/, '').replace(/^[ \t]+|[ \t]+$/g, '');
        if (key) { let l = lines.get(key); if (!l) lines.set(key, (l = [])); l.push(s); }
        s = e + 1;
      }
    }
    let at = nl + 1;
    let last = nl;
    const limit = limitAt(nl); // a backtick, or a `$((` read as a string, ends every body inside it
    const sf = f.sframe; // and only the heredocs opened in it take their bodies at its newlines
    const take = sf ? pending.filter((p) => p.index > sf.open) : pending;
    const keep = sf ? pending.filter((p) => p.index <= sf.open) : [];
    for (const p of take) {
      const bodyStart = Math.min(at, limit);
      let term = firstAtOrAfter(lines.get(p.delim) || [], bodyStart);
      if (term >= limit) term = -1;
      if (term < 0) { // no terminator line
        if (!eof) continue;
        // the innermost substitution decides: a backtick ends the body, a `$( )` leaves it unsure, none runs it on
        let k = frames.length - 1;
        while (k > 0 && (frames[k] as LexFrame).kind !== '$(' && (frames[k] as LexFrame).kind !== '`') k--;
        if ((frames[k] as LexFrame).kind !== '$(' || (frames[k] as LexFrame).end !== undefined) {
          docs.push({ index: p.index, delim: p.delim, strip: p.strip, quoted: p.quoted, openEnd: p.openEnd, lineStart: text.lastIndexOf('\n', p.index) + 1, lineEnd: nl, bodyStart, bodyEnd: limit, end: limit });
          last = Math.max(nl, limit - 1);
          break;
        }
        if (unsure < 0) unsure = p.index;
        continue;
      }
      const end = lineEndAt(term);
      docs.push({ index: p.index, delim: p.delim, strip: p.strip, quoted: p.quoted, openEnd: p.openEnd, lineStart: text.lastIndexOf('\n', p.index) + 1, lineEnd: nl, bodyStart, bodyEnd: term, end });
      at = end + 1;
      last = end;
    }
    pending = keep;
    return last;
  };
  // `$((` at `i` (the `$`): an arithmetic frame, or a substitution once it was read again
  const dollarParen = (i: number): number => {
    if (text[i + 2] === '(') {
      if (arithOpen(i)) { push('arith', i, snapshot(i)); return i + 2; }
      if (!forced.has(i)) doubtAt(i, BUDGET_WHY);
    }
    push('$(', i);
    if (text[i + 2] === '(' && reread <= 4 * n) { // bash reads it as a string to the `)` its parens match
      f.end = stringEnd(text, i + 2, ')', limitAt(i + 2));
      reread += f.end - i;
      f.lim = Math.min(f.lim, f.end);
      f.sframe = f;
    }
    caseWord(i + 1); return i + 1;
  };
  caseWord(-1);
  for (let i = 0; i < n; i++) {
    if (--rounds < 0) { doubtAt(i, ROUNDS_WHY); break; }
    const code = text.charCodeAt(i);
    if (code >= 128 || !LEX_SPECIAL[code]) continue;
    const c = text[i];
    if (f.lim < i) doubtAt(i, PARTED_WHY); // past it: a closer that bash ends on was read as something else
    if (f.q === "'") { // single quotes: nothing but the closing quote (and, in `$'...'`, an escaped character)
      const close = f.ansi ? ansiCloseFrom(text, i) : text.indexOf("'", i);
      if (f.kind === '`' || inBacktick()) { // bash ends a backtick at its first unescaped backtick, quotes or not
        const bt = backtickFrom(i);
        if (bt < n && (close < 0 || bt < close)) { spans.push([f.start, bt]); f.q = null; f.ansi = false; i = bt - 1; continue; }
      }
      if (close < 0) { spans.push([f.start, n]); f.q = null; break; }
      spans.push([f.start, close + 1]); f.q = null; f.ansi = false; i = close;
      continue;
    }
    if (c === '\\') { escaped = i + 1; i++; continue; }
    if (f.q === 'H') { // an unquoted heredoc body: quotes are text, a substitution runs
      if (c === '`') { push('`', i); caseWord(i); }
      else if (c === '$' && text[i + 1] === '(') i = dollarParen(i);
      else if (c === '$' && text[i + 1] === '{') { push('${', i); i++; }
      else if (c === '$' && text[i + 1] === '[') { push('$[', i); i++; }
      continue;
    }
    if (f.q === '"') { // double quotes: a substitution opens a context of its own
      if (c === '"') { spans.push([f.start, i + 1]); f.q = null; }
      else if (c === '$' && text[i + 1] === '(') i = dollarParen(i);
      else if (c === '`') {
        if (f.kind === '`') { spans.push([f.start, i]); f.q = null; pop(i); } else { push('`', i); caseWord(i); }
      }
      continue;
    }
    switch (c) {
      case "'": if (f.kind === 'arith') arithQuote(i, c); f.q = "'"; f.start = i; f.ansi = ansiQuoteAt(text, i, escaped); break;
      case '"': if (f.kind === 'arith') arithQuote(i, c); f.q = '"'; f.start = i; break;
      case '`': if (f.kind === '`') pop(i); else { push('`', i); caseWord(i); } break;
      case '$':
        if (text[i + 1] === '(') i = dollarParen(i);
        else if (text[i + 1] === '{') { push('${', i); i++; }
        else if (text[i + 1] === '[') { push('$[', i); i++; }
        break;
      case '{': if (f.kind === '${') f.parens++; break;
      case '}': if (f.kind === '${') { if (f.parens) f.parens--; else pop(i, true); } break;
      case '[': if (f.kind === '$[') f.parens++; break;
      case ']': if (f.kind === '$[') { if (f.parens) f.parens--; else pop(i, true); } break;
      case '(':
        if (f.kind === 'arith' || f.kind === '$[' || f.kind === '${') { if (f.kind === 'arith') f.parens++; break; }
        if (text[i + 1] === '(') {
          if (arithOpen(i)) { push('arith', i, snapshot(i)); i++; break; } // `(( ... ))`
          if (!forced.has(i)) doubtAt(i, BUDGET_WHY);
        }
        f.parens++;
        caseWord(i);
        break;
      case ')':
        if (f.kind === 'arith') {
          if (f.parens) { f.parens--; break; }
          // `))`: arithmetic - unless a `$((` holds a `case` (bash 5 reads it as a substitution) or a `;`, which no
          // arithmetic holds: then it is read again as one
          if (text[i + 1] === ')' && !(text[f.open] === '$' && (caseCount > f.cased0 || f.semi))) { pop(i + 1, true); i++; break; }
          if (reread + (i - f.open) > 4 * n) { doubtAt(f.open, BUDGET_WHY); pop(i, true); break; } // linear, and unread
          reread += i - f.open;
          i = rollback(); // the inner group closed on something else: a substitution holding a subshell
          break;
        }
        if (f.kind !== 'top' && f.kind !== '$(' && f.kind !== '`') break;
        if (f.parens) { f.parens--; opClose = i; break; }
        if (f.cases) { opClose = i; caseWord(i); break; } // a case arm's pattern
        if (f.kind === '$(') { pop(i); break; }
        opClose = i; // a stray `)`: a top-level case arm
        break;
      case '#': // a word start - never right after an escaped character (`a\ #b` is one word)
        if (shellFrame() && (i === 0 || (escaped !== i - 1 && (COMMENT_AFTER.has(text[i - 1] as string) || (text[i - 1] === ')' && opClose === i - 1))))) {
          let e = lineEndAt(i);
          e = Math.min(e, limitAt(i)); // a backtick or a string ends it
          comments.push([i, e]);
          i = e - 1;
        }
        break;
      case '<':
        if (!shellFrame()) break;
        if (text[i + 1] === '#') { // a PowerShell block comment
          const end = blockEnds ? text.indexOf('#>', i + 2) : -1;
          if (end < 0) blockEnds = false;
          if (end > f.lim) doubtAt(i, PARTED_WHY); // the backtick or string ends first: `#` is read as bash reads it
          else if (end > 0) { comments.push([i, end + 2]); i = end + 1; }
          break;
        }
        if (text[i + 1] !== '<') break;
        if (text[i + 2] === '<') { i += 2; break; } // a here-string
        {
          let j = i + 2;
          const strip = text[j] === '-';
          if (strip) j++;
          while (j < n && (text[j] === ' ' || text[j] === '\t')) j++;
          const w = heredocWord(text, j, limitAt(i));
          if (!w) { i++; break; }
          pending.push({ index: i, delim: w.delim, strip, quoted: w.quoted, openEnd: w.end });
          if (/[$`]/.test(text.slice(j, w.end))) { i = j - 1; break; } // `<<${E}`: the parser looks its region up
          for (const q of w.quotes) spans.push(q);
          i = w.end - 1;
        }
        break;
      case '\n':
        if (f.kind === '$[') doubtAt(f.open, DASH_WHY);
        if (pending.length && shellFrame()) i = bodies(i);
        if (shellFrame()) caseWord(i);
        break;
      case ';': case '&': case '|': case ' ': case '\t':
        if (shellFrame()) caseWord(i);
        else if (c === ';' && f.kind === 'arith') f.semi = true;
        else if (f.kind === '$[' && c !== ' ' && c !== '\t') doubtAt(f.open, DASH_WHY);
        break;
      default: break;
    }
  }
  if (f.q && f.q !== 'H') spans.push([f.start, n]);
  if (sticky >= 0) doubtAt(sticky, stickyWhy);
  for (const x of frames) if (x.kind === '$[') doubtAt(x.open, DASH_WHY);
  if (subDepth) { // a substitution the text leaves open runs to its end
    const k = frames.findIndex((x) => x.kind === '$(' || x.kind === '`');
    subs.push({ open: (frames[k] as LexFrame).open, close: n, kind: (frames[k] as LexFrame).kind });
    for (const x of frames) if (x.kind === '$(' || x.kind === '`') allSubs.push([x.open, n]);
  }
  let close = '';
  const open = docs.length && (docs[docs.length - 1] as Heredoc).end === n && (docs[docs.length - 1] as Heredoc).bodyEnd === n ? docs[docs.length - 1] : null;
  if (open) close = `\n${open.delim}`; // the body runs on: its terminator line ends it
  else {
    if (escaped === n) close = ' '; // a trailing backslash would join the next line
    for (let k = frames.length - 1; k >= 0; k--) {
      const x = frames[k] as LexFrame;
      if (x.q === "'" || x.q === '"') close += x.q;
      if (x.kind === '${') close += '}'.repeat(x.parens + 1);
      else if (x.kind === '$[') close += ']'.repeat(x.parens + 1);
    }
    // a heredoc whose line the text ends has no body (bash: 'delimited by end-of-file'): what is joined after is not one
    if (pending.length) close += `\n${pending.map((p) => p.delim).join('\n')}`;
  }
  allSubs.sort((a, b) => a[0] - b[0]);
  return { spans, comments, docs, regions, subs, allSubs, unsure, doubt, doubtWhy, close };
}
