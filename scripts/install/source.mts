// THE SOURCE SNAPSHOT - one per run, so an install is a single revision.
//
// Four routes, in this order, and the order is the whole design:
//
//   1. a handed `--source`  - a local checkout, the route every plugin command and the temp-project
//      matrix take, because the command has already resolved the snapshot and passes it down;
//   2. the PLUGIN CACHE     - `<config>/plugins/cache/<marketplace>/alfred-code/<version>/`, which
//      is the whole repo, because every marketplace entry is sourced from the repo root. This is
//      the common run and it downloads NOTHING. It is also, by construction, the revision the
//      enabled plugins are running from, so the seed and the plugins can never be two releases;
//   3. the release archive  - one asset is one revision, and it needs no git;
//   4. a shallow clone of `main` - a fork with no releases, a blocked CDN, a local test path.
//
// Pinned to `main` on the clone: the release branch is what installs deliver. Development lands on
// `develop`, and a clone of the default branch would ship unreleased work to a user who asked for
// the stack.
//
// Both OUTCOMES are memoised. Five layers call this, and without the failure latch an offline run
// would pay five download timeouts and report five failures for one root cause.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { BRAND } from './brand.mts';

type PluginsRootReader = typeof import('../../stack/skills/capture-preferences/scripts/plugins-root.mts');
type Env = NodeJS.ProcessEnv;
interface Revision { sha: string; ref: string }
export interface Snapshot
{
    dir: string; owned: boolean; route: 'provided' | 'plugin-cache' | 'release-archive' | 'clone'; sha: string; ref: string; repoUrl: string | undefined;
}
export interface SourceOptions
{
    configDir: string; sourceDir?: string | undefined; repoUrl: string; env?: Env | undefined;
    log?: ((line: string) => void) | undefined; note?: ((line: string) => void) | undefined;
    fetchArchive?: (() => string | null) | undefined;
    clone?: (() => { dir: string; sha?: string; ref?: string } | null) | undefined;
    gitRevision?: ((dir: string) => { sha: string; ref: string; remote: string } | null) | undefined;
}

const require = createRequire(import.meta.url);

// The one validity test every route shares: a directory counts as the stack only when it carries
// BOTH trees, so an interrupted cache write is passed over rather than half-installed.
export function isValidSource(dir: string | null | undefined): boolean
{
    if (!dir) return false;
    try
    {
        return fs.statSync(path.join(dir, 'stack', 'skills')).isDirectory()
            && fs.statSync(path.join(dir, 'stack', 'agents')).isDirectory();
    }
    catch { return false; }
}

// Release versions, so `0.10.0` is NEWER than `0.9.0`. A lexical sort gets that backwards and would
// pin every machine to its oldest cached entry the day a minor number reaches double digits.
export function compareVersions(a: unknown, b: unknown): number
{
    const pa = String(a).split(/[.-]/);
    const pb = String(b).split(/[.-]/);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++)
    {
        const na = Number(pa[i]);
        const nb = Number(pb[i]);
        if (Number.isNaN(na) || Number.isNaN(nb))
        {
            const sa = pa[i] ?? '';
            const sb = pb[i] ?? '';
            if (sa !== sb) return sa < sb ? -1 : 1;
            continue;
        }
        if (na !== nb) return na < nb ? -1 : 1;
    }
    return 0;
}

// `sha:` / `ref:` out of the RELEASE-SOURCE file an extracted release archive carries.
// A missing or unreadable file is not an error: readRevision falls back to the version tag.
export function readReleaseSource(dir: string): Revision
{
    try
    {
        const text = fs.readFileSync(path.join(dir, 'RELEASE-SOURCE'), 'utf8');
        const field = (k: string) => (text.match(new RegExp(`^${k}:\\s*(.+)$`, 'm')) || [])[1]?.trim() || '';
        return { sha: field('sha'), ref: field('ref') };
    }
    catch { return { sha: '', ref: '' }; }
}

// The release a snapshot IS, as the tag the release workflow cuts for it: `v<version>` from its own
// plugin.json. A GitHub marketplace writes its cache entry from the repo tree, which carries no
// RELEASE-SOURCE and no .git (measured on real installs), so this is the one revision such an entry
// can name - without it the run writes no stamp. '' when the snapshot names no version.
export function versionTag(dir: string): string
{
    try
    {
        const version = (JSON.parse(fs.readFileSync(path.join(dir, 'setup-plugin', '.claude-plugin', 'plugin.json'), 'utf8')) as { version?: string }).version;
        return version ? `v${version}` : '';
    }
    catch { return ''; }
}

// RELEASE-SOURCE's exact commit when the snapshot carries one, else its version tag.
export function readRevision(dir: string): Revision
{
    const release = readReleaseSource(dir);
    if (release.sha) return release;
    const tag = versionTag(dir);
    return { sha: tag, ref: tag };
}

// The newest valid entry across EVERY marketplace. A machine can have the stack cached under more
// than one marketplace name, and the newest of them is the one the enabled plugins run from.
//
// An orphaned dir (the CLI marks one `.orphaned_at` but keeps its files) is never the snapshot - a
// stale copy would install the release this run is replacing.
// The plugins root Claude Code keeps the cache, known_marketplaces.json and installed_plugins.json under: <config>/plugins
// unless CLAUDE_CODE_PLUGIN_CACHE_DIR moves it (E-batch READER-1 / READER-3). The one reader is plugins-root.mts, which sits
// in every snapshot the installer runs from (the plugin cache, the release archive and a clean export are the whole repo);
// a snapshot without it reads <config>/plugins, the reading before.
const PLUGINS_ROOT_JS = path.join(import.meta.dirname, '..', '..', 'stack', 'skills', 'capture-preferences', 'scripts', 'plugins-root.mts');
export function pluginsBase(configDir: string, env: Env = process.env): string
{
    let reader: PluginsRootReader | null = null;
    try { reader = require(PLUGINS_ROOT_JS) as PluginsRootReader; }
    catch { /* an older or partial snapshot */ }
    return reader && typeof reader.pluginsRoot === 'function' ? reader.pluginsRoot(env, configDir) : path.join(configDir, 'plugins');
}

