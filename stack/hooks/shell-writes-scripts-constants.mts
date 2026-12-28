// shell-writes-scripts-constants.mts - the named values of the package calls, the files read for them and the runner's line.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.

export const PKG_RUN: Record<string, Set<string>> = { npm: new Set(['run', 'run-script', 'rum', 'urn']), pnpm: new Set(['run', 'run-script']), yarn: new Set(['run']), bun: new Set(['run']) };
export const PKG_LIFECYCLE = new Set(['test', 't', 'tst', 'start', 'stop', 'restart']);
export const PKG_BUILTIN = new Set(['install', 'i', 'ci', 'add', 'remove', 'rm', 'uninstall', 'un', 'update', 'up', 'upgrade', 'exec', 'dlx', 'x', 'create',
  'init', 'link', 'unlink', 'publish', 'pack', 'version', 'view', 'info', 'ls', 'list', 'outdated', 'why', 'audit', 'config', 'set', 'get',
  'cache', 'login', 'logout', 'whoami', 'help', 'bin', 'root', 'prefix', 'dedupe', 'prune', 'rebuild', 'store', 'workspace', 'workspaces',
  'import', 'patch', 'patch-commit', 'env', 'fetch', 'node', 'global', 'tag', 'dist-tag', 'owner', 'team', 'token', 'profile', 'search',
  'doctor', 'explain', 'fund', 'query', 'repo', 'docs', 'bugs', 'edit', 'explore', 'shrinkwrap', 'star', 'unstar', 'stars', 'deprecate',
  'access', 'hook', 'org', 'ping', 'completion', 'plugin', 'constraints', 'npm', 'set-script', 'pkg', 'sbom', 'diff', 'test']);
export const BUN_BUILTIN = 'build'; // bun's own bundler; pnpm and yarn run the script of that name
// npm knows none of these options, and `--workspaces=false` before the script's name turns none on: it runs the script as if they were not there.
export const NPM_STRANGE = /^(?:--dir|--cwd|--filter|-F|-r|--recursive)$/;
export const NPM_NO_WORKSPACES = /^(?:-ws|--workspaces)=false$/;
export const PKG_VALUE_OPTION = /^--(?:loglevel|registry|userconfig|cache|reporter)$/;
// a pnpm filter that is no one package's name or folder
export const WS_PATTERN = /\.\.\.|[*!^[\]{}]/;
// The lines of a pnpm-workspace.yaml list: its head, a head in a spelling this reader does not read (a flow list, a flow
// map), a blank or comment line, the key after it, and one item - quoted, or plain with no yaml mark at its start.
export const WS_HEAD = /^packages:[ \t]*(?:#.*)?$/;
export const WS_HIDDEN_HEAD = /^(?:\{|["']?packages["']?[ \t]*:)/;
export const WS_SKIPPED = /^[ \t]*(?:#.*)?$/;
export const WS_NEXT_KEY = /^[^\s#-]/;
export const WS_ITEM = /^[ \t]*-[ \t]+(?:'([^']+)'|"([^"\\]+)"|([^\s'"#&*!{}[\]|>%@`][^\s#]*))[ \t]*(?:#.*)?$/;
// A `packages:` list written in flow form on its own line, read for `pnpm -r`, and the most folders its `**` walks.
export const WS_FLOW = /^packages:[ \t]*\[([^\]]*)\][ \t]*(?:#.*)?$/;
export const WS_WALK_MAX = 2000;
// A `..` step of a path.
export const PARENT_STEP = /(?:^|[\\/])\.\.(?:[\\/]|$)/;
// How many folders up a package.json or a `.git` is looked for.
export const MAX_PARENTS = 64;
export const MAX_WORKSPACE_DIRS = 256;
// A word whose quoted text IS what the carried shell runs, so a position in it maps back to the command: a single-quoted
// word, or a double-quoted one holding none of bash's double-quote escapes. Bash undoes `\"`, `\$`, `\\`, a backslashed
// backtick and a backslashed newline before the word is handed on, so such a word's line is its DEQUOTED text, mapped
// nowhere (final review 2026-10-30, FB: `-- "bash -c \"rm -rf ~\""`, `-- "cat \".env\""` and `bash -c "rm -rf
// \"\$HOME\""` were judged as the raw text, every escape kept, and passed).
export const DQ_ESCAPE = /\\[$`"\\\n]/;
