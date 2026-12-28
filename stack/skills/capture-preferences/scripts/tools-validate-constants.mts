// tools-validate-constants.mts - the named values the mode lines and the seat lookup of tools-command.mts read.

// The seat 'agents' stands for in the mode lines: a stack seat holds built-ins only since 2.10.1 (seatReach).
export const AGENT_PROBE = '---\ntools: LSP, Read, Grep, Glob, Bash\n---\n';
// A plugin's or a seat's name, as a folder and a file name hold it.
export const SAFE_NAME = /^[\w.-]+$/;
