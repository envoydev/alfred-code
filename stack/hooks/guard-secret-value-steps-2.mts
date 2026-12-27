// guard-secret-value-steps-2.mts - the runs of main's three CLI read modes: --presence, --redacted and --redacted-env (Rule L of the file-splits plan, task H4).
// Each function takes the context of one main call first; the parts hold no state of their own (the command file is imported afresh per run).
import fs from 'node:fs';
import { guardSecretValueState } from './guard-secret-value-state.mts';
import type { JsonObject, Lookup } from './guard-secret-value-types.mts';
import { ENTRY_FILE } from './guard-secret-value-base.mts';
import { SECRET_SHAPE_G, maskFormatText, maskable, noteLine } from './guard-secret-value-mask.mts';
import { otherPairs } from './guard-secret-value-pairs.mts';
import { JSONISH_FILE, JSON_PAIR_RE, dotenvShaped, isKeyStore, jsonDoc, jsonPairs, jsonUnescape, readText } from './guard-secret-value-text.mts';
import { DOTENV_LINE, KEY_STORE, LINES, MAX_BYTES, PEM_PRIVATE, SECRET_SHAPE, hostCredential, isLive, isPlaceholder, maskEmbedded, unquote } from './guard-secret-value-words.mts';
import type { SecretValueContext } from './guard-secret-value-context.mts';

// the --presence mode of main: the sanctioned presence-only read
export function presenceRun(ctx: SecretValueContext): void {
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
  // A list of what is left, never a call per level; each leaf's own value is kept, since a lookup by a deep path costs its cube.
  const leafValues: string[] = [];
  const leaves = (from: JsonObject): string[] => {
    const acc: string[] = [];
    const left: Array<[string, unknown]> = [['', from]];
    for (let next = left.pop(); next; next = left.pop()) {
      const [at, node] = next;
      if (typeof node === 'string') { acc.push(at); leafValues.push(node); }
      else if (node !== null && typeof node === 'object') for (const [k, v] of Object.entries(node).reverse()) left.push([at ? `${at}.${k}` : k, v]);
    }
    return acc;
  };
  const names = keys.length ? keys
    : doc && entries === doc ? leaves(doc)
      : listed || Object.keys(entries).filter((k) => typeof entries[k] === 'string');
  // A key NAME can hold a credential shape (`users.ghp_...`), and a lockfile has thousands of leaves (review M5):
  // a printed name is masked, and the keyless listing stops at LEAF_CAP with a count.
  const LEAF_CAP = 200;
  const masked = (k: string) => k.replace(SECRET_SHAPE_G, (m) => `<credential-shaped, ${m.length} chars>`);
  const shown = keys.length ? names : names.slice(0, LEAF_CAP);
  for (const [i, k] of shown.entries()) { const line = describe(k, leafValues.length && !own(entries, k) ? { found: true, v: leafValues[i] } : lookup(k)); out.push(masked(k) + line.slice(k.length)); }
  if (shown.length < names.length) out.push(`# ${names.length - shown.length} more string leaves not listed - name a KEY to read one`);
  process.stdout.write(out.length ? out.join('\n') + '\n' : '');
  process.exit(0);
}

// the --redacted mode of main: the value-free view of a file
export function redactedRun(ctx: SecretValueContext): void {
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
    let parsed = false;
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
      parsed = true;
      body = JSON.stringify(walk(doc), null, 2) + '\n';
    } catch {
      // no view could be built from the parsed document: nothing of it is shown
      if (parsed) {
        // a filtered view's stdout goes through the command's own filter, which would drop the reason
        (filtered ? process.stderr : process.stdout).write(`# ${fileArg}: nested too deep - no redacted view is built. Presence of one key: node "${ENTRY_FILE}" --presence "${file}" KEY\n`);
        process.exit(0);
      }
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

// the --redacted-env mode of main: the environment with credential values masked
export function redactedEnvRun(ctx: SecretValueContext): void {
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
