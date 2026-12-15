// alfred-security.md's rule that a credential is read for its PRESENCE, never its value - mechanized. Measured: the
// rule held only as prose, and a session checking whether SENTRY_ACCESS_TOKEN was set printed the whole env block on
// its first attempt. Since swap 1 of the complexity audit (2026-11-11) secrets are judged by what a command PRINTED:
//   PostToolUse (Bash)         - THE OUTPUT MASKER: each credential value this run can name comes back as
//                                <set (N chars)>; a failed call and a Cursor payload are observed only
//   PreToolUse (the shell)     - a credential-shaped literal, a copy of the store, and a print no mask can cover
//                                (a comparison, an encoder, a print that is not alone) are refused; where no masker
//                                runs, any command whose words name a credential file is (the deny-on-name core)
//   PreToolUse (Read, Grep, a filesystem server's reads) - a credential file is refused
// The sanctioned reads are this file's own CLI modes, so a denial always names a route that exists wherever the guard does:
//   node guard-secret-value.js --presence <file> [KEY ...]   ->   KEY=set (N chars) | KEY=empty (present, no value) | KEY=absent
//   node guard-secret-value.js --redacted <file>            ->   the file, credential values masked
//   node guard-secret-value.js --redacted-env               ->   the environment, the same way
// exit 2 = block (stderr fed back); exit 0 = allow, or the masker's JSON answer on stdout.
import { spawn, spawnSync } from 'node:child_process';
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import pathMod from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { guardSecretValueState } from './guard-secret-value-state.mts';
import type { JsonObject, LedgerDetail, Lookup, ParsedShell, Payload, Prelude, ShellEntry, ShortLink, ToolResponse, ValueSource } from './guard-secret-value-types.mts';
import { ENTRY_FILE, docsRootEnv } from './guard-secret-value-base.mts';
import { WITHHELD, WITHHELD_FAILED, appendRow, eventIs, maskText, msOr, pathFragments, spentMs, valuesOf } from './guard-secret-value-collect.mts';
import { SECRET_SHAPE_G, maskFormatText, maskable, noteLine } from './guard-secret-value-mask.mts';
import { otherPairs } from './guard-secret-value-pairs.mts';
import { accountDir, anchorDirs, candidatePaths, realOf, resolveFile } from './guard-secret-value-paths.mts';
import { ENCODE_VERBS, FETCH_STEP_RE, FS_READ_TOOL, MASKER_FLOOR, atFloor, clientVersion, isCompare, isStoreName, namedBy, presenceHint, shellEntries, shortLivedRow, storeCarry, storeNameTests, storeRefusal, walkCredentialFile } from './guard-secret-value-scan.mts';
import { MASK_MIN, OUTPUT_MASK_MIN, dataRootRel, denyStores, secretChain, sensitiveChain, sensitiveFile } from './guard-secret-value-stores.mts';
import { HOME_CREDENTIALS, JSONISH_FILE, JSON_PAIR_RE, dotenvShaped, isKeyStore, jsonDoc, jsonPairs, jsonUnescape, readText, secretIn } from './guard-secret-value-text.mts';
import { DOTENV_LINE, KEY_FILE, KEY_STORE, LEGACY_SECRETS_FILE, LINES, MAX_BYTES, PEM_PRIVATE, SECRET_KEY_RE, SECRET_SHAPE, STORE_VALUE_MIN, TEMPLATE_FILE, baseOf, embeddedCredential, holdsCredential, hostCredential, isLive, isPlaceholder, isSampleValue, maskEmbedded, storeValueMasked, unquote } from './guard-secret-value-words.mts';
export { credentialByName } from './guard-secret-value-text.mts';
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

declare global {
  // The masker's budgets; a test's preload sets them (tests/guard-secret-value.test.mts, 'mask-budget.js'), a run leaves them unset.
  var MASK_BUDGET_MS: unknown;
  var MASK_SLOW_MS: unknown;
}

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running.
guardSecretValueState.envOf = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
// R86: a repo never set up keeps this guard live but gets no block row (R54) - false fails open to logging.
guardSecretValueState.unsetRepo = false;
guardSecretValueState.twinYield = null;
if (IS_MAIN) {
  let off = false;
  try {
    const prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
    guardSecretValueState.envOf = prelude.envOf;
    // The twin yield waits for the payload's session (E-batch final review M1): a twin wired mid-session never stands it down.
    off = prelude.standDown('guard-secret-value', undefined, undefined, { twin: false });
    guardSecretValueState.twinYield = (session) => prelude.yieldToCopiedTwin('guard-secret-value', undefined, { session });
    guardSecretValueState.unsetRepo = prelude.neverSetUp();
  } catch { /* an install without the prelude runs the hook unchanged */ }
  // Outside the try: the shell-guard dispatcher runs this file in-process, where that catch would swallow the exit.
  if (off) process.exit(0);
}

