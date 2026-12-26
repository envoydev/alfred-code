// The named values of the duplicate scan.
export const SHINGLE = 5;
export const DEFAULTS = { threshold: 0.5, minWords: 8, limit: 50 };
// A shingle shared by this many sentences is boilerplate (a stock phrase), not a restated rule -
// skipping it keeps the pair count linear in practice.
export const COMMON_SHINGLE = 40;
// The mark that opens and closes a fenced block, and what follows it on the line.
export const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
export const FRONTMATTER_EDGE = /^---\s*$/;
export const TEXT_CHARS = 160;
export const EXIT = Object.freeze({ clean: 0, usage: 2 });
