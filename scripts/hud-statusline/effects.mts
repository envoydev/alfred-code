// What the status line's plan reads from the machine, and the writes its apply makes.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_NOT_SERVED } from '../../stack/hooks/layout.mts';
import { pluginsRoot } from '../../stack/skills/capture-preferences/scripts/plugins-root.mts';
import { agentsDataRoot, agentsNoteAt, claudeServedAt } from '../install/agents-read.mts';
import { formatOf, stringifyLike } from '../install/json-file.mts';
import { spawnCommand } from '../install/runtime.mts';
import { accountDir } from '../install/stamp-command.mts';
import { applyTargets, backupOnce, planFor, readDoc, readJson, report } from '../plugin-settings-command.mts';
import { classify, expected } from './classify.mts';
import { ACCOUNT_SETTINGS, EXIT, HUD, ITEM, LAUNCHER, LINE, OWN_LAUNCHER_SHAS, PROJECT_SETTINGS, SOURCE, VERSION_DIR, VERSION_PRINTED, VERSION_TIMEOUT_MS, WHERE } from './constants.mts';
import { changesOf, itemOf, lineAfter } from './item.mts';
import { catalogEntry, enabledIn, registeredIds, scopeOf } from './json.mts';
import { gitBash, nodeCandidates } from './shell.mts';
import { newestOf, runtimeMiss, setupRoute } from './versions.mts';
import type { Applied, BackupRun, CachedVersion, CatalogEntry, Env, Exists, HudInstall, HudPlan, JsonObject, Launcher, PlannedTarget, PlanOptions, Platform, RuntimeMiss } from './types.mts';
import { namesIn } from '../core/disk-reads.mts';

const CATALOG = path.join(import.meta.dirname, '..', '..', 'meta', 'plugin-settings.json');

