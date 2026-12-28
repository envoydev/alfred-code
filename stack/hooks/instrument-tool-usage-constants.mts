// instrument-tool-usage-constants.mts - the named values of the instrumentation hook.

// pinned copy of guard-secret-value-words.mts SECRET_SHAPE, no g flag (shared-rules: credential-literal-shapes)
export const SECRET_SHAPE = /\b(sntryu_[0-9a-f]{16,}|ctx7sk-[0-9a-f-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|glpat-[0-9A-Za-z_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ(?<!\beyJ[A-Za-z0-9_-]*?eyJ)[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
// The tools that take a `command` and a `description`.
export const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell', 'Monitor']);
// The characters a row keeps of its detail, and of a text the model wrote.
export const DETAIL_MAX = 200;
export const HINT_MAX = 60;
