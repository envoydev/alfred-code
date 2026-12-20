// The plan: the runtime check, the config dir and the targets of each row.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
// R105 / M6: an external command starts through runtime.mts, the one Windows-safe spawn (a node.cmd shim resolves there).
import { spawnCommand } from './install/runtime.mts';
import { accountDir } from './install/stamp-command.mts';
import { planFor, readDoc } from './plugin-settings-command.mts';
import type { CachedVersion, RuntimeMiss, Env, JsonObject, PlannedTarget, PlanOptions, HudPlan, HudPlanBase } from './hud-statusline-types.mts';
import { below, parts, readJsonFile, isRecord, hudInstall, expected, classify, catalogEntry } from './hud-statusline-classify.mts';
import { nodeOnPath, gitBash } from './hud-statusline-platform.mts';
import { CATALOG, OWN_LAUNCHER_SHAS, LAUNCHER } from './hud-statusline-constants.mts';
import { CLAUDE_NOT_SERVED } from '../stack/hooks/layout.mts';
import { agentsDataRoot, agentsNoteAt, claudeServedAt } from './install/agents-read.mts';

// claude-hud's own setup route for the newest cached version: from 0.15.0 its one `hud` skill ('/hud replaces
// /claude-hud:setup and /claude-hud:configure', CHANGELOG 0.15.0), which as a plugin skill answers to /claude-hud:hud
// (code.claude.com/docs/en/skills); /claude-hud:setup before.
export const setupRoute = (newest: CachedVersion | undefined): string => (newest && !below(parts(newest.version), [0, 15, 0]) ? '/claude-hud:hud' : '/claude-hud:setup');

