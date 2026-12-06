// The one place the ranked docs versioning answer reads the disk: the project's own value, the seed rule's advice, the
// workspace chain and the last stamp. Computed once per installer run; every later step reads it (spec D2).
import { createRequire } from 'node:module';
import * as copy from '../copy.mts';
import * as docs from '../docs.mts';
import * as stamp from '../stamp-command.mts';
import * as workspace from '../workspace.mts';
import { KEY } from './constants.mts';
import { rankVersioning, seedLeaves, normaliseValue } from './rank.mts';

const require = createRequire(import.meta.url);

// The chain's value for the key, undefined when the workspace is off, unreadable or holds none. `stale` (an array) collects
// the members whose stale seed handed nothing on (workspace.chainValues).
export function chainValueOf(projectRoot: string, env: NodeJS.ProcessEnv, stale: string[]): string | undefined
{
    try { return normaliseValue(workspace.chainValues(projectRoot, { env, stale })[KEY]); }
    catch { return undefined; }
}

// `ledgerRows` (the stamp ledger's `.variables` rows) and `answeredEnv` (the stamp's answered keys): a null one is read
// from the project's own stamp, so a caller with no run context ranks as the installer does.
export function effectiveVersioning({ projectRoot, scope, docsPath, dataRoot, env = process.env, flag = null, carry = null, reseed = null, ledgerRows = null, answeredEnv = null }: { projectRoot: string, scope?: string | null | undefined, docsPath?: string | null | undefined, dataRoot?: string | undefined, env?: NodeJS.ProcessEnv | undefined, flag?: string | null | undefined, carry?: string | null | undefined, reseed?: string | null | undefined, ledgerRows?: Record<string, string> | null | undefined, answeredEnv?: string[] | null | undefined }): { value: string, source: string, advice: import('../docs.mts').Advice, linked: boolean, chain: string | undefined, stale: string[] }
{
    const file = stamp.stampFiles({ projectRoot }).read;
    const at = scope || stamp.readStampScope(file || '');
    const rows = ledgerRows || (((stamp.readLedger(file) || {}).env || {})['.variables']) || {};
    const answered = answeredEnv || stamp.readAnsweredEnv(file);
    const stale: string[] = [];
    const chain = chainValueOf(projectRoot, env, stale);
    const linked = chain !== undefined;
    const advice = docs.docsVersioningAdvice({ projectRoot, docsPath, scope: at, child: linked, dataRoot });
    let own = (copy.resolveDocsVersioning(projectRoot, at) as string | null) || undefined;
    const heldElsewhere = Boolean(workspace.layerHolding(projectRoot, KEY, { env }));
    if (own && seedLeaves({ value: own, atLedgerHash: rows[KEY] === stamp.valueHash(own), answeredEnv: answered, firm: advice.firm, chain, linked, heldElsewhere, noRepo: Boolean(advice.noRepo) })) own = undefined;
    const { value, source } = rankVersioning({ flag, carry, reseed, own, firm: advice, chain, linked });
    return { value, source, advice, linked, chain, stale };
}

// The project's own `.variables` line for the key, as a value (undefined: no file, no line or a garbage one). The reader
// answers a missing or unreadable file itself; any other failure is a defect and is thrown to the caller.
export function ownVersioningLine({ projectRoot, dataRoot, readVariables }: { projectRoot: string, dataRoot?: string | undefined, readVariables?: ((file: string) => { values: Record<string, string> }) | undefined }): string | undefined
{
    const variables = require('../variables.mts') as typeof import('../variables.mts');
    const read = readVariables ?? variables.read;
    return normaliseValue(read(variables.fileOf(projectRoot, { env: {}, dataRoot })).values[KEY]);
}
