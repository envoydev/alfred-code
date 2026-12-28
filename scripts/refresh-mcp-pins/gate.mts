// The navigation gate (R7): may the navigation pin move? Only when the new release's claude-code.yml is the file the adapter
// row's `off` list was checked against. Pure: the caller hands the row's record and the new file in.
import crypto from 'node:crypto';
import { ADAPTER_ROW, HASH_SHOWN, UPSTREAM_LINE } from './constants.mts';
import type { Gate } from './types.mts';

const sha256 = (text: string): string => crypto.createHash('sha256').update(text).digest('hex');

/**
 * Judges one move of the navigation pin.
 * @param now - the release it would move to.
 * @param recorded - the adapter row's `upstream` field, '' where there is none.
 * @param fetchContext - reads that release's claude-code.yml, null where it cannot; asked only where a record stands.
 */
export function navigationGate(now: string, recorded: string, fetchContext: (version: string) => string | null): Gate
{
    const record = UPSTREAM_LINE.exec(recorded);
    if (!record) return { ok: false, why: `${ADAPTER_ROW} records no upstream sha256 (its 'upstream': 'serena-agent <v> claude-code.yml sha256 <hex>' field)` };
    const text = fetchContext(now);
    if (typeof text !== 'string') return { ok: false, why: `serena-agent ${now}'s claude-code.yml could not be read - nothing checked it against ${ADAPTER_ROW}` };
    const [, recordedVersion = '', recordedHash = ''] = record;
    const hash = sha256(text);
    if (hash === recordedHash) return { ok: true, note: `its claude-code.yml is unchanged since ${recordedVersion}` };
    return { ok: false, why: `serena-agent ${now}'s claude-code.yml is not the one ${ADAPTER_ROW} was checked against (${recordedVersion}, sha256 ${recordedHash.slice(0, HASH_SHOWN)}; now ${hash.slice(0, HASH_SHOWN)}) - re-check its off list against it, record the new upstream field, and refresh again` };
}
