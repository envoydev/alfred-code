// THE TEXTS THE STACK SHIPPED under each renamed rule's old name - the seven `baseline-*` rules that 2.1.6 renamed to
// `alfred-*`, and `alfred-git`, whose lines became the seeded GIT-PREFERENCES.md on 2026-10-21 (`alfred-preferences`
// took its place). Each list (SHIPPED) holds the first 16 hex of the sha256 of every version any commit held (CRLF read as LF), and for
// the docs-root rule also that text stamped with each default root (the legacy one and today's), as an install wrote
// it. Frozen: a retired name never gets new text. A leftover copy that hashes to one is the stack's, unedited, and goes;
// any other text is a user's edit and stays (`retiredKeep` in alfred-code-copy.mts, audit 2026-10-10 C10).
import crypto from 'node:crypto';
import { SHIPPED } from './retired-rules-constants.mts';

const textHash = (text: unknown): string => crypto.createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);

// True when `text` is, line endings aside, a version the stack shipped as rule `name`.
export function shippedText(name: string, text: unknown): boolean
{
    if (typeof text !== 'string' || !Object.hasOwn(SHIPPED, name)) return false;
    return SHIPPED[name]?.split(' ').includes(textHash(text)) === true;
}
