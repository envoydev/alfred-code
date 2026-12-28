// guard-secret-value-scan.mts - the shell route and the file routes of the call - the words a command names, the stores it carries and the refusals it gives.
// Moved out of guard-secret-value-command.mts unchanged (file-splits plan, task A8); its functions include shellEntries, namedBy, storeCarry and walkCredentialFile.
import fs from 'node:fs';
import pathMod from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { guardSecretValueState } from './guard-secret-value-state.mts';
import type { ParsedShell, Payload, ShellEntry, ShortLink, ToolInput } from './guard-secret-value-types.mts';
import { ENTRY_FILE } from './guard-secret-value-base.mts';
import { appendRow } from './guard-secret-value-collect.mts';
import { filesNamed, loadedWords, onlyLists, unledNames } from './guard-secret-value-named.mts';
import { anchorDirs, candidatePaths, expandBraces, realOf, shellFiles } from './guard-secret-value-paths.mts';
import { dataRootRel, isDataRootSecrets, sensitiveRoots, sensitiveStores } from './guard-secret-value-stores.mts';
import { readText, secretIn } from './guard-secret-value-text.mts';
import { KEY_FILE, LEGACY_SECRETS_FILE, MAX_BYTES, SECRETS_FILE, WALK_BYTES, WALK_DEADLINE_MS, WALK_ENTRIES, WALK_FILES, WALK_LAST, baseOf } from './guard-secret-value-words.mts';
const require = createRequire(import.meta.url);
// The store's values reach a command through --with-sensitive, which alfred-security.md says the denial names; a key
// file's never do (--with-sensitive reads the data-root store alone).
const runHint = (file: string) => (isStoreName(realOf(file)) && baseOf(realOf(file)) !== KEY_FILE
  ? `A command that needs its values gets them in its own environment, each printed as <KEY>:\n  node "${ENTRY_FILE}" --with-sensitive -- "<command line>"\n`
  : '');
export const presenceHint = (file: string) =>
  `Read it for PRESENCE: node "${ENTRY_FILE}" --presence "${file}" [KEY ...]  ->  KEY=set (N chars) | empty | absent.\n` +
  `Every value masked: node "${ENTRY_FILE}" --redacted "${file}". The user sets values by hand; a value a .mcp.json\n` +
  `expands (\`\${NAME}\`) belongs in the ACCOUNT settings file (~/.claude/settings.json), never a project one.\n` + runHint(file);
