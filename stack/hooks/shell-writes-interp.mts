// shell-writes-interp.mts - interpreter scripts a command hands a runtime, and the whole-file print verbs table.
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. What the module is for: see its head.
import type { Cmd, Elem, Heredoc, Parsed, PrintSpec, RuntimeScript, WriteTarget } from './shell-writes-constants.mts';
import { blankComments, blankHeredocs, bodyOf, dequote, heredocsOf, joinContinuations, subsIn } from './shell-writes-quote.mts';
import { parseShell, type Tok } from './shell-writes-walk.mts';
import type { Cand } from './shell-writes-words.mts';

// ---- interpreter scripts -----------------------------------------------------------------------------------------
// An INTERPRETER with an inline script is a write route the rules in shell-writes-rules.mts CANNOT see, and the reason is structural: a
// script body is always inside quotes (`node -e "…"`) or inside a heredoc, whose body is blanked as data. So it is read
// HERE, on the raw text. Measured as a blocked/allowed PAIR on one operation five seconds apart in the same session -
// the shell `rm -f "$B"/*/x` denied, the identical unlink through `python3 - <<'PY' … f.unlink()` allowed. Only a
// body actually FED to an interpreter is read: a heredoc going to
// `cat > plan.md` stays inert prose. And only a LITERAL path is taken - an interpolated or computed one is left alone.
// The words after a command's name as the shell hands them over, each substitution kept whole - what echo and printf
// print (`wordsFrom` ended a double-quoted word at a quote inside its substitution, the eighth fuzz pass)
export function wordsAfter(src: string, cmd: Cmd, c: Cand): string[] {
  return cmd.words.slice(c.at + 1).map((t) => {
    const w = src.slice(t.s, t.e);
    return dequote(w, process.platform, t.lex && /[$`]/.test(w) ? subsIn(t.lex, t.s, t.e) : null);
  });
}
// The runtime must be a COMMAND word (past sudo, env, a path spelling, or behind `uv run` / `poetry run`), never a
// runtime word anywhere before the `<<` on its line: `cat > run-node.txt <<'EOF'` read the file's text as node code
// (2.1.6 misc report, concern 1). A heredoc counts when a stage of the pipeline its `<<` opens is a runtime (`cat
// <<'PY' | python3` too). An inline script is the WHOLE argument after its flag (`-e`, `-c`, `-p`, `--eval`,
// `--print`, `-Command`, a perl or ruby cluster ending in one), read quote-aware.
const INTERP = /^(?:python[\d.]*|node|nodejs|ruby|perl|php|deno|bun|osascript|pwsh|powershell)$/;
const SCRIPT_FLAG = /^(?:-[A-Za-z]*[eEcr]|-p|--eval|--print|-Command|-command)$/;
// The shell words after `from` up to the command's end, each unquoted: a double-quoted word drops its escapes (`\"` is
// `"`), a single-quoted or `$'...'` one is taken as written. `expands`, when given, gets one flag per word: a `$` the
// shell expands (unquoted or double-quoted) is in it.
function wordsFrom(text: string, from: number, expands?: boolean[]): string[] {
  const words: string[] = [];
  let cur: string | null = null;
  let exp = false;
  const flush = () => { words.push(cur as string); if (expands) expands.push(exp); cur = null; exp = false; };
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '$' && text[i + 1] !== "'") exp = true;
    if (c === "'" || (c === '$' && text[i + 1] === "'")) {
      if (c === '$') i++;
      const end = text.indexOf("'", i + 1);
      const stop = end < 0 ? text.length : end;
      cur = (cur || '') + text.slice(i + 1, stop);
      i = stop;
      continue;
    }
    if (c === '"') {
      cur = cur || '';
      // inside double quotes bash undoes a backslash only before `$`, a backtick, `"`, `\` or a newline: a quoted
      // `'C:\x\f.txt'` reaches pwsh as written (the 2026-10-30 gate's Windows leg)
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === '$') exp = true;
        cur += text[i] === '\\' && i + 1 < text.length && '$`"\\\n'.includes(text[i + 1] as string) ? text[++i] : text[i];
      }
      continue;
    }
    if (c === '\\' && i + 1 < text.length) { cur = (cur || '') + text[++i]; continue; }
    if (c === ';' || c === '&' || c === '|' || c === '\n' || c === ')' || c === '<' || c === '>') break;
    if (c === ' ' || c === '\t' || c === '\r') { if (cur !== null) flush(); continue; }
    cur = (cur || '') + c;
  }
  if (cur !== null) flush();
  return words;
}
const LIT = String.raw`(["'])([^"'\n]+)\1`;
const DESTRUCTIVE = 'write_text|write_bytes|unlink|mkdir|rmdir|rename|replace|touch|chmod';
// a write verb whose FIRST argument is the path
const WRITE_CALL = new RegExp(String.raw`\b(?:writeFileSync|appendFileSync|createWriteStream|writeFile|appendFile|unlinkSync|unlink|rmSync|rmdirSync|rmdir|mkdirSync|mkdir|makedirs|removedirs|renameSync|rename|copyFileSync|copyfile|copy2|truncateSync|truncate|chmodSync|chmod|remove|rmtree|move|touch)\s*\(\s*${LIT}`, 'g');
// `open(path, 'w')` - a bare `open(path)` is a READ; the mode is read as one quoted word, then tested
const OPEN_CALL = new RegExp(String.raw`\b(?:open|fopen)\s*\(\s*(?:[fFrRbBuU]{1,2}(?=["']))?${LIT}\s*,\s*(["'])([^"'\n]*)\3`, 'g');
// pathlib, chained: `Path('…').write_text(…)`
const PATH_CALL = new RegExp(String.raw`\bPath\s*\(\s*${LIT}\s*\)\s*\.\s*(?:${DESTRUCTIVE})\b`, 'g');
// `f = Path('…')` … `f.unlink()` - the literal and the destructive call are statements apart, so the binding is
// followed by NAME; every receiver of a destructive call is collected once, then each binding is looked up in it.
const PATH_BIND = /(\w+)\s*=\s*(?:pathlib\.)?Path\s*\(\s*(["'])([^"'\n]+)\2/g;
const DESTROYED = new RegExp(String.raw`(\w+)\s*\.\s*(?:${DESTRUCTIVE})\b`, 'g');
// A string bound to a name (`p = '...'`, `const f = "..."`), and the write calls that take a NAME as their path.
const STR_BIND = /(?:^|[\s;{(,])(?:(?:const|let|var)\s+)?([A-Za-z_$][\w$]*)\s*=\s*(["'])([^"'\n]+)\2\s*(?=[;,)\n]|$)/gm;
const OPEN_NAME = /\b(?:open|fopen)\s*\(\s*([A-Za-z_$][\w$]*)\s*,\s*(?:mode\s*=\s*)?(["'])([^"'\n]*)\2/g;
const WRITE_NAME = /\b(?:writeFileSync|appendFileSync|createWriteStream|writeFile|appendFile)\s*\(\s*([A-Za-z_$][\w$]*)\s*[,)]/g;
const PATH_NAME_CALL = new RegExp(String.raw`\bPath\s*\(\s*([A-Za-z_$][\w$]*)\s*\)\s*\.\s*(?:write_text|write_bytes)\b`, 'g');
// A write whose path is the script's own argument (`process.argv[1]`, `sys.argv[1]`) takes the shell word handed to it,
// and one whose path is any other expression (`path.join(...)`, a template) is computed (audit 2026-10-20, found beside
// C25: `node -e 'require("fs").writeFileSync(process.argv[1], ...)' <path>` registered no write at all).
const WRITE_ARGV = /\b(?:writeFileSync|appendFileSync|createWriteStream|writeFile|appendFile)\s*\(\s*(?:process|sys)\.argv\[(\d+)\]/g;
const OPEN_ARGV = /\b(?:open|fopen)\s*\(\s*sys\.argv\[(\d+)\]\s*,\s*(?:mode\s*=\s*)?(["'])([^"'\n]*)\2/g;
const WRITE_EXPR = /\b(?:writeFileSync|appendFileSync|createWriteStream|writeFile|appendFile)\s*\(\s*(?!["']|[A-Za-z_$][\w$]*\s*[,)]|(?:process|sys)\.argv\[\d+\])(?=\S)/g;
// .NET's file API, called from PowerShell (the tool's own command, or a `pwsh -Command` / heredoc script): the path it
// writes, and a Copy / Move / Replace's destination - a Move's or Replace's source is removed too (audit 2026-10-30 HK-14:
// `[IO.File]::WriteAllText('<sibling>/f', ...)` passed). Literal paths only, like every runtime write here.
export const PS_FILE_CALL = /\[(?:System\.)?IO\.(?:File|Directory)\]::(WriteAllText|WriteAllLines|WriteAllBytes|AppendAllText|AppendAllLines|AppendText|CreateText|CreateDirectory|Create|Delete|OpenWrite|Copy|Move|Replace)\s*\(\s*(["'])([^"'\n]+)\2(?:\s*,\s*(["'])([^"'\n]+)\4)?/gi;
export function psFilePaths(m: RegExpMatchArray): string[] {
  const method = (m[1] as string).toLowerCase();
  if (method === 'copy') return m[5] ? [m[5]] : [];
  if (method === 'move' || method === 'replace') return [(m[3] as string), ...(m[5] ? [m[5]] : [])];
  return [(m[3] as string)];
}
// The target a script's computed write reports: a variable spelling, so a guard that cannot judge `$NAME` skips it.
export const UNKNOWN_WRITE = '$UNKNOWN_INTERPRETER_WRITE';
// Where a script's string literals sit, so a write verb only counts in CODE (audit 2026-10-20 C31, 5e550129: a python
// heredoc's `s.replace("...", "fs.mkdirSync('/work/out/dumps', ...)")` - text the script writes into a file - was read as
// a node write outside the project). Quote-aware over ', ", ` and the triple forms; a one-quote string ends at its line's
// end, so a comment's apostrophe (`# don't`) costs at most the rest of its own line. A verb inside a string is text.
export function codeStrings(body: string): (at: number) => boolean {
  const mark = new Uint8Array(body.length);
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== "'" && c !== '"' && c !== '`') continue;
    const triple = c !== '`' && body[i + 1] === c && body[i + 2] === c;
    const close = triple ? c + c + c : c;
    let j = i + close.length;
    for (; j < body.length; j++) {
      if (body[j] === '\\') { j++; continue; }
      if (!triple && c !== '`' && body[j] === '\n') break;
      if (body.startsWith(close, j)) break;
    }
    const stop = Math.min(body.length, j + (body.startsWith(close, j) ? close.length : 0));
    mark.fill(1, i, stop);
    i = stop - 1;
  }
  return (at) => mark[at] === 1;
}
// The scripts a command hands a runtime (the ONE reader of them - the write targets below, the rm guard's runtime delete
// and the commit guard's runtime commit, audit 2026-10-30 HK-11 / HK-17): a heredoc fed to a pipeline holding a runtime,
// and the script argument after a runtime's `-e` / `-c` / `-Command`. Each: { body, index, runtime, shellExpands, argv }.
export function runtimeScriptsOf(raw: string, P: Parsed, heredocs: Heredoc[]): RuntimeScript[] {
  const scripts: RuntimeScript[] = [];
  const runtimes: { cmd: Cmd; c: Cand; at: number }[] = [];
  for (const cmd of P.cmds) for (const c of cmd.cands) if (INTERP.test(c.name)) runtimes.push({ cmd, c, at: (cmd.words[c.at] as Tok).s });
  if (!runtimes.length) return scripts;
  const runElems = new Map(runtimes.map((r): [Elem | null, string] => [r.cmd.elem, r.c.name]));
  // a heredoc fed to a pipeline one of whose stages is a runtime: the heredoc's own command is in that element
  const heredocCmd = heredocOwners(P, heredocs);
  for (const h of heredocs) {
    const owner = heredocCmd.get(h.index);
    // an unquoted tag's body is expanded by the shell; `<<'EOF'` / `<<\EOF` hands it over verbatim
    if (owner && runElems.has(owner.elem)) scripts.push({ body: bodyOf(raw, h), index: h.index, runtime: runElems.get(owner.elem) as string, shellExpands: !/['"\\]/.test(raw.slice(h.index, h.openEnd)) });
  }
  // `node -e "…"` / `python3 -c '…'` - the whole script argument after its flag
  for (const r of runtimes) {
    const expands: boolean[] = [];
    const words = wordsFrom(raw, (r.cmd.words[r.c.at] as Tok).e, expands);
    for (let i = 0; i < words.length - 1; i++) {
      // the words after the script are its argv: node's process.argv[1] and python's sys.argv[1] are the first of them
      if (SCRIPT_FLAG.test(words[i] as string) && !(words[i + 1] as string).startsWith('-')) scripts.push({ body: words[i + 1] as string, index: r.at, runtime: r.c.name, shellExpands: expands[i + 1], argv: words.slice(i + 2) });
    }
  }
  return scripts;
}
// runtimeScripts(raw): the same, read from a command's text (heredocs, comments and continuations as scanShell reads them).
export function runtimeScripts(raw: unknown) {
  const text = String(raw || '');
  const heredocs = heredocsOf(text);
  const P = parseShell(joinContinuations(blankComments(blankHeredocs(text, heredocs))));
  return P.tooDeep ? [] : runtimeScriptsOf(text, P, heredocs).map((s) => ({ ...s, P }));
}
export function interpreterTargets(raw: string, P: Parsed, heredocs: Heredoc[], scripts: RuntimeScript[] = runtimeScriptsOf(raw, P, heredocs)) {
  if (!scripts.length) return [];
  // A `$NAME` the SHELL expands in the script (a double-quoted `-e "..."`, an unquoted heredoc) takes the newest literal
  // the same command assigned it before the runtime (audit 2026-10-20 C25, 5e550138: `D=<docs>/x; node -e "...
  // writeFileSync('$D/SUMMARY.md', ...)"` was an unknown write, held by the docs gate as a source edit). Anything else
  // stays computed.
  const events = P.assignEvents || [];
  const shellValue = (name: string, at: number): string | null => {
    let v: string | null = null;
    for (const e of events) if (e.kind === 'set' && !e.prefix && e.name === name && e.at < at) v = /[$`]/.test(String(e.value)) || !e.value ? null : e.value;
    return v;
  };
  const out: WriteTarget[] = [];
  // A write whose path the script computes (a loop variable, a parameter, an f-string) is still a write: one row per
  // script, `unknown`, spelled as a variable so every guard that skips an unexpanded `$NAME` skips it and the docs hook
  // maps it to its first source root (audit 2026-10-10 C13: 34 heredoc edits in 5e550041, 16 in 5e550045, 155 of 183 seat
  // edits in 5e550040 registered no write at all).
  const unknown = new Set();
  const computed = (index: number): void => {
    if (unknown.has(index)) return;
    unknown.add(index);
    out.push({ raw: UNKNOWN_WRITE, index, what: 'an interpreter write', verb: 'interpreter', unknown: true });
  };
  let expandHere = false;
  const literal = (p: string, index: number): void => {
    if (expandHere && /\$/.test(p)) p = p.replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (m, br, bare) => { const v = shellValue(br || bare, index); return v === null ? m : v; });
    if (/[${]/.test(p)) { computed(index); return; } // interpolated - the path is computed, don't guess it
    out.push({ raw: p, index, what: 'an interpreter write', verb: 'interpreter' });
  };
  for (const { body, index, shellExpands, argv } of scripts) {
    expandHere = !!shellExpands;
    const inStr = codeStrings(body);
    // a match counts only where its verb (or bound name) sits in code, never inside a string literal
    const code = (m: RegExpExecArray, word: string) => !inStr(m.index + Math.max(0, m[0].indexOf(word)));
    for (const m of body.matchAll(WRITE_CALL)) if (!inStr(m.index)) literal((m[2] as string), index);
    for (const m of body.matchAll(OPEN_CALL)) if (!inStr(m.index) && /[wax+]/.test(m[4] as string)) literal((m[2] as string), index);
    for (const m of body.matchAll(PATH_CALL)) if (!inStr(m.index)) literal((m[2] as string), index);
    for (const m of body.matchAll(PS_FILE_CALL)) if (!inStr(m.index)) for (const p of psFilePaths(m)) literal(p, index);
    const destroyed = new Set([...body.matchAll(DESTROYED)].filter((d) => !inStr(d.index)).map((d) => d[1]));
    for (const b of body.matchAll(PATH_BIND)) if (!inStr(b.index) && destroyed.has(b[1])) literal((b[3] as string), index);
    // `p = '<literal>'` ... `open(p, 'w')` / `writeFileSync(f, ...)` / `Path(p).write_text(...)`: the name resolves to every
    // literal the script binds it to (5e550066: 14 such edits to 13 files reached no rule and no docs gate)
    const bound = new Map();
    for (const b of body.matchAll(STR_BIND)) { if (!code(b, (b[1] as string))) continue; if (!bound.has(b[1])) bound.set(b[1], []); bound.get(b[1]).push(b[3]); }
    const byName = (name: string, index: number): void => { const lits = bound.get(name); if (lits) for (const l of lits) literal(l, index); else computed(index); };
    for (const m of body.matchAll(OPEN_NAME)) if (!inStr(m.index) && /[wax+]/.test(m[3] as string)) byName((m[1] as string), index);
    for (const m of body.matchAll(WRITE_NAME)) if (!inStr(m.index)) byName((m[1] as string), index);
    for (const m of body.matchAll(PATH_NAME_CALL)) if (!inStr(m.index)) byName((m[1] as string), index);
    const byArg = (k: string, index: number): void => { const w = argv && argv[Number(k) - 1]; if (w && Number(k) > 0) literal(w, index); else computed(index); };
    for (const m of body.matchAll(WRITE_ARGV)) if (!inStr(m.index)) byArg((m[1] as string), index);
    for (const m of body.matchAll(OPEN_ARGV)) if (!inStr(m.index) && /[wax+]/.test(m[3] as string)) byArg((m[1] as string), index);
    for (const m of body.matchAll(WRITE_EXPR)) if (!inStr(m.index)) computed(index);
  }
  return out;
}
// The simple command each heredoc opener belongs to, keyed by the opener's index.
export function heredocOwners(P: Parsed, heredocs: Heredoc[]): Map<number, Cmd> {
  const owners = new Map();
  if (!heredocs.length) return owners;
  const wanted = new Set(heredocs.map((h) => h.index));
  for (const cmd of P.cmds) for (const r of cmd.redirs) if ((r.op === '<<' || r.op === '<<-') && wanted.has(r.at)) owners.set(r.at, cmd);
  return owners;
}

// ---- the whole-file print verbs: the ONE table (audit 2026-10-30 a0; HK-06, HK-19) --------------------------------
// The commands that print a file's whole content under another name than `cat` - each was found printing a credential
// file raw past the secret guard (`shuf .env`, `vis .env`, `join -t= -v1 .env /dev/null`, `gzip -c .env | gunzip`) or a
// 700-line source past the read guard (`shuf big.ts`). Per verb: `values` - the one-letter flags that take a value (its
// operand is no file), `long` the long ones, `needs` - flags without which it prints nothing (a compressor writes a
// file unless told `-c`), `none` - flags with which it reads no file (`shuf -e` echoes its words), `bounded` - flags that
// cap what it prints, `digits` - `-1` / `-2` are flags (join's fields), never operands, `levels` - a digit is a flag in
// any cluster (a compressor's `-9c`). printedFiles(verb, argv) names
// the files a call prints and whether it is bounded; null when the verb prints none. Both guards read this table.
const LONG_VALUES = /^--(?:tabs|width|lines|key|output|separator|suffix|field-separator|head-count|input-range|random-source|read-bytes|bytes|skip-bytes|format|address-radix)$/;
// `levels`: a digit is a flag (a compression level), alone or in a cluster - `-9`, `-9c`, `-19` (final review 2026-10-30,
// FB: `gzip -9c <file>` read `-9c` as the file, and the secret guard kept a local workaround)
const COMPRESSOR: PrintSpec = { values: 'S', needs: ['-c', '--stdout', '--to-stdout'], levels: true };
export const PRINT_VERBS = Object.freeze(Object.fromEntries(Object.entries<PrintSpec>({
  cat: { values: '' }, tac: { values: 's' }, nl: { values: 'bdfhilnsvw' }, rev: { values: '' }, fmt: { values: 'wgpdlt' },
  expand: { values: 't' }, unexpand: { values: 't' }, fold: { values: 'w' }, pr: { values: 'hlowWsSNe' },
  od: { values: 'tjNAw', bounded: ['-N', '--read-bytes'] }, xxd: { values: 'lscgo', bounded: ['-l'] },
  hexdump: { values: 'efns', bounded: ['-n'] }, base64: { values: 'w' }, strings: { values: 'not' }, paste: { values: 'd' },
  column: { values: 'scNR' }, sort: { values: 'ktoST' }, uniq: { values: 'fsw' },
  zcat: { values: 'S' }, gzcat: { values: 'S' }, zmore: { values: '' }, zless: { values: '' }, bzcat: { values: '' },
  xzcat: { values: '' }, zstdcat: { values: '' }, lz4cat: { values: '' },
  shuf: { values: 'nio', bounded: ['-n', '--head-count'], none: ['-e', '--echo', '-i', '--input-range'] },
  vis: { values: 'Fe' },
  join: { values: 'aejot12v', digits: true },
  gzip: COMPRESSOR, gunzip: COMPRESSOR, bzip2: COMPRESSOR, bunzip2: COMPRESSOR, xz: COMPRESSOR, unxz: COMPRESSOR,
  lzma: COMPRESSOR, unlzma: COMPRESSOR, zstd: COMPRESSOR, unzstd: COMPRESSOR, lz4: COMPRESSOR, brotli: COMPRESSOR,
}).map(([k, v]): [string, Readonly<PrintSpec>] => [k, Object.freeze({ ...v })])));
export function printedFiles(verb: string, argv: readonly unknown[] | null | undefined): { files: string[]; bounded: boolean } | null {
  const spec = Object.prototype.hasOwnProperty.call(PRINT_VERBS, verb) ? PRINT_VERBS[verb] : null;
  if (!spec) return null;
  const ops: string[] = [];
  const flags = new Set();
  const words = (argv || []).map(String);
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as string;
    if (w === '--') { ops.push(...words.slice(i + 1)); break; }
    if (w === '-' || !w.startsWith('-') || (/^-\d/.test(w) && !spec.digits && !spec.levels)) { ops.push(w); continue; }
    if (w.startsWith('--')) {
      const eq = w.indexOf('=');
      const n = eq < 0 ? w : w.slice(0, eq);
      flags.add(n);
      if (eq < 0 && LONG_VALUES.test(n)) i++;
      continue;
    }
    for (let j = 1; j < w.length; j++) {
      flags.add(`-${w[j]}`);
      if (spec.values.includes(w[j] as string)) { if (j + 1 === w.length) i++; break; }
    }
  }
  if (spec.needs && !spec.needs.some((f) => flags.has(f))) return null;
  if (spec.none && spec.none.some((f) => flags.has(f))) return null;
  return { files: ops.filter((o) => o && o !== '-'), bounded: !!(spec.bounded && spec.bounded.some((f) => flags.has(f))) };
}
