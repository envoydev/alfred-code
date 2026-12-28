// docs-session-targets.mts - the readers of a call's targets: the paths it names, the paths a shell command writes, removes or covers, and whether they are scratch or the plugin's own state.
// A part of docs-session-command.mts.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { layout } from './docs-session-base.mts';
import { INLINE_FLAG, UNKNOWN_INTERPRETER_WRITE, UNKNOWN_SOURCE_WRITE } from './docs-session-constants.mts';
import { docsSessionState } from './docs-session-state.mts';
import { toPosix } from './docs-session-store.mts';
import type { HookInput, Prelude } from './docs-session-types.mts';
const require = createRequire(import.meta.url);
// The path words of a shell command with their places: each bare word holding a slash or a backslash, and each quoted
// span that holds one and a space, whole, since a folder name can hold a space.
function pathWords(command: string): { word: string, index: number }[] {
  const out = [...command.matchAll(/[^\s;|&<>()'"`]+/g)].filter((m) => /[\w.-][\\/][\w.-]/.test(m[0]))
    .map((m) => ({ word: m[0].replace(/^[^\w./~-]+|[,:]+$/g, '').replace(/:\d+(:\d+)?$/, ''), index: m.index }));
  try {
    for (const [from, to] of docsSessionState.shellReader?.quotedSpans(command) ?? []) {
      const word = command.slice(from, to).replace(/^['"]|['"]$/g, '');
      if (/ /.test(word) && /[\\/]/.test(word) && !word.includes('\n')) out.push({ word, index: from });
    }
  } catch { /* the bare words stand */ }
  return out;
}
// Where the shell stands at a place in a command: `cwd`, moved by each `cd` before it; null where that cannot be followed.
function shellPlace(command: string, cwd: string): (index: number) => string | null {
  const reader = docsSessionState.shellReader;
  if (!reader) return () => null;
  try {
    const { cds } = reader.scanShell(command, {});
    return (index) => reader.anchorAt(cds, index, cwd);
  } catch { return () => null; }
}
// What the tool is about to touch, project-relative.
export function toolPaths(input: HookInput, root: string): string[] {
  const t = input.tool_input || {};
  const out: string[] = [];
  for (const p of [t.file_path, t.path, t.relative_path, t.notebook_path]) if (typeof p === 'string' && p) out.push(p);
  if (typeof t.command === 'string') {
    const placed = shellPlace(t.command, typeof input.cwd === 'string' && input.cwd ? input.cwd : root);
    for (const { word, index } of pathWords(t.command)) {
      const at = placed(index);
      out.push(word, ...(at ? [path.resolve(at, word)] : []));
    }
  }
  return [...new Set(out.map((p) => toPosix(path.relative(root, path.resolve(root, p)))).filter((p) => p && p !== '..' && !p.startsWith('../') && !path.isAbsolute(p)))];
}
// The paths a shell command WRITES, not every path it mentions: shell-writes.mts's own reading (redirects, tee, in-place
// sed/perl, cp/mv, rm/mkdir/touch, an interpreter's script), so this hook and the guards never disagree on what a write is,
// plus the writers only a source project cares about (a migration, a scaffold, a patch, dd). A git `restore` or `checkout --` comes
// through that same reading (`gitPathWrites`, joined to `-C`), so a `restore --staged` (the index only) holds no stop, and its unnamed
// cases (a pathspec from a file or with magic, a `checkout` with no `--`) count no write, as the guards read them. `grep -n X src/... 2>/dev/null`
// writes nothing, and neither does `dotnet test tests/Api > run.log`. A write whose target cannot be named counts as a
// write under the first source root.
function projectWrites(command: string): string[] {
  const out: string[] = [];
  const flagged = (rest: string[], ...names: string[]): string => { const o = rest.findIndex((w) => names.includes(w)); return o >= 0 && rest[o + 1] ? (rest[o + 1] as string) : UNKNOWN_SOURCE_WRITE; };
  if (!docsSessionState.shellReader) return out;
  for (const g of docsSessionState.shellReader.gitCalls(command)) {
    if (g.sub === 'apply') out.push(UNKNOWN_SOURCE_WRITE);
  }
  for (const w of docsSessionState.shellReader.commandWords(command)) {
    if (w.name === 'dotnet' && w.argv[0] === 'new') out.push(flagged(w.argv, '-o', '--output'));
    else if (w.name === 'dotnet' && w.argv[0] === 'ef' && w.argv[1] === 'migrations' && /^(add|remove)$/.test(w.argv[2] || '')) out.push(flagged(w.argv, '-p', '--project'));
    else if (w.name === 'dd') { for (const a of w.argv) if (a.startsWith('of=')) out.push(a.slice(3)); }
  }
  return out;
}
// An interpreter write through a computed path is UNKNOWN_INTERPRETER_WRITE - a source write only under a root the command
// names (unknownRoots), where a patch or a migration with no project (UNKNOWN_SOURCE_WRITE) always is one; a `$NAME`
// target is expanded from the same command's assignment, and one still holding a `$` names no file - it filled
// COMPACT-STATE's 'files written' with `$S/demo.pw` and `$G` (audit 2026-10-10, sessions 5e550045, 5e550101).
const REMOVE_VERBS = new Set(['rm', 'unlink', 'rmdir']);
export const isUnknown = (t: unknown): boolean => t === UNKNOWN_SOURCE_WRITE || t === UNKNOWN_INTERPRETER_WRITE;
// The paths a command removes (`rm`, `unlink`, `rmdir`) and the paths it writes any other way, as written; a `$NAME`
// still unexpanded names none.
export function removedTargets(command: string): { removes: string[], others: string[] } {
  if (!docsSessionState.shellReader) return { removes: [], others: [] };
  const scan = docsSessionState.shellReader.scanShell(String(command), {});
  const spell = (t: { raw?: unknown }) => scan.expandVars(String(t.raw || '')).replace(/^['"]|['"]$/g, '').replace(/\/+$/, '');
  const named = scan.targets.filter((t) => !t.unknown).map((t) => ({ verb: t.verb, at: spell(t) })).filter((t) => t.at && !t.at.includes('$'));
  return { removes: named.filter((t) => REMOVE_VERBS.has(t.verb)).map((t) => t.at),
    others: [...named.filter((t) => !REMOVE_VERBS.has(t.verb)).map((t) => t.at), ...projectWrites(command)] };
}
export function writeTargets(command: string): string[] {
  if (!docsSessionState.shellReader) return [];
  const scan = docsSessionState.shellReader.scanShell(String(command), {});
  const out = scan.targets.map((t) => (t.unknown ? UNKNOWN_INTERPRETER_WRITE : scan.expandVars(String(t.raw || ''))))
    .filter((t) => t && !t.startsWith('/dev/null') && (isUnknown(t) || !t.includes('$')));
  return [...new Set([...out, ...projectWrites(command)])];
}
// The targets of a command that write or take away a whole TREE, in the spelling writeTargets gives them: a git restore or `checkout --` pathspec, the
// target of `rm` and `rmdir`, and the SOURCE of an `mv`. A folder above a source root that one of them names writes the root below it. The destination of
// an `mv` and a plain write into that folder (`cp a.txt src`, `mkdir src`) write nothing under the root.
export function coveringTargets(command: string): Set<string> {
  if (!docsSessionState.shellReader) return new Set();
  const scan = docsSessionState.shellReader.scanShell(String(command), {});
  const takesTree = (t: { covers?: boolean | undefined, verb?: unknown, what?: unknown }): boolean =>
    Boolean(t.covers) || t.what === 'a move OUT of another project' || /^(?:rm|rmdir|rimraf)$/i.test(String(t.verb || ''));
  return new Set(scan.targets.filter((t) => takesTree(t) && !t.unknown).map((t) => scan.expandVars(String(t.raw || ''))));
}
// Where each target is read from: the folder the shell stands in at the target's own place in the command (a `cd` before it moves it), from `cwd`. Keyed by the
// spelling writeTargets gives; one spelling can stand at two places, so each holds a list. A target whose `cd` cannot be followed (an unset variable) has no entry.
export function anchoredTargets(command: string, cwd: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (!docsSessionState.shellReader) return out;
  const reader = docsSessionState.shellReader;
  const scan = reader.scanShell(String(command), {});
  for (const t of scan.targets) {
    if (t.unknown) continue;
    const dir = reader.anchorAt(scan.cds, t.index, cwd);
    if (!dir) continue;
    const key = scan.expandVars(String(t.raw || ''));
    const list = out.get(key) ?? [];
    list.push(dir);
    out.set(key, list);
  }
  return out;
}
// The source roots a write the shell route could not name may land in: each root the command itself names as a path
// segment. A `node -e` writing to a computed `$TMP/final.json`, naming no root, writes no source (audit 2026-10-20 C25,
// 5e550004: held twice as 'Before changing src/*', five messages to clear). A root that is the project itself ('.', '')
// is named by every command, as before.
export function unknownRoots(command: string, roots: string[]): string[] {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return roots.filter((r) => {
    const x = String(r).replace(/^\.\//, '').replace(/\/+$/, '');
    return !x || x === '.' || new RegExp(`(?:^|[^\\w.-])${esc(x)}(?:/|[^\\w.-]|$)`).test(String(command));
  });
}
// U27-2 (usage audit 2026-11-03): an interpreter write through a computed path whose every path word - the words after an
// inline script and the path literals inside it - sits under a temp root (hook-prelude.mts tempRoots) and outside the
// project is a scratch write, never a source write: a scratchpad path holding 'src/' named a source root, so the copy was
// held, and its retry held again. A word holding `$` proves nothing, and with no path word the reading is as before.
export function scratchOnly(command: string, root: string, cwd: string | undefined): boolean {
  if (!docsSessionState.shellReader || typeof docsSessionState.shellReader.commandWords !== 'function') return false;
  let temps;
  try { temps = (require('./hook-prelude.mts') as Prelude).tempRoots(); } catch { return false; }
  const real = (p: string): string => {
    let at = path.resolve(cwd || root, p.replace(/^~(?=\/|$)/, process.env.HOME || process.env.USERPROFILE || '~'));
    const rest = [];
    for (let i = 0; i < 64 && !fs.existsSync(at) && path.dirname(at) !== at; i++) { rest.unshift(path.basename(at)); at = path.dirname(at); }
    try { at = fs.realpathSync.native(at); } catch { /* as resolved */ }
    return path.join(at, ...rest);
  };
  const under = (p: string, d: string): boolean => p === d || p.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
  const project = real(root);
  const pathy = (w: string): boolean => /[\\/]/.test(w) && !/^[a-z][\w+.-]*:\/\//i.test(w);
  const words: string[] = [];
  for (const w of docsSessionState.shellReader.commandWords(command)) {
    const at = w.argv.findIndex((a) => INLINE_FLAG.test(a));
    if (at < 0 || typeof w.argv[at + 1] !== 'string') continue;
    // a literal after `+` is a suffix joined to a path the script holds elsewhere, and one interpolating `${` is built at
    // run time: neither names a path by itself
    const script = (w.argv[at + 1] as string);
    for (const m of script.matchAll(/(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
      if (pathy((m[2] as string)) && !(m[2] as string).includes('${') && !/\+\s*$/.test(script.slice(0, m.index))) words.push((m[2] as string));
    }
    for (const a of w.argv.slice(at + 2)) if (!a.startsWith('-') && pathy(a)) words.push(a);
  }
  if (!words.length || words.some((x) => x.includes('$'))) return false;   // a shell `$` word: its value is unknown here
  return words.map(real).every((p) => !under(p, project) && temps.some((d) => under(p, d)));
}
// B16 (session audit 2026-11-27, S13 and S15): the plugin's own state - the data root, `.alfred/`, apart from its docs root, which
// holds the user's own docs (`layout.underStateOnly`, as rules-summary.mts reads it) - is no project change. A write whose targets all
// sit there draws no docs hold, and no path rule attaches to it. A target that is the unknown-write marker, or empty, is never
// state; a copy with no layout.mts, or an older one with no `underStateOnly`, reads none as state.
export function pluginStateOnly(targets: unknown, root: string): boolean {
  if (!layout || typeof layout.underStateOnly !== 'function' || !Array.isArray(targets) || !targets.length) return false;
  return targets.every((target) => typeof target === 'string' && target && !isUnknown(target) && layout!.underStateOnly(root, target.replace(/^['"]|['"]$/g, '')));
}
// The path words a stdin-script interpreter call names after its flags (`python3 -I - <path> <<'EOF'`): the heredoc body is
// not an argument, so a 'tests/' inside it names no path. A call with an inline script (`-e`, `-c`) names none here.
export function interpreterPathWords(command: string): string[] {
  if (!docsSessionState.shellReader || typeof docsSessionState.shellReader.commandWords !== 'function') return [];
  const words: string[] = [];
  for (const w of docsSessionState.shellReader.commandWords(command)) {
    if (w.argv.some((a) => INLINE_FLAG.test(a))) return [];
    // L1-17: a `--name=value` flag names its value as the next word would
    for (const word of w.argv) {
      const a = word.startsWith('--') ? word.replace(/^--[^=\s]*=/, '') : word;
      if (!a.startsWith('-') && /[\\/]/.test(a) && !/^[a-z][\w+.-]*:\/\//i.test(a)) words.push(a);
    }
  }
  return words;
}
export const relative = (root: string, paths: string[]): string[] => [...new Set(paths.map((p) => toPosix(path.relative(root, path.resolve(root, p.replace(/^['"]|['"]$/g, ''))))).filter((p) => p && p !== '..' && !p.startsWith('../') && !path.isAbsolute(p)))];
