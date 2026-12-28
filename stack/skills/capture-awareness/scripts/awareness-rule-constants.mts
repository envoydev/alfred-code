// awareness-rule-constants.mts - the fixed lines of the awareness rule, and of the older rules it supersedes.
import { AWARENESS_DIR, MAP_DOC } from './awareness-constants.mts';

// The map is never imported - it is read by section, and an import loads it whole at every start (spec 1.7): the rule
// carries one pointer line to it whenever it exists, and only that line says the map is not imported, so a project with
// no map is told nothing about one (audit 2026-10-30 RU-17). Exported for lint 33's measure of the generated rule.
export const MAP_LINE = `Architecture map: \`<docs-path>/${AWARENESS_DIR}/${MAP_DOC}\` - only pointed at, never imported: read it by section before a structural change.`;
// A root whose workspace record lists a child carries this line right after the rule's frontmatter, so a session inside the
// child reads the child's own awareness rule. The installer writes the same bytes (scripts/install/native-rules.mts).
export const CHILD_WINS_LINE = 'For a file under a child project\'s folder, that child\'s own .claude/rules/alfred-awareness.md wins over this one.';

// The one body line of the architecture marker rule, in every release.
export const ARCH_MARKER_LINE = 'The architecture docs are captured for this project - read them before a structural change.';
// The run-book pointer's body lines: its `Run book:` line in either shape, and the `@` import the 2026-10-15 one had beside it.
export const RUN_BOOK_LINE = /^(?:Run book: `[^`]+` - (?:read it before you build, start, log into or hand-check the app\.|the project's workflow, imported below at every session start; follow it before you build, start, log into or hand-check the app, and if its text is not below, Read it first\.)|@\S+)$/;