// The version a runtime answers: this process's own in-process, any other asked with `--version`.
export function versionOf(runtime: string): string | null
{
    if (runtime === process.execPath) return process.versions.node;
    const answer = spawnCommand(runtime, ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    const found = /^v?(\d+\.\d+\.\d+)/.exec(String((answer && answer.stdout) || '').trim());
    return found?.[1] ?? null;
}

// The node the run writes against the floor the newest cached claude-hud states - package.json `engines.node`, '>=22.18.0'
// since 0.15.0, whose status line prints an upgrade line on an older node. null when it holds or no floor is stated; a
// miss, or a floor this script cannot read, as the line applyHud prints and the note init's plan carries.
function runtimeCheck({ runtime, newest, runtimeVersion }: { runtime: string; newest: CachedVersion | undefined; runtimeVersion: (runtime: string) => string | null }): RuntimeMiss | null
{
    const pkg = newest && readJsonFile(path.join(newest.dir, 'package.json'));
    const engines = pkg ? pkg.engines : undefined;
    const range = isRecord(engines) && typeof engines.node === 'string' ? engines.node.trim() : '';
    if (!range || !newest) return null;
    const who = `claude-hud ${newest.version}`;
    const floor = /^>=\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(range);
    if (!floor) return { line: `hud: runtime not checked - ${who} asks for node '${range}', a range this script does not read`, note: `${who}'s node range '${range}' not checked` };
    const version = runtimeVersion(runtime);
    if (!version) return { line: `hud: runtime not checked - ${runtime} --version printed no version; ${who} needs node ${range}`, note: `node version unknown; ${who} needs ${range}` };
    if (!below(parts(version), floor.slice(1, 4).map((n) => Number(n || 0)))) return null;
    return {
        // 0.15.0's skill points the line at a newer node it finds; setup before it writes the node it runs on.
        line: `hud: runtime too old - ${runtime} is node ${version}; ${who} needs node ${range} (its package.json engines), so its status line prints an upgrade line instead of the HUD - put a newer node first on PATH and run this again${setupRoute(newest) === '/claude-hud:hud' ? ', or let /claude-hud:hud point the line at one' : ''}`,
        note: `node ${version} is under ${who}'s ${range}`,
    };
}

// The choice as the installer reads it: only the account folder comes from the env, never an exported ALFRED_CODE_AGENTS; the data folder is the one the stamp names.
const claudeServed = (project: string, env: Env): boolean => claudeServedAt(project, { configDir: env.CLAUDE_CONFIG_DIR, dataRoot: agentsDataRoot(project) });

export function resolveConfigDir({ flag, env = process.env }: { flag?: string | undefined; env?: Env }): string
{
    return flag ? path.resolve(flag) : accountDir(env);
}

// The statusLine block as the run writes it: the command set, every other key the user had kept.
export function lineAfter(doc: JsonObject | null | undefined, command: string): JsonObject
{
    const prior = doc && doc.statusLine && typeof doc.statusLine === 'object' && !Array.isArray(doc.statusLine) ? doc.statusLine : {};
    return { ...prior, type: 'command', command };
}

// What the row adds, for the plan line: 'adds 13 claude-hud keys: lineLayout, display (8), ...'.
function addsNote(targets: PlannedTarget[]): string
{
    const groups = new Map<string, string[]>();
    for (const target of targets)
        for (const row of target.skipped ? [] : target.rows.filter((planned) => planned.status === 'missing'))
        {
            const [head = '', ...rest] = row.key.split('.');
            const keys = groups.get(head) ?? [];
            keys.push(rest.length ? row.key : head);
            groups.set(head, keys);
        }
    const count = [...groups.values()].reduce((sum, keys) => sum + keys.length, 0);
    if (!count) return '';
    const names = [...groups.entries()].map(([head, keys]) => (keys.length > 1 ? `${head} (${keys.length})` : keys[0]));
    return `adds ${count} claude-hud key${count === 1 ? '' : 's'}: ${names.join(', ')}`;
}

// Everything the run would do, nothing written. `item` is init-plan's machine line state: skip,
// blocked, missing, refresh (a claude-hud line of a stale shape will be replaced) or present.
export function planHud({ configDir, project, platform = process.platform, env = process.env, runtime = nodeOnPath(env, platform), exists = fs.existsSync, cwd = process.cwd(), catalog, runtimeVersion = versionOf, read = (p: string) => fs.readFileSync(p) }: PlanOptions): HudPlan
{
    const accountFile = path.join(configDir, 'settings.json');
    const account = readDoc(accountFile);
    // A project that leaves Claude Code out gets no status line (the agent-targets gate); a read that throws serves it, as today.
    // The skipped plan reads as a claude-hud that is not installed, so applyHud prints its one skip line and writes nothing.
    const said = project === undefined ? '' : agentsNoteAt(project, { configDir: env.CLAUDE_CONFIG_DIR, dataRoot: agentsDataRoot(project) });
    const agentsNote = said ? { agentsNote: said } : {};
    if (project !== undefined && !claudeServed(project, env))
    {
        const skipped: HudPlanBase = { configDir, platform, settingsFile: accountFile, settings: account, where: 'account', account: true, changes: 0, install: { ok: false, why: CLAUDE_NOT_SERVED } };
        // The fields past the base are read only after `install.ok`, which a skipped plan fails: applyHud returns its one skip line first.
        return { ...skipped, item: { state: 'skip', detail: CLAUDE_NOT_SERVED } } as HudPlan;
    }
    const install = hudInstall(configDir, account.doc, project, env);
    const own = install.ok && install.scope === 'project' && project !== undefined;
    const settingsFile = own ? path.join(project, '.claude', 'settings.local.json') : accountFile;
    const settings = own ? readDoc(settingsFile) : account;
    // The fields after `install` are set as the checks below pass: a skipped or blocked plan returns before them.
    const base: HudPlanBase = { configDir, platform, settingsFile, settings, where: own ? 'project (.claude/settings.local.json)' : 'account', account: !own, changes: 0, install, ...agentsNote };
    const plan = base as HudPlan;
    if (!install.ok) return { ...plan, item: { state: 'skip', detail: install.why } };
    if (settings.bad)
    {
        plan.error = `${settingsFile} is not valid JSON`;
        return { ...plan, item: { state: 'blocked', detail: `${plan.error} - fix it, then run /alfred-code:init again` } };
    }
    const bash = platform === 'win32' && gitBash(env, exists, cwd);
    const want = expected({ platform, configDir, runtime, env, exists, bash });
    const statusLine = settings.doc ? settings.doc.statusLine : undefined;
    plan.statusLine = { ...classify(statusLine, { platform, want, exists }), command: want.command, launcher: want.launcher };
    plan.entry = catalogEntry(catalog || readJsonFile(CATALOG)) || { targets: [] };
    plan.writesLine = ['absent', 'stale'].includes(plan.statusLine.state);
    // One writer per file (audit 2026-11-03 PL-10): claude-hud's own `hud install` (0.15.0 install.mjs) copies its
    // scripts/statusline.mjs to this same path, and its hud.mjs reads no launcher's text - so a launcher someone else
    // wrote is left as it is. A missing one is written, and an older one of ours (OWN_LAUNCHER_SHAS) is refreshed
    // (E-batch m2); an unreadable path is no launcher of ours.
    const ownOld = (): boolean => { try { if (!want.launcher) return false; const text = read(want.launcher.file); return OWN_LAUNCHER_SHAS.has(createHash('sha256').update(text).digest('hex')) && String(text) !== LAUNCHER; } catch { return false; } };
    // The refresh does not wait for the line (final review M4): a pre-3.7.0 Windows install without Git Bash holds a current
    // CMD line - unchanged since - beside the root-blind 1.0.0 launcher.
    plan.refreshesLauncher = (plan.writesLine || plan.statusLine.state === 'current') && want.launcher !== null && exists(want.launcher.file) && ownOld();
    plan.writesLauncher = (plan.writesLine && want.launcher !== null && !exists(want.launcher.file)) || plan.refreshesLauncher;
    // Only a runtime this run writes is checked; a line left as it is names its own.
    plan.runtimeMiss = plan.writesLine ? runtimeCheck({ runtime, newest: install.newest, runtimeVersion }) : null;
    // The row as it lands AFTER the statusLine write, which its refresh interval is gated on.
    plan.targets = rowTargets(plan, plan.writesLine ? { [path.basename(settingsFile)]: { ...(settings.doc || {}), statusLine: lineAfter(settings.doc, want.command) } } : {});
    plan.changes = (plan.writesLine ? 1 : 0) + (plan.writesLauncher ? 1 : 0)
        + plan.targets.reduce((n, t) => n + (t.skipped ? 0 : t.rows.filter((r) => r.status === 'missing').length), 0);
    const note = [addsNote(plan.targets), plan.runtimeMiss && plan.runtimeMiss.note].filter(Boolean).join('; ');
    if (plan.changes) plan.item = { state: plan.statusLine.state === 'stale' || (plan.refreshesLauncher && !plan.writesLine) ? 'refresh' : 'missing', detail: null, note };
    else if (plan.statusLine.state === 'foreign')
        plan.item = { state: 'skip', detail: `the ${plan.where} statusLine is not claude-hud's (source: ${plan.statusLine.label}) - kept; ${setupRoute(install.newest)} replaces it` };
    else plan.item = { state: 'present', detail: '' };
    return plan;
}

// The claude-hud row as plugin-settings plans it - its settings.json patch landing in the file the status line
// is in (the project's settings.local.json for a project-scope claude-hud), and none on a line that is not
// claude-hud's: a refresh interval would re-run the user's own command on a timer.
export function rowTargets(plan: HudPlan, overlay: Record<string, unknown> = {}): PlannedTarget[]
{
    const lineFile = path.basename(plan.settingsFile);
    const own = plan.settingsFile !== path.join(plan.configDir, 'settings.json');
    const pick = (keep: boolean) => ({ ...plan.entry, targets: (plan.entry.targets || []).filter((t) => (t.file === 'settings.json') === keep) });
    // The plan's platform picks each target's `on_platform` row (PL-06: claude-hud's refresh interval on Windows).
    const targets = own
        ? [...planFor(pick(false), plan.configDir, overlay, plan.platform),
            ...planFor({ ...pick(true), targets: pick(true).targets.map((t) => ({ ...t, file: lineFile })) }, path.dirname(plan.settingsFile), overlay, plan.platform)]
        : planFor(plan.entry, plan.configDir, overlay, plan.platform);
    return targets.map((t) => (plan.statusLine.state === 'foreign' && t.file === lineFile
        ? { ...t, rows: [], skipped: 'the statusLine is not claude-hud\'s - no refresh interval is added to it' }
        : t));
}
