// guard-read-whole-file-verbs.mts - the shell words of guard-read-whole-file-command.mts: the quoted text of a command, its groups, and the files a pipeline segment prints whole.
// A part of that command: it reads the run's cell, keeps the read loop's answer there and touches nothing outside but the git objects of guard-read-whole-file-git.mts.
import { wordOf, wordsIn } from './guard-read-whole-file-base.mts';
import { GROUP_TO_FILE, PRINTS, SHELL_RUNS, SIMPLE_VERBS, TERMINAL_FILE, TERMINAL_OUT } from './guard-read-whole-file-constants.mts';
import { gitPrinted } from './guard-read-whole-file-git.mts';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';

// The words of a text as the shell parts them, each without its quotes.
export const shellWordsOf = (s: unknown): string[] => {
  const out: string[] = [];
  let cur = ''; let q: string | null = null; let started = false;
  for (let i = 0; i < String(s).length; i++) {
    const c = (String(s)[i] as string);
    if (q) { if (c === q) q = null; else cur += c; started = true; continue; }
    if (c === '"' || c === '\'') { q = c; started = true; continue; }
    if (/\s/.test(c)) { if (started) { out.push(cur); cur = ''; started = false; } continue; }
    cur += c; started = true;
  }
  if (started) out.push(cur);
  return out;
};
// A pattern that matches the empty string matches every line: `^`, `.*`, `\s?`, an empty alternative.
function matchesEmpty(pat: string): boolean {
  const p = pat.replace(/^\(\?[a-zA-Z]+\)/, '').replace(/^\^|\$$/g, '').replace(/\\[bBAzZ]/g, '');
  if (!p || /^\||\|$|[^\\]\|\|/.test(p)) return true;
  return /^(?:\.|\\[sSwWdD]|\[[^\]]*\]|[^\\()[\]|*+?{}.^$]|\((?:\?:)?[^()]*\))(?:[*?]|\{0(?:,\d*)?\})$/.test(p);
}

