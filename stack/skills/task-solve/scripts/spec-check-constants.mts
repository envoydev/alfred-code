// spec-check-constants.mts - the named values of spec-check-command.mts: the word patterns a request is read with, the size caps and the limits.

const SURFACE_NOUN = 'endpoint|component|table|column|index|page|screen|form|service|class|method|function|migration|command|route|view|model|entity|dto|query|controller|repository|job|worker';
export const SURFACE: RegExp[] = [
    /\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/[^\s`'")]*/,
    /(?:^|[\s`'"(])((?:[\w.-]+\/)*[\w-]+\.(?:cs|csproj|sln|ts|tsx|js|mjs|cjs|jsx|html|scss|css|sql|json|ya?ml|xaml|py|go|java|kt|rb|php|sh|ps1))\b/,
    new RegExp(`\\b(?:${SURFACE_NOUN})\\s+(?:\`[^\`]+\`|[A-Z][a-z0-9]+[A-Z][\\w.]*|[A-Za-z0-9]+_\\w+)`, 'i'),
    new RegExp(`(?:\`[^\`]+\`|\\b[A-Z][a-z0-9]+[A-Z][\\w.]*)\\s+(?:${SURFACE_NOUN})\\b`, 'i'),
];
// An outcome a caller or a test can observe: a verb of the result, a status code, a response shape.
export const OUTCOME = /\b(?:returns?|responds?|response|gets?|lists?|listing|shows?|displays?|reads|rejects?|rejected|redirects?|throws?|fails?|succeeds?|rounds?|ordered|sorted|filters?|narrows?|saves?|saved|stores?|emits?|sends?|links?|has|carries|contains|includes|null|empty|must|should)\b|\b[1-5]\d\d\b/i;
export const VERIFY = /\b(?:tests?|acceptance criteria|acceptance|assert\w*|verif(?:y|ies|ied))\b|\bgiven\b[\s\S]{0,120}\bwhen\b[\s\S]{0,120}\bthen\b/i;
export const CRITERION = /^\s*(?:[-*•]|\d+[.)])\s+/;
export const MIN_CRITERIA_AS_VERIFICATION = 2;
export const WEB_PAGE = /\bpages?\b/i;
export const PAGING = /\b(?:page ?size|pagesize|page=|page number|paged|paging|pages? by pages?|pages? through|pages? of|next page|last page|first page|deep pages?|every page|per page)\b/i;
export const STACKS: [string, RegExp][] = [
    ['backend', /\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/|\b(?:api|endpoints?|controllers?|migrations?|database|dbcontext|ef core|sql|postgres\w*|sql server|sqlite|repository|asp\.net|backend)\b|\.cs\b/i],
    // By path as well as by word (review C2: a backend endpoint plus `src/app/order-detail.service.ts` read as one
    // stack): the web app's own folders, Angular's file roles, the view extensions; and the words a web change is
    // told in. A `page` counts only outside paging talk (WEB_PAGE below).
    ['web', /(?:^|[\s`'"(/])(?:src\/app|web|client|frontend|front-end|apps\/web|projects\/[\w-]+\/src\/app)\/[\w./-]+|\.(?:component|service|module|routes|store|page|directive|pipe|guard|resolver|interceptor|facade|effects|reducer)\.[jt]s\b|\.component\.\w+\b|\.(?:html|scss|css|tsx|jsx|vue|svelte)\b|\b(?:web|frontend|front-end|angular|react|vue|components?|templates?|browser|ui|buttons?|menu|router|routing|route guards?|routerlink|store|ngrx|signals? store)\b/i],
    ['desktop', /\b(?:wpf|winforms|windows forms|xaml|desktop app)\b/i],
    ['mobile', /\b(?:ionic|capacitor|ios|android|mobile app)\b/i],
    ['devops', /\b(?:dockerfile|docker|compose file|pipeline|github actions|ci\/cd|kubernetes|helm|terraform|deploy\w*)\b/i],
    ['extension', /\b(?:browser extension|manifest v3|content script|service worker)\b/i],
];
// A sentence that leaves a surface as it is names its stack as context, not as work ('Leave `GET /api/loans` as it is
// - the web app pages through it'), so it never counts toward the stacks the request spans.
export const CONTEXT = /\b(?:leave|leaves|leaving|untouched|unchanged|as it is|as they are)\b/i;
// Any security signal gates, a rule reused as it stands included (review C1: 'view each other's public wishlists' with
// 'a private wishlist returns an empty array' merged). Access and visibility, ownership and tenancy, credentials,
// crypto, payment and personal data. A CancellationToken is the one token that is no credential.
export const SECURITY = /\b(?:auth\w*|log[- ]?ins?|sign[- ]?(?:in|on|up)|passwords?|passphrases?|tokens?|jwt|oauth\w*|oidc|openid|saml|secrets?|credentials?|api[- ]?keys?|private keys?|encrypt\w*|decrypt\w*|crypto\w*|signatures?|payments?|billing|card numbers?|checkout|pci|permissions?|who (?:may|can)|only for themselves|on behalf of|access\w*|roles?|admins?|staff only|forbidden|40[13]|visib\w*|private|public|hidden|who can (?:see|view|read)|each other'?s?|another (?:user|member)'?s?|other (?:users|members)'?|their own|own data|owners?|owned|ownership|tenants?|tenancy|multi-tenant|shar(?:e|es|ed|ing)|pii|personal (?:data|information)|gdpr|ssn|social security)\b/i;
export const NOT_A_CREDENTIAL = /\bcancellation ?tokens?\b/gi;

export const QUOTE_MAX_CHARS = 60;
// The size floor the request itself proves (usage audit 2026-10-10: a run sized itself small at 4 named files, one a
// vendored cross-repo contract, against a row capped at 3 files with no public contract). A floor only: the Size line
// may raise it on what the run reads, never state a size below it. Two stacks floor at standard, never cross: the stack
// read is by words (an Angular change naming the endpoint it calls reads as two), and a false cross moves the run to
// another flow - the Size line says cross when both sides change.
export const NAMED_PATH = /(?:^|[\s`'"(\[])((?:[\w.@-]+[\\/])*[\w@-]+(?:\.[\w-]+)*\.(?:cs|csproj|sln|cshtml|razor|ts|tsx|js|jsx|mjs|cjs|json|ya?ml|md|html?|s?css|sql|py|go|java|kt|swift|xml|vue|svelte|ps1|sh|toml|proto))(?=$|[\s`'",;:.)\]])/g;
// A framework's own name is no file of the change ('Node.js', 'Vue.js').
export const NOT_A_FILE = /^(?:node|vue|next|nuxt|nest|express|ember|backbone|three|chart|moment|d3|alpine|svelte)\.js$/i;
export const CONTRACT = /\b(?:contracts?|public api|schemas?|migrations?|dtos?|vendored|shared (?:types?|models?|library)|openapi|swagger|protobuf|wire format|breaking change)\b/i;
export const INPUT_PARSING = /\b(?:pars(?:e|es|ed|ing|er)|validat\w*|sanitiz\w*|deserializ\w*|request body|query string)\b/i;
// The file caps of the trivial and small rows: the size floor here and the size re-check below count against them.
export const TRIVIAL_FILE_CAP = 1;
export const SMALL_FILE_CAP = 3;

// A BUG REPORT, read from the words like the rest (audit 2026-10-20 C37, 5e550011: the user asked 'have you managed to
// reproduce?' four times because no stop said; the stop-contract hook reads this line and owes a `Repro:` field on
// the cycle's stops past design). Three signals, any one: the card or ticket KIND (`Type: Bug`); a TITLE - the first
// line - opening on a fix, bug, error, exception or crash; anywhere, a failure the request REPORTS - a crash, a repro,
// a stack trace, a quoted runtime error, a failing test. A feature that only names an error it should return ('a 400
// error when the name is empty') is no bug: 'error' counts only in the title. A false 'yes' costs one note per stop,
// a false 'no' the missing status, so the anywhere list is failure words only.
export const BUG_KIND = /\b(?:issue ?type|ticket ?type|work ?item ?type|type|kind)\s*[:=]\s*[*_`'"]*\s*(?:bug|defect|incident|hotfix)\b/i;
export const BUG_TITLE = /^[\s#>*_`'"-]*(?:\[[^\]\n]*\]\s*)*((?:hot)?fix(?:es|ed)?|bug(?:fix)?|errors?|exceptions?|crash(?:es|ed)?|regression|broken)\b/i;
export const BUG_WORDS = /\b(?:bugs?|bugfix|buggy|crash(?:es|ed|ing)?|repro(?:duce[ds]?|duction|ducible|ducing)?|steps to reproduce|stack ?traces?|uncaught|unhandled exception|out of memory|no longer works?|stopped working|not working|doesn'?t work|does not work|is undefined|is not a function|cannot read propert(?:y|ies)|can'?t access property|null ?reference(?:exception)?|failing tests?|tests? (?:is |are )?(?:failing|red|broken)|tests? fail(?:s|ed)?|(?:root )?cause of (?:this|the) (?:issue|problem|error|failure)|what (?:can |could |might )?causes? (?:this|the) (?:issue|problem|error|failure))\b/i;

// The size re-check (usage audit 2026-10-11, session 5e550007: a run sized small at a 4-file starting diff ended at 10
// touched files, two of them product code, and its close never raised the size, so the small row's one stop was the
// only one). What the run touched is the tracked diff against HEAD plus the untracked files, minus the data root,
// `.claude/` and the files the docs hook recorded as untracked when the change began - counted against the row's cap.
export const SIZE_CAPS: Record<string, number> = { trivial: TRIVIAL_FILE_CAP, small: SMALL_FILE_CAP };
export const SIZES: readonly string[] = ['trivial', 'small', 'standard', 'cross'];
export const LISTED_FILES_MAX = 12;
export const GIT_MAX_BUFFER_BYTES = 64 * 1024 * 1024;
export const EXIT_CODE = { unreadable: 2 } as const;
