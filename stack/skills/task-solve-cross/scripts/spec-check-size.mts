// spec-check-size.mts - the size re-check's one line: the files a run touched held against its size's cap.
import { LISTED_FILES_MAX, SIZE_CAPS, SIZES } from './spec-check-constants.mts';

// Null files: no git checkout to count in.
export function sizeCheck(size: string, files: string[] | null): string
{
    if (!SIZES.includes(size)) return `size check: unknown size '${size}' - one of ${SIZES.join(', ')}`;
    if (files === null) return 'size check: not a git checkout - count the files the run touched by hand';
    const list = files.slice(0, LISTED_FILES_MAX).join(', ') + (files.length > LISTED_FILES_MAX ? `, +${files.length - LISTED_FILES_MAX} more` : '');
    const cap = SIZE_CAPS[size];
    if (cap === undefined) return `size check: ${size} has no file cap - ${files.length} file(s) touched`;
    if (files.length <= cap) return `size check: ${size} holds - ${files.length} of ${cap} file(s) touched${list ? `: ${list}` : ''}`;
    return `size check: raise to standard - ${files.length} files touched, ${size} allows ${cap}: ${list}`;
}
