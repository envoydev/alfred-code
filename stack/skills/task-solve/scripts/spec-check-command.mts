#!/usr/bin/env node
'use strict';
// The full-spec check the single-chat solve flow runs before it merges design and plan audit into one step
// (task-solve, and task-solve-cross on its single-chat path). Pilot 3: the gate changed the plan in 1 of
// 4 feature cells, and the steps before the build cost $0.95-1.65 a cell. A FULL spec names three things - the
// surface (an endpoint, a component, a table or a file), the observable behaviour, and how it is verified (the tests
// or acceptance criteria). A request that misses one, spans more than one stack, or touches an auth, secret or payment
// path keeps every gate. The words are read, never understood: a false 'gated' costs one stop, a false 'merged' costs
// the gate, so any security signal and any doubt mean gated, and the model may raise the verdict to gated but never
// lower it.
//
//   node spec-check.js [<request file>]      (the request text on stdin when no file is named)
//   node spec-check.js --touched <size>      (the size re-check before a trivial or small close, run in the project)
//
// Built-ins only. Prints one line per item, `bug: yes|no`, the `size floor:` the request proves, then `spec:`, `path: merged|gated`
// and the `stop after design:` line that path means;
// `--touched` prints one `size check:` line.
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./spec-check.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// The stack's setting ALFRED_CODE_<suffix>, '' read as unset (env-reader in meta/shared-rules.json pins the copies).
const envOf: (env: NodeJS.ProcessEnv, suffix: string) => string | undefined = function envOf(env, suffix)
{
    const value = env[`ALFRED_CODE_${suffix}`];
    return value === '' ? undefined : value;
};
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };

// What classify reads off a request, and what `report` prints from it.
export interface Classification
{
    surface: string;
    behaviour: string;
    verified: string;
    stacks: string[];
    security: string;
    bug: string;
    full: boolean;
    missing: string[];
    path: 'gated' | 'merged';
    reason: string;
    paths: string[];
    sizeFloor: 'trivial' | 'small' | 'standard';
    sizeReason: string;
}

