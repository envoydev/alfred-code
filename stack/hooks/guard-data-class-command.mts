// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// The data-class guard. The judges are pure functions with no effects. A Read of a data dump or a business document asks
// the user; an outside query that carries project code is refused with the exact tokens to remove. `main` holds the
// effects: stdin, the file system, git and the ledger.

import fs, { existsSync, realpathSync } from 'fs';
import { spawnSync } from 'child_process';
import { createRequire } from 'node:module';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./guard-data-class.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

type PiiCounts = { emails: number, cards: number, ibans: number, phones: number, total: number };
type SensitiveLists = { listed: string[], cleared: string[] };
type SessionStores = { configDir: string, root: string, dataRoot: string };
type DumpVerdict = { branch: string, why: string };
type DocumentVerdict = { branch: string, kind: string };
type EgressFindings = { paths: string[], names: string[], codeLines: number, any: boolean };
type Alias = { token: string, rel: string };
type RepoFound = { paths: string[], names: string[], aliases: Alias[], unjudged: boolean };
type GitResult = { kind: string, stdout: string, status?: number | null };
type ToolInput = { file_path?: unknown, query?: unknown, url?: unknown, [field: string]: unknown };
type Payload = { tool_name?: string | undefined, tool_input?: ToolInput | null | undefined, cwd?: string | undefined, hook_event_name?: string | undefined, agent_id?: string | undefined, tool_use_id?: string | undefined, session_id?: string | undefined };
type Prelude = typeof import('./hook-prelude.mts');
type Ctx = { prelude: Prelude, payload: Payload, root: string };
// What the judges read of the prelude: the part switch and whether a person can answer. The ledger and the verdict take the whole Ctx.
type JudgeCtx = Omit<Ctx, 'prelude'> & { prelude: Pick<Prelude, 'partOff' | 'canAsk'> };
type Outcome = { mode: 'ask' | 'deny', text: string, branch: string, base: string, counts: Record<string, number> }
  | { mode: 'unjudged', branch: string, base: string, counts: Record<string, number> };
type DumpFacts = { base?: unknown, ext?: unknown, bytes: number, tracked: boolean, head?: unknown };

export const DUMP_MIN_BYTES = 102400;
export const PII_MIN = 20;
export const HEAD_BYTES = 512 * 1024;
export const EGRESS_DEADLINE_MS = 4000;
export const DATA_EXTS = ['.sql', '.dump', '.bak', '.csv', '.tsv', '.jsonl', '.ndjson', '.parquet', '.avro', '.db', '.sqlite', '.sqlite3', '.xlsx', '.xls'];
export const TEXT_DATA_EXTS = ['.csv', '.tsv', '.json', '.jsonl', '.ndjson', '.txt', '.log', '.sql', '.xml', '.yaml', '.yml', ''];
export const DOC_EXTS = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp', '.rtf', '.pages', '.numbers'];
export const PUBLIC_NAMES = ['getServerSideProps', 'getStaticProps', 'getStaticPaths', 'generateMetadata', 'generateStaticParams',
  'mapStateToProps', 'mapDispatchToProps', 'componentDidMount', 'componentDidUpdate', 'componentWillUnmount', 'ngOnInit', 'ngOnDestroy',
  'ngOnChanges', 'ngAfterViewInit', 'ConfigureServices', 'OnModelCreating', 'setUp', 'tearDown', 'setUpClass', 'tearDownClass', 'beforeEach',
  'afterEach'];
export const DOC_SERVERS = ['context7'];

