// guard-read-whole-file-heredoc.mts - how guard-read-whole-file-command.mts reads a heredoc, a here-string and the program it feeds, and the navigation hint a denial carries.
// A part of that command: it keeps no per-run state, reads the cell where it needs the run, and does no work at load.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import pathMod from 'node:path';
import { dataRoot } from './guard-read-whole-file-base.mts';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';
import { createRequire } from 'node:module';
import { LOAD_NAV } from './guard-read-whole-file-constants.mts';
const require = createRequire(import.meta.url);

export class JudgeBudget extends Error {}
function judgeTick(units: number) { guardReadWholeFileState.JUDGE_WORK.used += units; if (guardReadWholeFileState.JUDGE_WORK.used > guardReadWholeFileState.JUDGE_WORK.max) throw new JudgeBudget('work'); }
// Trees no symbol lookup indexes: the data root (.alfred - the docs, the state, an old
// server's data), `.claude`, and the 2.0.0 `.serena` / `.playwright` folders. Naming a symbol lookup for a path under one
// of them hands the model a remedy that errors - measured twice, when the stack's navigation server skipped them: the
// denial named it for a `.claude/...` path and the redirect the model made from it failed. The ranged read is the remedy.
const UNINDEXED = /(?:^|[\\/])\.(?:claude|serena|playwright)(?:[\\/]|$)/;
const dataRootEnv = () => dataRoot();
const underDataRoot = (p: unknown): boolean =>
{
  const root = dataRootEnv();
  if (!root || /[\s$]/.test(root)) return false;
  const norm = String(p).replace(/\\/g, '/');
  return norm === root || norm.startsWith(`${root}/`) || norm.includes(`/${root}/`);
};
// A markup template has no symbols a navigation tool indexes: get_symbols_overview on a 326-line Angular template
// was the remedy a denial named, and the session read the lines through `sed -n` instead (audit 2026-10-10, 5e550066).
const MARKUP_EXT = /\.(?:html|razor|cshtml|xaml)$/i;
// A file OUTSIDE the project is in no index this session's navigation tools hold (audit 2026-10-11 SD16, 5e550007: a
// sibling repo's service worker was denied with the navigation remedy, the grep -C 3 fallback cut the handler that
// held the decisive line, and a wrong bug claim reached the user and two handoff memories for 12h).
function outsideProject(p: unknown): boolean {
  const root = process.env.CLAUDE_PROJECT_DIR || '';
  const s = String(p || '');
  if (!root || !s || !pathMod.isAbsolute(s)) return false;
  const realOr = (x: string) => { try { return fs.realpathSync(x); } catch { return pathMod.resolve(x); } };
  const rel = pathMod.relative(realOr(root), realOr(s));
  return rel.startsWith('..') || pathMod.isAbsolute(rel);
}
export const navHint = (p: unknown): string => (MARKUP_EXT.test(String(p))
  ? `A markup template has no symbols to navigate - locate inside it instead:\n`
    + `  grep -n '<element, binding or text you need>' '${p}'   ->  then Read with offset+limit on the lines it names.`
  : UNINDEXED.test(String(p)) || underDataRoot(p)
  ? `No symbol lookup indexes this tree (the data root \`${dataRootEnv()}\`, \`.claude\`, the old \`.serena\` / \`.playwright\`).\n`
    + `Locate inside the file instead:\n`
    + `  grep -n '<pattern>' '${p}'   ->  then Read with offset+limit on the lines it names.`
  : outsideProject(p)
  ? `This file is outside the project, so no navigation index covers it. Locate inside the file instead:\n`
    + `  grep -n '<function, handler or key you need>' '${p}'   ->  then Read with offset+limit from the line it names\n`
    + `  through the end of that function (a grep -C window cuts a handler in half).`
  : `Locate first with the navigation tools your session-start tool order ranks: LSP documentSymbol on '${p}'\n` +
  `to list its symbols, goToDefinition / findReferences for one (or the navigation server the order names first),\n` +
  `then Read with offset+limit on the range they return. Where they are deferred, load them first with\n` +
  LOAD_NAV +
  `With none of them: grep -n '<symbol>' '${p}', then Read the range it names.`);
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
  if (depth > 3) {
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
const POSIX_SHELL = /^(?:bash|sh|zsh|dash|ksh)$/i;
const SHELL_RUNNER = /^(?:bash|sh|zsh|dash|ksh|pwsh|powershell)$/i; // a body they read is commands
const RUNTIME_RUNNER = /^(?:node|nodejs|python(?:\d+(?:\.\d+)?)?|ruby|perl|php|deno|bun)$/i; // a body they read is a script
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
// Each interpreter's options, read the way its own parser does (review B1 of 2.1.6): a `script` letter takes the rest
// of its bundle or else the next word as the script, a `stdin` letter reads it from stdin, a `value` letter takes the
// rest of its bundle or else the next word, a `next` letter (a shell's o / O) takes the next word and lets the bundle
// go on (`-euo pipefail`), a `rest` letter takes only the rest of its bundle, a `digits` letter takes the digits
// after it and lets the bundle go on (`perl -lne`, `-0777ne`), a `flag` letter takes nothing. Long options:
// `longScript`, `longValue`, then `longFlag`. An option the table does not know is read as taking the next
// word, so a value is never mistaken for a script file - the body stays judged. A script option with no script
// word after it leaves the body judged too (`perl -we <<EOF`).
const STDIN_FLAGS = {
  shell: { script: 'c', stdin: 's', next: 'oO', value: '', rest: '', digits: '', flag: 'abBCDeEfhHiklmnpPrtTuvx',
    longScript: null, longValue: /^--(?:rcfile|init-file)$/,
    longFlag: /^--(?:debugger|dump-po-strings|dump-strings|help|login|noediting|noprofile|norc|posix|pretty-print|protected|restricted|verbose|version)$/ },
  node: { script: 'epc', stdin: '', next: '', value: 'rC', rest: '', digits: '', flag: 'ivh',
    longScript: /^--(?:eval|print|check)$/,
    longValue: /^--(?:experimental-(?:loader|default-type|config-file|sea-config|policy)|trace-event-(?:categories|file-pattern)|trace-require-module|inspect-port|allow-fs-(?:read|write))$/,
    longFlag: /^--(?:no-[\w-]+|experimental-[\w-]+|trace-[\w-]+|inspect(?:-brk|-wait)?|harmony[\w-]*|allow-[\w-]+|watch(?:-preserve-output)?|test(?:-only|-update-snapshots|-force-exit)?|enable-source-maps|abort-on-uncaught-exception|preserve-symlinks(?:-main)?|pending-deprecation|throw-deprecation|expose-gc|expose-internals|frozen-intrinsics|heap-prof|cpu-prof|insecure-http-parser|jitless|force-fips|enable-fips|interactive|prof|prof-process|report-on-signal|report-uncaught-exception|report-on-fatalerror|report-compact|zero-fill-buffers|permission|use-openssl-ca|use-bundled-ca|use-system-ca|openssl-legacy-provider|openssl-shared-config|build-snapshot|entry-url|strip-types|v8-options|version|help|completion-bash)$/ },
  python: { script: 'cm', stdin: '', next: '', value: 'WXQ', rest: '', digits: '', flag: 'bBdEhiIOPqRsSuvVx?',
    longScript: null, longValue: /^--check-hash-based-pycs$/, longFlag: /^--(?:help(?:-[\w-]+)?|version)$/ },
  ruby: { script: 'e', stdin: '', next: '', value: 'rICE', rest: 'FiKTWx', digits: '0', flag: 'acdlnpsSvwyUh',
    longScript: null, longValue: /^--(?:encoding|external-encoding|internal-encoding|dump|enable|disable)$/,
    longFlag: /^--(?:verbose|version|copyright|help|yydebug|jit|yjit|rjit)$/ },
  perl: { script: 'eE', stdin: '', next: '', value: 'IMm', rest: 'CdDFiVx', digits: '0l', flag: 'acfgnpsStTuUvwWXh',
    longScript: null, longValue: null, longFlag: null },
  php: { script: 'rfRF', stdin: '', next: '', value: 'BEcdzSt', rest: '', digits: '', flag: 'aCehHilmnqsvw?',
    longScript: /^--(?:run|file|process-code|process-file)$/, longValue: null,
    longFlag: /^--(?:interactive|no-chdir|profile-info|help|info|syntax-check|modules|no-php-ini|no-header|hide-args|syntax-highlight(?:ing)?|strip|usage|version|ini)$/ },
};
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
const FILTER_PIPE = /\|\s*(head|tail|sed|grep|rg|wc|awk|cut|select-object|select|select-string|sls|measure-object|measure|findstr)\b/i;
const INTO_FILE = /(?:^|\s)1?>>?\s*[^&\s>]/;
function heredocBounded(line: string, at: number): boolean {
  const own = (line.slice(0, at).split(/&&|\|\||;|\|/).pop() as string);
  const tail = line.slice(at).replace(/^<<-?\s*(['"]?)\w+\1/, '');
  return FILTER_PIPE.test(tail) || INTO_FILE.test(tail) || INTO_FILE.test(own);
}
// The file's state in the working tree: 'new' (untracked or added), 'changed', or '' (clean, or no repo).
export const treeState = (abs: string): string => {
  try {
    // gitSafe sets windowsHide: true on every call.
    const args = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe(['status', '--porcelain', '--', pathMod.basename(abs)],
      { cwd: pathMod.dirname(abs), timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] });
    const out = execFileSync(...args).toString();
    const code = out.slice(0, 2);
    return !out ? '' : code === '??' || code[0] === 'A' ? 'new' : 'changed';
  } catch { return ''; }
};
