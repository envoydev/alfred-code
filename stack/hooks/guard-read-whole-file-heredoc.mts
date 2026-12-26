// guard-read-whole-file-heredoc.mts - how guard-read-whole-file-command.mts reads a heredoc, a here-string and the program it feeds.
// A part of that command: it reads the run's cell and touches nothing outside.
import { FILTER_PIPE, HEREDOC_DEPTH_MAX, INTO_FILE, POSIX_SHELL, RUNTIME_RUNNER, SHELL_RUNNER, STDIN_FLAGS } from './guard-read-whole-file-constants.mts';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';

/** The judging budget is spent: the command is blocked as one the guard cannot judge. */
export class JudgeBudget extends Error {}
function judgeTick(units: number) {
  const work = guardReadWholeFileState.JUDGE_WORK;
  work.used += units;
  if (work.used > work.max) throw new JudgeBudget('work');
}
// A heredoc FED TO A SHELL is commands, the same as `sh -c '<script>'` (2.1.6): measured, `bash <<'EOF'` around a `cat`
// of a 1,000-line file passed, its body blanked as data. That body comes back in place, its own heredocs blanked in turn
// (and read back when a shell reads them), unless the shell's output is bounded by a filter or sent into a file.
// The spans are `heredocsOf`'s, the reader every guard shares, so every opener spelling it accepts is one here too
// (`<<\EOT` was never judged, seam M1).
export function stripHeredocsOf(c: string, depth: number = 0): string {
  const docs = guardReadWholeFileState.heredocsOf(c);
  let out = hereStringsAsInline(guardReadWholeFileState.blankHeredocs(c, docs));
  // A shell body nested past three levels is not read as data: it is judged out of budget and blocks, as the work
  // budget does - `cat big.ts` five `bash <<EOF` levels deep passed (audit 2026-10-08).
  if (depth > HEREDOC_DEPTH_MAX) {
    if (docs.some((h) => { const line = c.slice(h.lineStart, h.lineEnd); const word = heredocRunner(line, h.index - h.lineStart); return word && SHELL_RUNNER.test(word) && !heredocBounded(line, h.index - h.lineStart); })) throw new JudgeBudget('depth');
    return out;
  }
  for (const h of docs) {
    const line = c.slice(h.lineStart, h.lineEnd);
    const word = heredocRunner(line, h.index - h.lineStart);
    if (heredocBounded(line, h.index - h.lineStart)) continue;
    const body = guardReadWholeFileState.heredocBody(c, h);
    if (!body) continue;
    if (!word && !guardReadWholeFileState.heredocVerbatim(c, h)) { // data the shell expands: each `$( ... )` in it runs, its text put back in place (seam m5)
      for (const { from, to } of guardReadWholeFileState.heredocSubstitutions(body)) out = out.slice(0, h.bodyStart + from) + body.slice(from, to) + out.slice(h.bodyStart + to);
      continue;
    }
    if (!word || !SHELL_RUNNER.test(word)) continue;
    out = out.slice(0, h.bodyStart) + stripHeredocsOf(body, depth + 1) + out.slice(h.bodyStart + body.length);
  }
  return out;
}
// A here-string is a one-line heredoc: `bash <<< 'cat f'` runs its word as commands. A SHELL's here-string is read in the
// judged view as its `-c` (three characters, as wide, a lone `-` before it blanked), so the segment loop below reads it as
// it reads `-c` (seam m2). A runtime's here-string, like any runtime script, is not read (complexity stage 1 A5).
function hereStringsAsInline(text: string): string {
  if (!text.includes('<<<')) return text;
  let out = text;
  for (let i = text.indexOf('<<<'); i >= 0; i = text.indexOf('<<<', i + 3)) {
    const from = text.lastIndexOf('\n', i) + 1;
    const nl = text.indexOf('\n', i);
    const word = heredocRunner(text.slice(from, nl < 0 ? text.length : nl), i - from);
    if (!word || !SHELL_RUNNER.test(word)) continue;
    const dash = /(?<=\s)-\s+$/.exec(text.slice(from, i));
    if (dash) out = out.slice(0, from + dash.index) + ' '.repeat(dash[0].length) + out.slice(from + dash.index + dash[0].length);
    out = out.slice(0, i) + '-c ' + out.slice(i + 3);
  }
  return out;
}
// What reads a heredoc's body is the COMMAND of the stage holding the `<<`, or of a stage piped from it on the same
// line - a whole word, never a substring (`cat > run-node.txt <<'EOF'` feeds no runtime); a redirect target is the file
// written. The runtime or shell word, or null.
function heredocRunner(line: string, at: number): string | null {
  judgeTick(line.length); // it re-reads the whole line per heredoc: charged, so a line of them hits the budget (audit 2026-10-21 H5)
  const own = (line.slice(0, at).split(/&&|\|\||;|\|/).pop() as string);
  const piped = (line.slice(at).split(/&&|\|\||;/)[0] as string).split('|').slice(1);
  for (const stage of [own, ...piped]) {
    // a subshell, a substitution or a `NAME=` prefix opens the stage's first word: `x=$(python3 - <<'EOF'` (seam m1)
    const words = stage.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/^(?:[A-Za-z_]\w*=)?(?:\$\(|[(`"'])+/, ''));
    for (let k = 0; k < words.length; k++) {
      if (/^\d*[<>]+&?$/.test((words[k] as string))) { k++; continue; }
      if (/^\d*[<>]/.test((words[k] as string))) continue;
      const word = (words[k] as string).replace(/^["']|["']$/g, '').replace(/^.*[\\/]/, '').replace(/\.exe$/i, '');
      if (RUNTIME_RUNNER.test(word) || SHELL_RUNNER.test(word)) return stdinIsScript(word, words.slice(k + 1)) ? word : null;
    }
  }
  return null;
}
// Which STDIN_FLAGS row reads a heredoc runner's options (heredocRunner hands only these six).
function stdinKind(word: string): 'shell' | 'node' | 'python' | 'ruby' | 'perl' | 'php' | null {
  return POSIX_SHELL.test(word) ? 'shell' : /^node/i.test(word) ? 'node' : /^python/i.test(word) ? 'python' : /^ruby/i.test(word) ? 'ruby' : /^perl/i.test(word) ? 'perl' : /^php/i.test(word) ? 'php' : null;
}
// The body is the program only when the program takes its SCRIPT from stdin: a script file named, or a script handed
// as -c / -e / -p / -m, makes the body that program's input data (`bash ./run.sh <<EOF`, `node -e '...' <<EOF`).
// An option's own value is no script file (`bash -euo pipefail`, `bash --rcfile x`, `node --stack-size 4096`,
// `python3 -X dev`). A runtime's `-` is stdin itself and the words after it are the script's argv
// (`python3 - out.txt <<EOF`); a shell's `-` or `--` only ends its options, so a next word is still a script file,
// while php's `--` hands the words after it to a script read from stdin (`php -- a b <<EOF`).
function stdinIsScript(word: string, rest: string[]): boolean {
  const kind = stdinKind(word);
  if (!kind) return true;
  const f = STDIN_FLAGS[kind];
  const args: string[] = [];
  for (let k = 0; k < rest.length; k++) {
    const w = (rest[k] as string).replace(/^["']|["']$/g, '');
    if (/^\d*[<>]+&?$/.test(w)) { k++; continue; } // a redirect and its target
    if (!/^\d*[<>]/.test(w)) args.push(w);
  }
  for (let k = 0; k < args.length; k++) {
    const w = (args[k] as string);
    const more = k + 1 < args.length;
    if (w === '-') return kind === 'shell' ? !more : true; // a runtime's script IS stdin; the words after it are its argv
    if (w === '--') return kind === 'php' || !more; // the end of the options: a next word is the script file
    if (w.startsWith('--')) {
      const name = w.replace(/=.*$/, '');
      if (f.longScript && f.longScript.test(name)) return !(w.includes('=') || more);
      if (w.includes('=')) continue; // an attached value
      if (f.longValue && f.longValue.test(name)) { k++; continue; }
      if (f.longFlag && f.longFlag.test(name)) continue;
      k++; continue; // an option this table does not know: its value is no script file
    }
    if (!(w.length > 1 && (w[0] === '-' || (kind === 'shell' && w[0] === '+')))) return false; // a script file
    let take = 0;
    for (let i = 1; i < w.length; i++) {
      const ch = (w[i] as string);
      const tail = i + 1 < w.length;
      if (f.stdin.includes(ch)) return true;
      if (f.script.includes(ch)) return !((tail && kind !== 'shell') || k + take + 1 < args.length);
      if (f.next.includes(ch)) { take++; continue; }
      if (f.value.includes(ch)) { if (!tail) take++; break; }
      if (f.rest.includes(ch)) break;
      if (f.digits.includes(ch)) { const d = (/^(?:x[\dA-Fa-f]*|\d*)/.exec(w.slice(i + 1)) as RegExpExecArray)[0]; i += ch === '0' ? d.length : (/^\d*/.exec(w.slice(i + 1)) as RegExpExecArray)[0].length; continue; }
      if (f.flag.includes(ch)) continue;
      take++; break; // a letter this table does not know: its value is no script file
    }
    k += take;
  }
  return true;
}
// Is a heredoc's program output bounded by a filter or sent into a file? The exemptions the segment loop gives a command.
function heredocBounded(line: string, at: number): boolean {
  const own = (line.slice(0, at).split(/&&|\|\||;|\|/).pop() as string);
  const tail = line.slice(at).replace(/^<<-?\s*(['"]?)\w+\1/, '');
  return FILTER_PIPE.test(tail) || INTO_FILE.test(tail) || INTO_FILE.test(own);
}
