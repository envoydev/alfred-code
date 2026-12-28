// guard-read-whole-file-size.mts - the disk reads of guard-read-whole-file-command.mts: the line and byte counts of a path sized by its anchors, and of a glob, a loop and a find by what each names.
// A part of that command: it reads the run's cell and keeps no state of its own.
import fs, { type Dirent } from 'node:fs';
import os from 'node:os';
import pathMod from 'node:path';
import { isVar, wordOf, wordsIn } from './guard-read-whole-file-base.mts';
import { ARRAY, BARE_CD, BIG_BYTES, BLOCK_CLOSERS, BLOCK_OPENERS, FIND_TESTS, GATED_EXT, GLOB_SIZE_CAP, MOVE_WORD, NAMED_FIND_CAP, PLAIN_PATH, THRESHOLD, UNCOUNTED_BYTES, CAT_FIND, EXEC_OR_XARGS, FIND_NAME } from './guard-read-whole-file-constants.mts';
import { guardReadWholeFileState } from './guard-read-whole-file-state.mts';
import { shellWordsOf } from './guard-read-whole-file-verbs.mts';

// The path behind every link, or the path as given where nothing is there.
export const realPathOf = (p: string): string => { try { return fs.realpathSync(p); } catch { return p; } };
export const lineCountOf = (p: string): number => {
  // Lines, not newline-split pieces: a final newline ends the last line, it does not start another -
  // counted as one, a 200-line file sat one over the threshold it is on.
  try { const t = fs.readFileSync(p, 'utf8'); return t ? t.replace(/\n$/, '').split('\n').length : 0; } catch { return 0; }
};
// A `VAR=value` set in the SAME command is knowable - expand those before giving up on a target.
export const assignsOf = (cmd: unknown): Map<string, string> => {
  const m: Map<string, string> = new Map();
  for (const a of String(cmd).matchAll(/(?:^|&&|\|\||;|\n|\s)([A-Za-z_]\w*)=("[^"]*"|'[^']*'|[^\s;&|]+)/g))
    m.set((a[1] as string), (a[2] as string).replace(/^["']|["']$/g, ''));
  return m;
};
// So are a leading `~`, `$HOME` and `$PWD`, which the shell itself sets: `cat ~/app/big.ts` was sized as a folder named `~`.
const homeOf = (): string => { try { return os.homedir(); } catch { return ''; } };
export const expandWith = (assigns: Map<string, string>, s: unknown): string => String(s).replace(/^~(?=[\\/]|$)/, (m) => homeOf() || m)
  .replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (m, br, bare) => {
    const name = br || bare;
    return assigns.get(name) ?? ((name === 'HOME' && homeOf()) || (name === 'PWD' && guardReadWholeFileState.here) || m);
  });
// The folders a relative name is tried in: the one the shell stands in where it is named, then the anchors. The project
// came first until this order, so `cd packages/b && cat index.ts` was judged by the `index.ts` of the project root.
const foldersOf = (): string[] => (guardReadWholeFileState.here ? [guardReadWholeFileState.here, ...guardReadWholeFileState.anchorDirs] : guardReadWholeFileState.anchorDirs);
// The byte size of a possibly-relative path, anchored like the line count; 0 when it is no regular file.
export const sizeOf = (raw: string): number => {
  if (guardReadWholeFileState.VIRTUAL.has(raw)) return (guardReadWholeFileState.VIRTUAL.get(raw) as { lc: number, bytes: number }).bytes;
  const p = guardReadWholeFileState.nativePath(raw);
  for (const abs of pathMod.isAbsolute(p) ? [p] : foldersOf().map((d) => pathMod.join(d, p))) {
    try { const st = fs.statSync(abs); return st.isFile() ? st.size : 0; } catch { /* next anchor */ }
  }
  return 0;
};
export const resolveLineCount = (raw: string): { lc: number, resolved: boolean } => {
  if (guardReadWholeFileState.VIRTUAL.has(raw)) return { lc: (guardReadWholeFileState.VIRTUAL.get(raw) as { lc: number, bytes: number }).lc, resolved: true };
  const p = guardReadWholeFileState.nativePath(raw);
  if (pathMod.isAbsolute(p)) return { lc: lineCountOf(p), resolved: true };
  for (const d of foldersOf()) {
    const abs = pathMod.join(d, p);
    if (fs.existsSync(abs)) return { lc: lineCountOf(abs), resolved: true };
  }
  return { lc: 0, resolved: false };
};
// The path a possibly-relative target names on disk, anchored the same way, or null when nothing is there.
export const resolvedPath = (raw: string): string | null => {
  const p = guardReadWholeFileState.nativePath(raw);
  for (const abs of pathMod.isAbsolute(p) ? [p] : foldersOf().map((d) => pathMod.join(d, p))) if (fs.existsSync(abs)) return abs;
  return null;
};
// The first file a `find <start ...> -name|-iname <literal>` names that is too big to print whole, sized like a `cat` of it
// (audit 2026-10-20 H7: `find src -name big.ts -exec cat {} \;` printed a 900-line file unsized): a gated extension past
// THRESHOLD lines, any other past BIG_BYTES. The start points are the words after `find` up to its first expression word,
// anchored like any target; the walk skips `.git` and `node_modules` and stops judging past NAMED_FIND_CAP entries.
export function namedFindOverCap(text: string, name: string, folded: boolean): { file: string, why: string } | null {
  const words = wordsIn(text.replace(/^[\s\S]*?\bfind\b/, ''));
  const starts: string[] = [];
  for (const w of words) {
    if (/^[-(!\\|;&]/.test(w)) { if (/^-[HLP]$/.test(w)) continue; break; }
    starts.push(expandWith(new Map(), wordOf(w)));
  }
  const roots: string[] = [];
  for (const start of starts.length ? starts : ['.']) {
    const root = isVar(start) ? null : resolvedPath(start);
    if (root) roots.push(root);
  }
  const found = walkNamed(roots, name, folded);
  return found === 'unsure' ? null : found;
}
// The walk itself. 'unsure' when it could not see every entry (past the cap, a folder it cannot list): a caller that
// lets a command through on a clean walk must not take that for one. With `all`, every match is printed by one command,
// so `node_modules` is walked too and the matches are summed against the cap; else the first match past it answers.
export function walkNamed(roots: string[], name: string, folded: boolean, all = false): { file: string, why: string } | 'unsure' | null {
  const want = folded ? name.toLowerCase() : name;
  let seen = 0;
  let unsure = false;
  let count = 0;
  let lines = 0;
  let bytes = 0;
  const together = (file: string, total: string, cap: string) => ({ file, why: `${total}${count > 1 ? ` with ${count - 1} more of that name` : ''}, past the ${cap} cap` });
  for (const root of roots) {
    const stack = [root];
    while (stack.length) {
      const dir = (stack.pop() as string);
      let entries: Dirent[] = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { unsure = true; continue; }
      for (const e of entries) {
        if (++seen > NAMED_FIND_CAP) return 'unsure';
        const p = pathMod.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== '.git' && (all || e.name !== 'node_modules')) stack.push(p); continue; }
        if ((folded ? e.name.toLowerCase() : e.name) !== want) continue;
        let size = 0;
        try { size = fs.statSync(p).size; } catch { unsure = true; continue; }
        count++;
        if (GATED_EXT.test(p)) {
          const lc = size > UNCOUNTED_BYTES ? Infinity : lineCountOf(p);
          lines = all ? lines + lc : lc;
          if (lines > THRESHOLD) return together(p, lines === Infinity ? 'over 8MB' : `${lines} lines`, `${THRESHOLD}-line`);
        } else {
          bytes = all ? bytes + size : size;
          if (bytes > BIG_BYTES) return together(p, `${bytes} bytes`, `${BIG_BYTES}-byte`);
        }
      }
    }
  }
  return unsure ? 'unsure' : null;
}
// A listing substitution that is one find for one literal name, with the folders it searches - or null, and the caller
// keeps it a sweep. Null whenever the find could print anything else, or a folder it searches is not known for certain:
// a second substitution, an operator or any test or action outside the list, a `-o` or negation, a markdown name (one
// per skill folder), an unknown folder at the call (`base`), or a start point that is no plain existing directory.
// Where each opener and each closer stands, outside quotes; a line of an array (`a=(` ... `)`) closes nothing.
function blocksOf(command: string, inQuotes: (i: number) => boolean): { opened: number[], closed: number[] } {
  const arrays = [...command.matchAll(ARRAY)].map((m) => [m.index, m.index + m[0].length] as const);
  const places = (words: RegExp): number[] => [...command.matchAll(words)].map((m) => m.index).filter((i) => !inQuotes(i));
  let k = 0;
  const closed = places(BLOCK_CLOSERS).filter((i) => {
    while (k < arrays.length && (arrays[k] as readonly [number, number])[1] <= i) k++;
    return k === arrays.length || (arrays[k] as readonly [number, number])[0] > i;
  });
  return { opened: places(BLOCK_OPENERS), closed };
}
// How many of the sorted places stand before `index`.
function countBefore(places: number[], index: number): number {
  let low = 0;
  let high = places.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((places[mid] as number) < index) low = mid + 1;
    else high = mid;
  }
  return low;
}
// The folder the shell stands in at `index` of the command, as shell-writes.mts's scan follows its `cd`s, or null where
// it cannot be trusted: no scan, a call inside a quoted script or a heredoc body, a `cd` that may not have run (inside an
// open block or subshell, or after `||`, `&&`, `|` or a keyword, on its line or the one above) or that moves only a
// pipeline stage or a background job, a bare `cd`, or one it cannot follow.
export function baseAt(command: string, index: number, cwd: string): string | null {
  const shell = guardReadWholeFileState.shellWrites;
  if (!shell) return null;
  const scan = shell.scanShell(command, {});
  if (scan.inQuotes(index) || scan.command.slice(index, index + 3) !== command.slice(index, index + 3)) return null;
  if (BARE_CD.test(scan.command.slice(0, index))) return null;
  if ((command.slice(0, index).match(MOVE_WORD)?.length ?? 0) !== scan.cds.filter((cd) => cd.index < index).length) return null;
  let blocks: { opened: number[], closed: number[] } | undefined;
  for (const cd of scan.cds) {
    if (cd.index >= index || (cd.end !== undefined && cd.end < index)) continue; // later, or in a subshell already closed
    if (!Number.isInteger(cd.index)) return null; // a move inside a carried script, such as an `eval`
    blocks ??= blocksOf(scan.command, scan.inQuotes);
    if (cd.end !== undefined || countBefore(blocks.opened, cd.index) > countBefore(blocks.closed, cd.index)) return null;
    // read backwards from the `cd`: a pattern anchored at the end would walk every blank run of a long command once per blank
    let at = cd.index;
    while (at > 0 && (scan.command[at - 1] === ' ' || scan.command[at - 1] === '\t')) at--;
    if (at > 0 && scan.command[at - 1] !== ';' && scan.command[at - 1] !== '\n') return null;
    while (at > 0 && /\s/.test(scan.command[at - 1] as string)) at--;
    if (/(?:&&|\|&?)$/.test(scan.command.slice(Math.max(0, at - 2), at))) return null;
    if (/^[^;&|\n()]*(?:(?<!\|)\|(?!\|)|(?<!&)&(?!&))/.test(scan.command.slice(cd.index))) return null;
  }
  return shell.anchorAt(scan.cds, index, cwd, (t) => guardReadWholeFileState.nativePath(shell.unquote(t)));
}
export function soleNamedFind(seg: string, match: string, base: string | null): { name: string, folded: boolean, roots: string[] } | null {
  if (base === null) return null;
  const body = match.match(/(\$\(|`)\s*find\s([\s\S]*)([)`])$/);
  if (!body || (body[1] === '`') !== (body[3] === '`') || /\$\(|`|<\(/.test(seg.replace(match, ''))) return null;
  const words = (body[2] as string).replace(/\s2>[ \t]*\/dev\/null(?=\s|$)/g, ' ').trim().split(/\s+/);
  if (!words.every((w) => /^(?:'[^']*'|"[^"$\\]*"|[^'"$\\;&|<>(),!{}]+)$/.test(w))) return null;
  const plain = words.map((w) => w.replace(/^["']|["']$/g, ''));
  let i = 0;
  while (i < plain.length && !(plain[i] as string).startsWith('-')) i++;
  const starts = i ? plain.slice(0, i) : ['.'];
  const names: Array<{ name: string, folded: boolean }> = [];
  for (; i < plain.length; i += 2) {
    const test = plain[i] as string;
    const value = plain[i + 1];
    if (!FIND_TESTS.has(test) || value === undefined) return null;
    if (test === '-name' || test === '-iname') names.push({ name: value, folded: test === '-iname' });
  }
  const only = names.length === 1 ? names[0] : undefined;
  if (!only || !only.name || /[*?[\]]/.test(only.name) || /\.md\b/i.test(only.name)) return null;
  const roots: string[] = [];
  for (const start of starts) {
    if (!PLAIN_PATH.test(start)) return null;
    const root = pathMod.resolve(base, guardReadWholeFileState.nativePath(start));
    try { if (!fs.statSync(root).isDirectory()) return null; } catch { return null; }
    roots.push(root);
  }
  return { ...only, roots };
}
// The files a glob names, expanded one path segment at a time the way the shell does (a dotfile only for a segment
// opening with a dot), from the first anchor holding its literal head. Null when it cannot be sized: `**`, a bracket
// class the regex cannot take, a head no anchor holds, or past GLOB_SIZE_CAP entries read (audit 2026-10-20 C28: `WindowsServices/*/Program.cs`,
// a glob in a folder name, was denied as a sweep over two small entry points).
export function globFiles(p: string): string[] | null {
  if (p.includes('**')) return null;
  const parts = p.split('/');
  const first = parts.findIndex((s) => /[*?[]/.test(s));
  if (first < 0) return null;
  const head = parts.slice(0, first).join('/');
  const root = pathMod.isAbsolute(p) ? (head || '/') : foldersOf().map((d) => pathMod.join(d, head)).find((d) => fs.existsSync(d));
  if (!root) return null;
  let level = [root];
  let read = 0;
  for (let k = first; k < parts.length; k++) {
    const seg = parts[k];
    if (!seg) continue;
    const next: string[] = [];
    if (!/[*?[]/.test(seg)) { for (const d of level) { const q = pathMod.join(d, seg); if (fs.existsSync(q)) next.push(q); } level = next; continue; }
    let re;
    try { re = new RegExp(`^${seg.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\[!/g, '[^')}$`); } catch { return null; }
    for (const d of level) {
      let names: string[] = [];
      try { names = fs.readdirSync(d); } catch { continue; }
      read += names.length;
      if (read > GLOB_SIZE_CAP) return null;
      for (const n of names) if (re.test(n) && (seg.startsWith('.') || !n.startsWith('.'))) next.push(pathMod.join(d, n));
    }
    level = next;
  }
  return level;
}
// Do these files together print no more than one cat the size gate lets through (THRESHOLD lines, BIG_BYTES bytes)?
export function smallFiles(files: string[]): boolean {
  let lines = 0; let bytes = 0;
  for (const f of files) {
    let st;
    try { st = fs.statSync(f); } catch { continue; }
    if (!st.isFile()) continue;
    bytes += st.size;
    lines += lineCountOf(f);
    if (lines > THRESHOLD || bytes > BIG_BYTES) return false;
  }
  return true;
}
// The files `cat <dir>/$f<ext>` prints over a loop's literal words, or null where the guard cannot name every one (audit of
// 2026-12-27: a loop over three small preference files that a skill has the run read was denied as a sweep). Null for a list
// word or an operand with anything the shell expands besides the loop variable, a body that sets the variable or moves the
// shell, a `cd` past the start of the command, and a name with no file behind it.
export function builtLoopFiles(command: string, list: string, variable: string, operand: string, body: string): string[] | null {
  const words = list.replace(/[;\s]+$/, '').trim().split(/\s+/);
  if (!words.every((w) => /^[\w.\/-]+$/.test(w))) return null;
  const built = new RegExp(`^(?:-\\w+\\s+)*("?)([\\w./-]*)\\$(?:\\{${variable}\\}|${variable}(?!\\w))([\\w./-]*)\\1$`).exec(operand);
  // `<dir>/$f<ext>`: a variable that opens the path names a folder, never a file in one that is named
  if (!built || !(built[2] as string).includes('/')) return null;
  if (new RegExp(`(?<![\\w$])${variable}\\+?=|\\b(?:read|cd|pushd|popd|eval|source|printf\\s+-v)\\b`).test(body)) return null;
  if (guardReadWholeFileState.unfollowedCd || /(?!^)(?:^|[;&|\n({])[ \t]*(?:cd|pushd|popd)\b/.test(command.trimStart())) return null;
  const base = guardReadWholeFileState.here || guardReadWholeFileState.payload.cwd || guardReadWholeFileState.anchorDirs[0] || process.cwd();
  const files = words.map((w) => pathMod.resolve(base, guardReadWholeFileState.nativePath(`${built[2]}${w}${built[3]}`)));
  return files.every((file) => { try { return fs.statSync(file).isFile(); } catch { return false; } }) ? files : null;
}
// Whether the one `find <dirs> -name <literal> -exec cat {} \;` (or `+`) of a command prints no more than one cat the size gate
// lets through (audit of 2026-12-27: a find that prints a skill's reference file was denied as a sweep): literal folders, one
// name with no glob character, no other test but `-type f` and `-maxdepth`. False where the guard cannot find every file
// itself: a folder it cannot name, list or place, or more than GLOB_SIZE_CAP entries under them.
export function smallNamedFind(command: string): boolean {
  if ((command.match(EXEC_OR_XARGS) || []).length !== 1 || guardReadWholeFileState.unfollowedCd || /(?!^)(?:^|[;&|\n({])[ \t]*(?:cd|pushd|popd)\b/.test(command.trimStart())) return false;
  const found = CAT_FIND.exec(command);
  if (!found) return false;
  const tests = [...(found[2] as string).matchAll(FIND_NAME)];
  if (tests.length !== 1) return false;
  const [, folded, quoted] = tests[0] as RegExpExecArray;
  const name = (quoted as string).replace(/^["']|["']$/g, '');
  const want = folded ? name.toLowerCase() : name;
  const base = guardReadWholeFileState.here || guardReadWholeFileState.payload.cwd || guardReadWholeFileState.anchorDirs[0] || process.cwd();
  const stack = (found[1] as string).trim().split(/\s+/).map((dir) => pathMod.resolve(base, guardReadWholeFileState.nativePath(dir)));
  const files: string[] = [];
  for (let seen = 0; stack.length;) {
    const dir = stack.pop() as string;
    let entries: Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
    for (const e of entries) {
      if (++seen > GLOB_SIZE_CAP) return false;
      if (e.isDirectory()) stack.push(pathMod.join(dir, e.name));
      else if ((folded ? e.name.toLowerCase() : e.name) === want) files.push(pathMod.join(dir, e.name));
    }
  }
  return smallFiles(files);
}
// A loop's `in` list the guard can size: literal paths, and globs `globFiles` expands (no `**`; a glob in a folder name
// too since audit 2026-10-20 C28), with no substitution or variable. True when every file it names together prints no more than one cat the size gate
// lets through - at most THRESHOLD lines and BIG_BYTES bytes in all - so the loop is no sweep: a loop over four small
// files, and one over two named task cards, were denied and the next calls cat the same files whole (audit
// 2026-10-10, sessions 5e550033 and 5e550042).
export function smallLiteralLoop(list: string): boolean {
  if (/[$`(<]/.test(list)) return false;
  const words = shellWordsOf(list.replace(/[;\s]+$/, '')).filter(Boolean);
  if (!words.length) return false;
  const files: string[] = [];
  for (const w of words) {
    const p = guardReadWholeFileState.nativePath(w);
    if (!/[*?[]/.test(p)) { const at = resolvedPath(p); if (at) files.push(at); else if (guardReadWholeFileState.unfollowedCd) return false; continue; }
    const matched = globFiles(p);
    if (!matched) return false; // a glob the guard cannot expand cannot be sized
    for (const file of matched) files.push(file);
  }
  return smallFiles(files);
}
