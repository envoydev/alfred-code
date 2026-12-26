import fs from 'node:fs';
import path from 'path';
import type { Context, Doc, DocDef, ForgeLib, ShellCmd, ShellReader, ShellWord } from './preferences-session-types.mts';
import { forgeLib, shellReader } from './preferences-session-base.mts';
import { ALL_DOCS, PARTIAL_FLAG, PARTIAL_WORD, SHELL_GREP, SHELL_READ, WHOLE_READER } from './preferences-session-consts.mts';
import { docOfPath } from './preferences-session-marks.mts';
import { inPrefs, parseDoc, readDoc } from './preferences-session-docs.mts';
import { globRe } from './preferences-session-paths.mts';

// The 1-based line ranges a `sed -n` / `head` / `tail` word prints of each file it names, as [file, [[from, to], ...]]
// pairs; null for any spelling it does not know (a script past `N[,M|,$|,+K]p`, an in-place or script-file sed, a byte
// count, a follow, a negative count) - an unknown spelling marks nothing. `lines(file)` is the file's line count, which
// a tail range needs.
function printedRanges(w: { argv: string[], name: string }, lines: (file: string) => number | null): [string, [number, number][]][] | null {
  const argv = w.argv.map(String);
  const name = w.name.toLowerCase();
  const files: string[] = [];
  if (name === 'sed') {
    let quiet = false;
    let script: string | null = null;
    for (let i = 0; i < argv.length; i++) {
      const a = (argv[i] as string);
      if (a === '--') { files.push(...argv.slice(i + 1)); break; }
      if (a === '--quiet' || a === '--silent') quiet = true;
      else if (a === '--regexp-extended' || a === '--posix' || a === '--unbuffered') continue;
      else if (a === '--expression' || /^--expression=/.test(a)) script = `${script === null ? '' : `${script}\n`}${a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[++i] || ''}`;
      else if (/^-[nErsue]+$/.test(a)) {
        if (a.includes('n')) quiet = true;
        if (a.includes('e')) { if (!a.endsWith('e')) return null; script = `${script === null ? '' : `${script}\n`}${argv[++i] || ''}`; }
      } else if (a.startsWith('-') && a !== '-') return null;
      else if (script === null) script = a;
      else files.push(a);
    }
    if (!quiet || script === null || files.length !== 1) return null;
    const ranges: [number, number][] = [];
    for (const part of script.split(/[;\n]/).map((s) => s.trim()).filter(Boolean)) {
      const m = /^(\d+)(?:\s*,\s*(?:(\d+)|(\$)|\+(\d+)))?\s*p$/.exec(part);
      if (!m) return null;
      const from = Number(m[1]);
      ranges.push([from, m[3] ? Infinity : m[4] !== undefined ? from + Number(m[4]) : m[2] !== undefined ? Math.max(from, Number(m[2])) : from]);
    }
    return [[(files[0] as string), ranges]];
  }
  let n = 10;
  let fromStart = false;
  for (let i = 0; i < argv.length; i++) {
    const a = (argv[i] as string);
    if (a === '--') { files.push(...argv.slice(i + 1)); break; }
    const v = a === '-n' ? argv[++i] : (/^(?:-n|--lines=)(.+)$/.exec(a) || /^-(\d+)$/.exec(a) || [])[1];
    if (v !== undefined) {
      const m = /^(\+)?(\d+)$/.exec(String(v));
      if (!m || (m[1] && name === 'head')) return null;
      n = Number(m[2]);
      fromStart = Boolean(m[1]);
    } else if (/^-[qv]+$/.test(a) || a === '--quiet' || a === '--silent' || a === '--verbose') continue;
    else if (a.startsWith('-') && a !== '-') return null;   // -c, --bytes, -f, -F, --follow, -r and the rest
    else if (name === 'tail' && !files.length && /^\+\d+$/.test(a)) { n = Number(a.slice(1)); fromStart = true; }
    else files.push(a);
  }
  return files.map((f: string): [string, [number, number][]] => {
    if (name === 'head') return [f, [[1, n]]];
    const total = lines(f);
    if (total === null) return [f, []];
    return [f, [fromStart ? [Math.max(n, 1), total] : [Math.max(total - n + 1, 1), total]]];
  });
}
// The folder the shell stands in at a word of the command: the cwd moved by every `cd` before the word, or null after one
// the reader cannot follow. The text is scanned at the first question.
function standsAt(command: unknown, cwd: string): (w: ShellWord) => string | null {
  const reader = (shellReader as ShellReader);
  let anchor: ((at: number) => string | null) | null = null;
  return (w) => {
    if (anchor === null) {
      try {
        const scan = reader.scanShell(String(command), { cwd, files: false });
        anchor = (at) => reader.anchorAt(scan.cds, at, cwd, shellNorm);
      } catch { anchor = () => null; }
    }
    return anchor(w.at);
  };
}
// The later stages of a pipeline that still print the whole of what they are fed.
const PASSES_ALL = /^(?:tee|out-string|out-host)$/i;
// What a shell command marks: a whole-file reader naming a doc by its path and printed where the model reads it, a
// `docs.js show <doc>#<id>` of one section, or a `sed -n` / `head` / `tail` range printing whole sections - each
// section from its heading to its last line of text, and the doc when the ranges reach all of it, as a Read's do
// (usage audit 2026-11-03 U18: `sed -n 32,112p` and `238,294p` of two sections marked nothing, and a 21.4k plan
// Write was held to hand them over again). A range piped on into another stage or sent to a file prints nothing the
// model reads, and neither does a doc the command writes. A name in an echo, a toc `show` and a peek mark nothing.
export function shellMarks(ctx: Context, command: string, targets: string[], cwd: string): string[] {
  const reader = (shellReader as ShellReader);
  let words: ShellWord[] = [];
  try { words = (reader.commandWords(command) as ShellWord[]); } catch { return []; }
  const where = standsAt(command, cwd);
  // The docs a whole-file reader's argument names: by its path, or by the file name alone where a `$`, a glob folder or a
  // `cd` the reader cannot follow hides the folder.
  const docsAt = (w: ShellWord, arg: string): DocDef[] => {
    const p = shellNorm(arg);
    const name = path.basename(p);
    const glob = /[*?[]/.test(name) ? globRe(name) : null;
    const named = ALL_DOCS.filter((d) => (glob ? glob.test(d.file) : d.file === name));
    if (!named.length) return [];
    const base = path.isAbsolute(p) ? cwd : where(w);
    if (base === null || /[$*?[]/.test(path.dirname(p))) return glob ? [] : named;
    const dir = path.resolve(base, path.dirname(p));
    return named.filter((d) => { const file = path.join(dir, d.file); return fs.existsSync(file) && docOfPath(ctx, file)?.key === d.key; });
  };
  const written = (d: DocDef) => targets.some((x) => path.basename(String(x)) === d.file);
  // a cutter fed by a pipe or by a substitution of its own: what the command prints is a part
  const partial = words.some((w) => PARTIAL_WORD.test(w.name) && ((w.cmd && w.cmd.stage > 0) || w.argv.some((a) => /[$<]\(|`/.test(a))));
  const out: string[] = [];
  const spans: Map<string, { d: DocDef, ranges: [number, number][] }> = new Map();   // doc key -> { d, ranges }
  const textOf = (w: ShellWord) => { const first = w.cmd && w.cmd.words && w.cmd.words[0]; return first ? first.src : ''; };
  const redirsOf = (w: ShellWord) => (w.cmd && Array.isArray(w.cmd.redirs) ? w.cmd.redirs : []);
  // stdout sent to a file (`2>/dev/null`, `>&2` and `2>&1` keep it on the terminal)
  const toFile = (w: ShellWord) => redirsOf(w).some((r) => {
    if (!(/^(?:>|>>|>\||&>|&>>)$/.test(r.op) || (r.op === '>&' && r.target && !/^(?:\d+|-)$/.test(r.target.raw)))) return false;
    const fd = /(?:^|[\s;&|(])(\d+)$/.exec(textOf(w).slice(0, r.at));
    return !(fd && fd[1] !== '1') && !(r.target && r.target.raw === '/dev/stderr');
  });
  const piped = (w: ShellWord) => {
    const end = Math.max(...((w.cmd && w.cmd.words) || []).map((t) => t.e), ...redirsOf(w).map((r) => (r.target ? r.target.e : r.at + 1)), 0);
    return /^[ \t]*\|(?!\|)/.test(textOf(w).slice(end));
  };
  // printed where the model reads it: no pipe on to another stage, no redirect to a file
  const toTerminal = (w: ShellWord) => !piped(w) && !toFile(w);
  // the same for a whole-file reader, which a later stage of its own pipeline may print whole again (`| less`, `| tee x`)
  const printsAll = (w: ShellWord) => {
    if (toFile(w)) return false;
    if (!piped(w)) return true;
    const at = w.cmd;
    const later = words.filter((x) => at && x.cmd && x.cmd.stage > at.stage && x.cmd.index - x.cmd.stage === at.index - at.stage);
    return later.length > 0 && later.every((x) => (WHOLE_READER.test(x.name) || PASSES_ALL.test(x.name)) && !toFile(x));
  };
  for (const w of words) {
    if (!/^(?:sed|head|tail)$/i.test(w.name) || w.via === 'xargs' || w.via === 'find' || !toTerminal(w)) continue;
    const base = where(w);
    const docAt = (f: string) => {
      const p = shellNorm(f);
      if (!p || p === '-' || p.includes('$') || (!path.isAbsolute(p) && base === null)) return null;
      return docOfPath(ctx, path.resolve(base || cwd, p));
    };
    const read: Map<string, Doc | null> = new Map();
    const docText = (d: DocDef) => { if (!read.has(d.key)) read.set(d.key, readDoc(ctx, d)); return read.get(d.key); };
    const printed = printedRanges(w, (f) => { const d = docAt(f); const doc = d && docText(d); return doc ? parseDoc(doc.text).lineCount : null; });
    for (const [f, ranges] of printed || []) {
      const d = docAt(f);
      if (!d || written(d) || !ranges.length) continue;
      const s = spans.get(d.key) || { d, ranges: [] };
      s.ranges.push(...ranges);
      spans.set(d.key, s);
    }
  }
  for (const { d, ranges } of spans.values()) {
    const doc = readDoc(ctx, d);
    if (!doc) continue;
    const parsed = parseDoc(doc.text);
    const merged: [number, number][] = [];
    for (const [a, b] of ranges.slice().sort((x, y) => x[0] - y[0])) {
      const last = merged[merged.length - 1];
      if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b); else merged.push([a, b]);
    }
    const covers = (from: number, to: number) => merged.some(([a, b]) => a <= from && b >= to);
    if (covers(1, parsed.lastLine)) out.push(d.key);
    for (const s of parsed.sections) if (covers(s.from, s.to)) out.push(`${d.key}#${s.mark}`);
  }
  for (const w of words) {
    if (WHOLE_READER.test(w.name) && !partial && !w.argv.some((a) => PARTIAL_FLAG.test(a))) {
      const docs = w.argv.flatMap((a) => docsAt(w, a)).filter((d) => !written(d));
      if (docs.length && printsAll(w)) out.push(...docs.map((d) => d.key));
      continue;
    }
    let showArgs: string[] = [];
    if (/(?:^|[\\/])docs\.js$/.test(w.name) && w.argv[0] === 'show') showArgs = w.argv.slice(1);
    else if (/^node(?:\.exe)?$/i.test(w.name) && /(?:^|[\\/])docs\.js$/.test(w.argv[0] || '') && w.argv[1] === 'show') showArgs = w.argv.slice(2);
    for (const a of showArgs) {
      const m = /^(?:[\w./-]*\/)?([\w-]+?)(?:\.md)?#([\w-]+)$/.exec(a);
      const d = m ? ALL_DOCS.find((x) => x.file === `${m[1]}.md`) : null;
      if (d) out.push(`${d.key}#${(m as RegExpExecArray)[2]}`);
    }
  }
  return [...new Set(out)];
}
// A branch made by name (`git branch x`) is a write; the listing forms read.
const BRANCH_LIST = /^(?:-a|--all|-r|--remotes|-l|--list|-v|-vv|--verbose|--show-current|--contains(?:=.*)?|--no-contains(?:=.*)?|--merged(?:=.*)?|--no-merged(?:=.*)?|--points-at(?:=.*)?|--format(?:=.*)?|--sort(?:=.*)?|--column(?:=.*)?|--color(?:=.*)?|--no-color)$/;
export function gitWrites(command: string, cwd: string, at?: { dir?: string | null | undefined }): boolean {
  const reader = (shellReader as ShellReader);
  const forge = (forgeLib as ForgeLib);
  let read;
  try { read = reader.gitText(command, cwd); } catch { return false; }
  if (read.unreadAt >= 0) return true;   // text naming git the reader could not read: judged as a write, conservatively
  for (const c of read.calls || []) {
    if (at) at.dir = read.callDir(c);   // stage 6: on a return below, the writing call's folder
    if (c.opaque) return true;
    if (!c.sub) continue;
    // U19a: an apply that touches only the working tree is an edit, not a git write; --index, --cached and --3way (which
    // implies --index) write the index.
    if (c.sub === 'apply' && !c.argv.some((a) => /^(?:--index|--cached|--3way|-3)$/.test(a))) continue;
    if (reader.gitMutates(c.sub, c.argv)) return true;
    if (c.sub === 'branch' && c.argv.some((a) => !a.startsWith('-')) && !c.argv.some((a) => BRANCH_LIST.test(a))) return true;
    if (c.sub === 'worktree' && c.argv[0] === 'add' && c.argv.some((a) => /^-[bB]/.test(a))) return true;
  }
  // A forge write by concept, on any CLI or API call (forge.mts): opening or merging a change request, a branch write, a
  // release - `gh pr merge` and `glab mr create` alike. An unknown forge call is held too: it may be one of them.
  try {
    for (const r of forge.classifyCommand(read.command, cwd, { parsed: read.parsed }))
      if (forge.PREF_HOLD.has(r.concept)) return true;
  } catch { /* no classifier: the git calls above decide */ }
  return false;
}
// The same hold on an MCP server outside the stack: the tool read by its words (`create_merge_request`, `push_files`,
// `repo_pull_request_write {autoComplete: true}`).
export function mcpGitWrite(input: unknown): boolean {
  try { const forge = (forgeLib as ForgeLib); const r = forge.classify(input); return !!r && forge.PREF_HOLD.has(r.concept); } catch { return false; }
}
// A shell write's targets, each resolved where the shell stands when it writes: the cwd moved by every `cd` before it,
// through the cross-project guard's own anchor (usage audit 2026-11-03 U17: `cd <scratchpad> && mkdir fvcheck && ...`
// read as the project's own files, and a 7.9k code-preferences hold landed on scratch work in three sessions). A relative
// target after a `cd` the reader cannot follow is not judged - never guessed at the payload's cwd.
// A shell word as a path: quotes off, a leading `~` expanded, a Git Bash mount spelling made native - the cross-project
// guard's anchor normaliser. One function, so shell-writes.mts's anchor cache (keyed on it) compiles once per command.
function shellNorm(t: unknown): string {
  const reader = (shellReader as ShellReader);
  const s = reader.unquote(String(t));
  const home = /^~(?:[\\/]|$)/.test(s) ? reader.homeDir() : '';
  return reader.nativePath(s === '~' ? home : home ? path.join(home, s.slice(2)) : s);
}
export function shellTargets(command: unknown, cwd: string): string[] {
  const reader = (shellReader as ShellReader);
  try {
    const scan = reader.scanShell(String(command), { cwd, files: false });
    const out = [];
    for (const t of scan.targets) {
      if (t.unknown) continue;
      const raw = shellNorm(scan.expandVars(String(t.raw || ''), t.index));
      if (!raw || raw.includes('$') || raw.startsWith('/dev/')) continue;
      if (path.isAbsolute(raw)) { out.push(path.resolve(raw)); continue; }
      const base = reader.anchorAt(scan.cds, t.index, cwd, shellNorm);
      if (base !== null) out.push(path.resolve(base, raw));
    }
    return out;
  } catch { return []; }
}
// What a shell command reads as a Read would: null when no word prints a file outside the preferences folder; else
// whether a grep word did it, which earns the steer line. A path argument counts when it names something on disk - as
// written, through a variable the command itself sets, or as a glob one entry matches; a pattern, a sed or awk program
// and a flag are no file. Read too: a search given no path, which searches the folder it runs in as the Grep tool does
// (`rg` reading no pipe or `<` input, a recursive `grep`), a reader that `find -exec` or `xargs` runs, and a
// `Select-String` fed by a file listing. A path the command computes (`$(...)`) or a script (`node -e`) stays unseen.
const PROGRAM_WORD = /^(?:grep|egrep|fgrep|rg|sed|awk|select-string|sls)$/i;
const PROGRAM_FLAG = /^(?:-[ef]|--regexp(?:=.*)?|--file(?:=.*)?|--expression(?:=.*)?|-pattern)$/i;
const LISTER = /^(?:get-childitem|gci|dir|ls|get-item|gi)$/i;
export function shellReads(ctx: Context, command: unknown, cwd: string): { grep: boolean } | null {
  const reader = (shellReader as ShellReader);
  let words: ShellWord[] = [];
  try { words = (reader.commandWords(command) as ShellWord[]); } catch { return null; }
  let expand: (text: string) => string = (t) => t;
  try { const scan = reader.scanShell(String(command), {}); expand = (t) => scan.expandVars(t); } catch { /* no expansion: a $ argument stays unseen */ }
  const outsidePrefs = (p: string) => !inPrefs(ctx, p);
  const where = standsAt(command, cwd);
  const onDisk = (raw: unknown, base: string) => {
    let a = String(raw).replace(/^['"]|['"]$/g, '');
    if (a.includes('$')) { try { a = String(expand(a)); } catch { return null; } }
    if (!a || a.startsWith('-') || a.includes('$')) return null;
    const p = path.resolve(base, a);
    if (fs.existsSync(p)) return p;
    const segs = a.split(/[\\/]/);
    const at = segs.findIndex((x) => /[*?[]/.test(x));
    if (at < 0) return null;
    const dir = path.resolve(base, segs.slice(0, at).join('/') || '.');
    try { const re = globRe((segs[at] as string)); return fs.readdirSync(dir).some((n) => re.test(n)) ? dir : null; } catch { return null; }
  };
  let reads = false;
  let grep = false;
  const hit = (w: ShellWord) => { reads = true; if (SHELL_GREP.test(w.name)) grep = true; };
  for (const w of words) {
    if (!SHELL_READ.test(w.name)) continue;
    const base = where(w) ?? cwd;
    if (w.via === 'xargs') { if (outsidePrefs(base)) hit(w); continue; }
    if (w.via === 'find') {
      const f = words.find((x) => x.name === 'find' && x.cmd === w.cmd);
      const roots = [];
      for (const a of (f ? f.argv : [])) { if (/^[-(!]/.test(a)) break; roots.push(a); }
      const at = roots.length ? (roots.map((r) => onDisk(r, base)).filter(Boolean) as string[]) : [base];
      if (at.some(outsidePrefs)) hit(w);
      continue;
    }
    let named = false;
    let program = PROGRAM_WORD.test(w.name) && !w.argv.some((a) => PROGRAM_FLAG.test(a));
    for (const raw of w.argv) {
      if (String(raw).startsWith('-')) continue;
      if (program) { program = false; continue; }
      const p = onDisk(raw, base);
      if (!p) continue;
      named = true;
      if (outsidePrefs(p)) hit(w);
    }
    if (named || !outsidePrefs(base)) continue;
    const piped = (w.cmd && w.cmd.stage > 0) || (w.cmd && (w.cmd.redirs || []).some((r) => /^<(?:<<)?$/.test(r.op)));
    const recursive = w.argv.some((a) => /^-[A-Za-z]*[rR]/.test(a) || /^--(?:dereference-)?recursive$/.test(a));
    const listed = !!w.cmd && w.cmd.stage > 0 && words.some((x) => x.cmd && x.cmd.index < (w.cmd as ShellCmd).index && x.cmd.index >= (w.cmd as ShellCmd).index - (w.cmd as ShellCmd).stage && LISTER.test(x.name));
    if ((/^rg$/i.test(w.name) && !piped) || (/^[ef]?grep$/i.test(w.name) && recursive) || (/^(?:select-string|sls)$/i.test(w.name) && listed)) hit(w);
  }
  return reads ? { grep } : null;
}
