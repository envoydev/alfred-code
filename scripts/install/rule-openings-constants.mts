// The named values of the rule openings (install/rule-openings.mts).
import path from 'node:path';

// The generated file, from the repo root.
export const OPENINGS_FILE = path.join('meta', 'rule-openings.json');
// A rule's file in any layout the stack has shipped it under.
export const RULE_PATH = /^(?:stack\/|claude\/)?rules\/([^/]+)\.md$/;
// The blob id git's raw log prints for a side that does not exist.
export const NO_BLOB = /^0+$/;
