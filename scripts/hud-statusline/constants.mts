// The named values of the claude-hud status line: the lines claude-hud writes, the one this repo writes, and its launcher.
//
// The shapes are claude-hud 0.8.0's (commands/setup.md; MIT, Copyright (c) 2026 Jarrod Watts), kept byte for byte so that a line
// its setup wrote reads as current here. `setup.md:<n>` below is a line of that file.

export const HUD = 'claude-hud';
/** The file a runtime starts in a cached version: node takes the build, Bun the source. */
export const SOURCE = { node: 'dist/index.js', bun: 'src/index.ts' } as const;
export const LAUNCHER_FILE = 'statusline.mjs';
export const SHIM_FILE = 'statusline.cmd';
export const ACCOUNT_SETTINGS = 'settings.json';
export const PROJECT_SETTINGS = 'settings.local.json';

/** The line on disk: none, claude-hud's own and runnable, claude-hud's own and not, or somebody else's. */
export const LINE = { absent: 'absent', current: 'current', stale: 'stale', foreign: 'foreign' } as const;
/** The state init-plan prints for the claude-hud item. */
export const ITEM = { skip: 'skip', blocked: 'blocked', missing: 'missing', refresh: 'refresh', present: 'present' } as const;
export const WHERE = { account: 'account', project: 'project (.claude/settings.local.json)' } as const;

export const FLAG = { configDir: '--config-dir', project: '--project', catalog: '--catalog' } as const;
export const FLAG_MARK = '--';
export const USAGE = 'usage: node scripts/hud-statusline.js [--config-dir <dir>] [--project <dir>] [--catalog <file>]';
export const EXIT = { ok: 0, blocked: 1, usage: 2 } as const;

// setup.md:199, the Node shape for a bash-run line: the marketplace-aware cache glob, the newest version by `sort -V`, COLUMNS
// exported, `exec` with no second `bash -c` layer. Read as current, never written.
export const SORT_V = 'cols=${COLUMNS:-}; case "$cols" in ""|*[!0-9]*) cols=$(stty size 2>/dev/null </dev/tty | awk \'{print $2}\');; esac; case "$cols" in ""|*[!0-9]*) cols=120;; esac; export COLUMNS=$(( cols > 4 ? cols - 4 : 1 )); plugin_dir=$(ls -1d "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/*/claude-hud/*/ 2>/dev/null | sort -V | tail -1); exec "{RUNTIME_PATH}" "${plugin_dir}{SOURCE}"';
/**
 * The bash line this repo writes: SORT_V with the plugins root resolved the way Claude Code resolves it, so the line still finds the
 * cache when CLAUDE_CODE_PLUGIN_CACHE_DIR moves it (code.claude.com/docs/en/plugins/loading, 'Find plugins on disk').
 */
export const SORT_V_ROOT = SORT_V.replace('"${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/', '"${CLAUDE_CODE_PLUGIN_CACHE_DIR:-${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins}"/cache/');
// What /claude-hud:setup itself writes on macOS and Linux (setup.md:185 node, :180 bun). Read as current, never written.
export const AWK_NODE = 'bash -c \'cols=${COLUMNS:-}; case "$cols" in ""|*[!0-9]*) cols=$(stty size 2>/dev/null </dev/tty | awk \'"\'"\'{print $2}\'"\'"\');; esac; case "$cols" in ""|*[!0-9]*) cols=120;; esac; export COLUMNS=$(( cols > 4 ? cols - 4 : 1 )); plugin_dir=$(ls -d "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/*/claude-hud/*/ 2>/dev/null | awk -F/ \'"\'"\'{ print $(NF-1) "\\t" $(0) }\'"\'"\' | grep -E \'"\'"\'^[0-9]+\\.[0-9]+\\.[0-9]+[[:space:]]\'"\'"\' | sort -t. -k1,1n -k2,2n -k3,3n -k4,4n | tail -1 | cut -f2-); exec "{RUNTIME_PATH}" "${plugin_dir}{SOURCE}"\'';
export const AWK_BUN = AWK_NODE.replace('exec "{RUNTIME_PATH}" "', 'exec "{RUNTIME_PATH}" --env-file /dev/null "');
// Windows with no Git Bash (setup.md:369, the cmd path per :375-377): the launcher below, through the absolute cmd.exe.
export const CMD = '{CMD_PATH} /d /s /c ""{RUNTIME_PATH}" "{WRAPPER_PATH}""';
export const SHAPES = { sortV: SORT_V, sortVRoot: SORT_V_ROOT, awkNode: AWK_NODE, awkBun: AWK_BUN, cmd: CMD };
/** The bash shapes whose cache glob ignores a moved plugins root: current only while nothing moves it. */
export const ROOT_BLIND: readonly string[] = [SORT_V, AWK_NODE, AWK_BUN];
// The lines claude-hud writes from 0.11 on, read as current, never written: POSIX quotes the runtime and the launcher in single
// quotes (a quote inside as '\''), Bun adding --env-file /dev/null; Git Bash runs the shim.
export const LAUNCHER_POSIX_RE = /^'((?:[^']|'\\'')+)'( --env-file \/dev\/null)? '((?:[^']|'\\'')+)'$/;
export const LAUNCHER_GITBASH = 'exec "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins/claude-hud/statusline.cmd"';

