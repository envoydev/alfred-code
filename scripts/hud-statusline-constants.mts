// The status line shapes claude-hud writes and the launcher text this repo ships.
import path from 'node:path';

export const HUD = 'claude-hud';
export const CATALOG = path.join(import.meta.dirname, '..', 'meta', 'plugin-settings.json');

// The Node shape for a bash-run status line (setup.md:199): the marketplace-aware cache glob, the
// newest version by `sort -V`, COLUMNS exported, `exec` with no second `bash -c` layer.
export const SORT_V = 'cols=${COLUMNS:-}; case "$cols" in ""|*[!0-9]*) cols=$(stty size 2>/dev/null </dev/tty | awk \'{print $2}\');; esac; case "$cols" in ""|*[!0-9]*) cols=120;; esac; export COLUMNS=$(( cols > 4 ? cols - 4 : 1 )); plugin_dir=$(ls -1d "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/*/claude-hud/*/ 2>/dev/null | sort -V | tail -1); exec "{RUNTIME_PATH}" "${plugin_dir}{SOURCE}"';
// The form this script WRITES: SORT_V with the plugins root resolved the way Claude Code resolves it, so the line still
// finds the cache when CLAUDE_CODE_PLUGIN_CACHE_DIR moves it (code.claude.com/docs/en/plugins/loading, 'Find plugins on
// disk'); claude-hud's own launcher reads the variable the same way since 0.14.2. SORT_V itself is read, never written.
export const SORT_V_ROOT = SORT_V.replace('"${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/', '"${CLAUDE_CODE_PLUGIN_CACHE_DIR:-${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins}"/cache/');
// What /claude-hud:setup itself writes on macOS / Linux (setup.md:185 node, :180 bun) - read as
// current there, never written here.
export const AWK_NODE = 'bash -c \'cols=${COLUMNS:-}; case "$cols" in ""|*[!0-9]*) cols=$(stty size 2>/dev/null </dev/tty | awk \'"\'"\'{print $2}\'"\'"\');; esac; case "$cols" in ""|*[!0-9]*) cols=120;; esac; export COLUMNS=$(( cols > 4 ? cols - 4 : 1 )); plugin_dir=$(ls -d "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/*/claude-hud/*/ 2>/dev/null | awk -F/ \'"\'"\'{ print $(NF-1) "\\t" $(0) }\'"\'"\' | grep -E \'"\'"\'^[0-9]+\\.[0-9]+\\.[0-9]+[[:space:]]\'"\'"\' | sort -t. -k1,1n -k2,2n -k3,3n -k4,4n | tail -1 | cut -f2-); exec "{RUNTIME_PATH}" "${plugin_dir}{SOURCE}"\'';
export const AWK_BUN = AWK_NODE.replace('exec "{RUNTIME_PATH}" "', 'exec "{RUNTIME_PATH}" --env-file /dev/null "');
// Windows (setup.md:369, the cmd path per :375-377): the launcher below, through the absolute cmd.exe.
export const CMD = '{CMD_PATH} /d /s /c ""{RUNTIME_PATH}" "{WRAPPER_PATH}""';
export const SHAPES = { sortV: SORT_V, sortVRoot: SORT_V_ROOT, awkNode: AWK_NODE, awkBun: AWK_BUN, cmd: CMD };
// The bash shapes whose cache glob ignores a moved plugins root: current only while nothing moves it.
export const ROOT_BLIND = [SORT_V, AWK_NODE, AWK_BUN];
// claude-hud 0.11's own lines (setup.mjs buildCommand), read as current, never written here: POSIX quotes the runtime and
// the launcher in single quotes (a quote inside as '\''), Bun adding --env-file /dev/null; Git Bash runs the shim.
export const LAUNCHER_POSIX_RE = /^'((?:[^']|'\\'')+)'( --env-file \/dev\/null)? '((?:[^']|'\\'')+)'$/;
export const LAUNCHER_GITBASH = 'exec "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins/claude-hud/statusline.cmd"';
export const unquote = (word: string): string => word.split("'\\''").join("'");

// Every LAUNCHER text this repo has shipped, by the sha256 of its bytes (E-batch m2): a launcher on disk that matches one
// is ours and is rewritten with the current text when the line is written; any other bytes - claude-hud's own install
// copies its statusline.mjs to the same path - are kept. A change to LAUNCHER adds its sha here (a test holds it).
export const OWN_LAUNCHER_SHAS = new Set<string>([
    '60d6f88a5ea16e9111e25feadbc34f7d29ae21dfac7cf002c48998fb8ffc588e', // 1.0.0 - 3.6.0 (0b292803, 2026-09-25)
    '51ee0125f53fb40c7e28727918d80e4a13b7ccdaede6f153fe7fb0214117aaa9', // 3.7.0 on - a moved plugins root (1bfdc5a8, 2026-11-03)
]);
// The Windows launcher, `<account>/plugins/claude-hud/statusline.mjs` (setup.md:237-293), reading a moved plugins root
// as claude-hud 0.14.2's own scripts/statusline.mjs does.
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
