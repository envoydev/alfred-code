// The named values of the library links (install/links.mts).

// The kinds of library item a project links; a rule is copied, never linked.
export const KINDS = ['skills', 'agents'] as const;
// How long one git call of `gitState` may run before it is killed and the folder reads `unknown` (the docs engine's GIT_TIMEOUT_MS).
export const GIT_STATE_TIMEOUT_MS = 5000;
// The name git keeps at a repository's top: a folder, or a file in a worktree or a submodule.
export const GIT_ENTRY = '.git';
// Whether an agent folder is a junction on Windows, like a skill. On since 2026-11-24: a headless claude -p in the VM listed and
// dispatched an agent through a junction (docs/layered-native-rules-evidence.md, check 1).
export const AGENT_JUNCTION_ON_WIN32 = true;