export function pluginCache(configDir: string, env: Env = process.env): string | null
{
    const base = path.join(pluginsBase(configDir, env), 'cache');
    let best: string | null = null;
    let bestVersion: string | null = null;
    let marketplaces: fs.Dirent[];
    try { marketplaces = fs.readdirSync(base, { withFileTypes: true }); }
    catch { return null; }
    for (const mkt of marketplaces)
    {
        if (!mkt.isDirectory()) continue;
        const entryDir = path.join(base, mkt.name, BRAND.core);
        let versions: fs.Dirent[];
        try { versions = fs.readdirSync(entryDir, { withFileTypes: true }); }
        catch { continue; }
        for (const v of versions)
        {
            if (!v.isDirectory()) continue;
            const dir = path.join(entryDir, v.name);
            if (!isValidSource(dir) || fs.existsSync(path.join(dir, '.orphaned_at'))) continue;
            if (!best || compareVersions(v.name, bestVersion) > 0) { best = dir; bestVersion = v.name; }
        }
    }
    return best;
}

// An SSH remote is no browsable URL for the stamp's compare line - spell it as https.
export function httpsRemote(url: unknown): string
{
    return String(url || '')
        .replace(/^(?:ssh:\/\/)?git@([^:/]+)[:/](.+)$/, 'https://$1/$2')
        .replace(/\.git$/, '');
}

export function createSource(opts: SourceOptions)
{
    const {
        configDir, sourceDir, repoUrl, env = process.env,
        log = () => {}, note = () => {},
        // The two outward routes are injected so a test can prove 'nothing was downloaded' by a
        // counter rather than by being fast, and so the resolution ORDER is testable offline.
        fetchArchive, clone, gitRevision,
    } = opts;

    let resolved: Snapshot | null = null;
    let tried = false;

    function fromProvided(): Snapshot | null
    {
        if (!sourceDir || !isValidSource(sourceDir))
        {
            // A wrong --source would otherwise 'install' nothing and report one failure per file,
            // which reads as 117 problems instead of the one that is actually there.
            note(`--source '${sourceDir}' is not an alfred-code checkout (no stack/skills + stack/agents) - stack source unavailable`);
            return null;
        }
        const git = gitRevision ? gitRevision(sourceDir) : null;
        const release = readRevision(sourceDir);
        const sha = git?.sha || release.sha;
        const ref = git?.ref || release.ref;
        if (!sha) log(`source: ${sourceDir} (provided; no git checkout, RELEASE-SOURCE or plugin version - no revision, so no stamp)`);
        else log(`source: ${sourceDir} (provided) @ ${ref || '?'} ${sha.slice(0, 12)}`);
        // Stamp the URL the caller actually cloned from, not our default - they may have used a fork.
        return { dir: sourceDir, owned: false, route: 'provided', sha, ref, repoUrl: httpsRemote(git?.remote || repoUrl) };
    }

    function fromCache(): Snapshot | null
    {
        const dir = pluginCache(configDir, env);
        if (!dir) return null;
        const { sha, ref } = readRevision(dir);
        log(`source: plugin cache ${dir} @ ${ref || '?'} ${(sha || 'unknown').slice(0, 12)} (no download)`);
        // The cache is the CLI's own plugin install, not a copy of it - never ours to delete.
        return { dir, owned: false, route: 'plugin-cache', sha, ref, repoUrl };
    }

    function fromArchive(): Snapshot | null
    {
        const dir = fetchArchive ? fetchArchive() : null;
        if (!dir || !isValidSource(dir)) return null;
        const { sha, ref } = readRevision(dir);
        log(`source: ${repoUrl}/releases/latest/download @ ${ref || '?'} ${(sha || 'unknown').slice(0, 12)}`);
        return { dir, owned: true, route: 'release-archive', sha, ref, repoUrl };
    }

    function fromClone(): Snapshot | null
    {
        const got = clone ? clone() : null;
        if (!got || !isValidSource(got.dir)) return null;
        log(`source: ${repoUrl} (clone fallback) @ ${got.ref || '?'} ${(got.sha || 'unknown').slice(0, 12)}`);
        return { dir: got.dir, owned: true, route: 'clone', sha: got.sha || '', ref: got.ref || '', repoUrl };
    }

    function resolve(): Snapshot | null
    {
        if (resolved) return resolved;
        if (tried) return null;
        tried = true;

        if (sourceDir) { resolved = fromProvided(); return resolved; }

        resolved = fromCache() || fromArchive() || fromClone();
        if (!resolved)
        {
            // Name the CACHE: it is the only offline route, and the one an ordinary machine has.
            note(`release archive and clone of ${repoUrl} both failed, and no plugin cache is present - stack source unavailable (nothing refreshed; existing copies kept)`);
        }
        return resolved;
    }

    function cleanup()
    {
        if (resolved && resolved.owned) fs.rmSync(resolved.dir, { recursive: true, force: true });
    }

    return { resolve, cleanup, get current() { return resolved; } };
}