const SURFACE_NOUN = 'endpoint|component|table|column|index|page|screen|form|service|class|method|function|migration|command|route|view|model|entity|dto|query|controller|repository|job|worker';
const SURFACE: RegExp[] = [
    /\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/[^\s`'")]*/,
    /(?:^|[\s`'"(])((?:[\w.-]+\/)*[\w-]+\.(?:cs|csproj|sln|ts|tsx|js|mjs|cjs|jsx|html|scss|css|sql|json|ya?ml|xaml|py|go|java|kt|rb|php|sh|ps1))\b/,
    new RegExp(`\\b(?:${SURFACE_NOUN})\\s+(?:\`[^\`]+\`|[A-Z][a-z0-9]+[A-Z][\\w.]*|[A-Za-z0-9]+_\\w+)`, 'i'),
    new RegExp(`(?:\`[^\`]+\`|\\b[A-Z][a-z0-9]+[A-Z][\\w.]*)\\s+(?:${SURFACE_NOUN})\\b`, 'i'),
];
// An outcome a caller or a test can observe: a verb of the result, a status code, a response shape.
const OUTCOME = /\b(?:returns?|responds?|response|gets?|lists?|listing|shows?|displays?|reads|rejects?|rejected|redirects?|throws?|fails?|succeeds?|rounds?|ordered|sorted|filters?|narrows?|saves?|saved|stores?|emits?|sends?|links?|has|carries|contains|includes|null|empty|must|should)\b|\b[1-5]\d\d\b/i;
const VERIFY = /\b(?:tests?|acceptance criteria|acceptance|assert\w*|verif(?:y|ies|ied))\b|\bgiven\b[\s\S]{0,120}\bwhen\b[\s\S]{0,120}\bthen\b/i;
const CRITERION = /^\s*(?:[-*•]|\d+[.)])\s+/;
const MIN_CRITERIA_AS_VERIFICATION = 2;
const WEB_PAGE = /\bpages?\b/i;
const PAGING = /\b(?:page ?size|pagesize|page=|page number|paged|paging|pages? by pages?|pages? through|pages? of|next page|last page|first page|deep pages?|every page|per page)\b/i;
const STACKS: [string, RegExp][] = [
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
const CONTEXT = /\b(?:leave|leaves|leaving|untouched|unchanged|as it is|as they are)\b/i;
// Any security signal gates, a rule reused as it stands included (review C1: 'view each other's public wishlists' with
// 'a private wishlist returns an empty array' merged). Access and visibility, ownership and tenancy, credentials,
// crypto, payment and personal data. A CancellationToken is the one token that is no credential.
const SECURITY = /\b(?:auth\w*|log[- ]?ins?|sign[- ]?(?:in|on|up)|passwords?|passphrases?|tokens?|jwt|oauth\w*|oidc|openid|saml|secrets?|credentials?|api[- ]?keys?|private keys?|encrypt\w*|decrypt\w*|crypto\w*|signatures?|payments?|billing|card numbers?|checkout|pci|permissions?|who (?:may|can)|only for themselves|on behalf of|access\w*|roles?|admins?|staff only|forbidden|40[13]|visib\w*|private|public|hidden|who can (?:see|view|read)|each other'?s?|another (?:user|member)'?s?|other (?:users|members)'?|their own|own data|owners?|owned|ownership|tenants?|tenancy|multi-tenant|shar(?:e|es|ed|ing)|pii|personal (?:data|information)|gdpr|ssn|social security)\b/i;
const NOT_A_CREDENTIAL = /\bcancellation ?tokens?\b/gi;

const QUOTE_MAX_CHARS = 60;
const quote = (text: unknown): string => `'${String(text).trim().slice(0, QUOTE_MAX_CHARS)}'`;

// The size floor the request itself proves (usage audit 2026-10-10: a run sized itself small at 4 named files, one a
// vendored cross-repo contract, against a row capped at 3 files with no public contract). A floor only: the Size line
// may raise it on what the run reads, never state a size below it. Two stacks floor at standard, never cross: the stack
// read is by words (an Angular change naming the endpoint it calls reads as two), and a false cross moves the run to
// another flow - the Size line says cross when both sides change.
const NAMED_PATH = /(?:^|[\s`'"(\[])((?:[\w.@-]+[\\/])*[\w@-]+(?:\.[\w-]+)*\.(?:cs|csproj|sln|cshtml|razor|ts|tsx|js|jsx|mjs|cjs|json|ya?ml|md|html?|s?css|sql|py|go|java|kt|swift|xml|vue|svelte|ps1|sh|toml|proto))(?=$|[\s`'",;:.)\]])/g;
// A framework's own name is no file of the change ('Node.js', 'Vue.js').
const NOT_A_FILE = /^(?:node|vue|next|nuxt|nest|express|ember|backbone|three|chart|moment|d3|alpine|svelte)\.js$/i;
const CONTRACT = /\b(?:contracts?|public api|schemas?|migrations?|dtos?|vendored|shared (?:types?|models?|library)|openapi|swagger|protobuf|wire format|breaking change)\b/i;
const INPUT_PARSING = /\b(?:pars(?:e|es|ed|ing|er)|validat\w*|sanitiz\w*|deserializ\w*|request body|query string)\b/i;
// The file caps of the trivial and small rows: the size floor here and the size re-check below count against them.
const TRIVIAL_FILE_CAP = 1;
const SMALL_FILE_CAP = 3;

// A BUG REPORT, read from the words like the rest (audit 2026-10-20 C37, 5e550011: the user asked 'have you managed to
// reproduce?' four times because no stop said; the stop-contract hook reads this line and owes a `Repro:` field on
// the cycle's stops past design). Three signals, any one: the card or ticket KIND (`Type: Bug`); a TITLE - the first
// line - opening on a fix, bug, error, exception or crash; anywhere, a failure the request REPORTS - a crash, a repro,
// a stack trace, a quoted runtime error, a failing test. A feature that only names an error it should return ('a 400
// error when the name is empty') is no bug: 'error' counts only in the title. A false 'yes' costs one note per stop,
// a false 'no' the missing status, so the anywhere list is failure words only.
const BUG_KIND = /\b(?:issue ?type|ticket ?type|work ?item ?type|type|kind)\s*[:=]\s*[*_`'"]*\s*(?:bug|defect|incident|hotfix)\b/i;
const BUG_TITLE = /^[\s#>*_`'"-]*(?:\[[^\]\n]*\]\s*)*((?:hot)?fix(?:es|ed)?|bug(?:fix)?|errors?|exceptions?|crash(?:es|ed)?|regression|broken)\b/i;
const BUG_WORDS = /\b(?:bugs?|bugfix|buggy|crash(?:es|ed|ing)?|repro(?:duce[ds]?|duction|ducible|ducing)?|steps to reproduce|stack ?traces?|uncaught|unhandled exception|out of memory|no longer works?|stopped working|not working|doesn'?t work|does not work|is undefined|is not a function|cannot read propert(?:y|ies)|can'?t access property|null ?reference(?:exception)?|failing tests?|tests? (?:is |are )?(?:failing|red|broken)|tests? fail(?:s|ed)?|(?:root )?cause of (?:this|the) (?:issue|problem|error|failure)|what (?:can |could |might )?causes? (?:this|the) (?:issue|problem|error|failure))\b/i;

function bugSignal(body: string): string {
    const kind = body.match(BUG_KIND);
    if (kind) return `the ticket kind (${quote(kind[0])})`;
    const title = body.split('\n').find((l) => l.trim()) || '';
    const titleWord = title.match(BUG_TITLE);
    if (titleWord) return `the title (${quote(titleWord[1])})`;
    const failureWord = body.match(BUG_WORDS);
    return failureWord ? `a reported failure (${quote(failureWord[0])})` : '';
}

export function classify(text: unknown): Classification {
    const body = String(text || '').replace(/\r\n?/g, '\n');
    const lines = body.split('\n');
    const sentences = lines.flatMap((l) => l.split(/(?<=[.!?])\s+/)).filter((s) => s.trim());
    let surface = '';
    for (const re of SURFACE) { const match = body.match(re); if (match) { surface = (match[1] || match[0]).trim(); break; } }
    const outcome = body.match(OUTCOME);
    const behaviour = outcome ? quote(outcome[0]) : '';
    const criteria = lines.filter((l) => CRITERION.test(l) && OUTCOME.test(l)).length;
    const verifyWord = body.match(VERIFY);
    const verified = verifyWord ? `named - ${quote(verifyWord[0])}` : criteria >= MIN_CRITERIA_AS_VERIFICATION ? `${criteria} acceptance criteria listed` : '';
    const worded = sentences.filter((s) => !CONTEXT.test(s));
    const stacks = STACKS.filter(([name, re]) => worded.some((s) => re.test(s) || (name === 'web' && WEB_PAGE.test(s) && !PAGING.test(s)))).map(([name]) => name);
    const signal = body.replace(NOT_A_CREDENTIAL, ' ').match(SECURITY);
    const security = signal ? quote(signal[0]) : '';
    const missing = [
        surface ? '' : 'no surface named (an endpoint, a component, a table or a file)',
        behaviour ? '' : 'no observable behaviour stated',
        verified ? '' : 'not verified - no tests or acceptance criteria',
    ].filter(Boolean);
    const full = missing.length === 0;
    const problems = [
        ...missing,
        stacks.length > 1 ? `spans ${stacks.length} stacks (${stacks.join(', ')})` : '',
        security ? `touches a security path (${security})` : '',
    ].filter(Boolean);
    const paths = [...new Set([...body.matchAll(NAMED_PATH)].map((m) => (m[1] ?? '').replace(/\\/g, '/')).filter((p) => !NOT_A_FILE.test(p)))];
    const contract = body.match(CONTRACT);
    const parsing = body.match(INPUT_PARSING);
    const floorWhy = [stacks.length > 1 ? `${stacks.length} stacks named (${stacks.join(', ')}) - cross only when both change` : '',
        security ? `a security path (${security})` : '', contract ? `a contract (${quote(contract[0])})` : '',
        parsing ? `input parsing (${quote(parsing[0])})` : '', paths.length > SMALL_FILE_CAP ? `${paths.length} files named` : ''].filter(Boolean);
    const sizeFloor = floorWhy.length ? 'standard' : paths.length > TRIVIAL_FILE_CAP ? 'small' : 'trivial';
    const sizeReason = floorWhy.length ? floorWhy.join(', ') : `${paths.length} file(s) named, no contract, security or parsing signal`;
    const bug = bugSignal(body);
    return { surface, behaviour, verified, stacks, security, bug, full, missing, path: problems.length ? 'gated' : 'merged', reason: problems.join('; '), paths, sizeFloor, sizeReason };
}

function report(classification: Classification): string {
    return [
        `surface: ${classification.surface ? `yes - ${classification.surface}` : 'no'}`,
        `behaviour: ${classification.behaviour ? `yes - ${classification.behaviour}` : 'no'}`,
        `verified: ${classification.verified ? `yes - ${classification.verified}` : 'no'}`,
        `stacks: ${classification.stacks.length} - ${classification.stacks.join(', ') || 'none named'}`,
        `security: ${classification.security ? `yes - ${classification.security}` : 'no'}`,
        `bug: ${classification.bug ? `yes - ${classification.bug}, so every stop past design states \`Repro:\`` : 'no'}`,
        `size floor: ${classification.sizeFloor} - ${classification.sizeReason} (the Size line may raise it, never go below it)`,
        `spec: ${classification.full ? 'full' : `not full - ${classification.missing.join('; ')}`}`,
        `path: ${classification.path}`,
        // A gated path read as 'design and audit in one step' skipped step 1's stop (audit 2026-10-20 C37, 5e550086):
        // the stop is printed, so the run copies a line instead of inferring the rule.
        `stop after design: ${classification.path === 'gated' ? 'yes - the design step ends on its stop, before the plan audit' : 'no - design and plan audit run as one step'}`,
    ].join('\n');
}

// The size re-check (usage audit 2026-10-11, session 5e550007: a run sized small at a 4-file starting diff ended at 10
// touched files, two of them product code, and its close never raised the size, so the small row's one stop was the
// only one). What the run touched is the tracked diff against HEAD plus the untracked files, minus the data root,
// `.claude/` and the files the docs hook recorded as untracked when the change began - counted against the row's cap.
const SIZE_CAPS: Record<string, number> = { trivial: TRIVIAL_FILE_CAP, small: SMALL_FILE_CAP };
const SIZES = ['trivial', 'small', 'standard', 'cross'];
const LISTED_FILES_MAX = 12;
const GIT_MAX_BUFFER_BYTES = 64 * 1024 * 1024;

function gitOut(args: string[], cwd: string | undefined): string | null {
    const result = spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER_BYTES });
    return result.status === 0 ? String(result.stdout) : null;
}
// A -z listing as its paths, null when git refused.
const gitLines = (args: string[], cwd: string | undefined): string[] | null => { const out = gitOut(args, cwd); return out === null ? null : out.split('\0').filter(Boolean); };

function touchedFiles(cwd = process.cwd(), env = process.env): string[] | null {
    const root = String(gitOut(['rev-parse', '--show-toplevel'], cwd) || '').trim();
    if (!root) return null;
    const tracked = gitLines(['diff', 'HEAD', '--name-only', '-z'], root) || gitLines(['diff', '--cached', '--name-only', '-z'], root) || [];
    const untracked = gitLines(['ls-files', '-o', '--exclude-standard', '-z'], root) || [];
    const posix = (value: unknown): string => String(value).replace(/\\/g, '/');
    const docsRel = posix(path.relative(root, path.resolve(root, posix(env.ALFRED_CODE_DOCS_PATH || `${dataRoot(env)}/docs`))));
    const head = String(gitOut(['rev-parse', '--verify', '-q', 'HEAD'], root) || '').trim();
    // docs-session.js's record: <data root>/state/sessions/ (2.8.0), else the pre-2.8.0 <docs-path>/flow/ an older hook wrote
    const record = `untracked-at-start-${/^[0-9a-f]{7,64}$/.test(head) ? head : 'unborn'}`;
    let before: string[] = [];
    for (const dir of [path.resolve(root, dataRoot(env), 'state', 'sessions'), path.join(root, docsRel, 'flow')]) {
        try { before = fs.readFileSync(path.join(dir, record), 'utf8').split(/\r?\n/).filter(Boolean).map(posix); break; }
        catch (e) { if (!['ENOENT', 'ENOTDIR'].includes(String((e as NodeJS.ErrnoException).code))) throw e; /* no record here - nothing to subtract; any other error means a record exists that cannot be read */ }
    }
    // The docs root sits in the stack's data root (`<data root>/docs`), whose other files are the stack's too.
    const dataRel = path.posix.basename(docsRel) === 'docs' && !['.', ''].includes(path.posix.dirname(docsRel)) ? path.posix.dirname(docsRel) : docsRel;
    const outside = (file: string) => file === '.claude' || file.startsWith('.claude/') || (dataRel && !dataRel.startsWith('..') && (file === dataRel || file.startsWith(`${dataRel}/`)));
    return [...new Set([...tracked, ...untracked].map(posix))].filter((f) => !outside(f) && !before.includes(f)).sort();
}

function sizeCheck(size: string, files: string[] | null): string {
    if (!SIZES.includes(size)) return `size check: unknown size '${size}' - one of ${SIZES.join(', ')}`;
    if (files === null) return 'size check: not a git checkout - count the files the run touched by hand';
    const list = files.slice(0, LISTED_FILES_MAX).join(', ') + (files.length > LISTED_FILES_MAX ? `, +${files.length - LISTED_FILES_MAX} more` : '');
    const cap = SIZE_CAPS[size];
    if (cap === undefined) return `size check: ${size} has no file cap - ${files.length} file(s) touched`;
    if (files.length <= cap) return `size check: ${size} holds - ${files.length} of ${cap} file(s) touched${list ? `: ${list}` : ''}`;
    return `size check: raise to standard - ${files.length} files touched, ${size} allows ${cap}: ${list}`;
}

// The stream handle blockingStdio reads, which Node has and its typings leave out.
declare global
{
    namespace NodeJS
    {
        interface WriteStream
        {
            _handle?: { setBlocking?: (blocking: boolean) => void };
        }
    }
}

// stdout and stderr block, so a pipe gets every byte before process.exit (macOS writes a pipe async) - the
// prelude's blockingStdio, inline because a skill copy has no prelude beside it (blocking-stdio in meta/shared-rules.json).
function blockingStdio(streams = [process.stdout, process.stderr])
{
    for (const s of streams)
    {
        try { if (s && s._handle && typeof s._handle.setBlocking === 'function') s._handle.setBlocking(true); }
        catch { /* a stream that cannot block keeps Node's default */ }
    }
}

const EXIT_UNREADABLE = 2;

if (IS_MAIN && process.argv[2] === '--touched') {
    blockingStdio();
    process.stdout.write(`${sizeCheck(String(process.argv[3] || '').toLowerCase(), touchedFiles())}\n`);
} else if (IS_MAIN) {
    blockingStdio();
    let text: string;
    try { text = fs.readFileSync(process.argv[2] || 0, 'utf8'); }
    catch (e) { process.stderr.write(`spec-check: cannot read ${process.argv[2] || 'stdin'} - ${e instanceof Error ? (('code' in e && typeof e.code === 'string' && e.code) || e.message) : String(e)}\n`); process.exit(EXIT_UNREADABLE); }
    process.stdout.write(`${report(classify(text))}\n`);
}
