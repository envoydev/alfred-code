// spec-check-classify.mts - what a request's words say: its surface, behaviour, verification, stacks, security signal, bug and size floor, and the lines that state them.
import type { Classification } from './spec-check-types.mts';
import {
    BUG_KIND, BUG_TITLE, BUG_WORDS, CONTEXT, CONTRACT, CRITERION, INPUT_PARSING, MIN_CRITERIA_AS_VERIFICATION, NAMED_PATH, NOT_A_CREDENTIAL,
    NOT_A_FILE, OUTCOME, PAGING, QUOTE_MAX_CHARS, SECURITY, SMALL_FILE_CAP, STACKS, SURFACE, TRIVIAL_FILE_CAP, VERIFY, WEB_PAGE,
} from './spec-check-constants.mts';

const quote = (text: unknown): string => `'${String(text).trim().slice(0, QUOTE_MAX_CHARS)}'`;

function bugSignal(body: string): string
{
    const kind = body.match(BUG_KIND);
    if (kind) return `the ticket kind (${quote(kind[0])})`;
    const title = body.split('\n').find((l) => l.trim()) || '';
    const titleWord = title.match(BUG_TITLE);
    if (titleWord) return `the title (${quote(titleWord[1])})`;
    const failureWord = body.match(BUG_WORDS);
    return failureWord ? `a reported failure (${quote(failureWord[0])})` : '';
}

function surfaceOf(body: string): string
{
    for (const re of SURFACE) { const match = body.match(re); if (match) return (match[1] || match[0]).trim(); }
    return '';
}

function verificationOf(body: string): string
{
    const word = body.match(VERIFY);
    if (word) return `named - ${quote(word[0])}`;
    const criteria = body.split('\n').filter((line) => CRITERION.test(line) && OUTCOME.test(line)).length;
    return criteria >= MIN_CRITERIA_AS_VERIFICATION ? `${criteria} acceptance criteria listed` : '';
}

function stacksOf(body: string): string[]
{
    const sentences = body.split('\n').flatMap((line) => line.split(/(?<=[.!?])\s+/)).filter((sentence) => sentence.trim() && !CONTEXT.test(sentence));
    const names = (name: string, re: RegExp, sentence: string): boolean => re.test(sentence) || (name === 'web' && WEB_PAGE.test(sentence) && !PAGING.test(sentence));
    return STACKS.filter(([name, re]) => sentences.some((sentence) => names(name, re, sentence))).map(([name]) => name);
}

function sizeFloorOf(body: string, stacks: string[], security: string): Pick<Classification, 'paths' | 'sizeFloor' | 'sizeReason'>
{
    const paths = [...new Set([...body.matchAll(NAMED_PATH)].map((m) => (m[1] ?? '').replace(/\\/g, '/')).filter((p) => !NOT_A_FILE.test(p)))];
    const contract = body.match(CONTRACT);
    const parsing = body.match(INPUT_PARSING);
    const why = [
        stacks.length > 1 ? `${stacks.length} stacks named (${stacks.join(', ')}) - cross only when both change` : '',
        security ? `a security path (${security})` : '',
        contract ? `a contract (${quote(contract[0])})` : '',
        parsing ? `input parsing (${quote(parsing[0])})` : '',
        paths.length > SMALL_FILE_CAP ? `${paths.length} files named` : '',
    ].filter(Boolean);
    if (why.length) return { paths, sizeFloor: 'standard', sizeReason: why.join(', ') };
    return { paths, sizeFloor: paths.length > TRIVIAL_FILE_CAP ? 'small' : 'trivial', sizeReason: `${paths.length} file(s) named, no contract, security or parsing signal` };
}

export function classify(text: unknown): Classification
{
    const body = String(text || '').replace(/\r\n?/g, '\n');
    const surface = surfaceOf(body);
    const outcome = body.match(OUTCOME);
    const behaviour = outcome ? quote(outcome[0]) : '';
    const verified = verificationOf(body);
    const stacks = stacksOf(body);
    const signal = body.replace(NOT_A_CREDENTIAL, ' ').match(SECURITY);
    const security = signal ? quote(signal[0]) : '';
    const missing = [
        surface ? '' : 'no surface named (an endpoint, a component, a table or a file)',
        behaviour ? '' : 'no observable behaviour stated',
        verified ? '' : 'not verified - no tests or acceptance criteria',
    ].filter(Boolean);
    const problems = [
        ...missing,
        stacks.length > 1 ? `spans ${stacks.length} stacks (${stacks.join(', ')})` : '',
        security ? `touches a security path (${security})` : '',
    ].filter(Boolean);
    return {
        surface, behaviour, verified, stacks, security, bug: bugSignal(body), full: missing.length === 0, missing,
        path: problems.length ? 'gated' : 'merged', reason: problems.join('; '), ...sizeFloorOf(body, stacks, security),
    };
}

export function report(classification: Classification): string
{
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
