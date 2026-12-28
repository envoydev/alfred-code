// The named values of the skill headings (install/skill-headings.mts).
import path from 'node:path';

// Where the shipped hashes sit, from the source's root.
export const FILE = path.join('meta', 'skill-headings.json');
// The key the headings of the names no longer shipped sit under - skills and seats in one list, since a heading carries
// its own name. No folder or seat can be named ''.
export const GONE = '';
