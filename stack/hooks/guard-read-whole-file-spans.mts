// guard-read-whole-file-spans.mts - the literal line spans of guard-read-whole-file-command.mts: head, tail, sed -n and awk ranges, each read as the rows of the range cap.
// A part of that command: it reads the run's cell and touches nothing outside.
import fs from 'node:fs';
import pathMod from 'node:path';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';
import type { PipeSpan, Span, SpanFile } from './guard-read-whole-file-types.mts';
import { wordOf, wordsIn } from './guard-read-whole-file-base.mts';
import { BIG_BYTES, FILTER_PIPE, FILTER_STAGE, PRETTIER_STAGE, SELECT_COUNT } from './guard-read-whole-file-constants.mts';
import { wholeFiles } from './guard-read-whole-file-verbs.mts';

// ---- how many of a file's lines a pipeline segment prints (audit 2026-10-08) --------------------------------------------
// A pipe into a filter verb exempted the whole segment, so a filter that bounds nothing let the dump through: `cat big.ts
// | grep ""`, `| awk 1`, `| head -n 9999`; a literal span on the file itself passed the same way (`head -n 9999 big.ts`,
// `sed -n 1,99999p big.ts`). A segment's stages are cut where the shell cuts them (`fseg`, quotes filled).
function pipeStagesOf(seg: string, fseg: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  let from = 0;
  for (const s of fseg.matchAll(/(?<!\|)\|(?!\|)/g)) { out.push([seg.slice(from, s.index), fseg.slice(from, s.index)]); from = s.index + 1; }
  out.push([seg.slice(from), fseg.slice(from)]);
  return out;
}
// Whether a `.prettierignore` may hold `file`, read at the project root and the folder the command runs in: a line that names the
// file or a folder above it, a glob, a `!` or a folder line. No such file: false. One that cannot be read: true.
function mayBeIgnored(file: string): boolean {
  const { payload, anchorDirs, here } = guardReadWholeFileState;
  const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || anchorDirs[0] || process.cwd();
  const cwd = here || payload.cwd || root;
  return [...new Set([root, cwd])].some((dir) => {
    let text: string;
    try { text = fs.readFileSync(pathMod.join(dir, '.prettierignore'), 'utf8'); }
    catch (e) { return (e as NodeJS.ErrnoException).code !== 'ENOENT'; }
    const parts = pathMod.relative(dir, pathMod.resolve(cwd, file)).split(pathMod.sep);
    const held = new Set([...parts, ...parts.map((_, i) => parts.slice(0, i + 1).join('/'))]);
    return text.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
      .some((line) => /[*?[{!]|\/$/.test(line) || held.has(line.replace(/^(?:\.\/|\/)/, '')));
  });
}
// A file or git object piped straight into prettier's check prints a verdict, never its input: `git show :a.ts | npx prettier
// --check --stdin-filepath a.ts`. One stage after the print and none that writes on the way. Without --check, or with --write,
// prettier prints the file; so it does for a path it ignores, which node_modules is and `.prettierignore` may name.
export function pipedIntoCheck(seg: string, fseg: string): boolean {
  const stages = pipeStagesOf(seg, fseg);
  if (stages.length !== 2 || /[>(`]/.test((stages[0] as [string, string])[1].replace(/\s2>(?:&1|\/dev\/null)/g, ' '))) return false;
  const check = PRETTIER_STAGE.exec((stages[1] as [string, string])[0].trim().replace(/(?<!\s)\s+2>(?:&1|\/dev\/null)$/, ''));
  if (!check) return false;
  const args = wordsIn(check[1] as string).map(wordOf);
  const at = args.findIndex((a) => /^--stdin-filepath(?:=|$)/.test(a));
  const file = at < 0 ? '' : (args[at] as string).split('=')[1] ?? args[at + 1] ?? '';
  return args.some((a) => /^(?:--check|-c|--list-different|-l)$/.test(a)) && !args.some((a) => /^(?:--write|-w)$|^--ignore-path(?:=|$)/.test(a))
    && file !== '' && !/(?:^|[\\/])node_modules[\\/]/.test(file) && !mayBeIgnored(file);
}
// The lines a head / tail stage lets through as a function of what it is fed, or null when the stage is not one: a count
// (`-n N`, `-N`, `--lines=N`), all but the last K (`head -n -K`), from line K on (`tail -n +K`), ten with no count, a byte
// count past BIG_BYTES as the whole input.
export function headTailSpan(words: string[]): Span | null {
  const verb = String(words[0] || '').replace(/^.*[\\/]/, '').toLowerCase();
  if (verb !== 'head' && verb !== 'tail') return null;
  let n = '10'; let bytes = false;
  for (let i = 1; i < words.length; i++) {
    const w = (words[i] as string).replace(/^["']|["']$/g, '');
    const m = w.match(/^(?:-n|--lines=?)(.*)$/) || w.match(/^-(\d+)$/) || w.match(/^(?:-c|--bytes=?)(.*)$/);
    if (!m) continue;
    bytes = /^(?:-c|--bytes)/.test(w);
    n = m[1] !== '' && !(w === '--lines' || w === '--bytes') ? (m[1] as string) : String(words[++i] || '').replace(/^["']|["']$/g, '');
  }
  if (bytes) { const b = parseInt(n, 10); return (lc) => (b > BIG_BYTES ? lc : 0); }
  const v = parseInt(n.replace(/^[+-]/, ''), 10);
  if (!Number.isFinite(v)) return null;
  // `.range(lc)` - the lines it prints of a file, as an interval the range cap logs (audit 2026-10-10 C11)
  const ranged = (fn: (lc: number) => number, range: (lc: number) => [number, number]): Span => Object.assign(fn, { range });
  if (verb === 'tail' && n.startsWith('+')) return ranged((lc) => Math.max(0, lc - v + 1), (lc) => [Math.max(1, v), lc]);
  if (verb === 'head' && n.startsWith('-')) return ranged((lc) => Math.max(0, lc - v), (lc) => [1, Math.max(1, lc - v)]);
  return verb === 'head' ? ranged((lc) => Math.min(v, lc), (lc) => [1, Math.min(v, lc)])
    : ranged((lc) => Math.min(v, lc), (lc) => [Math.max(1, lc - v + 1), lc]);
}
// The lines a Select-Object stage lets through, or null when it counts no lines: -First N, -Last N, -Skip K and -Skip K
// -First N; a bare Select-Object passes every line on. Any other parameter (-Property, -Index, -Unique), a count that is no
// whole number, or -Last beside another count keeps the stage a bound, as before.
function selectSpan(words: string[]): ((lc: number) => number) | null {
  const verb = String(words[0] || '').replace(/^.*[\\/]/, '').toLowerCase();
  if (verb !== 'select-object' && verb !== 'select') return null;
  const counts: Record<string, number> = {};
  for (let i = 1; i < words.length; i += 2) {
    const name = SELECT_COUNT.exec((words[i] as string).replace(/^["']|["']$/g, ''));
    const countWord = String(words[i + 1] || '').replace(/^["']|["']$/g, '');
    if (!name || !/^\d+$/.test(countWord)) return null;
    counts[(name[1] as string).toLowerCase()] = Number(countWord);
  }
  if ('last' in counts) return 'first' in counts || 'skip' in counts ? null : (lc) => Math.min((counts.last as number), lc);
  const skip = counts.skip || 0;
  const first = 'first' in counts ? (counts.first as number) : Infinity;
  return (lc) => Math.min(first, Math.max(0, lc - skip));
}
// What a segment's later stages let through of what its first stages print: null when a filter bounds it (the exemption it
// always had), else the lines printed as a function of a file's line count - every later filter an identity (wholeFiles'
// own rules, fed a marker on stdin) or a head / tail span, composed in order. `consumer` is set when a later stage is a
// program reading the output (`jq`, `python3`, `sort`): the size-only half below then judges nothing.
export function segmentSpan(seg: string, fseg: string): PipeSpan | null {
  const stages = pipeStagesOf(seg, fseg).slice(1);
  if (!FILTER_PIPE.test(seg)) {
    return { printed: (lc) => lc, consumer: stages.length > 0 };
  }
  const MARK = '\u0002stdin';
  let printed: (lc: number) => number = (lc) => lc;
  let filters = 0;
  let consumer = false;
  for (const [raw, filled] of stages) {
    if (!FILTER_STAGE.test(filled)) { consumer = true; continue; }
    filters++;
    const words = raw.trim().match(/"[^"]*"|'[^']*'|\S+/g) || [];
    const stageWords = words.slice(guardReadWholeFileState.commandIndex(words));
    const span = headTailSpan(stageWords) || selectSpan(stageWords);
    if (span) { const before = printed; printed = (lc) => span(before(lc)); continue; }
    if (wholeFiles(`${raw} < ${MARK}`, raw, `${filled} < ${MARK}`).includes(MARK)) continue;
    return null;
  }
  return filters ? { printed, consumer } : null; // a filter word the shell does not run as a stage (quoted) kept its old exemption
}
// The file operands a head / tail / `sed -n 'a,bp'` stage prints a literal span of, each with the lines it prints.
export function spanFiles(seg: string, fseg: string): SpanFile[] {
  const out: SpanFile[] = [];
  for (const [raw] of pipeStagesOf(seg, fseg)) {
    const words = wordsIn(raw);
    const k = guardReadWholeFileState.commandIndex(words);
    const own = words.slice(k);
    const verb = String(own[0] || '').replace(/^.*[\\/]/, '').toLowerCase();
    const awk = /^[gmn]?awk$/.test(verb);
    const valued = verb === 'head' || verb === 'tail' ? /^(?:-n|-c|--lines|--bytes)$/ : awk ? /^(?:-f|-v|-F|--file|--assign|--field-separator)$/ : /^(?:-e|--expression|-f|--file|-l|--line-length)$/;
    const ops = [];
    for (let i = 1; i < own.length; i++) {
      if (/^#/.test((own[i] as string))) break; // a comment ends the words the command runs
      const w = wordOf(own[i]);
      if (valued.test(w)) { i++; continue; }
      if (/^\d*[<>]/.test(w)) { if (/^\d*[<>]+&?$/.test(w)) i++; continue; }
      if (w.startsWith('-')) continue;
      ops.push(w);
    }
    const span = headTailSpan(own);
    if (span && ops.length) { for (const f of ops) out.push({ f, printed: span, range: span.range }); continue; }
    const lines = (a: number, b: number): { printed: (lc: number) => number, range: (lc: number) => [number, number] } => ({ printed: (lc) => Math.max(0, Math.min(b, lc) - a + 1), range: (lc) => [a, Math.min(b, lc)] });
    if ((verb === 'sed' || verb === 'gsed') && own.some((w) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(w)) && !own.some((w) => /^-[a-zA-Z]*i/.test(w) || /^--in-place/.test(w))) {
      const script = (ops[0] || '').replace(/\s+/g, '');
      const m = (script.match(/^(\d+),(\d+|\$)p$/) as [string, string, string] | null);
      if (m) {
        const a = +m[1]; const b = m[2] === '$' ? Infinity : +m[2];
        for (const f of ops.slice(1)) out.push({ f, ...lines(a, b) });
      }
    }
    // `awk 'NR>=a && NR<=b' f` (with or without `{print}`), `awk 'NR==a,NR==b' f` and an open `awk 'NR>=a' f`: a literal
    // line span like sed's - it read the rest of a file the cap had refused (audit 2026-10-10, 5e550025, 5e550039).
    if (awk && !own.some((w) => /^-(?:f|-file)$/.test(w))) {
      const script = (ops[0] || '').replace(/\s+/g, '').replace(/\{print(?:\$0)?;?\}$/, '');
      const m = script.match(/^NR(>=|>)(\d+)(?:&&NR(<=|<)(\d+))?$/) || script.match(/^NR==(\d+),NR==(\d+)$/);
      if (m) {
        const [a, b] = ((m.length === 3 ? [+(m[1] as string), +(m[2] as string)]
          : [m[1] === '>' ? +(m[2] as string) + 1 : +(m[2] as string), m[4] === undefined ? Infinity : m[3] === '<' ? +m[4] - 1 : +m[4]]) as [number, number]);
        if (a <= b) for (const f of ops.slice(1)) out.push({ f, ...lines(a, b) });
      }
    }
  }
  return out;
}
