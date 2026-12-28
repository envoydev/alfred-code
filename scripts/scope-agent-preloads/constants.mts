// The named values of the seats' generated `skills:` lines.

export const FLAG = { check: '--check', write: '--write' } as const;
export const USAGE = 'usage: scope-agent-preloads.mts --write | --check';
export const OWN_PREFIX = 'alfred-code';
export const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/;
export const FENCE_LENGTH = 4;
export const SKILLS_LIST = /^skills:[ \t]*\n((?:[ \t]*-[ \t]*\S.*\n?)+)/m;
export const SKILLS_FLOW = /^skills:[ \t]*\S/m;
export const LIST_MARK = /^[ \t]*-[ \t]*/;
export const MANUAL_KEY = 'disable-model-invocation';
