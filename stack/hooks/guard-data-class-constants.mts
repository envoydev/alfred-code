// guard-data-class-constants.mts - the limits, the name lists and the patterns of the data-class guard.
import { LIST_NAME } from './layout-sensitive.mts';

export { LIST_NAME };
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
export const RESERVED_TLDS = new Set(['example', 'test', 'invalid', 'localhost']);
export const RESERVED_DOMAINS = ['example.com', 'example.net', 'example.org'];
export const DUMP_WORD = /(?:^|[^A-Za-z0-9])(prod|production|backup|export|dump|snapshot)(?=[^A-Za-z0-9]|$)/i;
export const CODE_MARKER = /=>|===|!==|[{};]/;
export const MARKER = new RegExp(CODE_MARKER.source, 'g');
export const CARD_RUN = /(?<![\w+])(?:[2-6]|8[12])(?:[ -]?\d){12,18}(?!\w)/g;
// A separated run is a card only in a real card grouping: 4-4-4-1 (13), 4-4-4-4 (a fifth group of 1-3 digits for 19), Amex 4-6-5, Diners 4-6-4.
export const CARD_GROUPINGS = ['4,4,4,1', '4,4,4,4', '4,4,4,4,1', '4,4,4,4,2', '4,4,4,4,3', '4,6,5', '4,6,4'];
export const CARD_SEPARATOR = /[ -]/;
export const SESSION_STORES = Object.freeze({ accountDir: '.claude', transcripts: 'projects', statsDir: 'statistics', stateDir: 'state' });
export const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/;
export const NAMES_EXCLUDE_MAGIC = ':(top,exclude,glob)';
export const NAMES_EXCLUDE_GLOBS = ['**/*.md', '**/*.txt', '**/*.min.*', '**/vendor/**', '**/dist/**', '**/public/build/**', '**/public/js/**', '**/third_party/**', '**/node_modules/**'];
export const SPLIT = /[\s"'`()[\]{},;<>]+/;
export const DEFAULT_DATA_ROOT = '.alfred';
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
