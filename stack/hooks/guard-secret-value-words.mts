// guard-secret-value-words.mts - the key and value words of the credential judgement - secret shapes, sample values, key words and the file kinds a name or a text gives.
// Moved out of guard-secret-value-command.mts unchanged (file-splits plan, task A8); its functions include secretKeyIn, secretLineIn, kindByName and kindByContent.
import pathMod from 'node:path';
import { isDataRootSecrets } from './guard-secret-value-stores.mts';
// Keys whose value is a credential - the SAME string as meta/environment.json `secret_key_pattern`
// (npm run lint fails when the two differ), matched case-insensitively so `apiKey` and `API_KEY`
// judge alike. The hook ships without meta/, hence the copy.
const SECRET_KEY_SOURCE = '(TOKEN|SECRET|KEY|PASSWORD|PASSWD|DSN|CREDENTIAL|AUTH)$';
export const SECRET_KEY_RE = new RegExp(SECRET_KEY_SOURCE, 'i');
// A bare origin - scheme, host, an optional port, at most one closing slash - is an address, never a credential, under any key
// (`Endpoints.Auth: https://auth.example.com`). Userinfo, a path or a query leave this form, so they are judged as before.
const ORIGIN_URL = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?\/?$/;
// The output masker's own key test (A3, 2026-11-27; the user's pick 'Mask secret-shaped values only', widened to short
// secrets such as ADMIN_CODE=4821): a STORE value is masked when a word of its key is one of these, or its value looks
// like a credential. A word is a part of the key split on `_` `-` `.` and case changes; a word of END_WORD_MIN letters or
// more also counts at the key's end (GITHUBTOKEN), a shorter one never does (KEY is no part of MONKEY). Read by the
// masker only: SECRET_KEY_SOURCE above stays the input guard's, and lint holds it equal to meta/environment.json.
const OUTPUT_CREDENTIAL_WORDS = Object.freeze(['TOKEN', 'SECRET', 'KEY', 'APIKEY', 'PASSWORD', 'PASSWD', 'PASS', 'PWD', 'PIN', 'OTP', 'CODE', 'LOGIN', 'DSN',
  'CREDENTIAL', 'CREDENTIALS', 'CRED', 'AUTH', 'CERT', 'PRIVATE', 'SIGNING', 'SALT', 'HASH', 'COOKIE', 'SESSION', 'PASSPHRASE']);