const PUBLIC_SET = new Set(PUBLIC_NAMES);
const QUERY_FIELDS = ['query', 'question', 'q', 'search', 'searchQuery', 'topic', 'text'];
const RESERVED_TLDS = new Set(['example', 'test', 'invalid', 'localhost']);
const RESERVED_DOMAINS = ['example.com', 'example.net', 'example.org'];
const DUMP_WORD = /(?:^|[^A-Za-z0-9])(prod|production|backup|export|dump|snapshot)(?=[^A-Za-z0-9]|$)/i;
const CODE_MARKER = /=>|===|!==|[{};]/;
const MARKER = new RegExp(CODE_MARKER.source, 'g');
const CARD_RUN = /(?<![\w+])(?:[2-6]|8[12])(?:[ -]?\d){12,18}(?!\w)/g;
// A separated run is a card only in a real card grouping: 4-4-4-1 (13), 4-4-4-4 (a fifth group of 1-3 digits for 19), Amex 4-6-5, Diners 4-6-4.
const CARD_GROUPINGS = ['4,4,4,1', '4,4,4,4', '4,4,4,4,1', '4,4,4,4,2', '4,4,4,4,3', '4,6,5', '4,6,4'];
const CARD_SEPARATOR = /[ -]/;
const SESSION_STORES = Object.freeze({ accountDir: '.claude', transcripts: 'projects', statsDir: 'statistics', stateDir: 'state' });
const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/;
const NAMES_EXCLUDE_MAGIC = ':(top,exclude,glob)';
const NAMES_EXCLUDE_GLOBS = ['**/*.md', '**/*.txt', '**/*.min.*', '**/vendor/**', '**/dist/**', '**/public/build/**', '**/public/js/**', '**/third_party/**', '**/node_modules/**'];
const SPLIT = /[\s"'`()[\]{},;]+/;
const DEFAULT_DATA_ROOT = '.alfred';
const LIST_NAME = '.sensitive-paths';
const LIST_FILE = `${DEFAULT_DATA_ROOT}/${LIST_NAME}`;
const HOOK_BLOCKS_DIR = 'hook-blocks';
const TOKENS_MAX = 400;
const CODE_TEXT_MIN_LENGTH = 40;
const NAME_CANDIDATES_MAX = 12;
const NAME_MIN_LENGTH = 5;
const HOOK_NAME = 'guard-data-class';
const PART = Object.freeze({ dumps: 'dumps', documents: 'documents', egress: 'egress' });
const GIT_READ_TIMEOUT_MS = 2000;
const GIT_MAX_BUFFER = 4 * 1024 * 1024;
const GIT_FATAL_STATUS = 128;
// A test and tuning knob: a positive whole number of ms replaces EGRESS_DEADLINE_MS for route 3.
const DEADLINE_ENV = 'ALFRED_CODE_EGRESS_DEADLINE_MS';
const SERVERS_ENV = 'ALFRED_CODE_EGRESS_SERVERS';

const isLocal = (c: string) => /[A-Za-z0-9._%+-]/.test(c);
const isDomain = (c: string) => /[A-Za-z0-9.-]/.test(c);

function reservedDomain(domain: string): boolean {
  if (domain === 'localhost') return true;
  if (RESERVED_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d))) return true;
  return RESERVED_TLDS.has(domain.slice(domain.lastIndexOf('.') + 1));
}

function emailsIn(text: string): number {
  const found = new Set<string>();
  let at = text.indexOf('@');
  while (at !== -1) {
    let start = at;
    while (start > 0 && at - start < 64 && isLocal(text[start - 1] as string)) start--;
    let end = at + 1;
    while (end < text.length && end - at < 256 && isDomain(text[end] as string)) end++;
    const local = text.slice(start, at);
    const domain = text.slice(at + 1, end).replace(/[.-]+$/, '').toLowerCase();
    const labels = domain.split('.');
    if (local && labels.length > 1 && labels.every((l) => l) && /^[a-z]{2,}$/.test(labels[labels.length - 1] as string) && !reservedDomain(domain)) {
      found.add(local.toLowerCase() + '@' + domain);
    }
    at = text.indexOf('@', at + 1);
  }
  return found.size;
}

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

function mod97(iban: string): boolean {
  if (iban.length < 15 || iban.length > 34) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const code = ch.charCodeAt(0);
    const n = code >= 65 ? code - 55 : code - 48;
    rem = n > 9 ? (rem * 100 + n) % 97 : (rem * 10 + n) % 97;
  }
  return rem === 1;
}

// The card number in a run, or null: the longest span of whole groups that is unseparated or in a card grouping and
// passes Luhn, so a number before or after a card ('qty 2 4111 ...', '... 1111 123') neither makes a card nor hides one.
// A run holds at most 19 groups, so the spans tried stay under 200.
export function cardDigits(run: string): string | null {
  const groups = run.split(CARD_SEPARATOR);
  const isCard = (span: string[]) => {
    const digits = span.join('');
    const grouped = span.length === 1 || CARD_GROUPINGS.includes(span.map((g) => g.length).join(','));
    return grouped && digits.length >= 13 && digits.length <= 19 && /^(?:[2-6]|8[12])/.test(digits) && luhn(digits) ? digits : null;
  };
  for (let size = groups.length; size >= 1; size--) {
    for (let from = 0; from + size <= groups.length; from++) {
      const digits = isCard(groups.slice(from, from + size));
      if (digits) return digits;
    }
  }
  return null;
}

