// guard-read-whole-file-entry.mts - the first steps of guard-read-whole-file-shell.mts: the rule notice, the loop sweep, PowerShell's file words and the range cap's spans.
// A part of guard-read-whole-file-command.mts: it reads the run's cell and keeps no state of its own.
import { isVar } from './guard-read-whole-file-base.mts';
import { GC_BOUND, LOOP_RE, SWEEP_EXT_ANY, THRESHOLD } from './guard-read-whole-file-constants.mts';
import { stripHeredocsOf } from './guard-read-whole-file-heredoc.mts';
import { announceRules, rangeCap } from './guard-read-whole-file-rules.mts';
import { builtLoopFiles, lineCountOf, resolvedPath, smallFiles, smallLiteralLoop } from './guard-read-whole-file-size.mts';
import { headTailSpan } from './guard-read-whole-file-spans.mts';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';
import type { CapSpan, CdMatch, SpanFile } from './guard-read-whole-file-types.mts';

// Runs FIRST and on EVERY Bash call: the convention rules the write targets name, announced once per session.
export function announceWrites() {
  try {
    let extra: Array<[string, number]> = [];
    let cds: CdMatch[] = [];
    if (guardReadWholeFileState.shellWrites) {
      const scan = guardReadWholeFileState.shellWrites.scanShell(String((guardReadWholeFileState.payload.tool_input || {}).command || ''), {});
      extra = scan.targets.filter((t) => !t.unknown).map((t) => ([scan.expandVars(String(t.raw || '')), t.index] as [string, number])).filter(([t]) => t && !isVar(t));
      cds = scan.cds || [];
    }
    announceRules(stripHeredocsOf(String((guardReadWholeFileState.payload.tool_input || {}).command || '')), extra, cds);
  } catch { /* an injection never breaks the gate */ }
}
// The text with every quoted span blanked, index for index.
export function blankQuoted(text: string) {
  const chars = text.split('');
  for (const [a, b] of guardReadWholeFileState.shellWrites ? guardReadWholeFileState.shellWrites.quotedSpans(text) : []) for (let i = a; i < b; i++) if (chars[i] !== '\n') chars[i] = ' ';
  return chars.join('');
}
// Does the stage at `from` (quotes blanked) pipe straight into `wc`? Then the sweep prints a count, never the files
// (audit 2026-10-20 C28, 5e550092 / 5e550090: eight `... | xargs cat | wc -l`, `find -exec cat {} + | wc -l` and loop
// `$(cat $d*.cs | wc -l)` line counts denied as dumps). find's `\;` ends its -exec, not the stage.
// A `(` opens a nesting level and its `)` closes it (D2, 2026-12-19: `cat $(grep ...) | wc -l` is a count): a `|` inside
// one is that substitution's own pipe, never this stage's, so `cat $f $(echo | wc -l)` stays a sweep. A `)` with no open
// level, a `;`, `&`, newline, `<` or `>` at any level and an unclosed level still end the stage as no count.
// With no shell-writes.mts the quotes are not blanked, so a quoted `(`, `)` or `|` could hide a stage that is no counter:
// no shape gets the exemption then (the stricter side).
export function countedFrom(masked: string, from: number) {
  if (!guardReadWholeFileState.shellWrites) return false;
  let depth = 0;
  for (let i = from; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '>' && masked[i - 1] === '2') { i += masked[i + 1] === '&' ? 2 : 0; continue; } // stderr goes elsewhere
    if (ch === '(') { depth++; continue; }
    if (ch === ')') { if (depth === 0) return false; depth--; continue; }
    if (ch === ';' || ch === '&' || ch === '\n' || ch === '>' || ch === '<') return false;
    if (ch === '|') {
      if (depth > 0) { if (masked[i + 1] === '|') i++; continue; }
      return masked[i + 1] !== '|' && /^\s*wc\b/.test(masked.slice(i + 1, i + 40));
    }
  }
  return false;
}
// The shell loop of a command that cats its own variable over a gated list - the sweep the loop test names - or null.
export function sweepLoopOf(command: string) {
  const masked = blankQuoted(command);
  for (const m of masked.matchAll(LOOP_RE)) {
    const [listFrom, listTo] = ((m.indices as RegExpIndicesArray)[2] as [number, number]);
    const [bodyFrom, bodyTo] = ((m.indices as RegExpIndicesArray)[3] as [number, number]);
    const list = command.slice(listFrom, listTo);
    const body = masked.slice(bodyFrom, bodyTo);
    const built: string[] = []; // the files every `cat <dir>/$f<ext>` of the body prints, sized together
    let first: { var: string, operand: string } | null = null;
    for (const c of body.matchAll(/(?:^|[;&|({\n]|\bthen\b|\belse\b)\s*cat\b/g)) {
      const from = bodyFrom + c.index + c[0].length;
      const stop = masked.slice(from, bodyTo).search(/[;&|<>)\n]/);
      const operand = command.slice(from, stop < 0 ? bodyTo : from + stop).trim();
      // sized per file only when cat reads the variable itself (`cat "$f"`), never a path built on it (`${d}/SKILL.md`)
      const bare = new RegExp(`^(?:-\\w+\\s+)*["']?\\$(?:\\{${m[1]}\\}|${m[1]}\\b)["']?$`).test(operand);
      if (new RegExp(`\\$\\{?${m[1]}\\b`).test(operand) && (SWEEP_EXT_ANY.test(list) || SWEEP_EXT_ANY.test(operand))
        && !(bare && smallLiteralLoop(list)) && !countedFrom(masked, from)) {
        const sweep = { var: m[1] as string, operand: operand.slice(0, 120) };
        // the `2` of a `2>/dev/null` behind the operand is the redirect's
        const files = bare ? null : builtLoopFiles(command, list, m[1] as string, masked[from + stop] === '>' ? operand.replace(/\s+2$/, '') : operand, body);
        if (!files) return sweep;
        first ??= sweep;
        built.push(...files);
      }
    }
    if (first && !smallFiles(built)) return first;
  }
  return null;
}
// PowerShell's reader: the words after Get-Content / gc / type (and `cat` on the PowerShell tool) name the files it prints,
// or the span it bounds. A comma parts two paths, and a `\` is PowerShell's folder separator on every system.
export function gcFilesOf(gcM: RegExpMatchArray | null, files: string[], gcSpans: SpanFile[]) {
  if (gcM) {
    const words = (gcM[1] as string).match(/"[^"]+"|'[^']+'|[^\s,"']+/g) || [];
    // A count is a span like head -n / tail -n (B7-RG1): past THRESHOLD lines it is the dump its Bash twin is, and under
    // it the span joins the range cap; a count that is no number stays a bound, as before.
    const at = words.findIndex((w) => GC_BOUND.test(w));
    const countWord = at < 0 ? '' : String(words[at + 1] || '').replace(/^["']|["']$/g, '');
    const bound = at < 0 ? null : headTailSpan([/^-(?:tail|last)$/i.test((words[at] as string)) ? 'tail' : 'head', '-n', countWord]);
    if (at < 0 || bound) {
      for (let k = 0; k < words.length; k++) {
        const w = (words[k] as string);
        if (/^-(?:path|literalpath|lp|pspath)$/i.test(w)) continue;
        if (GC_BOUND.test(w)) { k++; continue; }
        if (/^-/.test(w)) { if (/^-(?:encoding|delimiter|readcount|filter|include|exclude|stream|credential)$/i.test(w)) k++; continue; }
        const file = w.replace(/(?<!\))\)+$/, '').replace(/^["']|["']$/g, '').replace(/\\/g, '/');
        if (bound) gcSpans.push({ f: file, printed: bound, range: bound.range }); else files.push(file);
      }
    }
  }
}
// The literal spans a segment prints, each a row of the range cap where its file is past the threshold.
export function capSpansOf(capSpans: CapSpan[]) {
  for (const { f, range } of capSpans) {
    const at = resolvedPath(f);
    if (!at) continue;
    const lc = lineCountOf(at);
    if (lc <= THRESHOLD) continue;
    const [a, b] = range(lc);
    if (b >= a) rangeCap(at, f, lc, a, b);
  }
}