// A value of 2 or 3 characters is masked only under one of these (a weak word such as CODE or KEY would mask every `src`
// or `30` in the output); under any listed word a value of WEAK_VALUE_MIN characters or more is masked.
const STRONG_CREDENTIAL_WORDS = Object.freeze(['PASSWORD', 'PASSWD', 'PASS', 'PWD', 'PIN', 'OTP', 'SECRET', 'TOKEN', 'PASSPHRASE']);
const WEAK_VALUE_MIN = 4;
// A short word also ends a joined key (MASTERKEY, DBPASS, ADMINPWD) - except an ordinary word that happens to end in one.
const JOINED_END_WORDS = Object.freeze(['KEY', 'PASS', 'PWD']);
const NOT_CREDENTIAL_WORDS = Object.freeze(['MONKEY', 'TURKEY', 'DONKEY', 'HOCKEY', 'JOCKEY', 'WHISKEY', 'HOTKEY', 'PUBKEY', 'MONKEYS', 'BYPASS', 'COMPASS', 'TRESPASS', 'SURPASS', 'UNDERPASS', 'OVERPASS']);
const KEY_WORD_SPLIT = /[_.-]+|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/;
const END_WORD_MIN = 5;
// A value the line-shape redactor never takes for a credential: a type word (`originKey: string,`) or a value of 1-3
// characters, which no output line gives away. A capitalised identifier counts when a `,` `;` `)` or `>` follows it.
const TYPE_WORDS = Object.freeze(['string', 'number', 'boolean', 'unknown', 'any', 'never', 'void', 'null', 'undefined', 'object', 'true', 'false']);
const TYPE_NAME_END = /^[A-Z][A-Za-z0-9_<>]*[,;)>]$/;
const TYPE_NAME_MAX = 16;
// A name with this many capital humps and no digit run past 3 (Uint8Array, S3Client, OAuth2Client) is a type too.
const TYPE_NAME_HUMPS = 2;
const LONG_DIGIT_RUN = /\d{4}/;
export const SHORT_VALUE_MAX = 3;
// A store value of one character is never masked, whatever its key (`PIN=7` would hide every standalone 7); two or more are.
export const STORE_VALUE_MIN = 2;
// The lookbehind in the `eyJ` branch keeps a long `eyJ-eyJ-...` run to one scan: only the first start in a run is tried,
// and it covers every later one.
// The value shapes the stack's credentials take -the owner of `credential-literal-shapes` (meta/shared-rules.json); each site there copies this line.
export const SECRET_SHAPE = /\b(sntryu_[0-9a-f]{16,}|ctx7sk-[0-9a-f-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|glpat-[0-9A-Za-z_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ(?<!\beyJ[A-Za-z0-9_-]*?eyJ)[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
// A credential file is small - a settings.json is under 10 KB - so the cap costs this gate nothing
// on the files it exists for. Past it a file is judged by its FIRST MAX_BYTES, and a Read naming
// `offset` / `limit` by the lines it asks for (audit 2026-10-30 HK-07: a 600KB dotenv and a 910KB
// terraform state holding a DB password passed every route) - scanning megabytes on every Bash call
// would cost every session for that one shape. The stated ceiling: a credential past the first
// MAX_BYTES of a file printed whole (no window) is not seen.
export const MAX_BYTES = 512 * 1024;
// The Grep tool's tree walk ceilings (walkCredentialFile); past a count ceiling a walk is unjudged (the kept residual).
// Past the DEADLINE it is refused with its routes, never allowed: a slow tree is no reason to let a search print.
export const WALK_DEADLINE_MS = 6000;
export const WALK_FILES = 4000;
export const WALK_BYTES = 32 * 1024 * 1024;
export const WALK_ENTRIES = 100000;
export const WALK_LAST = /^(?:\.venv|venv|\.tox|\.nox|__pycache__|vendor|target|dist|build|out|bin|obj|\.next|\.nuxt|\.gradle|\.terraform|Pods|bower_components|\.cache|site-packages)$/;

// A `${VAR}` placeholder or a blank is not a live value - .mcp.json carries `${SENTRY_ACCESS_TOKEN}`
// by design, and an installer seeds `"SENTRY_ACCESS_TOKEN": ""` for the user to fill in.
// A variable REFERENCE is no value either (2.1.6): `$NPM_TOKEN` in a CI file (an upper-case name - `$ecret` is a
// password), `%API_KEY%` in a Windows config, a workflow's `${{secrets.X}}`, a Helm or Jinja `{{.Values.x}}`, an
// Octopus `#{X}`, an Azure DevOps or MSBuild `$(X)` and a maven-filtered `@x@`.
// A `${VAR:-default}` (also `-`, `:=`, `=`) is read as its default (L1-10): the default is what prints when VAR is unset, so a live
// default makes the whole value live and a blank or reference default leaves it a placeholder.
const DEFAULT_EXPANSION = /^\$\{[A-Za-z_]\w*:?[-=]([^}]*)\}$/;
export const defaultOf = (v: unknown): string | null | undefined => { const m = typeof v === 'string' ? DEFAULT_EXPANSION.exec(v.trim()) : null; return m ? m[1] : null; };
export const isPlaceholder = (v: unknown): boolean => typeof v === 'string'
  && /^(?:\$\{[^}]*\}|\$\{\{[^}]*\}\}|\{\{[^}]*\}\}|#\{[^}]*\}|\$\([\w.-]+\)|@[\w.-]+@|\$[A-Z_][A-Z0-9_]*|%[A-Za-z_]\w*%)$/.test(v.trim())
  && !isLive(defaultOf(v));
export const isLive = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '' && !isPlaceholder(v);

// CONTENT tells that a credential-shaped KEY is not holding a credential - the false positives the
// key name alone cannot separate (measured on real projects): an i18n bundle's `"password":
// "Password"`, an MV3 manifest's `"key": "MIIB..."` (a PUBLIC key), a `.env.example`'s
// `API_KEY=your-api-key-here`. A value that repeats its own key, carries whitespace (a label, not a
// token), reads as placeholder vocabulary, or starts with `MII` (DER/base64 public key) is a sample.
// These apply to the FILE judgement only - `--presence` still reports a placeholder as such, since
// there the placeholder IS the answer. Accepted gap: a test fixture holding a fake credential under
// a credential-shaped key (`"apiKey": "test-key-1234"`) has no content tell and still blocks - read
// it through `--presence`, or rename the key.
const TEMPLATE_VALUE = /^(?:your[-_]|<[^>]+>$|changeme|x{3,}$|\.\.\.$|todo|replace|example|dummy|placeholder)/i;
// A companion catalog's `auth` / `noKey` mode values say HOW a server authenticates, not a credential (SG1 D1).
// Exact and case-sensitive: a new word is one entry, and anything not listed stays guarded (fails closed).
const MODE_WORDS = new Set(['token', 'oauth', 'optional-token']);
// A value that IS an identifier NAME names a credential, it is not one: SCREAMING_SNAKE with at
// least one underscore, no lower case, nothing else in it. Measured: this stack's OWN catalogs are
// lists of variable names under a field literally called `key`, so `meta/environment.json`
// (`env.0.key` = `ALFRED_CODE_DOCS_VERSIONING`) and `meta/migrations.json`
// (`detect.settings_env_key` = `ALFRED_CODE_FRESH_SESSION_PCT`) were read as credential files - on the Read
// route a block, and on the shell route something worse: every `key` in the file the guided walks
// run on came back as `<set (N chars)>`. A SHAPE match still wins, so an all-caps credential like
// an AWS `AKIA...` id (no underscore anyway) is judged on its shape, not excused as a name. The
// gap this accepts is a real password spelled in screaming snake under 64 characters.
const NAME_VALUE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
// A private key in PEM form is ONE value spanning lines, so the whitespace tell below would read it as a
// label. Measured: a Firebase `PrivateKey` printed raw in the redacted view of an appsettings file.
export const PEM_PRIVATE = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/;
// A machine credential is ASCII. A value carrying a letter outside it is a human-language LABEL -
// the i18n tell the whitespace rule above misses, because a one-word translation of 'Password' has
// no space in it (measured: a translation bundle came back as a 52.5KB 'redacted view ... 4
// credential value(s)', and at replay `grep` and `cat` on an i18n file were still rewritten). A
// SHAPE match still wins, so nothing with a known credential shape is excused here.
const NON_ASCII = /[^\x00-\x7F]/;
// A file path: home- or cwd-relative, under a variable, under a system or secrets directory, or a drive letter. A bare
// `/Xk3abc/def` is left out on purpose - a base64 secret can start with a slash.
const FILE_PATH = /^(?:~|\.\.?|\$\{?[A-Za-z_]\w*\}?|\/(?:etc|home|Users|var|opt|usr|run|tmp|srv|root|mnt|data|secrets?|certs?|keys?|ssl)|[A-Za-z]:)[\\/][^\s:*?"<>|]*$/;
// A field named exactly `key` is most often an IDENTIFIER - measured: a Confluence page's `space.key = "SD"` blocked
// its Read. There the value must look like a credential: a known shape, or 16+ characters, no whitespace, at least two
// character classes. `apiKey`, `api_key`, `SECRET_KEY` are judged as before. A YAML or INI pair arrives under its
// dotted path (`space.key`), so the last segment is the name.
const BARE_KEY = /(?:^|[.:])key$/i;
// A lowercase name in short separated words (`customfield_10010`, `team-alpha-board`) is an identifier, not a token.
const IDENTIFIER = /^[a-z][a-z0-9]{0,15}(?:[_.-][a-z0-9]{1,12})+$/;
const credentialLike = (s: string) => SECRET_SHAPE.test(s)
  || (s.length >= 16 && !/\s/.test(s) && !IDENTIFIER.test(s) && [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(s)).length >= 2);
// A trailing number, with or without `_` `-` `.` `:` before it, says which one of several a name is, never what it
// holds (G2-18: `DB_PASSWORD_4` printed raw), so every name is judged without it. Walked from the end: a pattern for
// `(?:[_.:-]?\d+)+$` backtracks without end on a long run of digits. A number glued to `auth` is part of a protocol's
// name, not a counter (`oauth2`, `auth2`), so it stays.
export const unnumbered = (name: unknown): string => {
  const s = String(name);
  let end = s.length;
  for (;;) {
    let at = end;
    while (at > 0 && s.charCodeAt(at - 1) >= 48 && s.charCodeAt(at - 1) <= 57) at--;
    if (at === end || s.slice(Math.max(0, at - 4), at).toLowerCase() === 'auth') return s.slice(0, end);
    // .NET's environment spelling of an array item puts two (`Smtp__Password__1`)
    end = at > 0 && '_-.:'.includes(s[at - 1] as string) ? (s.startsWith('__', at - 2) ? at - 2 : at - 1) : at;
  }
};
export const isSampleValue = (key: unknown, v: unknown): boolean => {
  const s = String(v).trim();
  if (PEM_PRIVATE.test(s)) return false;
  if (MODE_WORDS.has(s) || ORIGIN_URL.test(s)) return true;
  const name = unnumbered(key);
  if (BARE_KEY.test(name) && !credentialLike(s)) return true;
  return [String(key), name].some((k) => s.toLowerCase() === k.toLowerCase())
    // a form's second field: `password2 = password1`, as `password = password`
    || (name !== String(key) && /^\D+\d{1,2}$/.test(s) && unnumbered(s).toLowerCase() === name.toLowerCase())
    || /\s/.test(s) || TEMPLATE_VALUE.test(s) || s.startsWith('MII')
    || /^(?:true|false|yes|no|on|off|null|none|nil)$/i.test(s) // a switch (`auth: true`), not a secret
    || FILE_PATH.test(s) // where a key lives (`ssl_certificate_key /etc/nginx/site.key;`, `SSH_KEY=~/.ssh/id_rsa`), not the key
    || (NON_ASCII.test(s) && !SECRET_SHAPE.test(s))
    || (s.length <= 64 && NAME_VALUE.test(s) && !SECRET_SHAPE.test(s));
};
export const holdsCredential = (key: unknown, v: unknown): boolean => isLive(v) && !isSampleValue(key, v);
// A3: does the key name a credential (OUTPUT_CREDENTIAL_WORDS)? Pure: the key alone decides.
// Each word of OUTPUT_CREDENTIAL_WORDS the key names: as a part (a trailing S is allowed: TOKENS), a 5-letter word or more at
// a part's start or end (SECRETKEY, GITHUBTOKEN), or KEY / PASS / PWD at the end of a joined part (DBPASS).
const credentialWords = (key: unknown): string[] => {
  const parts = unnumbered(key).split(KEY_WORD_SPLIT).filter(Boolean).map((part) => part.toUpperCase());
  return OUTPUT_CREDENTIAL_WORDS.filter((word) => parts.some((part) => {
    if (part === word || part === `${word}S`) return true;
    if (word.length >= END_WORD_MIN) return part.startsWith(word) || part.endsWith(word) || part.endsWith(`${word}S`);
    return JOINED_END_WORDS.includes(word) && !NOT_CREDENTIAL_WORDS.includes(part) && (part.endsWith(word) || part.endsWith(`${word}S`));
  }));
};
const credentialKey = (key: unknown) => credentialWords(key).length > 0;
const strongCredentialKey = (key: unknown) => credentialWords(key).some((word) => STRONG_CREDENTIAL_WORDS.includes(word));
// A3: a type word or a capitalised type name, as `string,` or `ApiKey;` - never a credential value.
export const typeWord = (value: unknown) => {
  const text = String(value).trim();
  // a capitalised name counts with no digit and under TYPE_NAME_MAX characters, or with TYPE_NAME_HUMPS capitals and no
  // long digit run: `Summer2024x;` (one hump, a 4-digit run) and `Xy9fakefakefake;` (one hump) are passwords
  const humps = (text.match(/[A-Z]/g) || []).length;
  const named = TYPE_NAME_END.test(text) && ((!/\d/.test(text) && text.length < TYPE_NAME_MAX) || (humps >= TYPE_NAME_HUMPS && !LONG_DIGIT_RUN.test(text)));
  return TYPE_WORDS.includes(text.replace(/[,;)>]+$/, '')) || named;
};
// A3: is this live store value hidden in output - its key names a credential (and the value is 2 characters or more), or the value has a credential shape.
export const keyHidesValue = (key: unknown, value: string) => (value.length >= WEAK_VALUE_MIN && credentialKey(key)) || (value.length >= STORE_VALUE_MIN && strongCredentialKey(key));
export const storeValueMasked = (key: unknown, value: string) => isLive(value) && !ORIGIN_URL.test(value.trim()) && (keyHidesValue(key, value) || credentialLike(value) || PEM_PRIVATE.test(value));
// A credential INSIDE a larger value: a connection string's `Password=` / `Pwd=` (`;` pairs, or Redis's `,`
// pairs) and a URL's userinfo (`postgres://user:<pw>@host`). The key names the CONNECTION (`Postgres`,
// `DATABASE_URL`), so the key test never saw it. Measured: a Staging Postgres and Redis password printed raw
// in the redacted view whose header promised no value enters the chat. The value is judged like any other -
// a `${VAR}` placeholder or a template word is not live - and only the password part is masked.
// The name is taken with its number (`Password2`), which `unnumbered` reads: group 2 is the name, group 3 the value.
const EMBEDDED_PAIR = /((?:^|[;,])\s*((?:password|pwd)(?:[_.:-]{0,2}\d+)?(?:[_.:-]{1,2}\d+)*)\s*=\s*)([^;,]*)/gi;
// L1-11: a pair after a blank (`host=db user=app password=x`, libpq's DSN) ends at the next blank; the `;` and `,` pairs above keep their own reading.
const EMBEDDED_SPACE_PAIR = /((?<=[^;,\s])\s+((?:password|pwd)(?:[_.:-]{0,2}\d+)?(?:[_.:-]{1,2}\d+)*)\s*=\s*)(?!<set \()([^;,\s]*)/gi;
// The scheme is read backwards from the `://`, not forwards from each word boundary: a long `a.b.c...` run cost the square
// of its length, and the masker's time with it (G2-16). Group 1 starts at the `://`; the scheme before it stays as written.
export const EMBEDDED_URL = /(:\/\/(?<=\b[a-z][a-z0-9+.-]*:\/\/)[^\s:/@]*:)([^@\s/]+)(?=@)/gi;
// A `Bearer <token>` under any key (SG1 Change 1; RFC 6750 section 2.1's b64token): the space excused the whole value
// as a sample, so the token alone is judged - a known shape, or a credential-like token with no sample tell.
const EMBEDDED_BEARER = /(\bBearer +)([A-Za-z0-9\-._~+/]+=*)(?![A-Za-z0-9\-._~+/=$%{#])/gi;
const bearerToken = (t: string) => isLive(t) && (SECRET_SHAPE.test(t) || (credentialLike(t) && holdsCredential('password', t)));
export const embeddedCredential = (v: unknown) => typeof v === 'string'
  && ([...v.matchAll(EMBEDDED_PAIR), ...v.matchAll(EMBEDDED_SPACE_PAIR)].some((m) => holdsCredential(m[2], m[3]))
    || [...v.matchAll(EMBEDDED_URL)].some((m) => holdsCredential('password', m[2]))
    || [...v.matchAll(EMBEDDED_BEARER)].some((m) => bearerToken(m[2] as string)));
export const maskBearer = (v: string, mask: (value: string) => string): string => v.replace(EMBEDDED_BEARER, (all, head, tok) => (bearerToken(tok) ? head + mask(tok) : all));
// The bearer form is read first: a pair pattern would take the word `Bearer` for a password and leave the token. A token
// is held aside as `\0<n>\0` while the pairs are read. A pair whose whole value is that form is the bearer's to mask; a
// longer value takes the token back and is hidden whole.
const HELD = /\u0000(\d+)\u0000/g;
const PAIR_IS_BEARER = /^["']?Bearer +\u0000\d+\u0000["']?\s*$/i;
const SPACE_PAIR_IS_BEARER = /^["']?Bearer +\u0000\d+\u0000/i;
export const maskEmbedded = (v: string, mask: (value: string) => string): string => {
  const held: string[] = [];
  const back = (text: string) => text.replace(HELD, (all, n) => held[Number(n)] ?? all);
  return v
    .replace(EMBEDDED_BEARER, (all, head, tok) => (bearerToken(tok) ? `${head}\u0000${held.push(tok) - 1}\u0000` : all))
    .replace(EMBEDDED_PAIR, (all, head, name, val) => (!PAIR_IS_BEARER.test(val) && holdsCredential(name, back(val)) ? head + mask(back(val)) : all))
    .replace(EMBEDDED_SPACE_PAIR, (all, head, name, val, at, text) => (!SPACE_PAIR_IS_BEARER.test(text.slice(at + head.length)) && holdsCredential(name, back(val)) ? head + mask(back(val)) : all))
    .replace(EMBEDDED_URL, (all, head, val) => (holdsCredential('password', val) ? head + mask(back(val)) : all))
    .replace(HELD, (all, n) => (held[Number(n)] === undefined ? all : mask(held[Number(n)] as string)));
};
// A file-SHAPE tell: a basename ending .example / .sample / .template / .dist ships the KEYS, never
// the values - judging it blocks the one file a session legitimately reads to learn what to fill in.
export const TEMPLATE_FILE = /\.(?:example|sample|template|dist)$/i;

// A FILE's key names more than a variable's name does (2.1.6): rclone's `pass`, redis's `requirepass`, a `db.pass`,
// a passphrase, a kubeconfig's `client-key-data`, a camelCase `userPass` or a publish profile's `userPWD`. Only a key
// inside a file reads these - a variable name is judged by SECRET_KEY_RE alone, the pattern environment.json pins
// (`PWD=/home` is the shell's working directory, never a password, and needs a lowercase letter before it here).
const FILE_KEY_EXTRA = /(?:^|[._-])pass(?:phrase)?$|(?:^|[._-])(?:client|private)[-_]?key[-_]?data$|^requirepass$/i;
const CAMEL_PASS = /[a-z0-9](?:Pass(?:phrase)?|PWD|Pwd)$/;
export const credKey = (k: string) => { const n = unnumbered(k); return SECRET_KEY_RE.test(n) || FILE_KEY_EXTRA.test(n) || CAMEL_PASS.test(n); };
// A credential keyed by the HOST it opens, under a map whose own name says what it holds - composer's auth.json
// (`github-oauth: { github.com: <token> }`, `gitlab-token`, `bearer`).
const HOST_KEY = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?$/i;
export const hostCredential = (parent: string, k: string, v: unknown): boolean => HOST_KEY.test(k) && (credKey(parent) || /^bearer$/i.test(unnumbered(parent))) && holdsCredential(k, v);

// The dotted path of the first credential-shaped key holding a live string, or null. Depth-capped:
// a settings file is shallow, and the cap keeps a pathological JSON from costing the call.
// `labels`: the file is a translation bundle, where `password` / `token` / `secret` are UI STRINGS
// under their own English names. The key test cannot hold there - every label it matches is a
// label - so only a value that IS a credential counts: a known shape, a PEM key, a connection
// string's embedded password.
export function secretKeyIn(node: unknown, prefix: string, depth: number, labels: boolean, parent: string = ''): string | null {
  if (!node || typeof node !== 'object' || depth > 6) return null;
  for (const [k, v] of Object.entries(node)) {
    const here = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') {
      if ((!labels && ((credKey(k) && holdsCredential(k, v)) || hostCredential(parent, k, v))) || (labels && SECRET_SHAPE.test(v))
        || PEM_PRIVATE.test(v) || embeddedCredential(v)) return here;
    } else {
      // Claude Code's own feature-flag cache in `~/.claude.json` names flag fields, never a credential: its
      // `...impressionKey` read as a camelCase `Key` and refused a read-only loop over config files (audit 2026-10-20
      // C17, 5e550143). The cache alone - a credential anywhere else in the file still counts.
      if (k === 'cachedGrowthBookFeatures') continue;
      const hit = secretKeyIn(v, here, depth + 1, labels, k);
      if (hit) return hit;
    }
  }
  return null;
}
export const DOTENV_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
export const unquote = (v: string) => v.trim().replace(/^(["'])(.*)\1$/, '$2');
// Lines split on CRLF as well as LF: DOTENV_LINE ends in `(.*)$` and `.` never crosses a line
// terminator, so a Windows-authored .env split on `\n` alone matched NO line - a live key passed
// and --presence reported every key absent (reproduced with a CRLF fixture).
export const LINES = /\r?\n/;
export function secretLineIn(text: string): string | null {
  for (const line of text.split(LINES)) {
    const m = line.match(DOTENV_LINE);
    if (m && ((credKey(m[1] as string) && holdsCredential(m[1], unquote(m[2] as string))) || embeddedCredential(unquote(m[2] as string)))) return m[1] as string;
  }
  return null;
}
// The credential files that are neither JSON nor dotenv, each read into [name, value] pairs that the content test,
// --presence and --redacted all share. 2.1.6 read INI - `~/.aws/credentials`, `~/.pypirc`, any file whose first line
// is a `[section]`, and `~/.npmrc`, whose keys are `//host/:_authToken` - netrc (`~/.netrc`, `_netrc`) and a URL per
// line (`~/.git-credentials`). Measured: `cat ~/.aws/credentials` printed the secret raw, its first line a section
// header, so neither test above ever read it. The concerns round closed every other format a credential ships in:
// `.pgpass`, `.htpasswd`, YAML (a kubeconfig, gh's hosts.yml, `.yarnrc.yml`, gem credentials, a Kubernetes Secret, a
// compose environment list, bundler's config), XML (maven's settings.xml and settings-security.xml, a NuGet.Config, a
// web.config connection string, a publish profile), HCL (`.terraformrc`, `*.tf`, `*.tfvars`), properties and the
// other INI spellings by name (`.properties`, `.cnf`, `.conf`, `.toml`, `.s3cfg`, `.boto`), yarn v1's space pairs, a
// private key file (PEM, OpenSSH, PuTTY, GnuPG), a token file (`.vault-token`) and a binary key store (`.p12`, `.pfx`,
// `.jks`, `.keystore`, `.kdbx`, `.mylogin.cnf`). A pair's third field says how its value is judged: absent, by its
// key; `pos`, by its POSITION (a `.pgpass` password field, an `.htpasswd` hash, a Secret's data); `always`, the whole
// file is the credential (a private key). A key that NAMES a key (`signingkey`, `publickey`, .NET's `publicKeyToken`)
// holds none.
export const INI_SECTION = /^\s*\[([^\]\n]+)\]\s*$/;
export const INI_LINE = /^\s*([A-Za-z_][\w.-]*|\/\/[^=\s]+)\s*[=:]\s*(.*)$/;
export const COMMENT_LINE = /^\s*(?:[#;]|$)/;
export const URL_CRED = /^\s*[a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:([^@\s/]+)@([^\s/:?#]+)\S*\s*$/i;
const NETRC_FILE = /(?:^|[\\/])[._]netrc$/i;
export const NPMRC_FILE = /(?:^|[\\/])\.npmrc$/i;
export const NAMES_A_KEY = /(?:^|[._-])(?:signing|public|pub)[_-]?key$|publickeytoken$/i;
// A ticket key (Jira's `issueIdOrKey`) and a keyboard key (`ctrlKey`, `HotKey`) name no credential - for the OUTPUT masker and the
// pair readers beside NAMES_A_KEY, never for `credKey`: the input guard's file judge (a Read has no masker) still reads them
// as credential names. Case counts: a bare `OrKey` is not exempt (`secretOrKey` is a JWT signing secret), and `saltKey` or
// `snapshotKey` only END like `altKey` / `hotKey`. Accepted cost: `config.altKey` or `ApiAltKey` (an 'alternate key' that is
// a real secondary credential) prints unmasked - the keyboard word cannot be told from it by name.
const TICKET_OR_KEYBOARD_KEY = /IdOrKey$|(?:^|[._-])(?:hot|ctrl|shift|alt|modifier)Key$|(?:Hot|Ctrl|Shift|Alt|Modifier)Key$/;
export const namesAKey = (k: string): boolean => NAMES_A_KEY.test(unnumbered(k));
export const namesNoCredential = (k: string): boolean => namesAKey(k) || TICKET_OR_KEYBOARD_KEY.test(unnumbered(k));
export const KEY_STORE = 'key store';
// The project's secret store has two names (item 3, 2026-10-25): `.secrets` from this release, `.sensitive-data` until
// every install has moved (stack/mcp/data-root.mts, pinned as secret-file-names). `.sensitive-data` is the store by its
// name alone; `.secrets` only directly under the data root (isDataRootSecrets), since a project keeps a `.secrets` of
// its own too - the file nektos/act reads.
export const SECRET_FILES = Object.freeze(['.secrets', '.sensitive-data']);
export const [SECRETS_FILE, LEGACY_SECRETS_FILE] = SECRET_FILES;
// a companion plugin's key file: every value is a credential (SG1 D2). Not a SECRET_FILES store: --with-sensitive never reads it.
export const KEY_FILE = '.mcps-secrets';
// A dotenv is `sensitive` by name too (swap 1 ruling 14): the masker shows every value of one a command names.
export const DOTENV_FILE = /^\.env(?:\..+)?$/i;
export const KEYSTORE_FILE = /\.(?:p12|pfx|jks|jceks|keystore|bks|kdbx)$|^\.mylogin\.cnf$|^(?:credentials|access_tokens)\.db$/i;
const PEM_BEGIN_LINE = /^\s*-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\s*$/;
// Blanks of its own line only before the words: `^` stands after every `\r` too, so a run of them read from each of its
// places cost the square of its length (review M2). A key behind blank lines is found from its own line start.
export const GPG_PRIVATE = /^[^\S\n\r\u2028\u2029]*(?:Key:\s*)?\((?:\d+:)?(?:protected-)?private-key\b/m;
const PPK_HEAD = /^PuTTY-User-Key-File-\d+:/;
export const HCL_BLOCK = /^\s*([\w-]+)((?:\s+"[^"]*")*)\s*\{\s*$/;
const YAML_KEY_LINE = /^\s*(?:"[^"]*"|'[^']*'|[^\s#'"{}[\]|>!&*%@,=][^#=]*?)(?<!\s)\s*:(?:\s|$)/;
export const baseOf = (file: unknown): string => pathMod.basename(String(file));
export const extOf = (file: unknown): string => { const b = baseOf(file); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i + 1).toLowerCase() : ''; };
export function kindByName(file: string): string | null {
  const b = baseOf(file).toLowerCase();
  const e = extOf(file);
  if (/^(?:\.pgpass|pgpass\.conf)$/.test(b)) return 'pgpass';
  if (/(?:^|\.)htpasswd$/.test(b)) return 'htpasswd';
  if (NETRC_FILE.test(String(file))) return 'netrc';
  if (b === '.vault-token') return 'token';
  if (b === LEGACY_SECRETS_FILE || b === KEY_FILE || (b === SECRETS_FILE && isDataRootSecrets(file))) return 'sensitive';
  if (DOTENV_FILE.test(b) && !TEMPLATE_FILE.test(b)) return 'sensitive';
  if (b === '.yarnrc') return 'spaced';
  if (NPMRC_FILE.test(String(file))) return 'ini';
  if (/^(?:\.terraformrc|terraform\.rc)$/.test(b) || /^(?:tf|tfvars|hcl)$/.test(e)) return 'hcl';
  if (/^ya?ml$/.test(e) || /(?:^|[\\/])\.bundle[\\/]config$/i.test(String(file))) return 'yaml';
  if (/^(?:xml|config|pubxml|publishsettings)$/.test(e)) return 'xml';
  if (e === 'ppk') return 'ppk';
  if (/^(?:ini|cfg|cnf|properties|toml|conf)$/.test(e) || /^\.(?:s3cfg|boto|pypirc|gitconfig|databrickscfg)$/.test(b)) return 'ini';
  return null;
}
// A3: the data root's store (`.secrets`, or the older `.sensitive-data`) - not a dotenv and not the companion key file.
export const isSecretsStore = (file: string) => kindByName(file) === 'sensitive' && baseOf(file) !== KEY_FILE && !DOTENV_FILE.test(baseOf(file));
export function kindByContent(text: string, meaningful: string[], file: string): string | null {
  const first = meaningful[0] as string;
  const e = extOf(file);
  if (PEM_BEGIN_LINE.test(first) || (/^(?:pem|key)$/.test(e) && (PEM_PRIVATE.test(text) || GPG_PRIVATE.test(text)))) return 'pem';
  if (PPK_HEAD.test(first)) return 'ppk';
  if (INI_SECTION.test(first)) return 'ini';
  if (/^\s*(?:machine\s+\S|default(?:\s+(?:login|password|account)\b|\s*$))/.test(first)) return 'netrc';
  if (meaningful.every((l) => URL_CRED.test(l))) return 'urls';
  if (meaningful.length === 1 && /^\s*\S+\s*$/.test(first) && SECRET_SHAPE.test(first)) return 'token';
  // The shapes below are read only in a file with no extension (a kubeconfig, `.gem/credentials`): in a source file or
  // a document the same first line is code or prose.
  if (e || DOTENV_LINE.test(first)) return null;
  if (/^\s*</.test(first)) return 'xml';
  if (HCL_BLOCK.test(first)) return 'hcl';
  if (/^---\s*$/.test(first) || YAML_KEY_LINE.test(first)) return 'yaml';
  return null;
}