// Git Bash / MSYS spell a Windows path in POSIX mount form (`/c/Users/...`), which node on win32
// resolves against the CURRENT drive instead. Translate before resolving; off Windows the spelling
// is a real POSIX path and is never touched.
// The translation is shell-writes.mts's one home (2.1.5 M8); without the module a path is taken as written.
guardSecretValueState.nativePath = (p) => String(p);
// homeDir: os.homedir() throws on Windows under an empty USERPROFILE, which crashed this guard at load (exit 1, open).
const homeDir = () => { try { return os.homedir() || process.env.HOME || ''; } catch { return guardSecretValueState.nativePath(process.env.HOME || ''); } };
// The module itself too: its one variable reader (`shellVars`, audit 2026-10-30 a0) expands what KNOWN_VARS does not bind.
// null while the module is absent, and in an import that does not run the hook: shell-writes.mts loads hook-prelude.mts,
// whose load applies the project's variables to process.env. The shell route below reads `!shellWrites` before it uses any of it.
guardSecretValueState.shellWrites = null as unknown as typeof import('./shell-writes.mts');
if (IS_MAIN) {
  try { guardSecretValueState.shellWrites = require(pathMod.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts'); ({ nativePath: guardSecretValueState.nativePath } = guardSecretValueState.shellWrites); } catch { /* an install without it */ }
}
guardSecretValueState.HOME = homeDir();
guardSecretValueState.payload = undefined!; // set below; resolveFile reads its cwd
// A `cd` earlier in the command moves the anchor for the words after it (namedBy, storeCarry: shell-writes.mts anchorAt).
// The default anchors stay in the list - a cd this guard cannot follow leaves the judgement exactly where it was.
guardSecretValueState.cwdAnchor = null;
// The workspace chain (release 2): secret-chain.mts beside the hook reads the project's own store and each linked
// ancestor's at its own data root; without it (an older copy route) the project's own store alone.
guardSecretValueState.chainModule = undefined!;
// Every store a deny covers, from where the call runs: the project's own and each linked ancestor's, whatever the kill
// switch says - it stops the values, never the deny. [{ file, root, real }], read once per run.
guardSecretValueState.denyStoreList = undefined!;
// `node guard-secret-value.js --with-sensitive -- "<command line>"` - the command runs in this shell (sh, or cmd.exe on
// Windows) with every KEY of the project's .sensitive-data in its environment (the file's value wins over one already
// set: the run asked for the project's), and every value of MASK_MIN or more characters is printed as <KEY> in its
// stdout and stderr, line by line. Several words after `--` are one command line, quoted for the shell. The exit code
// is the command's.
// What runs when this file's entry is the process's entry: a CLI mode, or the hook itself. It starts after the module is
// evaluated, so the thin entry has set its module.exports first; runGuard (shell-guards-command.mts) imports this module afresh
// per call and awaits `ran`.
function main(): void {
if (process.argv[2] === '--with-sensitive') {
  const rest = process.argv.slice(3);
  const words = rest[0] === '--' ? rest.slice(1) : rest;
  if (!words.length) {
    process.stderr.write('usage: node guard-secret-value.js --with-sensitive -- "<command line>"\n');
    process.exit(2); // guard-ask: CLI usage
  }
  const quote = (w: string) => (process.platform === 'win32' ? (/[\s"&|<>^]/.test(w) ? `"${w.replace(/"/g, '\\"')}"` : w) : (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`));
  const line = words.length === 1 ? (words[0] as string) : words.map(quote).join(' ');
  // the workspace chain's values, nearest first (release 2, AC20) - a parent's value is masked like the project's own
  const chain = sensitiveChain(process.cwd());
  const values = chain.values;
  if (!Object.keys(chain.files).length) process.stderr.write(`# with-sensitive: ${sensitiveFile()} not found - the command runs without it\n`);
  const keys = Object.keys(values);
  const masks = Object.entries(values).filter(([, v]) => v.length >= MASK_MIN).sort((a, b) => b[1].length - a[1].length);
  const chainReader = secretChain();
  const maskLine = chainReader ? chainReader.masker(values, MASK_MIN) : (s: string) => masks.reduce((acc, [k, v]) => acc.split(v).join(`<${k}>`), s);
  const sources = Object.keys(chain.files).map((rel) => ([rel, keys.filter((k) => chain.from[k] === rel)] as [string, string[]])).filter(([, ks]) => ks.length);
  if (sources.length === 1 && (sources[0] as [string, string[]])[0] === '.') process.stderr.write(`# with-sensitive: ${keys.length} value(s) from ${chain.files['.']} in the environment (${keys.join(', ')}), each shown as <KEY> in this output\n`);
  else if (sources.length) {
    const shown = (f: string) => pathMod.relative(realOf(process.cwd()), realOf(f)).split(pathMod.sep).join('/');
    process.stderr.write(`# with-sensitive: ${keys.length} value(s) in the environment (${sources.map(([rel, ks]) => `${shown(chain.files[rel] as string)}: ${ks.join(', ')}`).join('; ')}), each shown as <KEY> in this output\n`);
  }
  const child = spawn(line, { shell: true, env: { ...process.env, ...values }, stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true });
  const pipe = (from: import('stream').Readable, to: NodeJS.WritableStream): () => void => {
    const decoder = new StringDecoder('utf8');
    let carry = '';
    from.on('data', (chunk) => {
      const text = carry + decoder.write(chunk);
      const cut = text.lastIndexOf('\n');
      carry = cut < 0 ? text : text.slice(cut + 1);
      if (cut >= 0) to.write(maskLine(text.slice(0, cut + 1)));
    });
    return () => { const tail = carry + decoder.end(); if (tail) to.write(maskLine(tail)); };
  };
  const flushOut = pipe(child.stdout, process.stdout);
  const flushErr = pipe(child.stderr, process.stderr);
  child.on('error', (err) => { process.stderr.write(`# with-sensitive: could not start the command - ${err.message}\n`); process.exit(1); });
  child.on('close', (code, signal) => { flushOut(); flushErr(); process.exitCode = signal ? 1 : (code ?? 0); });
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => { try { child.kill(signal as NodeJS.Signals); } catch { /* gone */ } });
  return;
}

// ---- CLI mode: the sanctioned presence-only read --------------------------------------------
// `node guard-secret-value.js --presence <file> [KEY ...]` - what the denials and the guided
// commands name. Prints a length or `absent`, never a value; a missing file is reported, not thrown.
if (process.argv[2] === '--presence') {
  const fileArg = String(process.argv[3] || '');
  const keys = process.argv.slice(4);
  const file = guardSecretValueState.nativePath(fileArg.replace(/^~(?=\/|$)/, guardSecretValueState.HOME));
  const out = [];
  let text: string | null = null;
  let store: number | null = null; // a binary key store's size: it has one name, `key store`, and never a text reading
  try {
    if (isKeyStore(file)) store = fs.statSync(file).size;
    else text = readText(file);
  } catch { out.push(`# ${fileArg}: not found`); }
  if (store !== null) {
    for (const k of keys.length ? keys : [KEY_STORE]) out.push(k === KEY_STORE && store > 0 ? `${k}=set (${store} bytes)` : `${k}=absent`);
    process.stdout.write(out.join('\n') + '\n');
    process.exit(0);
  }
  let entries: JsonObject = {};
  let doc: JsonObject | null = null;
  let listed: string[] | null = null; // the names a keyless listing shows, for a format whose pairs carry two spellings
  // strict, else - a `.json` / `.jsonc` - the lenient read (SG1-F2)
  const j = (text != null ? jsonDoc(text, file) : undefined) as JsonObject | null | undefined;
  if (j !== undefined) {
    doc = j && typeof j === 'object' ? j : null;
    entries = (j && typeof j.env === 'object' && j.env) ? (j.env as JsonObject) : (j && typeof j === 'object' && !Array.isArray(j) ? j : {});
  } else if (text != null) {
    // SG1-F2: a `.json` / `.jsonc` no lenient read parses (a truncated file) answers by its `"key": "value"` pairs
    if (JSONISH_FILE.test(String(file))) for (const [k, v] of jsonPairs(text)) if (!Object.prototype.hasOwnProperty.call(entries, k)) entries[k] = v;
    const other = otherPairs(text, file);
    if (other) {
      // the first spelling wins: `default.aws_secret_access_key` before a later profile's bare key
      for (const [k, v] of other.pairs) if (!Object.prototype.hasOwnProperty.call(entries, k)) entries[k] = v;
      // a path, or a bare name no path ends in: `github.com.oauth_token`, never `oauth_token` beside it
      listed = other.pairs.map(([k]) => k).filter((k, i, all) => all.indexOf(k) === i && (other.kind === 'netrc' ? /\./.test(k)
        : other.kind === 'urls' ? k !== 'password' : /\./.test(k) || !all.some((x) => x.endsWith(`.${k}`))));
    }
    if (!other || dotenvShaped(text, file)) {
      for (const line of text.split(LINES)) {
        const m = line.match(DOTENV_LINE);
        if (m && !Object.prototype.hasOwnProperty.call(entries, m[1] as string)) { entries[(m[1] as string)] = unquote(m[2] as string); if (listed && !listed.includes(m[1] as string)) listed.push(m[1] as string); }
      }
    }
  }
  // A KEY is looked up as written first (a settings.json's env block, a dotenv line, a top-level key), then as a
  // path from the root of a JSON file: `.`, `:` (.NET configuration) or `__` (its environment spelling) between the
  // parts, and a part may hold a dot itself (`Logging.LogLevel.Microsoft.Hosting.Lifetime`). Pilot 3 asked for
  // `ConnectionStrings.Lending` and `Notices.Gateway.ServiceToken` and was told both were absent.
  const own = (o: unknown, k: string) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
  const walk = (node: unknown, parts: string[]): Lookup => {
    if (!parts.length) return { found: true, v: node };
    for (let i = parts.length; i >= 1; i--) {
      const key = parts.slice(0, i).join('.');
      if (own(node, key)) { const r = walk((node as JsonObject)[key], parts.slice(i)); if (r.found) return r; }
    }
    return { found: false };
  };
  const lookup = (k: string): Lookup => (own(entries, k) ? { found: true, v: entries[k] } : doc ? walk(doc, k.split(/\.|:|__/)) : { found: false });
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const describe = (k: string, r: Lookup) => {
    const v = r.found ? r.v : undefined;
    if (v === undefined) return `${k}=absent`;
    // A key written with no value is not a missing key: both read `absent`, and a seat filed a finished handoff as open
    // on it (audit 2026-10-10, session 5e550008).
    if (v === null || (typeof v === 'string' && v.trim() === '')) return `${k}=empty (present, no value)`;
    if (typeof v === 'string') return isLive(v) ? `${k}=set (${v.length} chars)` : isPlaceholder(v) ? `${k}=absent (placeholder ${v.trim()})` : `${k}=absent`;
    if (Array.isArray(v)) return `${k}=set (array, ${plural(v.length, 'item')})`;
    if (typeof v === 'object') return `${k}=set (object, ${plural(Object.keys(v).length, 'key')})`;
    return `${k}=set (${String(v).length} chars)`;
  };
  // No KEY: a settings.json's env block, or a dotenv, as before; any other JSON lists every string leaf as a path.
  const leaves = (node: JsonObject, prefix: string, acc: string[]): string[] => {
    for (const [k, v] of Object.entries(node)) {
      const p = prefix ? `${prefix}.${k}` : k;
      if (typeof v === 'string') acc.push(p);
      else if (v !== null && typeof v === 'object') leaves(v as JsonObject, p, acc);
    }
    return acc;
  };
  const names = keys.length ? keys
    : doc && entries === doc ? leaves(doc, '', [])
      : listed || Object.keys(entries).filter((k) => typeof entries[k] === 'string');
  // A key NAME can hold a credential shape (`users.ghp_...`), and a lockfile has thousands of leaves (review M5):
  // a printed name is masked, and the keyless listing stops at LEAF_CAP with a count.
  const LEAF_CAP = 200;
  const masked = (k: string) => k.replace(SECRET_SHAPE_G, (m) => `<credential-shaped, ${m.length} chars>`);
  const shown = keys.length ? names : names.slice(0, LEAF_CAP);
  for (const k of shown) { const line = describe(k, lookup(k)); out.push(masked(k) + line.slice(k.length)); }
  if (shown.length < names.length) out.push(`# ${names.length - shown.length} more string leaves not listed - name a KEY to read one`);
  process.stdout.write(out.length ? out.join('\n') + '\n' : '');
  process.exit(0);
}
// `node guard-secret-value.js --redacted <file>` - the value-free view a refusal names: the file with every credential value replaced by `<set (N chars)>` and the rest as written
// (the hook wiring a session inspects in a settings.json, the non-secret keys of a dotenv), led by a
// note saying so and naming the route to the value. JSON is re-emitted from its parse; a dotenv is
// masked line by line, and a credential SHAPE anywhere in the text is masked whatever surrounds it.
// `--note-to-stderr` is the form for a pipe (`--redacted <file> --note-to-stderr | grep KEY`): the note leaves the
// pipe, so the filter reads only the masked file.
if (process.argv[2] === '--redacted') {
  const fileArg = String(process.argv[3] || '');
  const filtered = process.argv[4] === '--note-to-stderr';
  const file = guardSecretValueState.nativePath(fileArg.replace(/^~(?=\/|$)/, guardSecretValueState.HOME));
  let text = null;
  let out = '';
  try {
    const size = fs.statSync(file).size;
    if (size > 0 && isKeyStore(file)) {
      out = noteLine(`redacted view of ${file} - a binary key store, judged by its kind and never printed.` +
        ` Presence: node "${ENTRY_FILE}" --presence "${file}".`) + `\n<binary key store, ${size} bytes>\n`;
    } else if (size > MAX_BYTES) {
      // past the cap no view is built: the guard judges such a file by its first MAX_BYTES (HK-07), and a credential
      // past that head is a stated ceiling
      out = `# ${fileArg}: larger than ${MAX_BYTES} bytes - no redacted view is built at this size. Presence of one key:`
        + ` node "${ENTRY_FILE}" --presence "${file}" KEY; read the other lines with a Read window (offset / limit) or a`
        + ` bounded grep that names no credential key.\n`;
    } else text = readText(file);
  } catch { out = `# ${fileArg}: not found\n`; }
  if (text != null) {
    let masked = 0;
    const mask = (v: string) => { masked++; return `<set (${v.length} chars)>`; };
    let body: string;
    try {
      const walk = (node: unknown, parent: string = ''): unknown => {
        if (typeof node === 'string') return SECRET_SHAPE.test(node) || PEM_PRIVATE.test(node) ? mask(node) : maskEmbedded(node, mask);
        if (Array.isArray(node)) return node.map((x) => walk(x, parent));
        if (node && typeof node === 'object') {
          const o: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(node)) o[k] = maskable(k, v) || (typeof v === 'string' && hostCredential(parent, k, v)) ? mask(v as string) : walk(v, k);
          return o;
        }
        return node;
      };
      // strict, else - a `.json` / `.jsonc` - the lenient read, re-emitted without its comments (SG1-F2)
      const doc = jsonDoc(text, file);
      if (doc === undefined) throw new Error('no JSON document');
      body = JSON.stringify(walk(doc), null, 2) + '\n';
    } catch {
      // SG1-F2: a `.json` / `.jsonc` no lenient read parses (a truncated file) - each `"key": "value"` pair's value masked
      // in place as the walk above masks a leaf by its key; the format pass then masks shapes and embedded passwords
      const pairsMasked = JSONISH_FILE.test(String(file))
        ? text.replace(JSON_PAIR_RE, (all, head, k, raw) => (maskable(jsonUnescape(k), jsonUnescape(raw)) ? `${head}${mask(jsonUnescape(raw))}"` : all))
        : text;
      body = maskFormatText(pairsMasked, file, mask, () => { masked++; });
    }
    // The runnable presence command, absolute: the guard ships inside the plugin, and pilot 3's first presence call
    // guessed `.claude/hooks/`, where only the docs and history engines are copied.
    const note = noteLine(`redacted view of ${file} - ${masked} credential value(s) shown as <set (N chars)>, everything else as written` +
      (filtered ? '; piped through the command\'s own filter, so line numbers count the view, not the file.' : '.') +
      ` Presence of one key: node "${ENTRY_FILE}" --presence "${file}" KEY (A.B.C reads a nested key).`);
    if (filtered) { process.stderr.write(note + '\n'); out = body; } else out = note + '\n' + body;
  }
  process.stdout.write(out);
  process.exit(0);
}
// `node guard-secret-value.js --redacted-env` - the environment for a model that needs its names: every
// variable as env prints it, a credential-shaped NAME holding a credential (or any value of a known
// credential shape) as `<set (N chars)>`. Accepted gap, stated: a credential under a name this
// pattern does not match and with no known shape prints as env would print it.
// `--note-to-stderr` is the filtered form (`--redacted-env --note-to-stderr | grep KEY`), as for a file.
// `-0` keeps env's NUL separator (`env -0 | xargs -0 ...`, HK-05).
if (process.argv[2] === '--redacted-env') {
  const filtered = process.argv.slice(3).includes('--note-to-stderr');
  const sep = process.argv.slice(3).includes('-0') ? '\0' : '\n';
  const lines = [];
  let masked = 0;
  for (const k of Object.keys(process.env).sort()) {
    const v = String(process.env[k]);
    if (maskable(k, v)) { masked++; lines.push(`${k}=<set (${v.length} chars)>`); } else lines.push(`${k}=${maskEmbedded(v, (x) => { masked++; return `<set (${x.length} chars)>`; })}`);
  }
  const note = noteLine(`the environment with ${masked} credential value(s) shown as <set (N chars)>, everything else as env prints it`
    + (filtered ? '; piped through the command\'s own filter.' : '.'));
  if (filtered) process.stderr.write(note + '\n');
  process.stdout.write((filtered ? '' : note + '\n') + lines.join(sep) + sep);
  process.exit(0);
}

// Any other `--` mode is no mode (swap 1 ruling 8: the stream mode left with the rewrite that piped into it).
if (IS_MAIN && /^--/.test(process.argv[2] || '')) {
  process.stderr.write('usage: guard-secret-value.js --presence <file> [KEY ...] | --redacted <file> | --redacted-env | --with-sensitive -- "<command>"\n');
  process.exit(2); // guard-ask: CLI usage
}

try {
  guardSecretValueState.payload = JSON.parse(fs.readFileSync(0, 'utf8'));
} catch {
  process.exit(0); // unparseable stdin - don't block
}
if (!guardSecretValueState.payload || typeof guardSecretValueState.payload !== 'object') process.exit(0); // a JSON scalar/null - nothing to judge
let yields = false;
try { yields = Boolean(guardSecretValueState.twinYield && guardSecretValueState.twinYield(guardSecretValueState.payload.session_id)); } catch { yields = false; }
if (yields) process.exit(0);
// A cwd that is not a path is no anchor: the probes handed `cwd: 5` to spawnSync, which threw, and a throwing guard
// fails open in the dispatcher - the dump it was judging ran (audit 2026-10-08).
if (guardSecretValueState.payload.cwd != null && (typeof guardSecretValueState.payload.cwd !== 'string' || !guardSecretValueState.payload.cwd)) delete guardSecretValueState.payload.cwd;
// SessionStart: the project's sensitive data by KEY only, and the run that uses it - nothing when there is none.
if (guardSecretValueState.payload.hook_event_name === 'SessionStart') {
  const cwd = guardSecretValueState.payload.cwd || process.cwd();
  // the workspace chain's KEYS by source (release 2): '<own store> holds A; from ..: B; from ../..: C', the project's own
  // first, an ancestor's by its folder; never a value
  const chain = sensitiveChain(cwd);
  const keys = Object.keys(chain.values);
  if (keys.length) {
    const file = chain.files['.'];
    const rel = file ? pathMod.relative(cwd, file).split(pathMod.sep).join('/') : null;
    const holds = Object.keys(chain.files).map((at) => ([at, keys.filter((k) => chain.from[k] === at)] as [string, string[]])).filter(([, ks]) => ks.length)
      .map(([at, ks]) => (at === '.' ? `${rel} holds ${ks.join(', ')}` : `from ${at}: ${ks.join(', ')}`)).join('; ');
    // The data root's own .gitignore covers the file; one a user wrote elsewhere, or tracked by hand, is said here -
    // a commit would publish every value. git's status 1 is 'not ignored' (a tracked file too); 128 is no repository.
    let exposed = '';
    try {
      if (file) {
        const { gitSafe } = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
        const r = spawnSync(...gitSafe(['check-ignore', '-q', '--', pathMod.basename(file)], { cwd: pathMod.dirname(file), timeout: 5000, stdio: 'ignore' }));
        if (r.status === 1) exposed = ` WARNING: git does not ignore ${rel} (or it is tracked) - a commit publishes every value; tell the user to add it to .gitignore, and to untrack it with git rm --cached if it is tracked.`;
      }
    } catch { /* no git: nothing to commit it with */ }
    // A3: the keys whose values print as they are - the key names no credential and the value has no credential shape
    const plain = keys.filter((k) => isLive(chain.values[k]) && !storeValueMasked(k, chain.values[k] as string) && !embeddedCredential(chain.values[k]));
    if (plain.length) exposed += ` Shown in output, not masked (no credential key and no credential shape, or a value of 1 character): ${plain.join(', ')} - rename a key to name its credential (as DB_PASS or API_TOKEN) to have its value masked.`;
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext:
      `Sensitive data: ${holds} - kept out of the chat: a Read is blocked and a printed value is masked, but only its exact text, so never print one in another form (encoded, split, reversed) and never ask the user to paste one. A command that needs them: node "${ENTRY_FILE}" --with-sensitive -- "<command line>" - they are in its environment, and each prints as <KEY> in its output.${exposed}` } }));
  }
  process.exit(0);
}
// --- block telemetry (shared by every guard hook; keep the copies identical) ------------
// A block costs a whole turn - the stderr goes back to the model and the work is re-done - so a
// FALSE positive is 10-100x the cost of the gate itself, and until this existed the block rate was
// the one number the stack could not measure (measured 2026-09-04: the hooks emit ~22-25ms and
// nothing else). One JSONL row per block, written where the tool-usage instrument writes, so
// scripts/analyze-usage.js can tally both from the same docs root. Best-effort in every direction:
// telemetry never changes the verdict and never throws.
(() => {
  let last = '';
  const w = process.stderr.write.bind(process.stderr) as (chunk: string | Uint8Array, ...rest: unknown[]) => boolean;
  process.stderr.write = (chunk: string | Uint8Array, ...rest: unknown[]) => { last = String(chunk); return w(chunk, ...rest); };
  const exit: (code?: number | string | null) => never = process.exit.bind(process);
  process.exit = (code?: number | string | null): never => {
    if ((code === 2 || global.BLOCK_VERDICT) && !guardSecretValueState.unsetRepo) {
      try {
        const root = process.env.CLAUDE_PROJECT_DIR || guardSecretValueState.payload.cwd || process.cwd();
        // resolve, NOT join: an ABSOLUTE ALFRED_CODE_DOCS_PATH makes path.join('/a/b','/x/y')
        // '/a/b/x/y', so every ledger row landed in a doubled path that nothing reads (measured
        // across all ten guards). resolve honours an absolute value and still joins a relative one.
        const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return pathMod.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(pathMod.join(dir, `${String(guardSecretValueState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
          ts: new Date().toISOString(),
          hook: pathMod.basename(ENTRY_FILE),
          event: guardSecretValueState.payload.hook_event_name || guardSecretValueState.payload.tool_name || '',
          tool: guardSecretValueState.payload.tool_name || '',
          // WHO was blocked and on which call: a seat's block is its own row (audit 2026-10-10 C07, 5e550039 - seat
          // blocks read as the main session's), and the call id joins the row to the transcript without a clock.
          agent: guardSecretValueState.payload.agent_id || null,
          tool_use_id: guardSecretValueState.payload.tool_use_id || null,
          reason: ((global.BLOCK_VERDICT ? global.BLOCK_VERDICT.reason : last).split('\n')[0] as string).slice(0, 200),
          // A hook may name the BRANCH that fired and what matched, when it has more than one
          // (`global.BLOCK_DETAIL`, dropped by JSON.stringify when nothing set it). A block whose
          // cause cannot be reconstructed cannot be tuned - this is the field that reconstructs it.
          detail: global.BLOCK_DETAIL || undefined,
          // The decision, the class and the run of the block (verdictFields), so a count of prompts per run reads the ledger; {} where no verdict was set.
          ...(() => { try { return (require('./hook-prelude.mts') as Prelude).verdictFields(); } catch { return {}; } })(),
        }) + '\n');
      } catch { /* telemetry is never allowed to break the gate */ }
    }
    exit(code);
  };
})();

// One MEASUREMENT row (2.1.5 M17), which the analyzer reads as a probe and never as a block: the masker's `mask` and
// `probe` rows. Tool, branch, key names and a file's BASENAME only - never a value. A repo never set up gets none
// (R54), like a block. Best-effort - a lost row is a lost measurement, never a changed verdict. The payload's
// `permission_mode` rides along (audit 2026-10-10 C09), with the actor, the call id and, on a Cursor payload, `host: 'cursor'`.
let onCursor = false;
try { onCursor = Boolean((require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).cursorHost(guardSecretValueState.payload)); } catch { /* no prelude: Claude Code */ }
function ledgerRow(mode: string, detail: LedgerDetail) {
  if (guardSecretValueState.unsetRepo) return;
  if (typeof guardSecretValueState.payload.permission_mode === 'string' && guardSecretValueState.payload.permission_mode) detail = { ...detail, permissionMode: guardSecretValueState.payload.permission_mode };
  appendRow(() => ({
    ts: new Date().toISOString(), hook: pathMod.basename(ENTRY_FILE), event: guardSecretValueState.payload.hook_event_name || guardSecretValueState.payload.tool_name || '',
    tool: guardSecretValueState.payload.tool_name || '', agent: guardSecretValueState.payload.agent_id || null, tool_use_id: guardSecretValueState.payload.tool_use_id || null,
    mode, reason: `${mode}: ${detail.branch || detail.kind}`, detail, ...(onCursor ? { host: 'cursor' } : {}),
  }));
}
const MASK_BUDGET_MS = msOr(global.MASK_BUDGET_MS, 5000);
const MASK_SLOW_MS = msOr(global.MASK_SLOW_MS, 1000);
const WELL_KNOWN: ReadonlyArray<{ at: string, rel: string, kind?: string }> = Object.freeze([
  ...HOME_CREDENTIALS.map((rel) => ({ at: 'home', rel })),
  ...['settings.json', '.credentials.json'].map((rel) => ({ at: 'config', rel })),
  ...['.env*', '.mcp.json', '.claude/settings.json', '.claude/settings.local.json'].map((rel) => ({ at: 'project', rel })),
  { at: 'project', rel: `${dataRootRel()}/${LEGACY_SECRETS_FILE}`, kind: 'sensitive' },
]);
// { values: Map<value, { key, source, file }>, files: the files read }. `every` is false for the observe-only
// branches, where a named dotenv's PORT is no exposure.
function collectValues(p: Payload, every: boolean = true): { values: Map<string, ValueSource>, files: string[] } {
  const values: Map<string, ValueSource> = new Map();
  const files: Set<string> = new Set();
  const cwd = typeof p.cwd === 'string' && p.cwd ? p.cwd : process.cwd();
  const project = process.env.CLAUDE_PROJECT_DIR || cwd;
  const command = String((p.tool_input || {}).command || '');
  const add = (key: string, value: string, source: string, file: string | null, all?: boolean, any: boolean = false) => {
    // an every-value read (a named dotenv or config) keeps a value whatever it looks like; a store value under a
    // credential-named key (A3) keeps 2 characters or more
    if ((value.length < (any ? STORE_VALUE_MIN : OUTPUT_MASK_MIN)) || isPlaceholder(value) || (!all && isSampleValue(key, value))) return;
    for (const v of new Set([value, JSON.stringify(value).slice(1, -1)])) if (!values.has(v)) values.set(v, { key, source, file: file ? baseOf(file) : null });
  };
  const take = (file: string, all: boolean, source: string) => {
    let id;
    try { if (spentMs() > MASK_BUDGET_MS || !fs.statSync(file).isFile()) return; id = `${realOf(file)}\n${all}`; } catch { return; }
    if (files.has(id)) return;
    files.add(id);
    for (const { key, value, any } of valuesOf(file, { every: all })) add(key, value, source, file, all, any);
  };
  // 1. the files the command names, at the cwd, the project, each directory it names and each directory a cd leaves
  const dirs: (string | null)[] = [cwd, project];
  try { const P = guardSecretValueState.shellWrites.parseShell(command) as ParsedShell; dirs.push(...P.cds.map((c) => guardSecretValueState.shellWrites.anchorAt(P.cds, c.index + 1, cwd))); } catch { /* no parse: the cwd and the project */ }
  const named = pathFragments(command).flatMap((f) => { try { return candidatePaths(f); } catch { return []; } });
  const isDir = (d: string) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
  for (const n of named) for (const d of [cwd, project]) { const at = pathMod.resolve(d, n); if (dirs.length < 16 && isDir(at)) dirs.push(at); }
  const present = (d: string | null): d is string => Boolean(d);
  const dirList = [...new Set(dirs.filter(present))];
  for (const n of named) for (const d of pathMod.isAbsolute(n) ? [''] : dirList) take(pathMod.resolve(d, n), every, 'named');
  // 2. the well-known files, 3. the stores and the key file, 4. credential-named variables
  const base: Record<string, string> = { home: guardSecretValueState.HOME, config: accountDir(), project };
  for (const row of WELL_KNOWN) {
    let rels = [row.rel];
    if (row.rel === '.env*') { try { rels = fs.readdirSync(project).filter((n) => /^\.env/i.test(n)); } catch { rels = []; } }
    if (base[row.at]) for (const rel of rels) take(pathMod.resolve(base[row.at] as string, rel), Boolean(row.kind), row.kind ? 'store' : 'well-known');
  }
  let stores: string[] = [];
  try { stores = denyStores().map((s) => s.file); } catch { /* no chain reader */ }
  for (const f of stores.concat([project, cwd].flatMap((d) => [d, pathMod.resolve(d, dataRootRel())]).concat(guardSecretValueState.HOME, accountDir()).filter(Boolean).map((d) => pathMod.join(d, KEY_FILE)))) take(f, true, 'store');
  for (const [k, v] of Object.entries(process.env)) if (SECRET_KEY_RE.test(k) && holdsCredential(k, v)) add(k, v as string, 'env', null);
  return { values, files: [...files] };
}
const posted = eventIs(guardSecretValueState.payload, 'PostToolUse');
if (posted || eventIs(guardSecretValueState.payload, 'PostToolUseFailure')) {
  const res = guardSecretValueState.payload.tool_response as ToolResponse;
  const shaped = Boolean(res) && typeof res === 'object' && typeof res.stdout === 'string' && typeof res.stderr === 'string';
  const uniq = (list: unknown[]) => [...new Set(list.filter(Boolean))];
  let files = 0;
  const done: () => never = () => { const ms = spentMs(); if (ms > MASK_SLOW_MS) ledgerRow('probe', { kind: 'mask-slow', ms, files }); process.exit(0); };
  const observe = (text: string) => {
    const got = collectValues(guardSecretValueState.payload, false);
    files = got.files.length;
    const { hits } = maskText(text, got.values);
    if (hits.length) ledgerRow('probe', { kind: 'exposure', keys: uniq(hits.map((h) => h.key)).slice(0, 8), count: hits.length, files: uniq(hits.map((h) => h.file)) });
    done();
  };
  if (onCursor) {
    // the second tool name is taken here alone: the shell route's names are decision 17's
    if (posted && /^(?:Bash|Shell)$/.test(guardSecretValueState.payload.tool_name as string)) observe(shaped ? `${res.stdout}\n${res.stderr}` : String(typeof res === 'string' ? res : guardSecretValueState.payload.tool_output || ''));
    done();
  }
  if (guardSecretValueState.payload.tool_name !== 'Bash') done();
  if (!posted) { if (typeof guardSecretValueState.payload.error === 'string') observe(guardSecretValueState.payload.error); done(); }
  // The web-command guard's clipboard row rides this process: a row of its own would add a node start to every Bash call. What a
  // clipboard reader printed is kept as a page, state only; PowerShell results never reach here, the known miss.
  try { (require(pathMod.join(import.meta.dirname, 'guard-web-command-command.mts')) as typeof import('./guard-web-command-command.mts')).clipboardFromMasker(guardSecretValueState.payload as never); } catch { /* the web-command files are absent */ }
  if (res && res.isImage === true) done();
  if (!shaped) {
    const type = res === null ? 'null' : Array.isArray(res) ? 'array' : typeof res;
    ledgerRow('probe', { kind: 'mask-shape', type, keys: type === 'object' ? Object.keys(res).slice(0, 12) : [] });
    done();
  }
  if (!res.stdout && !res.stderr) done();
  const answer = (stdout: string, stderr: string) => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { ...res, stdout, stderr } } }));
  // A throw here would exit 1, and a failed PostToolUse hook leaves the result as it was - unmasked. It withholds the
  // output instead, as the time budget does (audit 2026-11-19 B6-S1); the row names the error's class, never its text.
  let got: ReturnType<typeof collectValues>;
  let out: ReturnType<typeof maskText>;
  let err: ReturnType<typeof maskText>;
  try {
    got = collectValues(guardSecretValueState.payload);
    files = got.files.length;
    if (spentMs() > MASK_BUDGET_MS) { ledgerRow('probe', { kind: 'mask-withheld' }); answer(WITHHELD, ''); done(); }
    out = maskText(res.stdout, got.values);
    err = maskText(res.stderr, got.values);
  } catch (e) {
    ledgerRow('probe', { kind: 'mask-error', error: String((e && (e as { name?: unknown }).name) || 'Error').slice(0, 40) });
    answer(WITHHELD_FAILED, '');
    done();
  }
  const count = out.count + err.count;
  if (count) { // the masker answers only when it masked something
    const hits = out.hits.concat(err.hits);
    ledgerRow('mask', { branch: 'output', count, sources: uniq(hits.map((h) => h.source).concat(count > hits.length ? ['shape'] : [])), files: uniq(hits.map((h) => h.file)), ms: spentMs() });
    answer(out.text, `${err.text}${err.text && !err.text.endsWith('\n') ? '\n' : ''}# credential guard: ${count} credential value(s) in this output shown as <set (N chars)>. Presence of one key: node "${ENTRY_FILE}" --presence <file> KEY\n`);
  }
  done();
}

const input = guardSecretValueState.payload.tool_input || {};
// A refusal asks where a person can answer and denies where nobody can (blockCall); no receipt opens one (swap 1).
// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2.
function blockCall(input: Payload, cls: string, text: string, route?: string) {
  let code = 2;
  try { const p = require('./hook-prelude.mts') as Prelude; code = p.blockExitCode(input, p.askOrBlock(input, text, { guard: 'guard-secret-value', cls, route })); }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}
const refuse = (cls: string, msg: string, route?: string) => blockCall(guardSecretValueState.payload, cls, msg, route);
// SHELL ROUTE: which tools carry a shell command (Bash, PowerShell, Monitor) is shell-writes.mts's one list,
// shipped beside this hook on both routes. A copy that runs before it lands judges by the payload's shape - a
// string `command` - so a protective gate never goes quiet for want of a module.
let isShellTool: (name?: unknown) => boolean = () => typeof input.command === 'string';
try { ({ isShellTool } = require(pathMod.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts')); } catch { /* see above */ }
// SHORT-LIVED LINKS (hook-prelude.mts shortLivedLinks, the user's ruling 2026-10-14): a token in a link's query whose
// link states an hour or less - a Jira media `?token=<JWT>`, an S3 presigned URL - is that link's own capability, and a
// FETCH of it sends it only to the host that issued it. So a command whose every step naming such a token is a fetch OF
// that link - the step's first URL carries it, so `curl https://other -d 'u=<link>'` is no such fetch - passes the
// literal check below, and only when no other credential shape is left once those tokens are blanked out (a bearer
// header keeps the block). Without the prelude nothing is short-lived: the check blocks as it always did.
let shortLivedLinks: (raw: string) => ShortLink[] = () => [];
let withoutShortLived: (text: string) => string = (text) => text;
try { ({ shortLivedLinks, withoutShortLived } = require(pathMod.join(import.meta.dirname, 'hook-prelude.mts')) as typeof import('./hook-prelude.mts')); } catch { /* blocks as before */ }
function shortLivedFetch(raw: string): ShortLink[] | null {
  const links = shortLivedLinks(raw);
  if (!links.length || SECRET_SHAPE.test(withoutShortLived(raw))) return null;
  const steps = raw.split(/\r?\n|;|&&|\|\||\|/);
  const target = (step: string) => (/https?:\/\/[^\s'"`<>\\]+/i.exec(step) || [''])[0];
  return steps.every((step) => {
    const named = links.filter((l) => step.includes(l.token));
    return !named.length || (FETCH_STEP_RE.test(step) && named.every((l) => target(step).includes(l.token)));
  }) ? links : null;
}
// CORE MODE (ruling 3) - no masker covers this call: a Cursor payload (first, so no transcript is read: Cursor cannot
// replace shell output), PowerShell (its output shape is unmeasured), Monitor (its output streams as notices), a
// background Bash (its output is read later), a client under the floor or naming no version.
const coreMode = (p: Payload) => onCursor || p.tool_name !== 'Bash' || (p.tool_input || {}).run_in_background === true || !atFloor(clientVersion(p));
if (isShellTool(guardSecretValueState.payload.tool_name)) {
  const raw = String(input.command || '');
  // A credential-shaped literal typed into a command is already in the transcript as the call's own
  // input; blocking still keeps it out of a file, a header and a remote, and names the rule. Judged
  // on the RAW text: a heredoc that writes the value into a file is the same leak. The denial names
  // the shape only - the value is never repeated. A fetch of a short-lived link passes (above).
  const fetched = SECRET_SHAPE.test(raw) ? shortLivedFetch(raw) : null;
  if (fetched) shortLivedRow(fetched);
  if (!fetched && SECRET_SHAPE.test(raw)) {
    refuse('critical', 'Blocked: the command carries a credential-shaped literal (a token / key / JWT).\n' +
      'Per alfred-security.md a secret never passes through a tool call or the chat: the user puts it\n' +
      'in the file by hand, or runs a copy-ready command in their own terminal (getpass, not an argument).\n');
  }
  // Without shell-writes.mts the reader names no store, `.env` or key file, so the raw words are read here: only a command
  // that can leak a secret file's values the masker cannot cover asks - an encoder or comparison in the same pipeline
  // (its output is the values transformed), a send off the machine, or a print in the mode no masker covers (coreMode);
  // a copy, a move, a presence check or a template (`.env.example`) runs unasked (the user's ruling, 2026-11-19, on the
  // hooks audit's Q6: never a block, never a prompt for a safe command, an honest recommendation).
  if (!guardSecretValueState.shellWrites) {
    const secretWord = (a: string) => { const x = a.replace(/^['"@<]+|['"]+$/g, ''); return !TEMPLATE_FILE.test(x)
      && (storeNameTests(x).MENTION.test(x) || x.includes(KEY_FILE) || /(?:^|[\\/])\.(?:env|secrets)(?:\.[\w-]+)?$/i.test(x)); };
    // a print of a secret FILE: for grep, rg, awk and sed the first word past the options is the pattern or the script,
    // never a file, so `grep -n '.env' README.md` prints no secret
    const printsSecret = (w: string[]) => {
      const verb = String(w[0] || '').toLowerCase();
      if (!['cat', 'less', 'more', 'head', 'tail', 'grep', 'rg', 'awk', 'sed', 'type', 'get-content', 'gc', 'strings'].includes(verb)) return false;
      let args = w.slice(1);
      if (['grep', 'rg', 'awk', 'sed'].includes(verb)) { const at = args.findIndex((a) => !a.startsWith('-')); if (at >= 0) args = args.slice(0, at).concat(args.slice(at + 1)); }
      return args.some(secretWord);
    };
    let leak = null;
    // a script typed for another shell (`bash -c '...'`, `eval '...'`) is unwrapped and read by its own words
    const unwrapped = raw.replace(/(?:^|[\s;&|(])(?:sudo\s+)?(?:(?:ba|z|da|k)?sh|pwsh|powershell)(?:\.exe)?(?:\s+-[a-zA-Z]+)*?\s+-(?:[a-zA-Z]*c|command)\s+|(?:^|[\s;&|(])eval\s+/g, ';');
    for (const pipeline of unwrapped.split(/&&|\|\||[;\n]|&(?!&)/)) {
      const segs = pipeline.split('|').map((s) => s.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/^['"]+|['"]+$/g, '')));
      if (!segs.some((w) => w.slice(1).some(secretWord))) continue;
      const verbs = segs.map((w) => String(w[0] || '').toLowerCase());
      if (verbs.some((v) => ['base64', 'xxd', 'od', 'hexdump', 'rev', 'fold', 'diff', 'cmp', 'sdiff'].includes(v)))
        leak = 'This encodes or compares a secret file, and that output is the values transformed, which no masker can hide';
      else if (segs.some((w) => ['curl', 'wget', 'scp', 'nc', 'rsync', 'sftp'].includes(String(w[0] || '').toLowerCase()) && w.slice(1).some(secretWord)))
        leak = 'This sends a secret file off this machine';
      else if (segs.some(printsSecret) && (coreMode(guardSecretValueState.payload) || segs.length > 1))
        leak = coreMode(guardSecretValueState.payload) ? 'This prints a secret file, and in this session no masker hides the values, so they stay in this transcript'
          : 'This prints a secret file into another command, and the masker covers only a print that stands alone';
      if (leak) break;
    }
    if (leak) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask',
        permissionDecisionReason: `${leak}. Recommended: deny; the guard's --presence reads the file without its values. (shell-writes.mts is missing beside ${pathMod.basename(ENTRY_FILE)}, so this guard read the text only; /alfred-code:update repairs the install.)` } }));
    }
    process.exit(0);
  }
  const cwd = guardSecretValueState.payload.cwd || process.cwd();
  const sh = shellEntries(raw, cwd);
  const carried = storeCarry(raw, cwd, sh);
  if (carried) {
    global.BLOCK_DETAIL = { branch: 'store-carry' };
    // the store: a command that needs the values runs through the runner; the key file: its presence or its masked view
    const route = carried === storeRefusal() ? `run the command that needs the values through the runner: node "${ENTRY_FILE}" --with-sensitive -- "<command line>"`
      : `read a file's values masked: node "${ENTRY_FILE}" --redacted "<file>", or its presence: node "${ENTRY_FILE}" --presence "<file>" [KEY ...]`;
    refuse('route', carried, route);
  }
  const left = { n: 64 };
  const named: Map<ShellEntry, string[]> = new Map();
  const namedOf = (e: ShellEntry) => { if (!named.has(e)) named.set(e, namedBy(e, cwd, left)); return named.get(e) as string[]; };
  const deny = (branch: string, file: string, why: string, route: string = `node "${ENTRY_FILE}" --redacted "${file}"`) => { global.BLOCK_DETAIL = { branch, matched: baseOf(file) }; refuse('route', `Blocked: ${why}\n${presenceHint(file)}`, route); };
  if (coreMode(guardSecretValueState.payload)) {
    for (const e of sh) {
      const f = namedOf(e)[0];
      if (f) deny('core', f, `this command names a credential file (${baseOf(f)}) on a route whose output cannot be masked - Cursor, PowerShell, Monitor,\na background run, or a Claude Code under ${MASKER_FLOOR}. Nothing ran.`, (guardSecretValueState.payload.tool_input || {}).run_in_background === true ? 'run it in the foreground (its output comes back masked)' : undefined);
    }
    process.exit(0);
  }
  for (const e of sh) {
    const print = guardSecretValueState.shellWrites.printedFiles(e.name, e.argv);
    const encodes = ENCODE_VERBS.has(e.name);
    if (!print && !encodes && !isCompare(e)) continue;
    // an encoder reads what an earlier stage of its own pipeline prints
    const f = (encodes ? sh.filter((o) => o === e || (o.sh === e.sh && o.cmd.elem === e.cmd.elem && o.cmd.stage < e.cmd.stage)) : [e]).map((o) => namedOf(o)[0]).find(Boolean);
    if (!f) continue;
    if (isCompare(e)) deny('compare', f, 'a comparison exits non-zero when its files differ, and a failed call\'s output cannot be masked.\nCompare with `--presence`, or print each file alone - its output comes back masked.');
    if (encodes) deny('encode', f, 'an encoded print cannot be masked - print the file plain (its output comes back masked), use `--presence`,\nor have the user run the encoder.');
    if ((print as NonNullable<typeof print>).files.length > 1 || sh.some((o) => o.sh === e.sh && o.cmd.index > e.cmd.index && o.cmd.elem !== e.cmd.elem)) {
      deny('alone', f, 'a credential print beside another file, or before another step, can fail - and a failed call\'s output cannot be masked.\nRun the read alone - its output comes back masked.');
    }
  }
  process.exit(0);
}

// A Read of a credential file is a route block (guard prompt classes, 2026-12-03): at the default level it is a deny that leads with
// the safe route, the redacted view or the presence read. At level high, where a person can answer (swap 1, ruling 5), the host
// asks: the user sees which file and what allowing costs, and answers once per Read. Where nobody can answer - bypassPermissions,
// dontAsk, an unattended run, a Cursor payload (its preToolUse takes 'ask' and does not enforce it) - the Read is refused with the
// same reason. The block row with `decision: 'ask'` is what the stop contract reads as the consent to that call's value being in
// the transcript (askedExposure), so only an asked Read carries one.
function askOrDeny(file: string, key: string) {
  const what = `holds a credential under \`${key}\``;
  const presence = `node "${ENTRY_FILE}" --presence "${file}" [KEY ...]`;
  let nobody = true; // no prelude reads as nobody: deny
  try { nobody = !(require('./hook-prelude.mts') as Prelude).canAsk(guardSecretValueState.payload, process.env); } catch { /* no prelude: deny */ }
  if (nobody) refuse('route', `Blocked: Read of ${file}, which ${what} - nobody can answer an ask here, and the value would enter the transcript permanently. Presence: ${presence}; the user opens the file.\n`, presence);
  // The exit wrapper writes this block's ONE row - the decision, the class and the call id - with this branch as its detail;
  // the stop contract reads an ask there as the consent to the Read (askedExposure).
  global.BLOCK_DETAIL = { branch: 'read', file: pathMod.basename(file) };
  // The helper's own prompt (its label, its recommendation, the presence route for the model on a decline) around this sentence.
  const verdict = (require('./hook-prelude.mts') as Prelude).blockVerdict(guardSecretValueState.payload, `Read of ${file}: it ${what}, and allowing it puts the value in this transcript permanently.\nPresence only: ${presence}\n`, { guard: 'guard-secret-value', cls: 'route', route: `node "${ENTRY_FILE}" --redacted "${file}", or --presence "${file}" [KEY ...]` });
  process.stdout.write(JSON.stringify({ hookSpecificOutput: verdict.hookSpecificOutput }));
  process.exit(0);
}
// ---- Read matcher ----
// The settings.json permissions.deny already stops a Read of the ACCOUNT files by path; this is the
// content-judged complement for everything the path list cannot name - a project settings.json
// holding a misplaced token, a dotenv, an appsettings.json.
if (guardSecretValueState.payload.tool_name === 'Read') {
  const file = resolveFile(String(input.file_path || ''));
  // a window (`offset` / `limit`) of a file past MAX_BYTES is judged on its own lines (HK-07); a smaller file whole
  const window = input.offset != null || input.limit != null ? { offset: input.offset, limit: input.limit } : null;
  const key = file && secretIn(file, window);
  // The store under both names and the key file are the model's never (ruling 6): a plain deny, by identity.
  if (key && isStoreName(realOf(file))) refuse('route', `Blocked: Read of ${file}, which holds a credential under \`${key}\`.\n` + presenceHint(file), `node "${ENTRY_FILE}" --redacted "${file}"`);
  if (key) askOrDeny(file, key);
}
if (FS_READ_TOOL.test(String(guardSecretValueState.payload.tool_name || ''))) {
  const many = /__read_multiple_files$/.test(String(guardSecretValueState.payload.tool_name));
  const paths = many ? (Array.isArray(input.paths) ? input.paths : []) : [input.path];
  const head = Number(input.head);
  const window = !many && Number.isInteger(head) && head > 0 ? { offset: 1, limit: head } : null;
  for (const p of paths.slice(0, 50)) {
    const file = resolveFile(String(p || ''));
    const key = file && secretIn(file, window);
    if (key) {
      global.BLOCK_DETAIL = { branch: 'mcp-file-read', matched: pathMod.basename(file).slice(0, 40) };
      refuse('route', `Blocked: ${String(guardSecretValueState.payload.tool_name).replace(/^mcp__.+__/, '')} of ${file}, which holds a credential under \`${key}\` - a`
        + ` filesystem server returns the file's text to the chat, the same value read a Read is refused.\n` + presenceHint(file), `node "${ENTRY_FILE}" --redacted "${file}"`);
    }
  }
}
// The Grep TOOL is the third read route onto the same file, and it was ungated: measured live, a
// Bash read of a project settings.json was blocked and eight seconds later a Grep with
// `output_mode: content` on the SAME path returned its lines - nothing leaked only because the
// pattern happened to select non-credential keys. Only the CONTENT mode prints values;
// `files_with_matches` (the default) and `count` return a path or a number and are never blocked,
// which keeps 'does this file mention SENTRY_SLUG' a free question.
if (guardSecretValueState.payload.tool_name === 'Grep') {
  // The Bash route blocks a credential-shaped LITERAL typed into the command; the Grep tool takes
  // the same literal in `pattern` and nothing judged it, so the value the shell route refuses was
  // free through the search tool. The pattern is the call's own input and lands in the transcript
  // whatever the search returns - judged here by the same shape test, in every output mode.
  if (SECRET_SHAPE.test(String(input.pattern || ''))) {
    refuse('route', 'Blocked: the Grep pattern carries a credential-shaped literal (a token / key / JWT).\n'
      + 'Per alfred-security.md a secret never passes through a tool call or the chat, and a search\n'
      + 'pattern is a tool input like any other - it is in the transcript before the first match is.\n'
      + 'Search for the KEY NAME instead, or ask presence:\n'
      + `  node "${ENTRY_FILE}" --presence <file> [KEY ...]\n`,
      `search for the KEY NAME instead, or ask presence: node "${ENTRY_FILE}" --presence <file> [KEY ...]`);
  }
  if (String(input.output_mode || 'files_with_matches') === 'content') {
    const target = String(input.path || '');
    // A NAMED file is judged by its own content. A directory target, or no path at all, is a tree walk: judged by what it
    // would PRINT - a credential file under it holding a line the pattern matches (walkCredentialFile). The walk is capped
    // by files and bytes, never by time; past a cap it stays unjudged.
    const file = target ? resolveFile(target) : null;
    let dir = null;
    if (target && !file) {
      for (const p of [guardSecretValueState.nativePath(target), ...candidatePaths(target)]) {
        for (const c of pathMod.isAbsolute(p) ? [p] : anchorDirs().map((d) => pathMod.join(d, p))) { try { if (!dir && fs.statSync(c).isDirectory()) dir = c; } catch { /* next anchor */ } }
      }
    }
    if (file) {
      const key = secretIn(file);
      if (key) {
        refuse('route', `Blocked: Grep -> content of ${file}, which holds a credential under \`${key}\`.\n` +
          `A content-mode Grep of a credential file is refused whatever the pattern - a narrower one is refused again.\n` +
          `Use \`output_mode: "count"\` or \`"files_with_matches"\` to ask whether a key is there, or search the file's\n` +
          `value-free view: node "${ENTRY_FILE}" --redacted "${file}" --note-to-stderr | grep -n '<pattern>'\n` +
          presenceHint(file),
          `node "${ENTRY_FILE}" --redacted "${file}" --note-to-stderr | grep -n '<pattern>'`);
      }
    } else if (!target || dir) {
      const hit = walkCredentialFile(dir || (typeof guardSecretValueState.payload.cwd === 'string' && guardSecretValueState.payload.cwd ? guardSecretValueState.payload.cwd : process.env.CLAUDE_PROJECT_DIR || process.cwd()), input);
      if (hit) {
        refuse('route', `Blocked: Grep -> content over a directory reaches ${hit}, which holds a credential under \`${secretIn(hit)}\`, and the pattern matches a line of it.\n` +
          `A content-mode Grep is refused on ANY line of a credential file - a narrower pattern that still matches a line of\n` +
          `it is refused again, and a \`!\` glob is not read. Leave the file out with a positive \`glob\` (\`*.cs\`) or a narrower\n` +
          `\`path\`, use \`output_mode: "count"\` or \`"files_with_matches"\`, or search the file's value-free view:\n` +
          `  node "${ENTRY_FILE}" --redacted "${hit}" --note-to-stderr | grep -n '<pattern>'\n` +
          presenceHint(hit),
          `node "${ENTRY_FILE}" --redacted "${hit}" --note-to-stderr | grep -n '<pattern>'`);
      }
    }
  }
}
process.exit(0);
}

export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(main) : undefined;
