// The named values of the install audit (scripts/audit-install/).

// The files it reads, from the project root: the server list, the settings files the hooks and permissions live in,
// and the files a credential can be pasted into.
export const MCP_FILE = '.mcp.json';
const SHARED_SETTINGS = '.claude/settings.json';
export const SETTINGS_FILES: readonly string[] = [SHARED_SETTINGS, '.claude/settings.local.json'];
export const SECRET_SCAN_FILES: readonly string[] = ['AGENTS.md', '.claude/AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md', MCP_FILE, SHARED_SETTINGS];

export const SEVERITY = { high: 'high', medium: 'medium' } as const;

// Unpinned on purpose: it must match the ng the workspace itself resolves. The stack stopped
// shipping it in 2.0.0, and the add-back line the retirement prints registers it unpinned.
export const UNPINNED_OK: ReadonlySet<string> = new Set(['angular-cli']);
export const LAUNCHERS: ReadonlySet<string> = new Set(['npx', 'uvx', 'bunx', 'pnpm']);
// pnpm launches a package only through its dlx subcommand.
export const PNPM = 'pnpm';
export const PNPM_LAUNCH = 'dlx';
// The flag that names the package outright, per launcher; else the first positional is it.
export const PACKAGE_FLAGS: Readonly<Record<string, readonly string[]>> = { npx: ['-p', '--package'], uvx: ['--from'], bunx: ['-p', '--package'], pnpm: [] };
// Flags whose VALUE is not the package - `uvx --with numpy --from pkg==1 bin` launches pkg.
export const VALUE_FLAGS: ReadonlySet<string> = new Set(['--with', '--python', '-p', '--package', '--from', '--index-url', '--exclude-newer']);
export const OPTION_MARK = '-';
// The Windows copy route spells npx through cmd: `cmd /c npx -y <pkg>`.
export const CMD_SHELL = /^cmd(\.exe)?$/i;
export const CMD_RUN = /^\/c$/i;
export const WINDOWS_LAUNCHER_SUFFIX = /\.(cmd|exe)$/i;

// '@1.2.3' / '@v2' after the package name, or a PEP 508 '==1.2'. A dist-tag ('@latest', '@next')
// names no version, so it is as unpinned as no suffix at all.
export const SCOPE_MARK = /^@/;
export const VERSION_MARK = '@';
export const HAS_DIGIT = /\d/;
export const PEP508_PIN = /==\s*\d/;

export const WIDE_SHELL = /^(Bash|PowerShell)(\((\*|:\*|\*:\*)\))?$/;
export const SPLICES_INPUT = /\$\{?(tool_input|file_path|command)\b/i;
export const COMMAND_HOOK = 'command';

export const FLAG = { json: '--json', prefix: '--' } as const;
export const DEFAULT_ROOT = '.';
export const JSON_INDENT = 2;
// scripts/layer-table/constants.mts (LAST_LINE_REPORTS, the layer-table gate) reads this line as the audit's empty answer.
export const NOTHING_TO_REPORT = 'install audit: nothing to report';
export const TABLE_HEAD = '| Severity | Where | Finding | Fix |\n|---|---|---|---|';
// A pipe inside a cell would split the markdown row.
export const CELL_PIPE = /\|/g;
export const ESCAPED_PIPE = '\\|';
