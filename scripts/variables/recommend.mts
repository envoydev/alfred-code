// `variables.js recommend`: the docs-versioning answer the walks offer. Loaded on use only: its imports pull in hook-prelude (variables-command.mts says why).
import path from 'node:path';
import { resolveDocsRoot } from '../install/copy.mts';
import { docsVersioningAdvice } from '../install/docs.mts';
import { KEY as DOCS_VERSIONING_KEY } from '../install/versioning/constants.mts';
import { chainAnswers, normaliseValue } from '../install/versioning/rank.mts';
import { chainValues } from '../install/workspace.mts';
import type { Args } from './types.mts';

export function recommendLine(args: Args, env: NodeJS.ProcessEnv): string
{
    const scope = args.scope || 'project';
    const advice = docsVersioningAdvice({ projectRoot: args.root, docsPath: resolveDocsRoot(args.root, scope), scope, child: args.child });
    // Workspace versioning D10: the value a linked child inherits from its workspace root, as the walk's default - the
    // chain's normalised value, where no firm answer of the project's own layout outranks it (rankVersioning's order).
    const inherited = args.child ? chainAnswers({ chain: normaliseValue(chainValues(path.resolve(args.root), { env })[DOCS_VERSIONING_KEY]), advice }) : undefined;
    return inherited ? `docs-versioning: from root ${inherited}` : `docs-versioning: recommend ${advice.value} - ${advice.reason}`;
}
