// Lint check 33's measure - what the model is SENT on every message, never what sits on disk. Claude Code removes a rule's
// frontmatter before loading it and strips block-level HTML comments, a fenced one kept (code.claude.com/docs/en/memory); a
// `disable-model-invocation` skill's description is not in context, and `when_to_use` is appended to the description in the
// listing (code.claude.com/docs/en/skills). This file is the feature's one door: callers import from here, the code is the
// folder always-on-surface/.
export { alwaysOnSurface, awarenessRuleText } from './always-on-surface/effects.mts';
export { alwaysOnParts, injectedRuleText, listedTools } from './always-on-surface/text.mts';
