// D9 for `variables.js set`: git docs versioning over docs that git ignores. The call is refused with one line unless
// the user picked a way out - `--track-docs` (un-ignore the docs folder alone) or `--anyway` (set as before).
import path from 'node:path';
import { KEY as DOCS_VERSIONING_KEY } from './install/versioning/constants.mts';
import { resolveDocsRoot } from './install/copy.mts';
import { trackDocsOnly } from './install/docs-root.mts';
import { readStampScope } from './install/stamp-read.mts';
import { stampFiles } from './install/stamp-write.mts';
import { ignoreVerdict, rootOf } from './install/variables.mts';

// The exit code of a refused call: the walk reads it as 'ask the user'.
export const EXIT_DOCS_IGNORED = 3;
const GIT_VALUE = 'git';

export interface DocsVersioningArgs
{
    root: string;
    scope: string;
    pairs: string[];
    trackDocs: boolean;
    anyway: boolean;
}

const sets = (pairs: string[]): boolean => pairs.some((pair) => pair.startsWith(`${DOCS_VERSIONING_KEY}=`) && pair.slice(DOCS_VERSIONING_KEY.length + 1).trim().toLowerCase() === GIT_VALUE);

// null: the call goes on to the writer. A number: the exit code, with its line already printed, nothing written.
export function gateDocsVersioning(args: DocsVersioningArgs): number | null
{
    if (!sets(args.pairs) || args.anyway) return null;
    const projectRoot = path.resolve(args.root);
    const scope = args.scope || readStampScope(stampFiles({ projectRoot }).read) || undefined;
    const docsRoot = resolveDocsRoot(projectRoot, scope);
    const dataRoot = rootOf(projectRoot);
    const verdict = ignoreVerdict(projectRoot, dataRoot, `${docsRoot}/`);
    if (verdict.unknown)
    {
        console.error(`git versioning needs the docs tracked, and git could not tell whether ${docsRoot} is ignored (${verdict.reason}). Nothing was written.`);
        return EXIT_DOCS_IGNORED;
    }
    if (!verdict.ignored) return null;
    if (!args.trackDocs)
    {
        console.error(`git versioning needs the docs tracked, and git ignores ${docsRoot}. Pick: track only the docs folder (un-ignore ${docsRoot}), keep local versioning, or set git anyway (the docs stay unversioned).`);
        return EXIT_DOCS_IGNORED;
    }
    const got = trackDocsOnly({ projectRoot, docsRoot, dataRoot, scope });
    if (got.result === 'cannot')
    {
        const left = got.unrestored?.length ? `These files were written and could not be put back: ${got.unrestored.join(', ')}.` : 'Nothing was written.';
        const why = got.reason
            ? `git could not tell whether ${docsRoot} is ignored (${got.reason}).`
            : `git ignores ${docsRoot} by ${got.source ? `${got.source}:${got.line}` : 'a git rule'}, which this call cannot edit - change that rule, then set again.`;
        console.error(`${why} ${left}`);
        return EXIT_DOCS_IGNORED;
    }
    console.log(`docs: ${docsRoot} is tracked now (${got.result === 'stack' ? "the stack's own data-root .gitignore" : 'the project .gitignore'} changed); the rest of ${dataRoot} stays ignored`);
    return null;
}
