// The named values of --keep-pins (install/pins.mts).

/** The frontmatter keys an agent or a skill is pinned by. */
export const KEYS = ['model', 'effort'] as const;
/** The line that opens and closes a frontmatter block. */
export const FENCE = /^---\s*$/;
export const AGENTS_PART = '/.claude/agents/';
export const SKILLS_PART = '/skills/';
