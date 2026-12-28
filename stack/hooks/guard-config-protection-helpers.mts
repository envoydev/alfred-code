// guard-config-protection-helpers.mts - what the parts of guard-config-protection-command.mts share and that reads no state cell: the text an edit or a sed leaves, real paths, a copy's sources, an archive's bytes and entry names.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { ARCHIVE_MAX, EXPAND_ARCHIVE_PARAMS, EXPAND_VALUE_PARAMS, FOLDER_CHANGE, GLOB_SOURCES_MAX, HOOKS_OFF_KEY, PLUGIN_OFF_VERBS, PLUGIN_SCOPE_ORDER } from './guard-config-protection-constants.mts';
import type { Edit, PluginAct, Resolver, ToolInput } from './guard-config-protection-types.mts';

// The glob `find` reads for `-name` and `-path`, where `*` crosses a `/`. One it cannot build answers `unbuilt`, which
// each caller sets to the side that asks: it may name a guard, and it keeps nothing out. The parts between
// the stars are found one after the other, each at its first place: one pattern over all of them backtracks without end.
// With `isFolder` it is enough that a folder `value` stands in matches: the match may end at any of its slashes.
export function findGlob(glob: string, value: string, isFolder = false, unbuilt = true): boolean {
  const parts = [''];
  for (const [token] of glob.matchAll(/\[[^\][]*\]|\*+|[^*[]+|\[/g)) {
    if (token.startsWith('*')) parts.push('');
    else parts[parts.length - 1] += token.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\?/g, '.').replace(/\[!/g, '[^');
  }
  const last = parts.length - 1;
  let from = 0;
  try {
    return parts.every((part, i) => {
      const end = isFolder ? '(?=/|$)' : '$';
      const found = new RegExp(`${i ? '' : '^'}(?:${part})${i === last ? end : ''}`, 'gi');
      found.lastIndex = from;
      const isThere = found.test(value);
      from = found.lastIndex;
      return isThere;
    });
  } catch { return unbuilt; }
}
// Whether the `-path` tests of a `find` still take `file`: one of those that must match does, and none that keeps it out.
// A pruned folder keeps out what stands in it.
export function findTakes(paths: ReadonlyArray<{ glob: string; isOut: boolean; isPruned: boolean }>, file: string): boolean {
  const isKeptOut = paths.some((p) => p.isOut && findGlob(p.glob, file, p.isPruned, false));
  const wanted = paths.filter((p) => !p.isOut);
  return !isKeptOut && (!wanted.length || wanted.some((p) => findGlob(p.glob, file)));
}
// JSONC's comments and trailing commas removed OUTSIDE strings. Two string-aware passes, so a `//` or `/*` inside a
// string (`"https://..."`) and a `,}` inside one stay text. A string ends at its closing quote or, unterminated, at
// the line's end (JSON allows no raw newline in one), so a torn string swallows no later line. The result may still not
// parse (a truncated file); the caller then reads the pairs.
export function stripJsonc(text: string): string {
  const stringEnd = (s: string, i: number): number => { let j = i + 1; while (j < s.length && s[j] !== '"' && s[j] !== '\n') j += s[j] === '\\' ? 2 : 1; return Math.min(j + 1, s.length); };
  let bare = '';
  for (let i = 0; i < text.length;) {
    if (text[i] === '"') { const j = stringEnd(text, i); bare += text.slice(i, j); i = j; continue; }
    if (text.startsWith('//', i)) { const j = text.indexOf('\n', i); i = j < 0 ? text.length : j; continue; } // the newline stays
    if (text.startsWith('/*', i)) { const j = text.indexOf('*/', i + 2); bare += ' '; i = j < 0 ? text.length : j + 2; continue; }
    bare += text[i++];
  }
  let out = '';
  for (let i = 0; i < bare.length;) {
    if (bare[i] === '"') { const j = stringEnd(bare, i); out += bare.slice(i, j); i = j; continue; }
    // a comma whose next non-blank character closes an object or array is a trailing comma
    if (bare[i] === ',') {
      let j = i + 1;
      while (j < bare.length && /\s/.test(bare[j] as string)) j++;
      if (bare[j] === '}' || bare[j] === ']') { i++; continue; }
    }
    out += bare[i++];
  }
  return out;
}

// The text the call leaves. An edit is judged on the WHOLE file it leaves: a fragment can cut a setting in half
// (`<TreatWarningsAsErrors>` -> `<TreatWarningsAsErrors Condition="false">` names no closing tag, so neither side read a
// pair - audit 2026-10-08). An old_string the file does not hold falls back to the fragments (`applied: false`), the edit
// Claude Code will refuse anyway. A file with CRLF line ends is matched as the tools match it, each line end read as LF: an
// edit over two lines of one fell back to its fragments, so a dropped core key and a new allow-list entry went unread
// (audit 2026-12-25). null when the file cannot be read.
const asLf = (text: string): string => text.replace(/\r\n/g, '\n');
export function appliedChange(ti: ToolInput, abs: string): { before: string, after: string, applied: boolean } | null {
  const edits: Edit[] = Array.isArray(ti.edits) ? ti.edits : [{ old_string: ti.old_string, new_string: ti.new_string, replace_all: ti.replace_all }];
  const whole = typeof ti.content === 'string';
  let text;
  try { text = asLf(fs.readFileSync(abs, 'utf8')); } catch { return null; }
  let applied: string | null = whole ? (ti.content as string) : text;
  for (const e of whole ? [] : edits) {
    const o = e && typeof e.old_string === 'string' ? asLf(e.old_string) : '';
    if (!o || !applied.includes(o)) { applied = null; break; }
    const n = e && typeof e.new_string === 'string' ? asLf(e.new_string) : '';
    applied = e.replace_all ? applied.split(o).join(n) : applied.replace(o, () => n);
  }
  if (applied !== null) return { before: text, after: applied, applied: true };
  return { before: edits.map((e) => (e && e.old_string) || '').join('\n'), after: edits.map((e) => (e && e.new_string) || '').join('\n'), applied: false };
}
// The text every `s` script the command carries leaves of `before` ({ text, applied } - applied counts the scripts), or
// null when one cannot be compiled. The guard switch-off half (SYS-01) reads an in-place edit so.
export function sedApplied(command: string, before: string): { text: string, applied: number } | null {
  const ere = /(?:^|\s)-(?:[a-zA-Z]*[Er][a-zA-Z]*)\b/.test(command) || /\bperl\b/.test(command);
  const toJs = (re: string) => (ere ? re : re.replace(/\\([(){}+?|])|([(){}+?|])/g, (m, esc, bare) => (esc ? esc : `\\${bare}`)));
  const repl = (r: string) => r.replace(/\\(\d)|\\&|&|\$/g, (m, d) => (d ? `$${d}` : m === '\\&' ? '&' : m === '&' ? '$&' : '$$'));
  const addr = '(\\d+|\\$|\\/(?:[^/\\\\]|\\\\.)*\\/)';
  const SCRIPT = new RegExp(`^${addr}?(?:,${addr})?\\s*s([/|#,:@!])((?:(?!\\3)[^\\\\]|\\\\.)*)\\3((?:(?!\\3)[^\\\\]|\\\\.)*)\\3([gip0-9]*)$`);
  const words = (command.match(/'[^']*'|"(?:[^"\\]|\\.)*"|\S+/g) || []).map((w) => w.replace(/^['"]|['"]$/g, ''));
  let text = before;
  let applied = 0;
  for (const w of words) {
    for (const part of w.split(/;\s*/)) {
      const m = SCRIPT.exec(part.trim());
      if (!m) continue;
      let pat;
      let from: number | RegExp | null = null;
      let to: number | RegExp | null = null;
      try {
        pat = new RegExp(toJs(m[4] as string), `${(m[6] as string).includes('g') ? 'g' : ''}${/[iI]/.test(m[6] as string) ? 'i' : ''}`);
        const at = (a: string | undefined) => (a === undefined ? null : /^\d+$/.test(a) ? Number(a) : a === '$' ? Infinity : new RegExp(toJs(a.slice(1, -1))));
        from = at(m[1]); to = at(m[2]);
      } catch { return null; }
      const lines = text.split('\n');
      let inRange = false;
      const hit = (spec: number | RegExp, i: number, line: string) => (typeof spec === 'number' ? (spec === Infinity ? i === lines.length - 1 : i + 1 === spec) : spec.test(line));
      text = lines.map((line, i) => {
        let on;
        if (from === null) on = true;
        else if (to === null) on = hit(from, i, line);
        else { if (!inRange && hit(from, i, line)) { inRange = true; on = true; } else if (inRange) { on = true; if (hit(to, i, line)) inRange = false; } else on = false; }
        return on ? line.replace(pat, repl(m[5] as string)) : line;
      }).join('\n');
      applied += 1;
    }
  }
  return { text, applied };
}