const isRunnable = (platform: Platform) => (file: string): boolean =>
{
    try
    {
        if (!fs.statSync(file).isFile()) return false;
        if (platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
        return true;
    }
    catch { return false; }
};

/**
 * The node the line names: the first on PATH as found, as claude-hud's setup takes it (setup.md:126, :217). Never the resolved
 * process.execPath while PATH has one: a Homebrew Cellar path or a version manager's target is gone after the next upgrade.
 */
export function nodeOnPath(env: Env = process.env, platform: Platform = process.platform, runnable: Exists = isRunnable(platform)): string
{
    return nodeCandidates(env, platform).find(runnable) || process.execPath;
}

/** The version a runtime answers, null for none: this process's own as it stands, any other asked with `--version`. */
export function versionOf(runtime: string): string | null
{
    if (runtime === process.execPath) return process.versions.node;
    const answer = spawnCommand(runtime, ['--version'], { encoding: 'utf8', timeout: VERSION_TIMEOUT_MS, windowsHide: true });
    return VERSION_PRINTED.exec(String(answer?.stdout || '').trim())?.[1] ?? null;
}

/** The account folder a run writes into: the flag's, else the environment's as the installer reads it. */
export const resolveConfigDir = ({ flag, env = process.env }: { flag?: string | undefined; env?: Env }): string => (flag ? path.resolve(flag) : accountDir(env));

// A registry row names its project by path; Windows compares without case.
function isSamePath(a: string, b: string): boolean
{
    const norm = (p: string): string => path.resolve(p).replace(/[\\/]+$/, '');
    return process.platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
}

// The project's own settings, local over shared: where a project's claude-hud is switched off.
const isOffIn = (project: string, id: string): boolean => [PROJECT_SETTINGS, ACCOUNT_SETTINGS]
    .map((name) => enabledIn(readJson(path.join(project, '.claude', name)))[id])
    .find((value) => value !== undefined) === false;

const cachedVersions = (cache: string): CachedVersion[] => namesIn(cache).flatMap((market) =>
    namesIn(path.join(cache, market, HUD))
        .map((version) => ({ version, dir: path.join(cache, market, HUD, version) }))
        .filter(({ version, dir }) => VERSION_DIR.test(version) && fs.existsSync(path.join(dir, SOURCE.node))));

// Installed: registered in the account's installed_plugins.json, not switched off, and with a version in the cache to run.
function hudInstall(configDir: string, settings: JsonObject | null | undefined, project: string | undefined, env: Env): HudInstall
{
    const root = pluginsRoot(env, configDir);
    const ids = registeredIds(readJson(path.join(root, 'installed_plugins.json')), (at) => project !== undefined && isSamePath(at, project));
    const none = project ? `${HUD} is not installed for this project or this account` : `${HUD} is not installed in this account`;
    if (!ids.userIds.length && !ids.projectIds.length) return { ok: false, why: none };
    const scope = scopeOf(ids, enabledIn(settings), (id) => project !== undefined && isOffIn(project, id));
    if (!scope) return { ok: false, why: `${HUD} is switched off ${ids.projectIds.length ? 'for this project' : 'in this account'}` };
    const newest = newestOf(cachedVersions(path.join(root, 'cache')));
    return newest ? { ok: true, scope, newest } : { ok: false, why: `${none} (registered, but its plugin cache holds no version to run)` };
}

// Whether the launcher on disk is an older one of ours. claude-hud's own install copies its launcher to the same path, so any other
// text is somebody else's; a path that cannot be read is no launcher of ours.
function isOwnOldLauncher(file: string): boolean
{
    try
    {
        const bytes = fs.readFileSync(file);
        return OWN_LAUNCHER_SHAS.has(createHash('sha256').update(bytes).digest('hex')) && String(bytes) !== LAUNCHER;
    }
    catch { return false; }
}

// The catalog's row as plugin-settings plans it, its settings.json patch landing in the file the line is in. None on a line that
// is not claude-hud's: a refresh interval would run the user's own command on a timer.
function rowTargets(plan: Pick<HudPlan, 'account' | 'configDir' | 'entry' | 'platform' | 'settingsFile' | 'statusLine'>, overlay: Record<string, unknown> = {}): PlannedTarget[]
{
    const { entry, platform } = plan;
    const lineFile = path.basename(plan.settingsFile);
    const planned = (dir: string, targets: NonNullable<CatalogEntry['targets']>): PlannedTarget[] => planFor({ ...entry, targets }, dir, overlay, platform);
    const all = entry.targets ?? [];
    const targets = plan.account
        ? planned(plan.configDir, all)
        : [...planned(plan.configDir, all.filter((target) => target.file !== ACCOUNT_SETTINGS)),
            ...planned(path.dirname(plan.settingsFile), all.filter((target) => target.file === ACCOUNT_SETTINGS).map((target) => ({ ...target, file: lineFile })))];
    if (plan.statusLine.state !== LINE.foreign) return targets;
    return targets.map((target) => (target.file === lineFile
        ? { ...target, rows: [], skipped: 'the statusLine is not claude-hud\'s - no refresh interval is added to it' }
        : target));
}

// The runtime a run writes, checked against the newest cached version's own package.json.
const missOf = (runtime: string, newest: CachedVersion, askVersion: (runtime: string) => string | null): RuntimeMiss | null =>
    runtimeMiss({ runtime, newest, manifest: readJson(path.join(newest.dir, 'package.json')), askVersion });

function launcherWrites(launcher: Launcher | null, line: { writes: boolean; current: boolean }, exists: Exists): { refreshes: boolean; writes: boolean }
{
    if (!launcher) return { refreshes: false, writes: false };
    const isThere = exists(launcher.file);
    // An older launcher of ours is refreshed under a current line too: a cmd.exe line does not change with its launcher.
    const refreshes = (line.writes || line.current) && isThere && isOwnOldLauncher(launcher.file);
    return { refreshes, writes: refreshes || (line.writes && !isThere) };
}

/**
 * Everything a run would do, nothing written.
 * @param options - `runtime` is the node the line names, `exists` the disk check, `cwd` the folder Claude Code was launched from,
 *   `catalog` another plugin-settings catalog than the repo's own.
 */
export function planHud({ configDir, project, platform = process.platform, env = process.env, runtime = nodeOnPath(env, platform), exists = fs.existsSync, cwd = process.cwd(), catalog, runtimeVersion = versionOf }: PlanOptions): HudPlan
{
    const accountFile = path.join(configDir, ACCOUNT_SETTINGS);
    const account = readDoc(accountFile);
    // A plan that stops early holds an empty line and no writes: applyHud returns on `install` or `error` before it reads them.
    const nothing: Omit<HudPlan, 'install' | 'item'> = {
        configDir, platform, settingsFile: accountFile, settings: account, where: WHERE.account, account: true,
        statusLine: { state: LINE.absent, command: '', launcher: null }, entry: { targets: [] },
        writesLine: false, refreshesLauncher: false, writesLauncher: false, runtimeMiss: null, targets: [], changes: 0,
    };
    // Only the account folder comes from the env, never an exported ALFRED_CODE_AGENTS; the data folder is the one the stamp names.
    const agents = project === undefined ? undefined : { configDir: env.CLAUDE_CONFIG_DIR, dataRoot: agentsDataRoot(project) };
    if (project !== undefined && agents && !claudeServedAt(project, agents))
        return { ...nothing, install: { ok: false, why: CLAUDE_NOT_SERVED }, item: { state: ITEM.skip, detail: CLAUDE_NOT_SERVED } };

    const agentsNote = project !== undefined && agents ? agentsNoteAt(project, agents) : '';
    const install = hudInstall(configDir, account.doc, project, env);
    const ownFile = install.ok && install.scope === 'project' && project !== undefined ? path.join(project, '.claude', PROJECT_SETTINGS) : null;
    const settingsFile = ownFile ?? accountFile;
    const settings = ownFile ? readDoc(ownFile) : account;
    const base = { ...nothing, settingsFile, settings, where: ownFile ? WHERE.project : WHERE.account, account: !ownFile, ...(agentsNote ? { agentsNote } : {}) };
    if (!install.ok) return { ...base, install, item: { state: ITEM.skip, detail: install.why } };
    if (settings.bad)
    {
        const error = `${settingsFile} is not valid JSON`;
        return { ...base, install, error, item: { state: ITEM.blocked, detail: `${error} - fix it, then run /alfred-code:init again` } };
    }

    const want = expected({ platform, configDir, runtime, env, exists, bash: platform === 'win32' && gitBash(env, exists, cwd) });
    const statusLine = { ...classify(settings.doc?.statusLine, { platform, want, exists }), command: want.command, launcher: want.launcher };
    const writesLine = statusLine.state === LINE.absent || statusLine.state === LINE.stale;
    const launcher = launcherWrites(want.launcher, { writes: writesLine, current: statusLine.state === LINE.current }, exists);
    const lined = { ...base, install, statusLine, entry: catalogEntry(catalog || readJson(CATALOG)) || { targets: [] } };
    // The row as it lands after the line's write, which its refresh interval is gated on.
    const overlay = writesLine ? { [path.basename(settingsFile)]: { ...settings.doc, statusLine: lineAfter(settings.doc, want.command) } } : {};
    const plan: HudPlan = {
        ...lined, writesLine, refreshesLauncher: launcher.refreshes, writesLauncher: launcher.writes,
        // Only a runtime this run writes is checked; a line left as it is names its own.
        runtimeMiss: writesLine ? missOf(runtime, install.newest, runtimeVersion) : null,
        targets: rowTargets(lined, overlay), item: { state: ITEM.present, detail: '' },
    };
    const counted = { ...plan, changes: changesOf(plan) };
    return { ...counted, item: itemOf(counted, install.newest) };
}

// The account's settings file is copied before the first write to it (setup.md:487-505). A project's settings.local.json is not: a
// .bak there is a stray file in the project's tree.
const needsBackup = (plan: HudPlan): boolean => plan.account && (plan.writesLine
    || plan.targets.some((target) => target.file === path.basename(plan.settingsFile) && !target.skipped && target.rows.some((row) => row.status === 'missing')));

function writeLauncher(plan: HudPlan): string[]
{
    const launcher = plan.statusLine.launcher;
    if (!launcher) return [];
    if (!plan.writesLauncher) return plan.writesLine ? [`hud: launcher kept - ${launcher.file} is there already`] : [];
    fs.mkdirSync(path.dirname(launcher.file), { recursive: true });
    fs.writeFileSync(launcher.file, LAUNCHER);
    return [plan.refreshesLauncher ? `hud: launcher refreshed - ${launcher.file} held an older one this stack wrote` : `hud: launcher written - ${launcher.file}`];
}

function writeLine(plan: HudPlan, newest: CachedVersion): string[]
{
    const { state, label, command } = plan.statusLine;
    if (state === LINE.current) return ['hud: statusLine current - left as it is'];
    if (!plan.writesLine) return [`hud: statusLine kept - it is not claude-hud's (source: ${label}); ${setupRoute(newest)} replaces it, backing yours up first`];
    const doc = { ...plan.settings.doc, statusLine: lineAfter(plan.settings.doc, command) };
    fs.mkdirSync(path.dirname(plan.settingsFile), { recursive: true });
    fs.writeFileSync(plan.settingsFile, stringifyLike(doc, formatOf(plan.settings.text)));
    const at = plan.account ? '' : `, in the ${plan.where} - claude-hud is installed for this project`;
    const said = state === LINE.absent
        ? `hud: statusLine written - claude-hud's own shape for this platform${at}`
        : 'hud: statusLine refreshed - the claude-hud line had a stale shape; its other keys kept';
    return plan.runtimeMiss ? [said, plan.runtimeMiss.line] : [said];
}

function applyInstalled(plan: HudPlan, newest: CachedVersion, run: BackupRun): Applied
{
    let backup: string | null = null;
    try { if (needsBackup(plan)) backup = backupOnce(plan.settingsFile, run); }
    catch (error)
    {
        if (!(error instanceof Error) || !('backup' in error) || !error.backup) throw error;
        return { code: EXIT.blocked, lines: [`hud: blocked - ${error.message} - nothing written; fix it and run this again`] };
    }
    const written = [...writeLauncher(plan), ...writeLine(plan, newest)];
    // Planned again after the line's write: the row's refresh interval is gated on that block.
    const applied = applyTargets(rowTargets(plan), false, run);
    const changes = Number(plan.writesLauncher) + Number(plan.writesLine) + applied.changed;
    const rows = report([HUD], { [HUD]: rowTargets(plan) }, { applied }).text.split('\n').filter(Boolean);
    return { code: EXIT.ok, lines: [...(backup ? [`hud: backup - ${backup}`] : []), ...written, ...rows, `hud-statusline: ${changes} change(s)`] };
}

function applyPlanned(plan: HudPlan, run: BackupRun): Applied
{
    if (!plan.install.ok) return { code: EXIT.ok, lines: [`hud: skipped - ${plan.install.why}`] };
    if (plan.error) return { code: EXIT.blocked, lines: [`hud: blocked - ${plan.error} - nothing written; fix it and run this again`] };
    return applyInstalled(plan, plan.install.newest, run);
}

/**
 * Makes a plan's writes: the account's backup, the launcher, the line, then the catalog's row.
 * @param run - This run's backup state.
 * @returns The exit code and the lines to print.
 */
export function applyHud(plan: HudPlan, run: BackupRun = {}): Applied
{
    const done = applyPlanned(plan, run);
    return plan.agentsNote ? { ...done, lines: [plan.agentsNote, ...done.lines] } : done;
}