// Whether a file is one of the session stores the stack and Claude Code write for themselves: the account's transcripts
// and the data root's statistics and state. Reading them is the stack's own tooling, never a data dump.
export function sessionStore(file: string, { configDir, root, dataRoot }: SessionStores): boolean {
  const under = (dir: string) => insideRel(dir, file) !== null;
  if (configDir && under(path.join(configDir, SESSION_STORES.transcripts))) return true;
  const data = path.resolve(root, dataRoot);
  return [SESSION_STORES.statsDir, SESSION_STORES.stateDir].some((d) => under(path.join(data, d)));
}

export function piiCounts(text: unknown): PiiCounts {
  const src = String(text);
  const ibans = new Set<string>();
  const cards = new Set<string>();
  const phones = new Set<string>();
  const compact = /(?<![A-Za-z0-9])[A-Z]{2}\d{2}[A-Z0-9]{11,30}(?![A-Za-z0-9])/g;
  const grouped = /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,3})?(?![A-Za-z0-9])/g;
  let rest = src.replace(compact, (m) => {
    if (!mod97(m)) return m;
    ibans.add(m);
    return ' ';
  });
  rest = rest.replace(grouped, (m) => {
    let cut = m;
    while (cut.length >= 15) {
      if (mod97(cut.replace(/ /g, ''))) {
        ibans.add(cut.replace(/ /g, ''));
        return ' ' + m.slice(cut.length);
      }
      const i = cut.lastIndexOf(' ');
      if (i < 0) break;
      cut = cut.slice(0, i);
    }
    return m;
  });
  for (const m of rest.matchAll(CARD_RUN)) {
    const digits = cardDigits(m[0]);
    if (digits) cards.add(digits);
  }
  for (const m of rest.matchAll(/(?<![\w+])\+\d{10,15}(?!\d)/g)) phones.add(m[0]);
  const emails = emailsIn(src);
  return { emails, cards: cards.size, ibans: ibans.size, phones: phones.size, total: emails + cards.size + ibans.size + phones.size };
}

export function parseSensitivePaths(text: unknown): SensitiveLists {
  const listed: string[] = [];
  const cleared: string[] = [];
  if (typeof text !== 'string') return { listed, cleared };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('!')) {
      const rest = line.slice(1).trim();
      if (rest) cleared.push(rest);
    } else {
      listed.push(line);
    }
  }
  return { listed, cleared };
}

