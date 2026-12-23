// The named values of the native rule files (install/native-rules.mts).
import { CLAUDE_NOT_SERVED } from '../../stack/hooks/layout-variables.mts';

// The first line after a rule's frontmatter in a file the stack wrote; a file without it is the user's and is never touched. Its home is the hook side.
export { RULE_MARKER as MARKER } from '../../stack/hooks/rules-session-read.mts';

// The line a root's awareness rule carries while a child project is listed, so a session inside the child reads the child's own rule.
export const CHILD_WINS_LINE = 'For a file under a child project\'s folder, that child\'s own .claude/rules/alfred-awareness.md wins over this one.';

// The always-present rule the stack writes beside its picks; never a pick, so a file at its name is not judged.
export const CANARY_RULE = 'alfred-rules';

export const RULES_DIR_PARTS = Object.freeze(['.claude', 'rules']);
export const AWARENESS_FILE = 'alfred-awareness.md';
export { FRONTMATTER_FENCE } from '../../stack/hooks/rules-session-read.mts';
export const RULE_PICK = /^rule[ /](.+)$/;
/** A copy's path from the project root, the spelling git is asked about. */
export const ruleRel = (name: string): string => `${RULES_DIR_PARTS.join('/')}/${name}.md`;

export const LOG = Object.freeze({
    keptUnmarked: (name: string): string => `  !! rule kept, yours: .claude/rules/${name}.md - it has no alfred-code marker, so the stack's ${name} is not written over it`,
    keptChildCopy: (file: string): string => `  !! rule kept, yours: .claude/rules/${file}.md - it is not the stack's text, so it is yours`,
    keptTracked: (name: string): string => `  rule kept: .claude/rules/${name}.md - git tracks it, or could not say it does not - the team's copy stays`,
    notIgnored: (count: number): string => `native rules: ${count} not written - git does not ignore .claude/rules here, or could not say; the session start sends them (add .claude/rules/ to .git/info/exclude to have them written)`,
    notUpdated: (count: number): string => `native rules: ${count} not updated - git does not ignore .claude/rules here, or could not say; Claude Code keeps loading the copies there, which differ from the stack's text`,
    removed: (file: string, why: string): string => `rule removed: .claude/rules/${file}.md - ${why}`,
});
export const REMOVED_WHY = Object.freeze({ unpicked: 'this project no longer picks it', childCopy: 'the stack\'s own copy, now written without the child prefix', notServed: CLAUDE_NOT_SERVED });
