// guard-data-class-pii.mts - the pure judges of a Read - the limits and name lists, the personal-data counters and the verdicts on a dump and on a document.
// Moved out of guard-data-class-command.mts unchanged (file-splits plan, task A8); its functions include piiCounts, globMatch, emailsIn and parseSensitivePaths.
import path from 'path';
import { insideRel } from './guard-data-class-brief.mts';
import type { DocumentVerdict, DumpFacts, DumpVerdict, PiiCounts, SensitiveLists, SessionStores } from './guard-data-class-types.mts';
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

export const PUBLIC_SET = new Set(PUBLIC_NAMES);
export const QUERY_FIELDS = ['query', 'question', 'q', 'search', 'searchQuery', 'topic', 'text'];
const RESERVED_TLDS = new Set(['example', 'test', 'invalid', 'localhost']);
const RESERVED_DOMAINS = ['example.com', 'example.net', 'example.org'];
const DUMP_WORD = /(?:^|[^A-Za-z0-9])(prod|production|backup|export|dump|snapshot)(?=[^A-Za-z0-9]|$)/i;
export const CODE_MARKER = /=>|===|!==|[{};]/;
export const MARKER = new RegExp(CODE_MARKER.source, 'g');
const CARD_RUN = /(?<![\w+])(?:[2-6]|8[12])(?:[ -]?\d){12,18}(?!\w)/g;
// A separated run is a card only in a real card grouping: 4-4-4-1 (13), 4-4-4-4 (a fifth group of 1-3 digits for 19), Amex 4-6-5, Diners 4-6-4.
const CARD_GROUPINGS = ['4,4,4,1', '4,4,4,4', '4,4,4,4,1', '4,4,4,4,2', '4,4,4,4,3', '4,6,5', '4,6,4'];
const CARD_SEPARATOR = /[ -]/;
export const SESSION_STORES = Object.freeze({ accountDir: '.claude', transcripts: 'projects', statsDir: 'statistics', stateDir: 'state' });
export const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/;
export const NAMES_EXCLUDE_MAGIC = ':(top,exclude,glob)';
export const NAMES_EXCLUDE_GLOBS = ['**/*.md', '**/*.txt', '**/*.min.*', '**/vendor/**', '**/dist/**', '**/public/build/**', '**/public/js/**', '**/third_party/**', '**/node_modules/**'];
export const SPLIT = /[\s"'`()[\]{},;<>]+/;
export const DEFAULT_DATA_ROOT = '.alfred';
export const LIST_NAME = '.sensitive-paths';
export const LIST_FILE = `${DEFAULT_DATA_ROOT}/${LIST_NAME}`;
export const HOOK_BLOCKS_DIR = 'hook-blocks';
export const TOKENS_MAX = 400;
export const CODE_TEXT_MIN_LENGTH = 40;
export const NAME_CANDIDATES_MAX = 12;
export const NAME_MIN_LENGTH = 5;
export const HOOK_NAME = 'guard-data-class';
export const PART = Object.freeze({ dumps: 'dumps', documents: 'documents', egress: 'egress' });
export const GIT_READ_TIMEOUT_MS = 2000;
export const GIT_MAX_BUFFER = 4 * 1024 * 1024;
export const GIT_FATAL_STATUS = 128;
// A test and tuning knob: a positive whole number of ms replaces EGRESS_DEADLINE_MS for route 3.
export const DEADLINE_ENV = 'ALFRED_CODE_EGRESS_DEADLINE_MS';
export const SERVERS_ENV = 'ALFRED_CODE_EGRESS_SERVERS';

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
  // a run of `**/` or of `**` is one: a group for each would backtrack through every split of the path
  re = re.replace(/(?:\.\*|\(\?:\.\*\/\)\?){2,}/g, (run) => (run.split('(?:.*/)?').join('') ? '.*' : '(?:.*/)?'));
  return new RegExp(re + '$', 'i').test(rel);
}

// The globs a line stands for (pathState says which lines are read so), written as a person writes a path: a leading ./ and Windows separators are read, and a line
// that names a folder covers what is under it - at any depth where the line holds no other slash, as a bare glob matches.
function globsOf(line: string): string[] {
  const glob = line.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  if (glob.startsWith('/') || glob.split('/').includes('..')) return [];
  const folder = glob.replace(/(?<!\/)\/+$/, '');
  if (!folder || (folder === glob && /[*?]/.test(glob))) return glob ? [glob] : [];
  const under = `${folder.includes('/') ? '' : '**/'}${folder}/**`;
  return folder === glob ? [glob, under] : [under];
}

export function pathState(rel: string | null | undefined, lists: SensitiveLists | null | undefined): 'cleared' | 'listed' | null {
  if (rel === null || rel === undefined) return null;
  const usable = (g: string) => !g.includes('..') && !g.startsWith('/');
  const hit = (globs: string[] | null | undefined) => (globs || []).filter(usable).some((g) => globMatch(g, rel));
  if (hit(lists && lists.cleared)) return 'cleared';
  if ((lists?.listed || []).flatMap(globsOf).some((g) => globMatch(g, rel))) return 'listed';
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