export const FETCH_STEP_RE = /^\s*(?:[A-Za-z_]\w*=\S*\s+)*(?:(?:sudo|nohup|time|command|exec|timeout\s+\S+)\s+)*(?:curl|wget|xh|https?|Invoke-WebRequest|iwr|Invoke-RestMethod|irm)(?:\.exe)?(?=\s)/i;
// One MEASUREMENT row per passed fetch: the host, the seconds left and the kind - never the token.
export function shortLivedRow(links: ShortLink[]) {
  if (guardSecretValueState.unsetRepo) return;
  appendRow(() => ({
    ts: new Date().toISOString(), hook: pathMod.basename(ENTRY_FILE), event: guardSecretValueState.payload.hook_event_name || guardSecretValueState.payload.tool_name || '',
    tool: guardSecretValueState.payload.tool_name || '', mode: 'probe', kind: 'short-lived-link', reason: 'probe: a fetch of a short-lived link passed the literal check',
    detail: { links: links.map((l) => ({ host: l.host, seconds: l.seconds, kind: l.kind, key: l.key })) },
  }));
}
// ---- THE SHELL ROUTE (swap 1 of the complexity audit, 2026-11-11) ----------------------------------------------------
// Nothing is judged by what a command MIGHT print, and nothing is rewritten: above the masker's floor a foreground Bash
// call runs as written and its OUTPUT comes back masked (the PostToolUse branch above). Before the run this route keeps
// the literal check, the store check, three denies for prints no mask can cover (a comparison, an encoder, a print
// that is not alone) and, where no masker runs, the deny-on-name core.
// THE FLOOR (ruling 4): the client's version is the transcript's newest `version` row, compared numerically per part;
// no transcript, no version row, a torn last row or anything unparsable is no version.
export const MASKER_FLOOR = '2.1.322';
export function clientVersion(p: Payload): unknown {
  try { return typeof p.transcript_path === 'string' && p.transcript_path ? (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).transcriptField(p.transcript_path, 'version') : null; } catch { return null; }
}
export function atFloor(version: unknown): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version));
  const floor = MASKER_FLOOR.split('.').map(Number);
  for (let i = 0; m && i < 3; i++) if (Number(m[i + 1]) !== floor[i]) return Number(m[i + 1]) > (floor[i] as number);
  return Boolean(m);
}
// The names the core refuses beside a file holding a credential: the store under either name, the key file, an engine.
const ENGINE_NAMES = ['secrets-run', 'secret-chain'];
const isEngine = (f: string) => ENGINE_NAMES.includes(baseOf(f).replace(/(-command)?\.(js|mts)$/i, ''));
export const isStoreName = (f: string) => { const b = baseOf(f); return b === LEGACY_SECRETS_FILE || b === KEY_FILE || (b === SECRETS_FILE && isDataRootSecrets(f)); };
// One command's words, read once by shell-writes.mts's own readers: its command words in order, each with the text and
// parse it stands in (`sh`, where its redirects and cd anchors come from). A SHELL's inline script - `bash -c '...'`, a
// heredoc or here-string into a shell, `eval`, behind any wrapper - is commands too (`carriedScripts`, one level; a
// runtime's is not read). No script file is read. Without the module, or when the reader fails, nothing is named (the seam).
export function shellEntries(command: string, cwd: string): ShellEntry[] {
  const out: ShellEntry[] = [];
  const read = (raw: string, dir: string) => {
    const scan = guardSecretValueState.shellWrites.scanShell(raw, { cwd: dir, files: false });
    // `expand`: a word as the shared reader expands it where it stands - a name the command assigned a literal, `$PWD` after a cd
    const sh = { text: scan.command, P: guardSecretValueState.shellWrites.parseShell(scan.command), cwd: dir, expand: scan.expandVars };
    for (const e of guardSecretValueState.shellWrites.commandWords(sh.text, sh.P)) out.push(Object.assign(e, { sh, argv: e.argv.map(String) }) as unknown as ShellEntry);
  };
  try {
    read(command, cwd);
    for (const s of guardSecretValueState.shellWrites.carriedScripts(command, { cwd, files: false })) read(s.text, s.cwd || cwd);
  } catch { /* what was read stands */ }
  return out;
}
type Cd = ParsedShell['cds'][number] & { 1?: string | undefined, end?: number | undefined, popd?: boolean | undefined };
// The cds of one text, each target as the shell would spell it: a variable the text sets, `~`, a `cd` with no target
export function spelledCds(P: ParsedShell, from: string, project: string): Cd[] {
  const vars = guardSecretValueState.shellWrites.shellVars(P, { cwd: from, home: guardSecretValueState.HOME, project });
  const bare: Map<number, Cd> = new Map();
  for (const cmd of P.cmds) for (const c of cmd.cands) {
    if (c.name.toLowerCase() !== 'cd' || (c.argv.length && c.argv[0] !== '--')) continue;
    const index = (cmd.words[c.at] as { s: number }).s;
    bare.set(index, { 1: String(c.argv[1] ?? '~'), index, end: cmd.end });
  }
  const cds = (P.cds as Cd[]).filter((c) => !bare.has(c.index)).concat([...bare.values()]).sort((a, b) => a.index - b.index);
  return cds.map((c) => {
    if (c.popd || !/[$`~%*?[{]/.test(String(c[1]))) return c;
    const text = vars.expand(String(c[1]), c.index);
    return { ...c, 1: candidatePaths(text)[0] ?? text };
  });
}
// The directory an earlier `cd` / `pushd` of the same text leaves at this command word; a cd it cannot follow
// (`cd -`, a variable the text does not set) is no anchor, so the judgement stays where it was.
const spelled: WeakMap<ShellEntry['sh'], Cd[]> = new WeakMap();
function anchorFor(entry: ShellEntry, cwd: string): string | null {
  try {
    let cds = spelled.get(entry.sh);
    if (!cds) {
      // cds that cannot be spelled out are read as written
      try { cds = spelledCds(entry.sh.P as ParsedShell, entry.sh.cwd, process.env.CLAUDE_PROJECT_DIR || cwd); } catch { cds = entry.sh.P.cds as Cd[]; }
      spelled.set(entry.sh, cds);
    }
    const a = guardSecretValueState.shellWrites.anchorAt(cds, entry.at, entry.sh.cwd) || entry.sh.cwd;
    return a && a !== cwd ? a : null;
  } catch { return null; }
}
// The credential files one command word's own words name: each argv word (an option's `=value` side and a `rev:path`'s path too) and each
// input redirect's target, resolved through candidatePaths at the default anchors and the cd's. `seen` holds what each
// word was found to name, by the folder it was read from. The guard's own value-free modes are the routes every refusal
// names: never refused.
const OWN_MODES = ['--presence', '--redacted', '--redacted-env', '--with-sensitive'];
function credentialFiles(word: string): string[] {
  const named = shellFiles(word);
  const files = named.length ? named : (ENGINE_NAMES.includes(baseOf(word)) ? [`${word}.js`, `${word}.mts`, `${word}-command.mts`].flatMap((n) => shellFiles(n)) : []);
  return files.filter((f) => isStoreName(f) || isEngine(f) || secretIn(f));
}
export function namedBy(entry: ShellEntry, cwd: string, seen: Map<string, string[]>): string[] {
  const argv = entry.argv;
  if (baseOf(argv[0] || '') === pathMod.basename(ENTRY_FILE) && OWN_MODES.includes(argv[1] as string)) return [];
  const words = argv.slice();
  for (const r of entry.cmd.redirs) if (r.op === '<' && r.target) words.push(guardSecretValueState.shellWrites.dequote(entry.sh.text.slice(r.target.s, r.target.e)));
  // On Windows a relative path's backslash is the separator the model meant (`.claude\settings.json`): Git Bash drops
  // it, and the shared reader keeps it only for a drive or UNC path - so each such word is tried as written too.
  if (process.platform === 'win32') {
    const asWritten = (raw: unknown) => { const w = String(raw || '').replace(/^["']|["']$/g, ''); if (w.includes('\\') && !words.includes(w)) words.push(w); };
    for (const t of entry.cmd.words) asWritten(t.raw);
    for (const r of entry.cmd.redirs) if (r.op === '<' && r.target) asWritten(entry.sh.text.slice(r.target.s, r.target.e));
  }
  const out = [];
  guardSecretValueState.cwdAnchor = anchorFor(entry, cwd);
  for (const w of words) {
    const cut = w.search(/[=:]/); // an option's `=value` side, a `rev:path`
    const x = entry.sh.expand(w, entry.at);
    for (const t of [w, ...(cut > 0 ? [w.slice(cut + 1)] : []), ...(x !== w ? [x] : [])]) {
      const key = `${guardSecretValueState.cwdAnchor}\0${t}`;
      let files = seen.get(key);
      if (!files) seen.set(key, (files = credentialFiles(t)));
      for (const f of files) out.push(f);
    }
  }
  guardSecretValueState.cwdAnchor = null;
  return out;
}
// The first credential file a command names in a word that leads to none (guard-secret-value-named.mts), where no masker
// runs: a variable or a glob in the path, a folder the program is given, a file a finder finds. The project is walked
// once and for UNLED_CALL_MS at most. A failure here leaves the answer of the words that do lead to a file.
const UNLED_CALL_MS = 1000;
export function unledFile(sh: ShellEntry[], command: string, cwd: string): { file: string | null, partial: boolean } {
  const none = { file: null, partial: false };
  try {
    if (onlyLists(sh, command)) return none;
    const words = loadedWords(sh, command).flatMap(({ step: e, words: args }) => (baseOf(e.argv[0] || '') === pathMod.basename(ENTRY_FILE) && OWN_MODES.includes(e.argv[1] as string) ? []
      : args.concat(e.cmd.redirs.flatMap((r) => (r.op === '<' && r.target ? [guardSecretValueState.shellWrites.dequote(e.sh.text.slice(r.target.s, r.target.e))] : [])))))
      // a substitution stands for one folder; a message holds blanks, and a pattern opens with an escape: neither is a path
      .map((w) => w.replace(/\$\([^()]*\)|`[^`]*`/g, '$'))
      .flatMap((w) => (/\s/.test(w) || w.startsWith('\\') ? [] : w.replace(/\$env:\w+/gi, '$').split(/[=:]/)));
    // PowerShell's `$env:X\.env`: the words above lose its backslash
    for (const m of command.matchAll(/\$env:\w+([\\/][^\s"'`|;&()<>]*)/gi)) words.push(`$${m[1]}`);
    const project = process.env.CLAUDE_PROJECT_DIR || cwd;
    const bases = [...new Set([cwd, project])];
    const isFile = (p: string) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
    // a glob with no letter in it (`.*`) is too often a search pattern to refuse a command on
    const unled = unledNames(words, command, bases, new Set(), (p) => (pathMod.isAbsolute(p) ? [''] : bases).some((d) => isFile(pathMod.resolve(d, p))), true)
      .filter((u) => !u.glob || /[A-Za-z0-9]/.test(u.key));
    const started = Date.now();
    const walked = filesNamed(project, [], unled, () => Date.now() - started > UNLED_CALL_MS);
    return { file: walked.unled.find((f) => isStoreName(f) || secretIn(f)) ?? null, partial: walked.partial };
  } catch { return none; }
}
// THE STORE CHECK (ruling 6): the store stays model-blind. A copy, move, link, archive or `git add` NAMING it is
// refused - by what the operand resolves to, or by its text - and so is a tree verb over a folder above it with no
// exclusion naming it (the owner's tree ruling of 2026-10-16). A destination and an extract carry nothing. A read
// passes: its output is masked, every store value at 4+ characters. Per verb: `sub` - what its first word must be,
// `tree` - the flags that make it take a whole folder, `dest` - its last operand (or `-t`'s value) is where it writes,
// `x` - its `-x` opens a list of exclusions (zip). An exclusion lifts the tree rule alone, and only by naming a folder
// or file on the way to the store (`--exclude .alfred`, `-x '.alfred/*'`): a glob that merely covers it is not read.
const TREE = /^(?:-[A-Za-z]*[rRa][A-Za-z]*|--recursive|--archive)$/;
const STORE_CARRIERS: Readonly<Record<string, { sub?: RegExp, tree?: RegExp, dest?: boolean, x?: boolean }>> = Object.freeze({
  cp: { tree: TREE, dest: true }, ditto: { tree: /^/, dest: true }, mv: { dest: true }, ln: { dest: true }, install: { dest: true }, rsync: { tree: TREE, dest: true }, scp: { tree: TREE, dest: true },
  tar: { sub: /^(?:-?[A-Za-z]*c[A-Za-z]*|--create)$/, tree: /^/ }, zip: { tree: TREE, x: true }, '7z': { sub: /^a$/, tree: /^/ },
  git: { sub: /^add$/, tree: /^(?:-[A-Za-z]*f[A-Za-z]*|--force)$/ },
});
export function storeCarry(command: string, cwd: string, sh: ShellEntry[] = shellEntries(command, cwd)): string | null {
  for (const e of sh) {
    const spec = Object.prototype.hasOwnProperty.call(STORE_CARRIERS, e.name) ? STORE_CARRIERS[e.name] : null;
    const argv = e.argv;
    if (!spec || (spec.sub && !spec.sub.test(argv[0] || ''))) continue;
    const t = argv.findIndex((w) => w === '-t' || w === '--target-directory');
    const excluded: string[] = [];
    let ops: string[] = [];
    let list = 0; // 1: the next word is an exclusion's value; 2: every word up to the next option is (zip's -x)
    argv.forEach((w, i) => {
      if (w.startsWith('--exclude=')) excluded.push(w.slice(10));
      else if (w === '--exclude' || (spec.x && w === '-x')) list = w === '-x' ? 2 : 1;
      else if (w.startsWith('-')) list = 0;
      else if (list) { excluded.push(w); list = list === 2 ? 2 : 0; }
      else if (i >= (spec.sub ? 1 : 0) && (t < 0 || i !== t + 1)) ops.push(w);
    });
    if (spec.dest && t < 0 && ops.length > 1) ops = ops.slice(0, -1);
    const tree = Boolean(spec.tree) && argv.some((w) => (spec.tree as RegExp).test(w));
    const left = excluded.map((x) => x.replace(/^\.\//, '').replace(/\/?\**$/, '')).filter(Boolean);
    guardSecretValueState.cwdAnchor = anchorFor(e, cwd);
    // the operand as written first, as resolveFile takes it (B8-RG1)
    const paths = (op: string) => { try { return [guardSecretValueState.nativePath(op), ...candidatePaths(op)].flatMap((p) => (pathMod.isAbsolute(p) ? [p] : anchorDirs().map((d) => pathMod.join(d, p)))); } catch { return []; } };
    let hit: string | null | undefined = null;
    for (const op of ops.flatMap((w) => { const x = e.sh.expand(w, e.at); return x !== w ? [w, x] : [w]; })) {
      hit = storeNameTests(op).MENTION.test(op) ? op : paths(op).find((p) => {
        const real = realOf(p);
        if (isStoreName(p) || isStoreName(real)) return true;
        const top = real.endsWith(pathMod.sep) ? real : real + pathMod.sep;
        return tree && sensitiveStores().some((s) => s.startsWith(top) && !left.some((x) => `/${s.slice(top.length).split(pathMod.sep).join('/')}/`.includes(`/${x}/`)));
      });
      if (hit) break;
    }
    guardSecretValueState.cwdAnchor = null;
    if (hit) return carryRefusal(hit);
  }
  return null;
}
// The refusal of a store or key file a copy or move carries: the key file's own message, the store's otherwise.
const carryRefusal = (hit: string): string => (baseOf(realOf(hit)) === KEY_FILE
  ? `Blocked: this command copies or moves a key file (${KEY_FILE}) - every value in it is a credential, and a copy\nputs them where the chat can read.\n${presenceHint(realOf(hit))}`
  : storeRefusal());
// A filesystem server's copy_file and move_file (batch 74) carry `source` to a path the chat can read, as the shell `cp` and
// `mv` do. The source is judged directly by storeCarry's per-operand tests - its text (`storeNameTests`), the store or key
// file it resolves to (as written, and by its real path), and a folder above a store (a copy takes a folder whole) - and
// never as a rendered shell command: that route reads `shell-writes.mts`, which an install may lack, and would pass the copy.
// A destination carries nothing. A source that is no string or is empty names no file.
export const FS_CARRY_TOOL = /^mcp__.+__(?:copy_file|move_file)$/;
export function fsCarry(source: unknown): string | null {
  if (typeof source !== 'string' || !source.trim()) return null;
  guardSecretValueState.cwdAnchor = null;
  let hit: string | undefined = storeNameTests(source).MENTION.test(source) ? source : undefined;
  if (!hit) {
    let paths: string[] = [];
    try { paths = [guardSecretValueState.nativePath(source), ...candidatePaths(source)].flatMap((p) => (pathMod.isAbsolute(p) ? [p] : anchorDirs().map((d) => pathMod.join(d, p)))); } catch { paths = []; }
    hit = paths.find((p) => {
      const real = realOf(p);
      if (isStoreName(p) || isStoreName(real)) return true;
      const top = real.endsWith(pathMod.sep) ? real : real + pathMod.sep;
      return sensitiveStores().some((st) => st.startsWith(top));
    });
  }
  return hit ? carryRefusal(hit) : null;
}
// THE THREE DENIES above the floor (ruling 2) - prints the masker cannot cover. A COMPARISON exits non-zero whenever
// its operands differ, and a failed call's output takes no replacement. An ENCODER's output is the content transformed,
// which no exact-text mask matches: each name is a PRINT_VERBS row. A print that is NOT ALONE - another operand, or a
// step after its pipeline in the same list - can fail the same way; a step before it and a filter piped after it leave
// the read's exit status its own. PRINT_VERBS holds no filter verb: `grep K .env && false` is the stated ceiling.
const COMPARE_VERBS = new Set(['diff', 'sdiff', 'cmp']);
export const ENCODE_VERBS = new Set(['base64', 'xxd', 'od', 'hexdump', 'rev', 'fold']);
export const isCompare = (e: ShellEntry) => COMPARE_VERBS.has(e.name) || (e.name === 'git' && e.argv.includes('diff') && e.argv.includes('--no-index'));
export function storeRefusal() {
  return 'Blocked: this command names the project\'s sensitive data (.secrets under the data root, .sensitive-data before). Its values never\n' +
    'enter a shell or a file the chat can read - a source, a copy or a print would put them there. Its keys:\n' +
    `  node "${ENTRY_FILE}" --presence <that file>\n` +
    'A command that needs the values gets them in its own environment, each printed as <KEY>:\n' +
    `  node "${ENTRY_FILE}" --with-sensitive -- "<command line>"\n` +
    'The file itself is the user\'s to edit, by hand.\n';
}
// The store's names as text, one build for both readers: MENTION anywhere, BARE `.secrets` only beside a ROOT_WORD naming
// the data root. Each workspace ancestor's data root counts as well, read only when the text names a store at all.
export function storeNameTests(text: string): { MENTION: RegExp, BARE: RegExp, ROOT_WORD: RegExp } {
  const roots = [...new Set([dataRootRel(), ...(/\.(?:secrets|sensitive-data)/i.test(text) ? sensitiveRoots() : [])])];
  const ROOT = `(?:${roots.map((r) => r.split('/').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]')).join('|')})`;
  return { MENTION: new RegExp(`(?:^|[^\\w.-])(?:\\.sensitive-data|${ROOT}[\\\\/]\\.secrets)(?![\\w.-])`, 'i'),
    BARE: /(?:^|[^\w.-])\.secrets(?![\w.-])/i, ROOT_WORD: new RegExp(`(?:^|[^\\w.-])${ROOT}(?![\\w.-])`, 'i') };
}
// The FIFTH read route (audit 2026-10-30 HK-26): a filesystem server the user registers returns a file's text to the model
// - `read_text_file` (and the older `read_file`) by `path`, with an optional `head` line count, `read_media_file` by `path` (O2:
// base64 of any file, a `.env` included), and `read_multiple_files` by `paths` (the server's README). Each path takes the Read judgement, a `head` as a window from line 1; matched by the tool's
// name under any registration, since the stack ships no server. A listing or a file's facts print no content.
export const FS_READ_TOOL = /^mcp__.+__(?:read_file|read_text_file|read_multiple_files|read_media_file)$/;

// Two more read routes onto the same file (T4b, the Task 4 review's O1 and O2). A filesystem server's edit_file returns lines of
// the file it cannot edit - the closest match of a failed `oldText` with its line numbers, and a `dryRun`'s diff with context -
// so its `path` takes the read judgement. ReadMcpResourceTool reads a file through a server's `file://` resource template, so
// a `file:` uri takes it on the path the uri names.
export const FS_EDIT_TOOL = /^mcp__.+__edit_file$/;
export const RESOURCE_TOOL = /^ReadMcpResourceTool$/;
// The file a resource uri names: the path (decoded by the platform's own URL parser, never by hand), undefined where the uri is
// no `file:` uri (another server's resource is no file; a uri that is no string is no call the tool accepts), and null where a
// `file:` uri cannot be turned into a path - it fails to parse, carries a malformed percent escape or a host other than
// `localhost`. The host check is ours, on every platform: fileURLToPath throws on a host off Windows only, and on Windows
// reads `file://.alfred/.secrets` as the UNC path `\\.alfred\.secrets`, which no stat finds. Null is refused by the caller: a
// throw here must never read as 'no file'.
export function resourceFile(uri: unknown): string | null | undefined {
  if (typeof uri !== 'string') return undefined;
  let url: URL;
  try { url = new URL(uri); } catch { return /^[\0-\x20]*file:/i.test(uri.replace(/[\t\n\r]/g, '')) ? null : undefined; }
  if (url.protocol !== 'file:') return undefined;
  if (url.host !== '' && url.host.toLowerCase() !== 'localhost') return null;
  try { return fileURLToPath(url); } catch { return null; }
}

// The first credential file a content-mode Grep over `root` would print a line of: a file the (glob / type) filters let the
// search reach, whose text the pattern matches and whose CONTENT holds a credential. Breadth-first in name order, so the same
// tree gives the same answer and a shallow `.env` is read before a deep dependency tree; the folders a dependency manager or a
// build fills (`.venv`, `vendor`, `target`, ...) are walked last, never skipped. A tree past WALK_FILES files the filters let
// through, WALK_BYTES bytes or WALK_ENTRIES entries seen is left unjudged - the count was taken before the filters, so 4,000
// files of a `.venv` ended the walk before a credential file past it (audit 2026-10-08). Hidden and git-ignored files are
// walked too (the search may reach them), and `.git` / `node_modules` are not.
const GREP_TYPES: Record<string, string> = { js: 'js|mjs|cjs|jsx', ts: 'ts|tsx|mts|cts', py: 'py|pyi', yaml: 'ya?ml', md: 'md|markdown|mdx', cs: 'cs|csx', json: 'jsonc?|json5', sh: 'sh|bash|zsh', rust: 'rs', java: 'java', go: 'go' };
// The Grep tool's pattern is ripgrep's syntax. What JavaScript reads differently is translated - a leading inline flag
// group (`(?i)`, `(?s)`, `(?m)`) and the anchors `\A` / `\z` (a line's ends, the input's in multiline mode; JavaScript
// read `\z` as a literal `z`) - and a pattern that still does not compile matches every line: the file is then judged by
// its content alone, never passed unjudged (`(?i)api_token` passed, audit 2026-10-08).
function grepRegex(pattern: unknown, tool: ToolInput): { test: (text: string) => boolean } {
  let src = String(pattern || '');
  let flags = `m${tool['-i'] ? 'i' : ''}${tool.multiline ? 's' : ''}`;
  const lead = src.match(/^\(\?([imsx]+)\)/);
  if (lead && !(lead[1] as string).includes('x')) { src = src.slice(lead[0].length); for (const f of (lead[1] as string)) if (!flags.includes(f)) flags += f; }
  const [start, end] = tool.multiline ? ['(?<![\\s\\S])', '(?![\\s\\S])'] : ['^', '$'];
  src = src.replace(/(^|[^\\])((?:\\\\)*)\\A/g, (all, a, b) => a + b + start).replace(/(^|[^\\])((?:\\\\)*)\\z/g, (all, a, b) => a + b + end);
  try { return new RegExp(src, flags); } catch { return { test: () => true }; }
}
export type WalkResult = { kind: 'hit'; file: string } | { kind: 'deadline' } | null;
// A walk that runs out of time is a refusal with three routes - a deadline is never an allow. A hit keeps its own text.
export function grepWalkRefusal(result: WalkResult): { text: string; route: string } | null {
  if (!result) return null;
  if (result.kind === 'deadline') {
    return { text: 'Blocked: this content-mode Grep walks a tree too large to judge in time, so it is refused rather than passed unjudged.\n' +
      'Narrow it: a narrower `path`, a positive `glob` on a smaller tree (`*.cs`), or `output_mode: "files_with_matches"` and then Read\n' +
      'the file you need.\n',
    route: 'narrow the search: a narrower `path`, a positive `glob`, or `output_mode: "files_with_matches"` then Read' };
  }
  const hit = result.file;
  const route = `node "${ENTRY_FILE}" --redacted "${hit}" --note-to-stderr | grep -n '<pattern>'`;
  return { text: `Blocked: Grep -> content over a directory reaches ${hit}, which holds a credential under \`${secretIn(hit)}\`, and the pattern matches a line of it.\n` +
    `A content-mode Grep is refused on ANY line of a credential file - a narrower pattern that still matches a line of\n` +
    `it is refused again, and a \`!\` glob is not read. Leave the file out with a positive \`glob\` (\`*.cs\`) or a narrower\n` +
    `\`path\`, use \`output_mode: "count"\` or \`"files_with_matches"\`, or search the file's value-free view:\n` +
    `  ${route}\n` + presenceHint(hit), route };
}
export function walkCredentialFile(root: string, tool: ToolInput, deadlineMs: number = WALK_DEADLINE_MS): WalkResult {
  const started = Date.now();
  const late = () => Date.now() - started >= deadlineMs;
  const re = grepRegex(tool.pattern, tool);
  const glob = typeof tool.glob === 'string' && tool.glob && !tool.glob.startsWith('!') ? tool.glob : '';
  const globRes = glob ? expandBraces(glob).map((g) => new RegExp('^' + g.replace(/[.+^$()|\\]/g, '\\$&').replace(/\*\*\//g, '(?:.*/)?').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$')) : [];
  const typeRe = typeof tool.type === 'string' && tool.type ? new RegExp(`\\.(?:${GREP_TYPES[tool.type] || tool.type.replace(/\W/g, '')})$`, 'i') : null;
  const queue: string[] = [root];
  const later: string[] = [];
  let files = 0;
  let bytes = 0;
  let seen = 0;
  for (let q = 0; q < queue.length || later.length; q++) {
    if (q >= queue.length) { queue.push(...later.splice(0)); }
    const dir = queue[q] as string;
    if (late()) return { kind: 'deadline' };
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    entries.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
    for (const e of entries) {
      if (++seen > WALK_ENTRIES) return null;
      const full = pathMod.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== '.git' && e.name !== 'node_modules') (WALK_LAST.test(e.name) ? later : queue).push(full); continue; }
      if (!e.isFile()) continue;
      if (typeRe && !typeRe.test(e.name)) continue;
      const rel = pathMod.relative(root, full).split(pathMod.sep).join('/');
      if (globRes.length && !globRes.some((g) => g.test(glob.includes('/') ? rel : e.name))) continue;
      if (++files > WALK_FILES) return null;
      let size;
      try { size = fs.statSync(full).size; } catch { continue; }
      // a file past MAX_BYTES is searched and judged by its first MAX_BYTES, as secretIn judges it (HK-07)
      bytes += Math.min(size, MAX_BYTES);
      if (bytes > WALK_BYTES) return null;
      if (late()) return { kind: 'deadline' };
      let text;
      try { text = size > MAX_BYTES ? readText(full, MAX_BYTES) : readText(full); } catch { continue; }
      if (re.test(text) && secretIn(full)) return { kind: 'hit', file: full };
    }
  }
  return null;
}
