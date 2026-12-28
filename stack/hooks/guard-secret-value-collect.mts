// guard-secret-value-collect.mts - the output masker - the values a run can name, a text with each one masked - and the line redactor of the --redacted modes.
// Moved out of guard-secret-value-command.mts unchanged (file-splits plan, task A8); its functions include valuesOf, maskText and lineRedactor.
import fs from 'node:fs';
import pathMod from 'node:path';
import { createRequire } from 'node:module';
import { guardSecretValueState } from './guard-secret-value-state.mts';
import type { LineRedactor, Payload, PrintedValue, ValueSource } from './guard-secret-value-types.mts';
import { docsRootEnv } from './guard-secret-value-base.mts';
import { ARMOUR_ONLY, SECRET_SHAPE_G, hideInlineKeys, hideKeyBlocks, maskFormatText, maskQuotedEmbedded, maskXmlLine, maskable, pgpassCut } from './guard-secret-value-mask.mts';
import { HCL_ATTR, HTPASSWD_LINE, PPK_PRIVATE, SPACED_LINE, otherPairs, pgpassSplit } from './guard-secret-value-pairs.mts';
import { accountDir, realOf } from './guard-secret-value-paths.mts';
import { WORD_CHAR } from './guard-secret-value-stores.mts';
import { JSONISH_FILE, TRANSLATION_PATH, isKeyStore, jsonDoc, jsonPairs, readText, secretIn } from './guard-secret-value-text.mts';
import { COMMENT_LINE, DOTENV_FILE, DOTENV_LINE, EMBEDDED_URL, GPG_PRIVATE, KEY_FILE, LINES, MAX_BYTES, PEM_PRIVATE, SECRET_SHAPE, SHORT_VALUE_MAX, TEMPLATE_FILE, baseOf, defaultOf, holdsCredential, hostCredential, isLive, isSecretsStore, keyHidesValue, kindByName, maskBearer, maskEmbedded, storeValueMasked, typeWord, unquote } from './guard-secret-value-words.mts';
const require = createRequire(import.meta.url);
// The output masker's line pass (`maskText` below). One per text: it carries the file a diff section is about (from
// its header). Masked: a credential-shaped key's value in a JSON pair, a
// dotenv line, a YAML pair or an INI / properties / .npmrc pair - in a config file the diff header names, or anywhere
// when no header was seen (`git show HEAD:<file>`) - a URL's password everywhere, a connection string's `Password=`
// in config files and a known credential SHAPE anywhere (a private key's lines are `hideKeyBlocks`', over the whole text). A
// diff's own prefix (`+`, `-`, ` `, `< `, `> `) stays. A declaration, so `maskText` can call it; everything it
// reads is initialised above this line.
function lineRedactor(): LineRedactor {
  let masked = 0;
  let took: string[] = [];
  const mask = (v: string) => { masked++; took.push(v); return `<set (${v.length} chars)>`; };
  // A3: a type word (`originKey: string,`) and a value of 1-3 characters are no credential in a line
  const lineMaskable = (k: string, v: unknown) => maskable(k, v) && !typeWord(v) && String(v).length > SHORT_VALUE_MAX;
  // a config file by its extension, a dotfile or a file with no extension (`.pgpass`, `.kube/config`, `credentials`)
  const CONFIG_FILE = /(?:^|\/)(?:\.env[^/]*|[^/.]+|\.[^/.]+|[^/]*\.(?:json|jsonc|json5|ya?ml|ini|toml|properties|conf|config|cfg|cnf|env|tfvars|tf|hcl|xml|pubxml|publishsettings|ppk))$/i;
  // From a quote to the next bare one, then the pair where `: "` follows. A quote with no pair takes its text with it: every
  // quote in that text ends at the same bare one and fails too. Trying each cost the square of a line's length on a JSON
  // string that holds JSON (review M1). The same pairs as before.
  const JSON_PAIR = /"((?:[^"\\]|\\.)*)(?:("\s*:\s*")((?:[^"\\]|\\.)*)"|(?="|\\?$))/g;
  // A value ends on a non-space: the tail is then tried once per run of blanks, not once per blank in it, which cost the
  // square of a padded line's length (G2-16). The same matches as before.
  // A .NET array item's name ends in `:<n>` (`Smtp:Password:1`), and only such a name holds a colon here.
  const YAML_PAIR = /^(\s*(?:-\s+)?)([A-Za-z_][\w-]*(?::\d{1,4})+(?=\s*:)|:?[A-Za-z_][\w.-]*|"[^"]*"|'[^']*')(\s*:\s+)(['"]?)([^\s'"#][^#]*?)\4(?<!\s)(\s*(?:#.*)?)$/;
  const YAML_ENV_ITEM = /^(\s*-\s+)([A-Za-z_][\w.-]*)=(.*)$/;
  const INI_STREAM_PAIR = /^(\s*)([A-Za-z_][\w-]*(?::\d{1,4})+(?=\s*=)|[A-Za-z_][\w.-]*|\/\/[^=\s]+)(\s*=\s*)((?:.*?\S)?)\s*$/;
  const NONE = new Set<string>();
  let file: string | null = null;
  let kind: string | null = null;
  let gpg = false;
  let ppk = 0;
  const reset = (f: string | null) => { file = f; kind = f ? kindByName(f) : null; gpg = false; ppk = 0; };
  const keyLine = (pre: string, cr: string) => { masked++; return `${pre}<private key line>${cr}`; };
  // A line of the project's `.sensitive-data` (audit 2026-10-20 H3: a diff of it or a walk through it printed every value
  // raw, though the start line says a printed value is masked): every live value whatever its key, and a line that is no
  // `KEY=value` pair whole - the store is the user's, its format no promise.
  const SENSITIVE_PAIR = /^(\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*)((?:.*?\S)?)\s*$/;
  const SENSITIVE_PREFIX = /^(?:[A-Za-z]:)?(?:[^\s:]*:)?(?:[^\s:]*[\\/])?(\.sensitive-data|\.secrets|\.env(?:\.[^\s:\\/]+)?)(?::\d+){0,2}[:-]/;
  // A3: a pair of the data root's store (not a dotenv, not the key file) is masked only where its key names a credential or its value looks like one
  const sensitiveBody = (body: string, store: boolean = false) => {
    if (!body.trim() || COMMENT_LINE.test(body)) return body;
    const p = body.match(SENSITIVE_PAIR);
    if (p) return isLive(unquote(p[3] as string)) && !/^<set \(\d+ chars\)>$/.test(unquote(p[3] as string)) && (!store || storeValueMasked(p[2], unquote(p[3] as string))) ? p[1] + mask(unquote(p[3] as string)) : body; // the masker's own form stays
    masked++;
    return '<sensitive-data line>';
  };
  const line = (raw: string) => {
    const cr = raw.endsWith('\r') ? '\r' : '';
    const text = cr ? raw.slice(0, -1) : raw;
    if (/^commit [0-9a-f]{7,}\b/.test(text)) { reset(null); return raw; }
    const header = text.match(/^(?:\+\+\+ b\/|diff --git a\/.* b\/)(.+)$/);
    if (header) { reset(header[1] as string); return raw; }
    // a search's line out of the store (`<path>/.sensitive-data:12:...`, `git grep`'s `HEAD:<path>:...`) is masked by its
    // path, whatever it holds (H3)
    const sp = SENSITIVE_PREFIX.exec(text);
    if (sp && !TEMPLATE_FILE.test(sp[1] as string)) return `${sp[0]}${sensitiveBody(text.slice(sp[0].length), sp[1] !== KEY_FILE && !DOTENV_FILE.test(sp[1] as string))}${cr}`;
    const [, pre, body] = text.match(/^((?:[+\- ]|[<>] )?)([\s\S]*)$/) as [string, string, string];
    if (kind === 'sensitive') return `${pre}${sensitiveBody(body, isSecretsStore(file as string))}${cr}`;
    if (gpg || ppk > 0) {
      if (ppk > 0) ppk--;
      return body.trim() ? keyLine(pre, cr) : raw;
    }
    if (GPG_PRIVATE.test(body)) { gpg = true; masked++; return `${pre}${body.replace(/^(\s*(?:Key:\s*)?).*$/, '$1<private key line>')}${cr}`; }
    let out = body;
    const p = kind === 'ppk' && out.match(PPK_PRIVATE);
    if (p) ppk = Number(p[1]);
    if (kind === 'ppk') out = out.replace(/^(Private-MAC:\s*)(\S+)/, (all, head, v) => head + mask(v));
    if (kind === 'pgpass' && !COMMENT_LINE.test(out)) {
      const f = pgpassSplit(out);
      const cut = pgpassCut(out);
      if (f.length === 5 && cut > 0 && holdsCredential('password', f[4])) out = out.slice(0, cut) + mask(f[4] as string);
    }
    if (kind === 'htpasswd') {
      const h = out.match(HTPASSWD_LINE);
      if (h && holdsCredential('password', h[2])) out = out.slice(0, out.indexOf(':') + 1) + mask(h[2] as string);
    }
    if (kind === 'token' && !COMMENT_LINE.test(out)) out = out.replace(/\S+/, (v) => (holdsCredential('password', v) ? mask(v) : v));
    if (kind === 'spaced') {
      const s = out.match(SPACED_LINE);
      if (s && lineMaskable(unquote(s[2] as string), unquote(s[4] as string))) out = `${s[1]}${s[2]}${s[3]}${/^"/.test(s[4] as string) ? `"${mask(unquote(s[4] as string))}"` : mask(s[4] as string)}${s[5]}`;
    }
    if (kind === 'xml') out = maskXmlLine(out, mask, NONE, file);
    if (file === null || CONFIG_FILE.test(file)) {
      out = out.replace(JSON_PAIR, (all, k, between, v) => (between && lineMaskable(k, v) ? `"${k}${between}${mask(v)}"` : all));
      // an HCL attribute only in an HCL file: a headerless `git show <rev>:install.sh` holds `    AUTH="oauth"   # ...`
      const h = kind === 'hcl' && out.match(HCL_ATTR);
      if (h && lineMaskable(unquote(h[2] as string), h[4])) out = `${h[1]}${h[2]}${h[3]}"${mask(h[4] as string)}"${h[5]}`;
      // an HCL value is a value only when quoted: `password = var.db_password` names a variable
      const d = kind !== 'hcl' && out.match(DOTENV_LINE);
      if (d && lineMaskable(d[1] as string, unquote(d[2] as string))) out = `${out.slice(0, out.indexOf('=') + 1)}${mask(unquote(d[2] as string))}`;
      const y = out.match(YAML_PAIR);
      if (y && lineMaskable(unquote(y[2] as string).replace(/^:/, ''), y[5])) out = `${y[1]}${y[2]}${y[3]}${y[4]}${mask(y[5] as string)}${y[4]}${y[6]}`;
      const e = out.match(YAML_ENV_ITEM);
      if (e && lineMaskable(e[2] as string, unquote(e[3] as string))) out = `${e[1]}${e[2]}=${mask(unquote(e[3] as string))}`;
      // an INI / properties / .npmrc pair the passes above never read - a dotted, dashed or registry-path key
      // (`spring.datasource.password=`, `client-secret = `, `//registry.npmjs.org/:_authToken=`): `git diff` and
      // `git show HEAD:.npmrc` printed them raw, the probe judging them clean (audit 2026-10-08, replayed). `=` only,
      // so a search's `path:12:` prefix is never read as a key.
      const i = !d && !y && !e && kind !== 'hcl' && kind !== 'xml' && out.match(INI_STREAM_PAIR);
      if (i && lineMaskable(i[2] as string, unquote(i[4] as string))) out = `${i[1]}${i[2]}${i[3]}${mask(unquote(i[4] as string))}`;
      out = kind === 'hcl' ? maskQuotedEmbedded(out, mask) : maskEmbedded(out, mask);
    } else {
      out = maskBearer(out.replace(EMBEDDED_URL, (all, head, val) => (holdsCredential('password', val) ? head + mask(val) : all)), mask);
    }
    out = out.replace(SECRET_SHAPE_G, (x) => mask(x));
    return `${pre}${out}${cr}`;
  };
  // A search prints `path:12:text` (or `path:text`, or `path-12-text` around a match): the pair rules read the text, so
  // a line the whole-line pass left alone is tried again past its prefix - unless that pass moved the reader's state
  // (a header, a PEM or key-block opening): the second try would read the opening line as the block's first line.
  // never cut at the separator of a name's number: `--db-password-2=` reads on as `password-2=`, not as `2=`
  const GREP_PREFIX = /^(?:[A-Za-z]:)?[^\s:]+(?::\d+){0,2}[:-](?!\d+\s*[=:])/;
  const state = () => `${file}\n${gpg}${ppk}`;
  const save = () => ({ file, kind, gpg, ppk, masked });
  const restore = (to: ReturnType<typeof save>) => { ({ file, kind, gpg, ppk, masked } = to); };
  // One reading of a line: what it shows, how many it masked, and the values those were.
  const reading = (raw: string) => {
    const from = masked;
    took = [];
    const shown = line(raw);
    return { shown, values: took, count: masked - from };
  };
  // Whether every value one reading took stands inside a value the other took, and is shown no more often: a value on
  // the line twice may be taken at one place only.
  type Reading = ReturnType<typeof reading>;
  const times = (shown: string, v: string) => shown.replace(/<set \(\d+ chars\)>/g, '<>').split(v).length;
  const covers = (one: Reading, other: Reading) => other.values.every((v) => one.values.some((w) => w.includes(v)) && times(one.shown, v) <= times(other.shown, v));
  // A line with a search's prefix has two readings, whole and past the prefix, and each can see a value the other does
  // not: a later pair on the line made the whole reading count as done, and a value holding `-` or `:` looks like a
  // prefix. The two are never merged: the reading that covers the other stands as it is, and where neither does, what
  // follows the prefix is hidden.
  const grepLine = (raw: string) => {
    const was = save();
    const whole = reading(raw);
    const m = GREP_PREFIX.exec(raw);
    if (!m || was.file !== file || was.gpg !== gpg || was.ppk !== ppk) return whole.shown;
    const rest = raw.slice(m[0].length);
    // as before for a line the whole reading left alone: the reading past the prefix may move the state
    if (whole.shown === raw) { const past = reading(rest); return past.shown === rest ? raw : m[0] + past.shown; }
    // a mask that names no value (a store's line, a key's) is the whole reading's own
    if (whole.count !== whole.values.length || SENSITIVE_PREFIX.test(raw)) return whole.shown;
    const after = save();
    restore(was);
    const past = reading(rest);
    const moved = was.file !== file || was.gpg !== gpg || was.ppk !== ppk;
    restore(after);
    if (moved || past.shown === rest) return whole.shown;
    const prefixed = { ...past, shown: m[0] + past.shown };
    if (covers(whole, prefixed)) return whole.shown;
    if (covers(prefixed, whole)) { masked = was.masked + past.count; return prefixed.shown; }
    masked = was.masked + 1;
    const cr = raw.endsWith('\r') ? '\r' : '';
    // a value of the whole reading that reaches into the prefix leaves no part of the line to keep
    const kept = whole.shown.startsWith(m[0]) ? m[0] : '';
    return `${kept}<set (${raw.length - cr.length - kept.length} chars)>${cr}`;
  };
  return { line: grepLine, masked: () => masked };
}
// Appends one row to this session's hook-blocks ledger, built inside the try: a row that cannot be built or written is
// lost, never thrown. The callers check `unsetRepo` first.
export function appendRow(build: () => object): void {
  try {
    const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(process.env.CLAUDE_PROJECT_DIR || guardSecretValueState.payload.cwd || process.cwd(), ['hook-blocks']); } catch { return pathMod.resolve(process.env.CLAUDE_PROJECT_DIR || guardSecretValueState.payload.cwd || process.cwd(), docsRootEnv(), 'hook-blocks'); } })();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(pathMod.join(dir, `${String(guardSecretValueState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify(build()) + '\n');
  } catch { /* never throws */ }
}

// ---- the output masker (swap 1 of the complexity audit) ----
// PostToolUse on Bash: what the command printed goes back to the model with every credential value this run can name
// shown as <set (N chars)>. The values are read AFTER the run, from four sources: the files the command's text names
// (every value of a dotenv or a store, every env / headers string of a JSON config - ruling 14), the well-known
// credential files (credential verdicts only), the stores and the key file, and credential-named variables. Then the
// line pass (`lineRedactor`) reads each line, so a file a walk reached and nobody named is masked past its `path:N:`
// prefix. Only a value's exact text (and its JSON-escaped spelling) is caught - leak protection, never a wall. Past
// MASK_BUDGET_MS the output is withheld. A failed call and a Cursor payload are only observed (an `exposure` row of
// credential verdicts): PostToolUseFailure takes no replacement output - a stated ceiling - and Cursor replaces
// output for MCP tools alone.
export const msOr = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
// It says first that the command ran: a model that saw no output could run an edit a second time (G2-16).
export const WITHHELD = 'The command ran. Check the files it changed before you run it again. output withheld: the masker ran out of time';
export const WITHHELD_FAILED = 'The command ran. Check the files it changed before you run it again. output withheld: the masker failed';
export const spentMs = () => Math.round(process.uptime() * 1000);
const JSON_CONFIG = /(?:^|[\\/])(?:\.mcp\.json|\.claude[\\/]settings[^\\/]*\.json)$/i;
// Cursor spells the event `postToolUse` (ruling 15)
export const eventIs = (p: Payload, name: string) => { const e = String(p.hook_event_name || ''); return e.charAt(0).toUpperCase() + e.slice(1) === name; };
export const WITHHELD_UNSEEN = 'The command ran. Check the files it changed before you run it again. output withheld: a cd leads to a folder the guard cannot tell, and the project is too large to search for the file. Do not repeat the command for its output: print what you need alone, with the folder written out.';
// Observation of names, never a parse: script strings are included. Each different word once, with no limit by count.
export const commandNames = (command: unknown) => [...new Set(String(command).split(/[\s"'`=:;|&<>(),]+/))].filter(Boolean);
export const pathFragments = (command: unknown) => commandNames(command).filter((f) => /[/.~]/.test(f));
// What a print of one file would carry: [{ key, value }]. `every`: the command named the file.
export function valuesOf(file: string, { every = false }: { every?: boolean } = {}): PrintedValue[] {
  const out: PrintedValue[] = [];
  const keep = (key: unknown, value: unknown, any: boolean) => { out.push({ key: String(key), value: String(value), any }); };
  // A password inside a value kept whole (a DSN under a credential name) is kept on its own too, since a print shows the
  // part. It takes a part's limits, so a short everyday word in a DSN is not hidden in every output; a store's parts keep
  // the store's own (L1-11, below).
  const put = (key: unknown, value: unknown, any: boolean = false) => { keep(key, value, any); maskEmbedded(String(value), (x) => { keep(key, x, false); return ''; }); return ''; };
  if (TEMPLATE_FILE.test(baseOf(file)) || isKeyStore(file)) return out;
  let text;
  try { text = readText(file, MAX_BYTES); } catch { return out; }
  if (kindByName(file) === 'sensitive') {
    // the store and the key file give every live value; a dotenv only when named, else its credential verdicts
    // the companion key file mixes credentials with slugs and org names (card item 4): its credential verdicts only
    const all = baseOf(file) === KEY_FILE ? false : every || !DOTENV_FILE.test(baseOf(file));
    const store = isSecretsStore(file);
    for (const line of text.split(LINES)) {
      const m = COMMENT_LINE.test(line) ? null : line.match(DOTENV_LINE);
      if (!m) continue;
      const raw = unquote(m[2] as string);
      const v = defaultOf(raw) ?? raw;   // L1-10: what a `${VAR:-x}` prints is its default
      // A3: the store gives a value only when its key names a credential (2 characters or more) or the value looks like one
      // L1-11: a password inside a value is named whether or not the whole value is hidden (a DSN's key hides it whole, the print shows the part)
      if (store) { if (storeValueMasked(m[1], v)) put(m[1], v, keyHidesValue(m[1], v)); maskEmbedded(v, (x) => put(m[1], x, true)); continue; }
      if (all ? isLive(v) : maskable(m[1] as string, v)) put(m[1], v); else maskEmbedded(v, (x) => put(m[1], x));
    }
    return out;
  }
  // strict, else - a `.json` / `.jsonc` - the lenient read (SG1-F2)
  const json = jsonDoc(text, file);
  const open = every && (JSON_CONFIG.test(String(file)) || realOf(file) === realOf(pathMod.join(accountDir(), 'settings.json')));
  const labels = TRANSLATION_PATH.test(String(file));
  // a list of what is left, never a call per level, so the depth of a document does not matter
  const walk = (from: unknown, name: string, under: string, whole: boolean): void => {
    const left: Array<[unknown, string, string, boolean]> = [[from, name, under, whole]];
    for (let next = left.pop(); next; next = left.pop()) {
      const [node, key, parent, all] = next;
      if (typeof node === 'string') {
        if (all ? isLive(node) : (!labels && (maskable(key, node) || hostCredential(parent, key, node))) || SECRET_SHAPE.test(node) || PEM_PRIVATE.test(node)) put(key, node);
        else maskEmbedded(node, (x) => put(key, x));
      } else if (Array.isArray(node)) for (let i = node.length - 1; i >= 0; i--) left.push([node[i], all ? key : '', parent, all]);
      else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node).reverse()) left.push([v, k, key, all || (open && /^(?:env|headers)$/.test(k))]);
    }
  };
  if (json === undefined) {
    // SG1-F2: a `.json` / `.jsonc` no lenient read parses (a truncated file) - each `"key": "value"` pair is judged as the
    // walk judges a leaf, so the bare value is masked wherever it prints; the format pass below adds what it finds
    if (JSONISH_FILE.test(String(file))) for (const [k, v] of jsonPairs(text)) walk(v, k, '', false);
    const hit = secretIn(file); // source code, a doc, a translation bundle: nothing
    if (!hit) return out;
    const names = new Map(((otherPairs(text, file) || {}).pairs || []).map(([k, v]) => [String(v), k]));
    for (const l of text.split(LINES)) { const m = l.match(DOTENV_LINE); if (m) names.set(unquote(m[2] as string), m[1] as string); }
    maskFormatText(text, file, (v) => put(names.get(v) || hit, v), (v) => v && put(hit, v));
    return out;
  }
  walk(json, '', '', false);
  return out;
}
// Longest value first, then the line pass (`lineRedactor`) line by line (its search form reads past a `path:N:` prefix).
export function maskText(text: unknown, values: Map<string, ValueSource>): { text: string, count: number, hits: ValueSource[] } {
  const hits: ValueSource[] = [];
  let out = String(text);
  const list = [...values.keys()].filter((v) => !ARMOUR_ONLY.test(v)).sort((a, b) => b.length - a.length);
  // a whole token only (card item 4): a mask inside a word left the letters around it, which gave the value away
  const token = (v: string) => `${WORD_CHAR.test(v[0] as string) ? '(?<![A-Za-z0-9_])' : ''}${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${WORD_CHAR.test(v[v.length - 1] as string) ? '(?![A-Za-z0-9_])' : ''}`;
  if (list.length) out = out.replace(new RegExp(list.map(token).join('|'), 'g'), (v) => { hits.push(values.get(v) as ValueSource); return `<set (${v.length} chars)>`; });
  // a private key's body lines are known from the whole text (`hideKeyBlocks`) and a line that is one never reaches the
  // line pass; a key on one line is hidden in what that pass leaves. A block counts as one value, none where the pass
  // masked its BEGIN line.
  const keys = out.includes('-----') ? hideKeyBlocks(out) : { text: out, whole: new Set<number>(), blocks: [] };
  const shapes = lineRedactor();
  const taken = new Set<number>();
  let inline = 0;
  out = keys.text.split('\n').map((l, i) => {
    if (keys.whole.has(i)) return l;
    const was = shapes.masked();
    const shown = hideInlineKeys(shapes.line(l));
    if (shapes.masked() > was) taken.add(i);
    inline += shown.count;
    return shown.text;
  }).join('\n');
  return { text: out, count: hits.length + shapes.masked() + inline + keys.blocks.filter((begin) => !taken.has(begin)).length, hits };
}
