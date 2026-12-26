// receipt-lines.mts - a receipt's text from the caller's judgment lines and what git said, and the refusal of a line the guard would refuse.
import type { Args, Counts, Gate, Outgoing, ReviewedHead } from './receipt-types.mts';
import { CLAIMS_SECURITY, DOTNET_PROJECT, EMPTY_VERDICT, MANIFESTS, NONE, NOT_RUN, OWN_FILE_COUNT, SHOWN_FILES, WHOLE_SCOPE, WORKSPACE_FOLDER } from './receipt-constants.mts';
import { Refusal } from './receipt-args.mts';
import { parseFindings } from './receipt-findings.mts';

const said = (value: unknown): string => String(value || '').trim();
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;
const named = (files: string[]): string => (files.length ? ` - ${files.slice(0, SHOWN_FILES).join(', ')}${files.length > SHOWN_FILES ? `, and ${files.length - SHOWN_FILES} more` : ''}` : '');
// The user's words in quotes the guard reads: double quotes, or curly ones when the words hold a double quote.
const quote = (words: string): string => (words.includes('"') ? `“${words}”` : `"${words}"`);
const bodyOf = (lines: string[]): string => `${lines.join('\n')}\n`;

export function waivedBody(words: string): string
{
    if (!said(words)) throw new Refusal('--waived needs the user\'s own words that skip the review');
    return bodyOf([`WAIVED - ${quote(said(words))}`]);
}

// The review's counts, once every line the caller must bring is there.
export function requiredCounts(gate: Gate, args: Args): Counts
{
    const missing = ['verified', 'probe', 'findings', ...(gate === 'commit' ? ['format'] : [])].filter((flag) => !said(args[flag])).map((flag) => `--${flag}`);
    if (!said(args.authorized) && !said(args.answered)) missing.push('--authorized');
    if (missing.length) throw new Refusal(`missing ${missing.join(', ')} - the guard refuses a receipt without ${missing.length > 1 ? 'them' : 'it'}`);
    const counts = parseFindings(said(args.findings));
    if (!counts) throw new Refusal(`--findings ${JSON.stringify(said(args.findings))} is free text - the review's Findings field is copied: 'none', or '<n> BLOCKER, <m> MATERIAL, <k> MINOR'`);
    return counts;
}

// The security verdict with no count of its own; one is owed where the review claims a security pass.
export function securityVerdict(args: Args): string
{
    const security = said(args.security).replace(OWN_FILE_COUNT, '');
    if (CLAIMS_SECURITY.test(said(args.verified)) && !said(args.carried) && (!security || EMPTY_VERDICT.test(security)))
        throw new Refusal('--verified claims a security review, so --security must name each category checked and its verdict (auth ok, secrets ok, injection ok, data-access n/a)');
    return security;
}

function openingLines(args: Args, head: ReviewedHead): string[]
{
    return [
        `VERIFIED ${said(args.verified)}`,
        said(args.authorized) ? `authorized: ${quote(said(args.authorized))}` : `answered: ${said(args.answered)}`,
        `head: ${head.id}`,
        ...(head.unbornBranch === null ? [] : [`unborn-branch: ${head.unbornBranch}`]),
    ];
}
const carriedLine = (args: Args): string[] => (said(args.carried) ? [`carried: ${said(args.carried)}`] : []);

export function commitBody(args: Args, head: ReviewedHead, security: string, files: string[]): string
{
    if (!files.length) throw new Refusal('this commit takes in no file - stage the change, or name it with --paths, --all or --tree');
    const format = said(args.format);
    return bodyOf([
        ...openingLines(args, head),
        `spec: ${plural(files.length, 'file')}${named(files)}`,
        `live-probe: ${said(args.probe)}`,
        NONE.test(format) ? `format: none configured - clean over ${files.length} staged files, nothing to check` : `format: ${format} - clean over ${files.length} staged files`,
        `findings: ${said(args.findings)}`,
        ...(security ? [`security: ${security} - over ${files.length} files`] : []),
        ...carriedLine(args),
    ]);
}

// The project a path sits in: the folder under a workspace folder, else a top folder that holds a manifest.
function projectOf(file: string, entriesOf: (dir: string) => string[]): string | null
{
    const parts = file.split('/');
    const [first = '', second = ''] = parts;
    if (parts.length < 2) return null;
    if (parts.length >= 3 && WORKSPACE_FOLDER.test(first)) return second;
    return entriesOf(first).some((entry) => MANIFESTS.includes(entry) || DOTNET_PROJECT.test(entry)) ? first : null;
}

// A push over more than one project names what its probe covered, unless the probe says it did not run.
function refuseMissedProject(args: Args, files: string[], entriesOf: (dir: string) => string[]): void
{
    const projects = [...new Set(files.map((file) => projectOf(file, entriesOf)).filter((project) => project !== null))];
    if (projects.length < 2 || NOT_RUN.test(said(args.probe))) return;
    const scope = said(args.scope);
    if (!scope) throw new Refusal(`this push touches ${projects.join(', ')} - --scope must name what the probe covered (workspace, or every one of them)`);
    if (WHOLE_SCOPE.test(scope)) return;
    const missed = projects.filter((project) => !scope.toLowerCase().includes(project.toLowerCase()));
    if (missed.length) throw new Refusal(`--scope ${scope} misses ${missed.join(', ')}, which this push also touches`);
}

// `entriesOf` lists a top folder of the repository, empty where it cannot be read.
export function pushBody(args: Args, head: ReviewedHead, security: string, { files, commits }: Outgoing, entriesOf: (dir: string) => string[]): string
{
    refuseMissedProject(args, files, entriesOf);
    return bodyOf([
        ...openingLines(args, head),
        `spec: ${plural(commits, 'commit')}, ${plural(files.length, 'file')} going out${named(files)}`,
        `live-probe: ${said(args.probe)}`,
        `findings: ${said(args.findings)}`,
        ...(said(args.scope) ? [`scope: ${said(args.scope)}`] : []),
        ...(security ? [`security: ${security}`] : []),
        ...carriedLine(args),
    ]);
}
