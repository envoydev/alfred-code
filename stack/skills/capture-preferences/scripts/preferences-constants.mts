// preferences-constants.mts - the named values of preferences-command.mts: the four docs, their caps and the patterns that read an entry.
import path from 'node:path';
import type { Doc } from './preferences-types.mts';

export const SKILL_DIR = path.resolve(import.meta.dirname, '..');
// The house git lines the installer seeds GIT-PREFERENCES.md with; its locked entries are what lint holds the doc to.
export const GIT_SEED = path.join(SKILL_DIR, 'references', 'git-seed.md');
export const PREFS_DIR = 'preferences';
// The four docs of the user's own words. PROJECT-CODE-PREFERENCES.md beside them is the code-style capture's doc of
// language sections: read on the code trigger, never entry-linted here. The personal doc (how the user wants the
// assistant to work, 2026-10-21) is PUSHED at every session start, so it has no `Check:` and a cap of its own.
export const DOCS: readonly [Doc, Doc, Doc, Doc] = [
    { area: 'code', file: 'PERSONAL-CODE-PREFERENCES.md', prefix: 'C' },
    { area: 'architecture', file: 'ARCHITECTURE-PREFERENCES.md', prefix: 'A' },
    { area: 'git', file: 'GIT-PREFERENCES.md', prefix: 'G' },
    { area: 'personal', file: 'PERSONAL-PREFERENCES.md', prefix: 'P', pushed: true },
];
export const AREAS = DOCS.map((d) => d.area);
// The name the personal code doc had until 2026-10-21; an update renames it (install/docs.mts).
export const OLD_CODE_DOC = 'CODE-PREFERENCES.md';
// The first git write's hold hands the git doc over whole (the user's ruling S-Q3 of 2026-10-21), inside the hook's
// 7,000-char room. The first edit's hold hands the personal code and architecture docs over entry by entry, in parts past
// one room (the user's ruling of 2026-10-22: the hand-over is capped, never the user's docs), so CAP binds one entry
// there and their sum is only noted. The personal doc rides every session start and every compaction, so it stays under
// 1K tokens.
export const CAP = 5000;
export const GIT_CAP = 5000;
export const PERSONAL_CAP = 3000;
export const LINE_CUT = 160;
// A source file past this is generated or vendored, never a preference's subject.
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

export const HEADING = /^## (.+?)\s*$/;
export const ENTRY_ID = /^([A-Z])(\d+)\b/;
export const ID_LINE = /^<!--\s*id:\s*([^\s]+)\s*-->\s*$/;
export const FIELD = /^- (Rule|Scope|Why|Except|Check):\s*(.*?)\s*$/;
export const LOCKED_LINE = /^<!--\s*locked:\s*([a-z][a-z-]*)\s*-->\s*$/;
// The ids removed from a doc, so the next entry skips them - an id is never reused.
export const RETIRED = /^Retired:\s*(.*?)\s*$/m;
export const GLOBS = String.raw`\x60[^\x60]+\x60(?:\s*,\s*\x60[^\x60]+\x60)*`;
export const CHECK = new RegExp(String.raw`^regex \x60([^\x60]+)\x60 in (${GLOBS})(?:\s*,?\s*excluding (${GLOBS}))?$`);
// What a shell command looks like when it was written where a regex belongs.
export const COMMAND = /\$\(|\||;|&&|>|^\s*(?:grep|rg|find|sh|bash|node|npm|npx|git|cat|ls)\b/;
export const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
export const FIELDS: string[] = ['Rule', 'Scope', 'Why', 'Except', 'Check'];
