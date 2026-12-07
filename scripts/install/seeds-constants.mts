// The named values of the small seeds (install/seeds.mts) and of the instruction files a project may hold.

// The H1 placeholder of stack/AGENTS.template.md, stamped with the repo folder name - the same __TOKEN__ convention as
// the docs-root rule.
export const PROJECT_NAME_TOKEN = '__PROJECT_NAME__';
// The first Claude Code release that reads AGENTS.md itself, and only while no CLAUDE.md, .claude/CLAUDE.md or
// CLAUDE.local.md sits in the working directory or above it (code.claude.com/docs/en/memory, 'When Claude Code reads
// AGENTS.md'). The sessions that still read CLAUDE.md only are listed there under 'When AGENTS.md support is unavailable'.
export const AGENTS_MD_FLOOR = '2.1.277';
// The line a run logs beside an AGENTS.md it seeds, moves or leaves: the floor, the files that switch it off, and where
// the sessions that read CLAUDE.md only are listed - read there, since that list changes with the releases.
export const AGENTS_MD_NOTE = `Claude Code ${AGENTS_MD_FLOOR} or later reads AGENTS.md itself, and only while no CLAUDE.md or CLAUDE.local.md sits beside or above it - the sessions that read CLAUDE.md only are listed at code.claude.com/docs/en/memory, 'When AGENTS.md support is unavailable'`;
// The instruction file's name per answer to init's and configure's name question (--instructions-file), kept in the
// stamp's `instructions-file:` line.
export const INSTRUCTION_NAMES: Record<string, string> & { agents: string, claude: string } = { agents: 'AGENTS.md', claude: 'CLAUDE.md' };
// The instruction files a project may hold, by their path from its root.
export const INSTRUCTION_FILES: readonly string[] = Object.freeze(['AGENTS.md', '.claude/AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md']);