// The whole line of `text` holding the first match of `re` (as `[^\n]*?<re>[^\n]*` matched it, without that lazy
// prefix's rescan of the line from every start - review M3 of 2.1.6), or null.
export function lineHolding(text: string, re: RegExp): string | null {
  const m = re.exec(text);
  if (!m) return null;
  const from = text.lastIndexOf('\n', m.index - 1) + 1;
  const nl = text.indexOf('\n', m.index + m[0].length);
  return text.slice(from, nl < 0 ? text.length : nl);
}
function readLoopEchoes(command: string): boolean {
  if (guardReadWholeFileState.loopMemo.command === command) return guardReadWholeFileState.loopMemo.echoes;
  let echoes = false; let open = false; let read = false; let body = -1;
  for (const w of command.matchAll(/\b(while|read|do|done)\b/g)) {
    if (w[1] === 'while') { open = true; read = false; body = -1; }
    else if (w[1] === 'read') { if (open && body < 0) read = true; }
    else if (w[1] === 'do') { if (open && read && body < 0) body = w.index + 2; }
    else {
      const text = body >= 0 ? command.slice(body, w.index) : '';
      if (/\b(?:echo|printf)\b/.test(text) && !/\b(?:if|case|grep)\b|&&|\|\||\[\[?\s/.test(text)) echoes = true;
      open = false; read = false; body = -1;
    }
  }
  guardReadWholeFileState.loopMemo = { command, echoes };
  return echoes;
}
// U25 (inventory A): a group `{ ...; }` or subshell `( ... )` whose stdout is redirected INTO a file copies what its commands
// print, as `cat a > b` does - the segment cuts split it at its own `;`, so the `cat` inside read as a dump. The spans
// [open, close, target] of each such group on the quote-filled text; a terminal device or an fd target (`>&2`) still prints, and a
// substitution's parens (`$(`, `<(`, `>(`, `=(`, `((`) open no group.
export function redirectedGroups(filled: string): Array<[number, number, string]> {
  const spans: Array<[number, number, string]> = [];
  const stack: Array<{ close: string, at: number, text: boolean }> = [];
  for (let i = 0; i < filled.length; i++) {
    const c = filled[i];
    if (c === '\\') { i++; continue; }
    const before = ((i ? filled[i - 1] : ' ') as string);
    if (c === '(') stack.push({ close: ')', at: i, text: '$<>=('.includes(before) || filled[i + 1] === '(' });
    else if (c === '{' && /[\s;&|(]/.test(before) && /\s/.test(filled[i + 1] || '')) stack.push({ close: '}', at: i, text: false });
    else if ((c === ')' || (c === '}' && /[\s;]/.test(before))) && stack.length && (stack[stack.length - 1] as { close: string }).close === c) {
      const open = (stack.pop() as { close: string, at: number, text: boolean });
      const to = !open.text && GROUP_TO_FILE.exec(filled.slice(i + 1));
      if (to && !TERMINAL_OUT.test(to[1] ?? '')) spans.push([open.at, i, to[1] ?? '']);
    }
  }
  return spans;
}
// The command with the text inside each quoted span filled with `\x01`, index for index (newlines and the quotes kept),
// so a verb, a `;`, a `|` or a `>` inside a quoted string reads as the text it is: `grep -c 'cat -n' f` names a cat and
// runs none (2.1.6 - it was denied as a dump of f). A string a shell RUNS is left as it is - a shell's `-c` (bundled or
// not), `eval`, `watch`, `su -c`, `script -c`, `cmd /c`, `pwsh -Command` - and so is a backtick substitution inside double
// quotes; a segment piped into a shell is the caller's test. Quote pairing is only as good as its reader: an apostrophe
// in a `#` comment flips every span after it, so from a span opened after a comment on its line, and from one left
// unterminated, nothing more is filled. One pass, linear in the command.
export function quoteFilled(command: string): string {
  const chars = command.split('');
  const held: boolean[] = [];
  let sep = -1; let p = 0; let nl = -1;
  for (const [a, b] of guardReadWholeFileState.shellWrites ? guardReadWholeFileState.shellWrites.quotedSpans(command) : []) {
    for (; p < a; p++) if (chars[p] === ';' || chars[p] === '&' || chars[p] === '|' || chars[p] === '\n') sep = p;
    if (nl < a) { nl = command.indexOf('\n', a); if (nl < 0) nl = command.length; }
    const resumed = held.length > 0 && command[a - 1] === ')';
    const q = resumed ? '"' : command[a];
    const paused = command[b] === '$' && command[b + 1] === '(';
    if (!paused && command[b - 1] !== q) break;
    if (!resumed && nl < b && /(?:^|[\s;&|()])#/.test(chars.slice(command.lastIndexOf('\n', a - 1) + 1, a).join(''))) break;
    let code;
    if (resumed) code = Boolean(held.pop());
    else {
      const stage = chars.slice(Math.max(sep + 1, a - 512), a).join('');
      code = (/(?:^|[ \t])-(?:[A-Za-z]*c|command)[ \t]+$/i.test(stage) && SHELL_RUNS.test(stage))
        || (/(?:^|[ \t])\/[ck][ \t]+$/i.test(stage) && /\bcmd\b/i.test(stage))
        || /\beval[ \t]+$/.test(stage) || /\bwatch\b/.test(stage);
    }
    if (paused) held.push(code);
    if (code) continue;
    let tick = false;
    for (let i = a; i < b; i++) {
      const c = chars[i];
      if (c === '\n' || (i === a && !resumed) || (i === b - 1 && !paused && c === q)) continue;
      if (q === '"' && c === '`') { tick = !tick; continue; }
      if (!tick) chars[i] = '\x01';
    }
  }
  return chars.join('');
}
// The first match of `re` whose verb (the match's first letter) stands outside every filled span of `hseg`.
export function unquotedMatch(seg: string, hseg: string, re: RegExp): RegExpExecArray | null {
  for (const m of seg.matchAll(new RegExp(re.source, re.flags.replace('g', '') + 'g'))) {
    if (hseg[m.index + m[0].search(/[A-Za-z]/)] !== '\x01') return m;
  }
  return null;
}
// The first match of a verb that stands where a command stands: a stage's command word (past the wrappers), the first one
// of a carried string, a group or a substitution, or what `xargs`, `watch`, `wsl` and `-exec` run.
// `grep -n more a.ts` runs no pager. With no shell reader every match counts.
export function commandMatch(seg: string, hseg: string, re: RegExp): RegExpMatchArray | null {
  for (const m of seg.matchAll(new RegExp(re.source, re.flags.replace('g', '') + 'g'))) {
    if (hseg[m.index] === '\x01') continue;
    const lead = seg.slice(Math.max(hseg.lastIndexOf('|', m.index) + 1, m.index - 400), m.index).replace(/"[^"]*"|'[^']*'/g, 'q').replace(/^[\s\S]*["'`({]/, '').replace(/\S+$/, '');
    const words = [...wordsIn(lead), 'cat'];
    if (!guardReadWholeFileState.shellWrites || /\b(?:xargs|watch|wsl)\b|-exec(?:dir)?\s+$/.test(lead) || guardReadWholeFileState.commandIndex(words) === words.length - 1) return m;
  }
  return null;
}
export function wholeFiles(seg: string, command: string, hseg: string = seg): string[] {
  const unq = wordOf;
  // operands and flag values; `short` holds the one-letter flags that take a value, `long` the long ones
  const parse = (args: string[], short: string = '', long: RegExp = /^$/) => {
    const ops: string[] = [];
    const vals: Array<[string, string | null | undefined]> = [];
    for (let i = 0; i < args.length; i++) {
      const w = unq(args[i]);
      if (w === '--') { for (const arg of args.slice(i + 1)) ops.push(unq(arg)); break; }
      if (w === '-' || !w.startsWith('-') || /^-\d/.test(w)) { ops.push(w); continue; }
      if (w.startsWith('--')) { const eq = w.indexOf('='); const n = eq < 0 ? w : w.slice(0, eq); vals.push([n, eq >= 0 ? w.slice(eq + 1) : long.test(n) ? unq(args[++i]) : null]); continue; }
      for (let j = 1; j < w.length; j++) {
        if (!short.includes((w[j] as string))) { vals.push(['-' + w[j], null]); continue; }
        vals.push(['-' + w[j], j + 1 < w.length ? w.slice(j + 1) : unq(args[++i])]);
        break;
      }
    }
    const val = (...n: string[]) => { const v = vals.find(([x]) => n.includes(x)); return v ? v[1] : undefined; };
    return { ops, vals, val, has: (...n: string[]) => vals.some(([x]) => n.includes(x)) };
  };
  const emptyPat = (p: string) => p === '' || matchesEmpty(p);
  const out: string[] = [];
  const stages: string[] = [];
  let from = 0;
  for (const s of hseg.matchAll(/(?<!\|)\|(?!\|)/g)) { stages.push(seg.slice(from, s.index)); from = s.index + 1; }
  stages.push(seg.slice(from));
  for (const stage of stages) {
    const words = wordsIn(stage);
    const k = guardReadWholeFileState.commandIndex(words); // past a body's keyword, a group's opener, assignments and shell-writes.mts's one wrapper list (seam M2, delta 1); tidies `words` in place
    const verb = unq(words[k] || '').replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
    const stdin: string[] = [];
    const args: string[] = [];
    for (let i = k + 1; i < words.length; i++) {
      const w = (words[i] as string);
      if (/^\d*<$/.test(w)) { stdin.push(unq(words[++i])); continue; }
      if (/^\d*<[^<&]/.test(w)) { stdin.push(unq(w.replace(/^\d*</, ''))); continue; }
      if (/^\d*<</.test(w)) break;
      if (/^\d*>/.test(w) || /^&>/.test(w)) { if (/^(?:\d*>+&?|&>+)$/.test(w)) i++; continue; }
      args.push(w);
    }
    const files = (list: Array<string | null | undefined>) => { for (const x of list) if (x && x !== '-') out.push(x); };
    if (verb === 'cat' || verb === 'tee') { files(stdin); continue; }
    if (verb === 'done') { if (readLoopEchoes(command)) files(stdin); continue; }
    if (verb === 'git') { files(gitPrinted(args.map(unq))); continue; }
    // `sort -u list.txt -o list.txt`, macOS `base64 -i a -o b`: the output is a file
    const outFile = verb === 'sort' ? parse(args, 'ktoST', /^--output$/) : verb === 'base64' ? parse(args, 'biow', /^--(?:input|output)$/) : null;
    const outTo = outFile?.val('-o', '--output');
    if (outTo && outTo !== '-' && !TERMINAL_FILE.test(outTo)) continue;
    // the one print-verb table (shell-writes.mts PRINT_VERBS, audit 2026-10-30 a0 / HK-19: `shuf big.ts` passed); the
    // table below stays for a shell-writes.mts older than it
    const printed = verb !== 'cat' && guardReadWholeFileState.shellWrites && typeof guardReadWholeFileState.shellWrites.printedFiles === 'function' ? guardReadWholeFileState.shellWrites.printedFiles(verb, args.map(unq)) : null;
    if (printed) { if (!printed.bounded) files([...printed.files, ...stdin]); continue; }
    if (Object.hasOwn(SIMPLE_VERBS, verb)) { files([...parse(args, SIMPLE_VERBS[verb], /^--(?:tabs|width|lines|key|output|separator|suffix)$/).ops, ...stdin]); continue; }
    if (verb === 'bat' || verb === 'batcat') { const o = parse(args, 'lrHmp', /^--(?:line-range|language|highlight-line|map-syntax|paging|style|theme)$/); if (!o.has('-r', '--line-range')) files(o.ops); continue; }
    if (verb === 'cut') {
      const o = parse(args, 'dfcb', /^--(?:delimiter|fields|characters|bytes)$/);
      const cols = o.val('-c', '-b', '--characters', '--bytes'); const fields = o.val('-f', '--fields');
      const wide = (cols != null && /^1?-(\d*)$/.test(cols) && (!/\d$/.test(cols) || +(cols.split('-')[1] as string) >= 80)) || (fields != null && /^1?-$/.test(fields));
      if (wide) files([...o.ops, ...stdin]);
      continue;
    }
    if (verb === 'iconv') { const o = parse(args, 'fto', /^--(?:from-code|to-code|output)$/); const to = o.val('-o', '--output'); if (to === undefined || TERMINAL_FILE.test(to || '')) files([...o.ops, ...stdin]); continue; }
    if (verb === 'dd') { const kv = (n: string) => { const w = args.map(unq).find((a) => a.startsWith(n + '=')); return w === undefined ? null : w.slice(n.length + 1); }; const to = kv('of'); if (to == null || TERMINAL_FILE.test(to)) files(kv('if') ? [kv('if')] : stdin); continue; }
    if (verb === 'cp') { const o = parse(args, 'St', /^--(?:target-directory|suffix)$/); if (o.ops.length >= 2 && TERMINAL_FILE.test((o.ops[o.ops.length - 1] as string))) files(o.ops.slice(0, -1)); continue; }
    if (verb === 'curl') {
      const o = parse(args, 'AbcCdDeEFHKmoPQrtTuUwxXyYz', /^--(?:url|output)$/);
      if (o.has('-O', '--remote-name', '--remote-name-all') || o.vals.some(([n, w]) => (n === '-o' || n === '--output') && w !== '-' && !TERMINAL_FILE.test(w || ''))) continue;
      files([...o.ops, ...o.vals.filter(([n]) => n === '--url').map(([, w]) => w || '')].filter((u) => /^file:/i.test(u)).map((u) => u.replace(/^file:(?:\/\/(?:localhost)?)?/i, '')));
      continue;
    }
    if (/^(?:vim?|nvim|gvim|rvim|ex|view|rview)$/.test(verb)) {
      // with no terminal the full-screen editor paints the file; ex mode prints only on a print command, or on commands
      // the guard cannot see (a -S / -s script, stdin)
      const cmds = []; const opened = []; let ex = verb === 'ex'; let unseen = stdin.length > 0 || /<</.test(stage);
      for (let i = 0; i < args.length; i++) {
        const w = unq(args[i]);
        if (w.startsWith('+')) cmds.push(w.slice(1));
        else if (w === '-c' || w === '--cmd') cmds.push(unq(args[++i]));
        else if (w === '-S' || (w === '-s' && !ex)) { unseen = true; i++; } else if (/^-[uUiTwWtq]$/.test(w)) i++;
        else if (/^-[a-zA-Z]*[eE]/.test(w)) ex = true;
        else if (!w.startsWith('-')) opened.push(w);
      }
      if (!ex || unseen || cmds.some((c) => PRINTS.test(c))) files(opened);
      continue;
    }
    if (verb === 'look') { const o = parse(args, 't'); if (o.ops.length >= 2 && o.ops[0] === '') files(o.ops.slice(1)); continue; }
    if (verb === 'split' || verb === 'gsplit') {
      const o = parse(args, 'abClnpt', /^--(?:suffix-length|bytes|line-bytes|lines|number|additional-suffix|separator|filter)$/);
      if (o.has('--filter') || /\//.test(o.val('-n', '--number') || '') || /^\/dev\//.test(o.ops[1] || '')) files([o.ops[0]]);
      continue;
    }
    if (verb === 'diff' || verb === 'comm') { const o = parse(args, verb === 'diff' ? 'UCLIxXF' : ''); if (o.ops.length === 2 && o.ops.includes('/dev/null')) files(o.ops); continue; }
    if (verb === 'sqlite3') { for (const m of stage.matchAll(/\breadfile\s*\(\s*(?:'([^']*)'|"([^"]*)")/gi)) files([m[1] !== undefined ? m[1] : m[2]]); continue; }
    if (/^(?:e|f)?grep$|^rg$/.test(verb)) {
      const o = parse(args, verb === 'rg' ? 'efmABCtTgMj' : 'efmABCdD', /^--(?:regexp|file|max-count|after-context|before-context|context|glob|type|type-not)$/);
      if (o.has('-c', '-l', '-L', '-q', '-o', '-m', '-f', '--count', '--files-with-matches', '--files-without-match', '--quiet', '--only-matching', '--max-count', '--file')) continue;
      const given = o.vals.filter(([n]) => n === '-e' || n === '--regexp').map(([, w]) => w || '');
      const pats = given.length ? given : o.ops.slice(0, 1);
      // An INVERTED grep prints the file minus its matches - `grep -v '^import' page.ts` printed whole in-project sources
      // after 39 Read denials (audit 2026-10-10, session 5e550039, 4.68M re-sent): judged by line count like `cat`.
      if (o.has('-v', '--invert-match')) { files([...(given.length ? o.ops : o.ops.slice(1)), ...stdin]); continue; }
      // basic regex (plain grep, no -E / -P): `|` is a literal and `\|` the alternation
      const bre = verb === 'grep' && !o.has('-E', '-P', '--extended-regexp', '--perl-regexp');
      if (pats.length && pats.map((p) => (bre ? p.replace(/\\\||\|/g, (m) => (m === '|' ? 'x' : '|')) : p)).every(emptyPat)) files([...(given.length ? o.ops : o.ops.slice(1)), ...stdin]);
      continue;
    }
    if (verb === 'sed' || verb === 'gsed') {
      const o = parse(args, 'efl', /^--(?:expression|file|line-length)$/);
      if (o.has('-i', '--in-place', '-f', '--file')) continue;
      const given = o.vals.filter(([n]) => n === '-e' || n === '--expression').map(([, w]) => w || '');
      const script = (given.length ? given : o.ops.slice(0, 1)).join(';').replace(/\s+/g, '');
      const quiet = o.has('-n', '--quiet', '--silent');
      const operands = given.length ? o.ops : o.ops.slice(1);
      if ((!quiet && /^;*$/.test(script) && (given.length || o.ops.length > 1)) || script === 'p' || (quiet && /^(?:1,\$)?p$/.test(script))) files([...operands, ...stdin]);
      continue;
    }
    if (/^[gmn]?awk$/.test(verb)) {
      const o = parse(args, 'fvF', /^--(?:file|assign|field-separator)$/);
      if (o.has('-f', '--file')) continue;
      const script = (o.ops[0] || '').replace(/\s+/g, '');
      if (/^(?:1|\/\/|NR(?:>0|>=1|!=0)?|\{print\}|\{print\$0\}|\{print[^{}]*\$0[^{}]*\}|(?:1|NR)\{print(?:\$0)?\})$/.test(script)) files([...o.ops.slice(1), ...stdin]);
      continue;
    }
    if (verb === 'perl' || verb === 'ruby') {
      // a -n / -p loop over the file operands: an identity script prints every line
      let loop = ''; let script = null; const rest = [];
      for (let i = 0; i < args.length; i++) {
        const w = unq(args[i]);
        if (script === null && /^-[a-zA-Z0-9]+$/.test(w)) {
          const b = w.slice(1).replace(/^[0-9]+/, '').replace(/[lw]/g, '');
          if (/[np]/.test(b)) loop = /p/.test(b) ? 'p' : 'n';
          if (/[eE]$/.test(b)) script = unq(args[++i]);
          continue;
        }
        rest.push(w);
      }
      const sc = (script || '').trim();
      const identity = loop === 'p' ? /^(?:1?;?)$/.test(sc) : loop === 'n' && /^(?:print|say|puts|p)(?:\s*\(?\s*\$_\s*\)?)?\s*;?$/.test(sc);
      if (loop && script !== null && identity) files([...rest, ...stdin]);
      continue;
    }
  }
  return out;
}
