// The ownership plan of the Cursor rule files: one file's facts in, one verdict out - pure.
import { createHash } from 'node:crypto';
import { hasMarker } from '../../../stack/hooks/rules-session-read.mts';
import { ACTION, FILE_KIND, HASH_ALGORITHM, HASH_ENCODING, ITEM_NAME, MODE, REMOVED_WHY, UNSAFE_NAME, WINDOWS_DEVICE } from './constants.mts';
import type { Facts, Verdict } from './types.mts';

export const sha256 = (text: string): string => createHash(HASH_ALGORITHM).update(text, 'utf8').digest(HASH_ENCODING);

// The stack's own copy: marked, and its bytes match the record or this run's text (whatever the record holds).
export function isStackCopy(text: string, recorded: string | undefined, want: string | null | undefined): boolean
{
    if (!hasMarker(text)) return false;
    return (recorded !== undefined && sha256(text) === recorded) || (typeof want === 'string' && text === want);
}

function pickedPlan(f: Facts): Verdict
{
    if (f.tracked) return { action: ACTION.drop };
    if (f.held && f.want === undefined) return { action: ACTION.none };
    const { state, want, recorded } = f;
    if (state.kind === FILE_KIND.unreadable) return { action: ACTION.unread };
    if (state.kind === FILE_KIND.link || state.kind === FILE_KIND.other) return { action: ACTION.tell, dropRecord: true };
    if (state.kind === FILE_KIND.absent)
    {
        if (f.held && typeof want === 'string') return { action: ACTION.write, text: want, fresh: true };
        return recorded === undefined ? { action: ACTION.none } : { action: ACTION.drop };
    }
    const { text } = state;
    if (!hasMarker(text)) return { action: ACTION.tell, dropRecord: true };
    if (!isStackCopy(text, recorded, want)) return { action: ACTION.tell, dropRecord: false };
    if (!f.held) return { action: ACTION.remove, why: REMOVED_WHY.unpicked };
    if (want === undefined) return { action: ACTION.none };
    if (want === null) return { action: ACTION.remove, why: REMOVED_WHY.comma };
    if (text !== want) return { action: ACTION.write, text: want, fresh: false };
    return recorded === sha256(text) ? { action: ACTION.keep } : { action: ACTION.claim };
}

// The unpicked and uninstall columns answer 'none' until Task 7.
export function cursorRulePlan(f: Facts): Verdict
{
    return f.mode === MODE.picked ? pickedPlan(f) : { action: ACTION.none };
}

// A name joins a path only when it is a plain file name.
export const isPlainName = (name: unknown): boolean => typeof name === 'string' && ITEM_NAME.test(name) && !UNSAFE_NAME.test(name) && !WINDOWS_DEVICE.test(name);