/** The holes of a shape, as `fill` and `shapeRe` read them. */
export const PLACEHOLDER = /\{(RUNTIME_PATH|SOURCE|CMD_PATH|WRAPPER_PATH)\}/g;
export const ESCAPED_PLACEHOLDER = /\\\{(RUNTIME_PATH|SOURCE|CMD_PATH|WRAPPER_PATH)\\\}/g;

/** setup.md:478-485, the label a line that is not claude-hud's is reported under; the first that matches is taken. */
export const SOURCE_LABELS: readonly (readonly [RegExp, string])[] = [
    [/claude-pace/, 'claude-pace'],
    [/cc-?statusline/, 'cc-statusline'],
    [/statusline\.(sh|js|py)/, 'statusline script'],
];
export const CUSTOM_LABEL = 'custom';

/** A version folder the launchers accept (setup.md:250). */
export const VERSION_DIR = /^\d+\.\d+\.\d+(?:[-+].*)?$/;
export const VERSION_PRINTED = /^v?(\d+\.\d+\.\d+)/;
/** The one form of an engines range this repo reads: a floor. */
export const FLOOR_RANGE = /^>=\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/;
export const VERSION_TIMEOUT_MS = 5000;

/**
 * claude-hud's own way to set its line up: one `hud` skill from this version on ('/hud replaces /claude-hud:setup and
 * /claude-hud:configure', CHANGELOG 0.15.0), named /claude-hud:hud as a plugin's skill is; its setup command before.
 */
export const HUD_SKILL_SINCE = [0, 15, 0];
export const ROUTE = { skill: '/claude-hud:hud', setup: '/claude-hud:setup' } as const;

export const WIN_ROOT = 'C:\\Windows';
export const CMD_EXE = 'cmd.exe';
export const GIT_BASH_FILES = ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe'];
export const BASH_NAME = /^(bash|sh)(\.exe)?$/i;
export const BASH_OSTYPE = /^(msys|cygwin)/;
/** The folders under which Claude Code takes a git below the launch folder for the project's own. */
export const PROJECT_TOOL_FOLDERS: readonly string[] = ['node_modules', '.venv', 'env'];

/**
 * Every LAUNCHER text this repo has shipped, by the sha256 of its bytes. A launcher on disk that matches one is ours and is
 * rewritten with the current text; any other is kept, since claude-hud's own install copies its launcher to the same path. A change
 * to LAUNCHER adds its sha here, and a test holds it.
 */
export const OWN_LAUNCHER_SHAS: ReadonlySet<string> = new Set([
    '60d6f88a5ea16e9111e25feadbc34f7d29ae21dfac7cf002c48998fb8ffc588e', // 1.0.0 - 3.6.0 (0b292803, 2026-09-25)
    '51ee0125f53fb40c7e28727918d80e4a13b7ccdaede6f153fe7fb0214117aaa9', // 3.7.0 on - a moved plugins root (1bfdc5a8, 2026-11-03)
]);
/** The Windows launcher at `<account>/plugins/claude-hud/statusline.mjs` (setup.md:237-293), reading a moved plugins root too. */
export const LAUNCHER = String.raw`import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const envColumns = Number.parseInt(process.env.COLUMNS ?? '', 10);
const width = Number.isFinite(envColumns) && envColumns > 0 ? envColumns : 120;
process.env.COLUMNS = String(Math.max(1, width - 4));

const claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
// CLAUDE_CODE_PLUGIN_CACHE_DIR moves the whole plugins root, the cache in its cache/ folder.
const pluginsDir = (process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR || '').trim() || path.join(claudeDir, 'plugins');
const cacheDir = path.join(pluginsDir, 'cache');

function versionParts(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(value);
  return match ? match.slice(1, 4).map(Number) : null;
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

const candidates = [];
try {
  for (const marketplace of fs.readdirSync(cacheDir, { withFileTypes: true })) {
    if (!marketplace.isDirectory()) continue;
    const pluginRoot = path.join(cacheDir, marketplace.name, 'claude-hud');
    let versions = [];
    try {
      versions = fs.readdirSync(pluginRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const version of versions) {
      if (!version.isDirectory()) continue;
      const parts = versionParts(version.name);
      if (!parts) continue;
      const dir = path.join(pluginRoot, version.name);
      if (fs.existsSync(path.join(dir, 'dist', 'index.js'))) {
        candidates.push({ dir, parts });
      }
    }
  }
} catch {
  process.exit(0);
}

candidates.sort((a, b) => compareVersions(a.parts, b.parts));
const latest = candidates.at(-1);
if (!latest) process.exit(0);

const hud = await import(pathToFileURL(path.join(latest.dir, 'dist', 'index.js')).href);
if (typeof hud.main === 'function') {
  await hud.main();
}`;
