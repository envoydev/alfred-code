// The patterns that find a markdown file's frontmatter (scripts/core/).
export const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;
export const QUOTED = /^(["'])(.*)\1$/;