// Both sides as REAL paths: the same file spelled through a symlinked root read as outside (audit 2026-10-08). A file not
// created yet resolves through its deepest existing folder, the rest re-attached: left as spelled, a short 8.3 parent
// (RUNNER~1) or a symlinked one read as outside a root that resolved long (3.6.0 CI).
const climbed = (p: string): string => {
  const abs = path.resolve(p);
  const rest: string[] = [];
  for (let dir = abs; ;) {
    try { return path.join(fs.realpathSync.native(dir), ...rest); } catch { /* keep climbing */ }
    const up = path.dirname(dir);
    if (up === dir) return abs;
    rest.unshift(path.basename(dir));
    dir = up;
  }
};
// The plain spelling of a macOS data-volume path (layout-data-volume.mts), which realpath keeps as given. Loaded here and not
// imported: this guard's entry has no answer for a load that throws, so a missing file must leave it judging as it did.
let plain = (p: string): string => p;
try { plain = (createRequire(import.meta.url)('./layout-data-volume.mts') as typeof import('./layout-data-volume.mts')).withoutDataAlias; } catch { /* the long spelling is read as its own place */ }
// Each path is asked of the disk once: a hook process judges one call, nothing moves under it, and one long command can
// name the same path in every word.
const resolved = new Map<string, string>();
export const real = (p: string): string => {
  const abs = path.resolve(p);
  let out = resolved.get(abs);
  if (out === undefined) resolved.set(abs, (out = plain(climbed(abs))));
  return out;
};
// Case folds on win32 and on darwin (APFS and HFS+ fold case by default), so a case variant of a watched name is the same file there (whole-branch review C3).
export const foldCase = (p: unknown): string => (process.platform === 'win32' || process.platform === 'darwin' ? String(p).toLowerCase() : String(p));
// The off-list key as the hooks read it: on win32 the environment is case-insensitive, so `alfred_code_hooks_off` is the
// same variable (review fix pass run B m8) - every spelling is read and their guards united.
export const offListText = (env: Record<string, unknown>): string => Object.keys(env).filter((k) => (process.platform === 'win32' ? k.toUpperCase() === HOOKS_OFF_KEY : k === HOOKS_OFF_KEY))
  .map((k) => (env[k] == null ? '' : String(env[k]))).join(',');