export function globMatch(glob: string, rel: string): boolean {
  let re = glob.includes('/') ? '^' : '^(?:.*/)?';
  for (let i = 0; i < glob.length; i++) {
    const c = (glob[i] as string);
    if (c === '*') {
      if (glob[i + 1] === '*' && glob[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else if (glob[i + 1] === '*') {
        re += '.*';
        i++;
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\/]/g, '\\$&');
    }
  }
  return new RegExp(re + '$', 'i').test(rel);
}

export function pathState(rel: string | null | undefined, lists: SensitiveLists | null | undefined): 'cleared' | 'listed' | null {
  if (rel === null || rel === undefined) return null;
  const usable = (g: string) => !g.includes('..') && !g.startsWith('/');
  const hit = (globs: string[] | null | undefined) => (globs || []).filter(usable).some((g) => globMatch(g, rel));
  if (hit(lists && lists.cleared)) return 'cleared';
  if (hit(lists && lists.listed)) return 'listed';
  return null;
}

function counts(c: PiiCounts): string {
  const parts: string[] = [];
  if (c.emails) parts.push(c.emails + (c.emails === 1 ? ' email' : ' emails'));
  if (c.cards) parts.push(c.cards + (c.cards === 1 ? ' card' : ' cards'));
  if (c.ibans) parts.push(c.ibans + (c.ibans === 1 ? ' IBAN' : ' IBANs'));
  if (c.phones) parts.push(c.phones + (c.phones === 1 ? ' phone' : ' phones'));
  return parts.join(', ');
}

export function dumpVerdict({ base, ext, bytes, tracked, head }: DumpFacts): DumpVerdict | null {
  const e = String(ext || '').toLowerCase();
  if (DATA_EXTS.includes(e)) {
    const word = DUMP_WORD.exec(String(base || ''));
    if (word) return { branch: 'dump-name', why: `name says '${(word[1] as string).toLowerCase()}'` };
    if (bytes > DUMP_MIN_BYTES && !tracked) return { branch: 'dump-size', why: `${Math.round(bytes / 1024)} KB ${e}` };
  }
  if (TEXT_DATA_EXTS.includes(e) && typeof head === 'string') {
    const c = piiCounts(head);
    if (c.total >= PII_MIN) return { branch: 'dump-pii', why: `${c.total} personal-data values: ${counts(c)}` };
  }
  return null;
}

export function documentVerdict({ ext, tracked, listed }: { ext?: unknown, tracked?: boolean | undefined, listed?: boolean | undefined }): DocumentVerdict | null {
  const e = String(ext || '').toLowerCase();
  if (listed) return { branch: 'document-listed', kind: `listed in ${LIST_FILE}` };
  if (DOC_EXTS.includes(e) && !tracked) return { branch: 'document-untracked', kind: `an untracked ${e}` };
  return null;
}

export function serverOf(toolName: unknown): string | null {
  const m = /^mcp__(.+?)__.+$/.exec(String(toolName || ''));
  if (!m) return null;
  const server = (m[1] as string);
  if (server.startsWith('plugin_')) {
    const rest = server.slice('plugin_'.length);
    return rest.slice(rest.lastIndexOf('_') + 1) || null;
  }
  return server;
}

export function judgedTexts(toolName: unknown, input: unknown, extraServers?: string[] | null): string[] | null {
  const inp = ((input && typeof input === 'object' ? input : {}) as Record<string, unknown>);
  if (toolName === 'WebSearch') return typeof inp.query === 'string' && inp.query ? [inp.query] : [];
  if (toolName === 'WebFetch') {
    if (typeof inp.url !== 'string') return [];
    let url;
    try {
      url = new URL(inp.url);
    } catch {
      return [];
    }
    const values: string[] = [];
    for (const v of url.searchParams.values()) if (v) values.push(v);
    return values;
  }
  const server = serverOf(toolName);
  if (!server) return null;
  const known = DOC_SERVERS.concat(extraServers || []).map((s) => String(s).toLowerCase());
  if (!known.includes(server.toLowerCase())) return null;
  return QUERY_FIELDS.filter((f) => typeof inp[f] === 'string' && inp[f]).map((f) => (inp[f] as string));
}

export function tokensOf(text: unknown): string[] {
  const out: string[] = [];
  for (const raw of String(text).split(SPLIT)) {
    if (!raw) continue;
    out.push(raw.replace(/:\d+(?::\d+)?$/, ''));
    if (out.length >= TOKENS_MAX) break;
  }
  return out;
}

export function pathCandidates(tokens: string[]): string[] {
  const out: string[] = [];
  for (const t of tokens) {
    if (!t.includes('/') || !/\.[A-Za-z0-9]+$/.test(t)) continue;
    if (/[*?[\]{}\\]|:\(/.test(t)) continue;
    const c = t.replace(/^(?:\.{1,2}\/)+/, '');
    if (!c || c.split('/').includes('..')) continue;
    if (!out.includes(c)) out.push(c);
  }
  return out;
}

function isAbsoluteToken(token: string): boolean {
  return token.startsWith('/') || WINDOWS_ABSOLUTE.test(token);
}

function insideRoot(token: string, root: string): string | null {
  const flavour = WINDOWS_ABSOLUTE.test(token) ? path.win32 : path.posix;
  const rootIsWindows = WINDOWS_ABSOLUTE.test(root);
  if ((flavour === path.win32) !== rootIsWindows) return null;
  const rel = flavour.relative(root, token);
  if (!rel || rel === '..' || rel.startsWith('..' + flavour.sep) || flavour.isAbsolute(rel)) return null;
  return rel.split(flavour.sep).join('/');
}

export function relativizeTokens(tokens: string[], roots: string[]): { tokens: string[], aliases: Alias[] } {
  const kept: string[] = [];
  const aliases: Alias[] = [];
  for (const token of tokens) {
    if (!isAbsoluteToken(token)) {
      kept.push(token);
      continue;
    }
    const rel = roots.map((root) => insideRoot(token, root)).find((r): r is string => r !== null);
    if (rel === undefined) continue;
    kept.push(rel);
    aliases.push({ token, rel });
  }
  return { tokens: kept, aliases };
}

export function trackedArgv(file: unknown): string[] {
  const parts = String(file).split(/[\\/]/);
  return ['ls-files', '--error-unmatch', '--', (parts[parts.length - 1] as string)];
}

export function pathsArgv(candidates: string[]): string[] {
  return ['ls-files', '-z', '--'].concat(candidates.map((c) => ':(top,glob)**/' + c));
}

export function namesArgv(candidates: string[]): string[] {
  const argv = ['grep', '-o', '-h', '-I', '-E'];
  for (const raw of candidates) {
    const c = raw.replace(/\$/g, '\\$');
    argv.push('-e', `(function|class|def|interface|type|enum|struct|record|func|fn|module|namespace)[[:space:]]+${c}([^[:alnum:]_$]|$)`);
    argv.push('-e', `(^|[^[:alnum:]_$.])${c}([[:space:]]*:[[:space:]]*((async[[:space:]]+)?function|async[[:space:]]*\\()|[[:space:]]*=[[:space:]]*(async[[:space:]]+)?(function|\\())`);
  }
  argv.push('--', ':/');
  for (const glob of NAMES_EXCLUDE_GLOBS) argv.push(NAMES_EXCLUDE_MAGIC + glob);
  return argv;
}

export function pathsFound(lsOutput: unknown, candidates: string[]): string[] {
  const listed = String(lsOutput).split('\0').filter(Boolean);
  return candidates.filter((c) => listed.some((p) => p === c || p.endsWith('/' + c)));
}

function wholeWord(line: string, name: string): boolean {
  const escaped = name.replace(/\$/g, '\\$');
  return new RegExp('(?:^|[^A-Za-z0-9_$])' + escaped + '(?:[^A-Za-z0-9_$]|$)').test(line);
}

export function namesFound(grepOutput: unknown, candidates: string[]): string[] {
  const lines = String(grepOutput).split(/\r?\n/).filter(Boolean);
  return candidates.filter((c) => lines.some((l) => wholeWord(l, c)));
}

export function codeLines(text: unknown): number {
  const src = String(text);
  if (src.length < CODE_TEXT_MIN_LENGTH) return 0;
  let total = 0;
  let dense = false;
  let withMarker = 0;
  for (const line of src.split(/\r?\n/)) {
    const n = (line.match(MARKER) || []).length;
    if (n) withMarker++;
    if (n >= 2) dense = true;
    total += n;
  }
  return dense || total >= 3 ? withMarker : 0;
}

export function egressFindings(text: unknown, found: { paths?: string[] | undefined, names?: string[] | undefined } | null | undefined): EgressFindings {
  const paths = (found && found.paths) || [];
  const names = (found && found.names) || [];
  const lines = codeLines(text);
  return { paths: paths.slice(), names: names.slice(), codeLines: lines, any: paths.length > 0 || names.length > 0 || lines > 0 };
}

export function nameCandidates(tokens: string[]): string[] {
  const out: string[] = [];
  for (const t of tokens) {
    for (const part of t.split('.')) {
      if (out.length >= NAME_CANDIDATES_MAX) return out;
      if (part.length < NAME_MIN_LENGTH || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(part)) continue;
      if (!/.[A-Z]/.test(part) && !/[A-Za-z]_[A-Za-z]/.test(part)) continue;
      if (PUBLIC_SET.has(part) || out.includes(part)) continue;
      out.push(part);
    }
  }
  return out;
}

export function rewriteBrief({ tool, text, paths, names, codeLines: lines, aliases }: { tool: string, text: unknown, paths: string[], names: string[], codeLines: number, aliases?: Alias[] | undefined }): string {
  const removed = paths.concat(names);
  if (lines > 0) removed.push(lines === 1 ? '1 code line' : `${lines} code lines`);
  const pathSet = new Set(paths.concat((aliases || []).filter((a) => paths.includes(a.rel)).map((a) => a.token)));
  const nameSet = new Set(names);
  const kept = String(text)
    .split(/\r?\n/)
    .filter((l) => !(lines > 0 && CODE_MARKER.test(l)))
    .join(' ')
    .split(/\s+/)
    .filter((w) => {
      if (!w) return false;
      return !tokensOf(w).some((t) => pathSet.has(t.replace(/^\.\//, '')) || t.split('.').some((p) => nameSet.has(p)));
    });
  const example = kept.length >= 2 ? ` e.g. "${kept.join(' ')}",` : '';
  return [
    `Blocked: this ${tool} query sends project code to a third-party service.`,
    `Remove: ${removed.join(', ')}.`,
    'Keep: the language and its version, public library and API names, the error type and its generic message, the behaviour.',
    `Search again in general terms,${example} then apply the answer to the local code.`,
    'The code itself never leaves this session.',
  ].join('\n');
}

export function askText(route: string, path: string, detail: string, listFile?: string | null): string {
  const clear = listFile === null ? '' : ` a '!${path}' line in ${listFile === undefined ? LIST_FILE : listFile} clears it for good.`;
  if (route === 'document') {
    return `Read of ${path}: it is a business document (${detail}) - price lists, HR files and contracts belong only in an AI cleared for them; allow only if this document is cleared for this AI;${clear}`.replace(/;$/, '.');
  }
  return `Read of ${path}: it looks like a data dump (${detail}); real personal or production records should not enter this transcript - use a synthetic or anonymized sample; allow only if this data is cleared for this AI;${clear}`.replace(/;$/, '.');
}

export function denyText(route: string, path: string, detail: unknown): string {
  const shown = String(detail).replace(/listed in \S*\.sensitive-paths/g, 'listed as sensitive').replace(/\S*\.sensitive-paths/g, 'listed as sensitive');
  const what = route === 'document' ? `it is a business document (${shown})` : `it looks like a data dump (${shown})`;
  return `Blocked: Read of ${path}: ${what}, and nobody is here to clear it. Work from a synthetic sample, or leave this read to the user.`;
}

const elapsedMs = () => Math.round(process.uptime() * 1000);

function deadlineMs(env: Record<string, string | undefined>): number {
  const raw = String(env[DEADLINE_ENV] || '').trim();
  return /^[1-9]\d*$/.test(raw) ? Number(raw) : EGRESS_DEADLINE_MS;
}

function runGit(argv: string[], cwd: string, timeout: number): GitResult {
  let result;
  try {
    // gitSafe sets windowsHide: true on every call.
    const [command, args, options] = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe(argv, { cwd, timeout, maxBuffer: GIT_MAX_BUFFER });
    const call: [string, string[], import('child_process').SpawnSyncOptionsWithStringEncoding] = [command, args, { ...options, encoding: 'utf8' }];
    result = spawnSync(...call);
  } catch {
    return { kind: 'fail', stdout: '' };
  }
  if (result.error) {
    const kinds: Record<string, string> = { ETIMEDOUT: 'timeout', ENOENT: 'absent' };
    const code = 'code' in result.error && typeof result.error.code === 'string' ? result.error.code : '';
    return { kind: kinds[code] || 'fail', stdout: '' };
  }
  if (result.status === GIT_FATAL_STATUS) return { kind: 'norepo', stdout: '' };
  return { kind: 'done', status: result.status, stdout: result.stdout || '' };
}

function isTracked(file: string): boolean {
  const result = runGit(trackedArgv(file), path.dirname(file), GIT_READ_TIMEOUT_MS);
  return result.kind === 'done' && result.status === 0;
}

function readHead(file: string, size: number): string | undefined {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(Math.min(size, HEAD_BYTES));
    const count = fs.readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, count).toString('utf8');
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

const realOf = (p: string): string => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
};

function insideRel(base: string, target: string): string | null {
  const rel = path.relative(base, target);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

function relativeTo(root: string, file: string): string | null {
  const direct = insideRel(root, file);
  if (direct !== null) return direct;
  const realRoot = realOf(root);
  const lexical = insideRel(realRoot, file);
  return lexical !== null ? lexical : insideRel(realRoot, realOf(file));
}

// The data root's folder name: layout.mts's reading, else the default where an older copy route has no layout.mts.
function dataRootName(): string {
  try {
    return (require('./layout.mts') as typeof import('./layout.mts')).dataRoot();
  } catch {
    return DEFAULT_DATA_ROOT;
  }
}

function listFileOf(root: string): string {
  return path.resolve(root, dataRootName(), LIST_NAME);
}

function sessionStores(root: string): SessionStores {
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), SESSION_STORES.accountDir);
  return { configDir, root, dataRoot: dataRootName() };
}

function readLists(listFile: string): SensitiveLists {
  try {
    return parseSensitivePaths(fs.readFileSync(listFile, 'utf8'));
  } catch {
    return parseSensitivePaths(null);
  }
}

function readFacts(ctx: JudgeCtx, file: string, stat: import('fs').Stats) {
  const ext = path.extname(file).toLowerCase();
  const dumpsOn = !ctx.prelude.partOff(HOOK_NAME, PART.dumps);
  const docsOn = !ctx.prelude.partOff(HOOK_NAME, PART.documents);
  const needsTracked = (dumpsOn && DATA_EXTS.includes(ext) && stat.size > DUMP_MIN_BYTES) || (docsOn && DOC_EXTS.includes(ext));
  const head = dumpsOn && TEXT_DATA_EXTS.includes(ext) ? readHead(file, stat.size) : undefined;
  return { ext, base: path.basename(file), bytes: stat.size, head, dumpsOn, docsOn, tracked: needsTracked ? isTracked(file) : true };
}

function nobodyAnswers(ctx: JudgeCtx): boolean {
  return !ctx.prelude.canAsk(ctx.payload);
}

function readOutcome(ctx: JudgeCtx): Outcome | null {
  const input = ctx.payload.tool_input;
  if (!input || typeof input.file_path !== 'string' || !input.file_path) return null;
  const file = path.resolve(ctx.payload.cwd || ctx.root, input.file_path);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;
  const rel = relativeTo(ctx.root, file);
  const listFile = listFileOf(ctx.root);
  const state = pathState(rel, readLists(listFile));
  if (state === 'cleared') return null;
  if (state !== 'listed' && sessionStore(file, sessionStores(ctx.root))) return null;
  const facts = readFacts(ctx, file, stat);
  const dump = facts.dumpsOn ? dumpVerdict(facts) : null;
  const doc = facts.docsOn ? documentVerdict({ ext: facts.ext, tracked: facts.tracked, listed: state === 'listed' }) : null;
  const verdict = doc || dump;
  if (!verdict) return null;
  const route = doc ? 'document' : 'dump';
  const parts: string[] = [];
  if (doc) parts.push(doc.kind);
  if (dump) parts.push(doc ? `(${dump.why})` : dump.why);
  const detail = parts.join(' ');
  const shown = rel === null ? file : rel;
  const counts = { bytes: facts.bytes, ...(dump && dump.branch === 'dump-pii' ? piiCounts(facts.head) : {}) };
  const mode = nobodyAnswers(ctx) ? 'deny' : 'ask';
  const listShown = insideRel(realOf(ctx.root), listFile) || insideRel(ctx.root, listFile) || listFile;
  const text = mode === 'deny' ? denyText(route, shown, detail) : askText(route, shown, detail.split(LIST_FILE).join(listShown), rel === null ? null : listShown);
  return { mode, text, branch: verdict.branch, base: facts.base, counts };
}

function projectRoots(root: string, cwd: string, budgetMs: number): string[] {
  const roots = [root, realOf(root)];
  const top = runGit(['rev-parse', '--show-toplevel'], cwd, Math.max(budgetMs - elapsedMs(), 1));
  const topLevel = top.kind === 'done' && top.status === 0 ? top.stdout.trim() : '';
  if (topLevel) roots.push(topLevel, realOf(topLevel));
  return Array.from(new Set(roots));
}

function searchRepo(text: unknown, cwd: string, budgetMs: number, root: string): RepoFound {
  const tokens = tokensOf(text);
  const relative = tokens.some(isAbsoluteToken) ? relativizeTokens(tokens, projectRoots(root, cwd, budgetMs)) : { tokens, aliases: [] };
  const steps: { key: 'paths' | 'names', wanted: string[], argv: (candidates: string[]) => string[], okStatuses: (number | null | undefined)[], read: (output: unknown, candidates: string[]) => string[] }[] = [
    { key: 'paths', wanted: pathCandidates(relative.tokens), argv: pathsArgv, okStatuses: [0], read: pathsFound },
    { key: 'names', wanted: nameCandidates(tokens), argv: namesArgv, okStatuses: [0, 1], read: namesFound },
  ];
  const found: RepoFound = { paths: [], names: [], aliases: relative.aliases, unjudged: false };
  for (const step of steps) {
    if (!step.wanted.length) continue;
    const left = budgetMs - elapsedMs();
    if (left <= 0) {
      found.unjudged = true;
      break;
    }
    const result = runGit(step.argv(step.wanted), cwd, left);
    if (result.kind === 'norepo' || result.kind === 'absent') break;
    if (result.kind === 'done' && step.okStatuses.includes(result.status)) {
      found[step.key] = step.read(result.stdout, step.wanted);
      continue;
    }
    found.unjudged = true;
    if (result.kind === 'timeout') break;
  }
  return found;
}

function egressOutcome(ctx: JudgeCtx): Outcome | null {
  const tool = String(ctx.payload.tool_name);
  const extra = String(process.env[SERVERS_ENV] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const texts = judgedTexts(tool, ctx.payload.tool_input, extra);
  if (!texts || !texts.length) return null;
  const budgetMs = deadlineMs(process.env);
  let unjudged = false;
  for (const text of texts) {
    const found = searchRepo(text, ctx.payload.cwd || ctx.root, budgetMs, ctx.root);
    unjudged = unjudged || found.unjudged;
    const f = egressFindings(text, found);
    if (!f.any) continue;
    const counts = { paths: f.paths.length, names: f.names.length, codeLines: f.codeLines };
    return { mode: 'deny', branch: 'egress', base: tool, counts, text: rewriteBrief({ tool, text, paths: f.paths, names: f.names, codeLines: f.codeLines, aliases: found.aliases }) };
  }
  return unjudged ? { mode: 'unjudged', branch: 'egress-unjudged', base: tool, counts: { elapsedMs: elapsedMs() } } : null;
}

export function judgeCall(ctx: JudgeCtx): Outcome | null {
  const tool = String(ctx.payload.tool_name || '');
  if (tool === 'Read') return readOutcome(ctx);
  if (!ctx.prelude.partOff(HOOK_NAME, PART.egress)) return egressOutcome(ctx);
  return null;
}

// The decision, class and run of the block just delivered; {} where the prelude holds no verdict.
function verdictFieldsOf(prelude: Prelude): object {
  try { return prelude.verdictFields(); } catch { return {}; }
}

function writeLedger(ctx: Ctx, outcome: Outcome) {
  const { payload } = ctx;
  try {
    let dir;
    try {
      dir = (require('./layout.mts') as typeof import('./layout.mts')).statsPath(ctx.root, [HOOK_BLOCKS_DIR]);
    } catch {
      dir = path.resolve(ctx.root, DEFAULT_DATA_ROOT, SESSION_STORES.statsDir, HOOK_BLOCKS_DIR);
    }
    fs.mkdirSync(dir, { recursive: true });
    const row = {
      ts: new Date().toISOString(),
      hook: path.basename(ENTRY_FILE),
      event: payload.hook_event_name || payload.tool_name || '',
      tool: payload.tool_name || '',
      agent: payload.agent_id || null,
      tool_use_id: payload.tool_use_id || null,
      reason: `data-class ${outcome.branch}`,
      detail: { branch: outcome.branch, mode: outcome.mode, base: outcome.base, counts: outcome.counts },
      ...verdictFieldsOf(ctx.prelude),
    };
    fs.appendFileSync(path.join(dir, `${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify(row) + '\n');
  } catch {
    /* a lost row is a lost measurement, never a changed verdict */
  }
}

// The row follows the verdict, so it carries the decision, the class and the run; a mode with no block writes its row alone.
function deliver(ctx: Ctx, outcome: Outcome) {
  if (outcome.mode === 'ask') {
    // The helper's own prompt (its label, its recommendation, the model's context on a decline) around this guard's sentence.
    const verdict = ctx.prelude.blockVerdict(ctx.payload, outcome.text, { guard: HOOK_NAME, cls: 'critical' });
    writeLedger(ctx, outcome);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: verdict.hookSpecificOutput }));
  } else if (outcome.mode === 'deny') {
    const verdict = ctx.prelude.askOrBlock(ctx.payload, outcome.text, { guard: HOOK_NAME, cls: 'critical' });
    writeLedger(ctx, outcome);
    process.exit(ctx.prelude.blockExitCode(ctx.payload, verdict));
  } else {
    writeLedger(ctx, outcome);
  }
}

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every hook. Fail-open: no
// prelude leaves this hook silent.
function main() {
  let prelude: Prelude;
  try {
    prelude = require('./hook-prelude.mts') as typeof import('./hook-prelude.mts');
  } catch {
    return;
  }
  if (prelude.standDown('guard-data-class')) return;
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    return;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  if (prelude.cursorStandDown(payload, ENTRY_FILE)) return;
  const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
  const ctx = { prelude, payload, root };
  let outcome;
  try {
    outcome = judgeCall(ctx);
  } catch {
    return;
  }
  if (outcome) deliver(ctx, outcome);
}

// main starts after the thin entry has set module.exports. runGuard (shell-guards-command.mts, which file-guards-command.mts uses for the Read
// route) imports this module afresh per call and awaits `ran`; a process that started the thin entry leaves a throw unhandled, as a process
// whose main threw did, with exit code 1.
export const ran: Promise<void> | undefined = IS_MAIN ? Promise.resolve().then(main) : undefined;
