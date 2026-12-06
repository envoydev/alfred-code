// @ts-check
'use strict';

// The one place the ranked docs versioning answer reads the disk: the project's own value, the seed rule's advice, the
// workspace chain and the last stamp. Computed once per installer run; every later step reads it (spec D2).
const { KEY } = require('./constants.mts');
const { rankVersioning, seedLeaves, normaliseValue } = require('./rank.mts');
const copy = require('../copy.mts');
const docs = require('../docs.mts');
const stamp = require('../stamp-command.mts');
const workspace = require('../workspace.mts');

// The chain's value for the key, undefined when the workspace is off, unreadable or holds none. `stale` (an array) collects
// the members whose stale seed handed nothing on (workspace.chainValues).
/** @param {string} projectRoot @param {NodeJS.ProcessEnv} env @param {unknown[]} stale @returns {string | undefined} */
function chainValueOf(projectRoot, env, stale)
{
    // @ts-expect-error - workspace.js is not typed yet, so chainValues infers `{ env? }` for its options and `{}` for its answer; typing it removes this
    try { return normaliseValue(workspace.chainValues(projectRoot, { env, stale })[KEY]); }
    catch { return undefined; }
}

// `ledgerRows` (the stamp ledger's `.variables` rows) and `answeredEnv` (the stamp's answered keys): a null one is read
// from the project's own stamp, so a caller with no run context ranks as the installer does.
/**
 * @param {{ projectRoot: string, scope?: string | null | undefined, docsPath?: string | null | undefined, dataRoot?: string | undefined, env?: NodeJS.ProcessEnv | undefined, flag?: string | null | undefined, carry?: string | null | undefined, reseed?: string | null | undefined, ledgerRows?: Record<string, string> | null | undefined, answeredEnv?: string[] | null | undefined }} options
 * @returns {{ value: string, source: string, advice: import('../docs.mts').Advice, linked: boolean, chain: string | undefined, stale: unknown[] }}
 */
function effectiveVersioning({ projectRoot, scope, docsPath, dataRoot, env = process.env, flag = null, carry = null, reseed = null, ledgerRows = null, answeredEnv = null })
{
    const file = stamp.stampFiles({ projectRoot }).read;
    const at = scope || stamp.readStampScope(file || '');
    const rows = ledgerRows || (((stamp.readLedger(file) || {}).env || {})['.variables']) || {};
    const answered = answeredEnv || stamp.readAnsweredEnv(file);
    /** @type {unknown[]} */
    const stale = [];
    const chain = chainValueOf(projectRoot, env, stale);
    const linked = chain !== undefined;
    const advice = docs.docsVersioningAdvice({ projectRoot, docsPath, scope: at, child: linked, dataRoot });
    let own = /** @type {string | null} */ (copy.resolveDocsVersioning(projectRoot, at)) || undefined;
    const heldElsewhere = Boolean(workspace.layerHolding(projectRoot, KEY, { env }));
    if (own && seedLeaves({ value: own, atLedgerHash: rows[KEY] === stamp.valueHash(own), answeredEnv: answered, firm: advice.firm, chain, linked, heldElsewhere, noRepo: Boolean(advice.noRepo) })) own = undefined;
    const { value, source } = rankVersioning({ flag, carry, reseed, own, firm: advice, chain, linked });
    return { value, source, advice, linked, chain, stale };
}

// The project's own `.variables` line for the key, as a value (undefined: no file, no line or a garbage one). The reader
// answers a missing or unreadable file itself; any other failure is a defect and is thrown to the caller.
/** @param {{ projectRoot: string, dataRoot?: string | undefined }} options @returns {string | undefined} */
function ownVersioningLine({ projectRoot, dataRoot })
{
    const variables = require('../variables.js');
    return normaliseValue(variables.read(variables.fileOf(projectRoot, { env: {}, dataRoot })).values[KEY]);
}

module.exports = { effectiveVersioning, chainValueOf, ownVersioningLine };