// A source word as the shell hands it on: [abs, ...] (a glob in its last name expanded, dotfiles only for a pattern
// opening with a dot), or null when the shell computes it.
export function sourcesOf(word: string, resolveWord: Resolver): string[] | null {
  const abs = resolveWord(word);
  if (!abs) return null;
  if (!/[*?[]/.test(word)) return [abs];
  const dir = path.dirname(abs);
  if (/[*?[]/.test(dir)) return null;
  const pat = path.basename(abs);
  const re = new RegExp(`^${pat.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.').replace(/\\\[!/g, '[^').replace(/\\\[/g, '[')}$`);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const hits = names.filter((n) => (pat.startsWith('.') || !n.startsWith('.')) && re.test(n));
  return hits.length > GLOB_SOURCES_MAX ? null : hits.map((n) => path.join(dir, n));
}
// An archive file's bytes, or null when it is no file, is past ARCHIVE_MAX or cannot be read.
export function archiveBytes(file: string): Buffer | null {
  let st = null;
  try { st = fs.statSync(file); } catch { return null; }
  if (!st.isFile() || st.size > ARCHIVE_MAX) return null;
  try { return fs.readFileSync(file); } catch { return null; }
}
// An entry's name as it lands under the destination ('/'-joined, `./` and a leading `/` dropped, `strip` leading parts
// cut), folded like the watched paths; null when the strip leaves nothing.
export function entryKey(name: unknown, strip: number, junk: unknown): string | null {
  let parts = String(name).replace(/\\/g, '/').split('/').filter((s) => s && s !== '.');
  if (junk) parts = parts.slice(-1);
  if (strip > 0) { if (parts.length <= strip) return null; parts = parts.slice(strip); }
  return parts.length ? foldCase(parts.join('/')) : null;
}
// Expand-Archive's words as the unzip argv extractLanded reads: its archive, from -Path / -LiteralPath or else its first
// positional word (learn.microsoft.com, Expand-Archive: [-Path] <String> [[-DestinationPath] <String>]); none when unnamed.
export function expandArchiveAsUnzip(argv: string[]): string[] {
  const positional: string[] = [];
  let archive = null;
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    if (!word) continue;
    if (!word.startsWith('-')) { positional.push(word); continue; }
    const colon = word.indexOf(':');
    const name = (colon === -1 ? word.slice(1) : word.slice(1, colon)).toLowerCase();
    const inline = colon === -1 ? null : word.slice(colon + 1);
    if (EXPAND_ARCHIVE_PARAMS.has(name)) { archive = inline !== null ? inline : argv[++i] || null; continue; }
    if (EXPAND_VALUE_PARAMS.has(name) && inline === null) i += 1;
  }
  const source = archive !== null ? archive : positional[0];
  return source ? [source] : [];
}
// Numbers the folder each part of a command line runs in, parts given in order with their quoted text masked: a folder change
// starts a new number, and one made in a subshell ends with it. A folder is never followed: `cd -` and `popd` start a new one too.
export function folderNumbers(): (part: string) => number {
  const outside: number[] = [];
  let folder = 0;
  let made = 0;
  const parens = (text: string) => { for (const ch of text) { if (ch === '(') outside.push(folder); else if (ch === ')') folder = outside.pop() ?? folder; } };
  return (part) => {
    const lead = (/^[\s({&!]*/.exec(part) as RegExpExecArray)[0].length;
    parens(part.slice(0, lead));
    if (FOLDER_CHANGE.test(part)) folder = made += 1;
    const here = folder;
    parens(part.slice(lead));
    return here;
  };
}
// Whether the acts of one command line can leave a core off that is on, run in order on what each scope says of it (`held`: true,
// false, undefined where it names none, null where its file does not parse). With no `--scope`, a `disable` or `enable` takes the
// first of local, project and user that names the core, `disable --all` too, and the other verbs take user. An `enable` gives nothing
// back where no scope from its own down names the core: after an `uninstall` it writes true at user and installs nothing. The scopes
// are in code.claude.com/docs/en/plugins/cli-reference; what `--all` and that `enable` write was measured on 2.1.358, 2026-12-27.
// What gives the core back counts where it runs once the removal has worked - the operator before it, a pipe's apart, is `&&`, `;`
// or a new line - and, where a removal ran in another folder, at the user scope alone. System audit 2026-12-27: a bare `disable`
// was read at user and passed with the core on at local.
export function endsOff(acts: PluginAct[], seps: string[], held: Map<string, boolean | null | undefined>): boolean {
  const isOn = () => [...held.values()].find((value) => typeof value === 'boolean') === true;
  const naming = (from = 0) => PLUGIN_SCOPE_ORDER.slice(from).filter((scope) => held.get(scope) !== undefined);
  if (!isOn()) return false;
  let last: PluginAct | null = null;
  const away: number[] = [];
  for (const act of acts) {
    const bare = act.verb === 'disable' || act.verb === 'enable' ? naming()[0] : 'user';
    if (PLUGIN_OFF_VERBS.has(act.verb)) {
      const scope = act.given ?? bare;
      if (scope !== undefined && held.has(scope)) held.set(scope, act.verb === 'disable' ? false : undefined);
      last = act;
      away.push(act.folder);
      continue;
    }
    const joins = last ? seps.slice(last.at, act.at) : [];
    while (joins.at(-1) === '|') joins.pop();
    if (last && !/^(?:&&|[;\n])$/.test(joins.at(-1) ?? '')) continue;
    const moved = away.some((folder) => folder !== act.folder);
    const scope = act.given ?? (moved ? 'user' : bare);
    if (scope === undefined || !held.has(scope) || (moved && scope !== 'user')) continue;
    if (act.verb === 'install' || naming(PLUGIN_SCOPE_ORDER.indexOf(scope)).length) held.set(scope, true);
    if (isOn()) away.length = 0;
  }
  return !isOn();
}
