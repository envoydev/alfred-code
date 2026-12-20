#!/usr/bin/env node
// hud-statusline.js - claude-hud arrives CONFIGURED: /alfred-code:init's claude-hud item, made
// deterministic instead of a model walk through claude-hud's own setup (/claude-hud:hud from 0.15.0,
// /claude-hud:setup before).
//
//   node scripts/hud-statusline.js [--config-dir <dir>] [--project <dir>] [--catalog <file>]
//
// Two writes, both add-only, into the ACCOUNT dir (CLAUDE_CONFIG_DIR, else ~/.claude -
// the installer's rule, stamp-command.mts accountDir) - or, for the status line, into the project when claude-hud is
// installed for that project alone (2.2.0: an optional item at the scope the user chose; a project- or
// local-scope row naming `--project`, and no user-scope row): `<project>/.claude/settings.local.json`, since the
// command names this machine's node. claude-hud's own config.json is account-wide either way.
//   1. the settings file's `statusLine` - the command claude-hud 0.8.0's setup writes for a Node runtime: the
//      first `node` on PATH as found (setup's `command -v node`), in the bash sort -V form, its cache glob under
//      the plugins root (CLAUDE_CODE_PLUGIN_CACHE_DIR, else <account>/plugins) - on Windows too when Git Bash is
//      there, else the cmd.exe line and its launcher.
//      No statusLine: written. claude-hud's own line in a current shape: left as it is. claude-hud's
//      line in a stale shape (a pinned version path, the old PowerShell wrapper, a runtime that is
//      gone): its command refreshed, every other key kept. A line that is NOT claude-hud's: kept and
//      reported with claude-hud's own setup route for the cached version, never replaced and never given a
//      refresh interval. The node written is checked against the newest cached version's engines.node; a miss is said.
//   2. the claude-hud row of meta/plugin-settings.json (the Compact layout among it), through
//      plugin-settings-command.mts - after the statusLine, because the row's refresh interval needs that block.
// claude-hud not installed, or switched off by the user: one skip line, nothing written. An account
// settings.json that is not a JSON object: one blocked line, nothing written, exit 1. Before its first
// write the account settings.json is copied to settings.json.bak.<YYYYMMDD-HHMMSS>; a copy that fails
// writes nothing, exit 1. An unknown argument or a flag with no value: exit 2, nothing written - never
// a fallback to the environment's account.
//
// The shapes below are claude-hud 0.8.0's (commands/setup.md; MIT, Copyright (c) 2026 Jarrod Watts),
// kept byte for byte so a line /claude-hud:setup wrote reads as current here; the line written differs from 0.8.0's
// sort -V form only in its plugins root (SORT_V_ROOT), and claude-hud's own install takes any line naming it as its own.
// claude-hud 0.11 (0.11.2's scripts/setup.mjs `buildCommand`) writes a launcher line instead - the runtime and a copy of its
// statusline.mjs at <account>/plugins/claude-hud/ (POSIX), a statusline.cmd shim there (Git Bash), or the same cmd.exe
// line as 0.8.0 (PowerShell) - and those read as current too, so /alfred-code:init never rewrites a line claude-hud's
// own setup just wrote (audit 2026-10-14, PL7: two writers of one key, each undoing the other). Re-read on 0.12.0 (audit
// 2026-10-20b): scripts/setup.mjs and scripts/statusline.mjs are unchanged since 0.11.2, and dist/index.js still exports
// the `main` the launcher below calls; 0.12.1 leaves both scripts byte for byte. Re-read on 0.15.0 (audit 2026-11-03):
// setup.mjs and commands/ are gone - its `hud` skill runs install.mjs, whose three lines (POSIX launcher, Git Bash shim,
// PowerShell cmd.exe) are the 0.11 ones above; dist/index.js is a stub re-exporting hud.mjs's `main`, which runs itself
// when dist/index.js is the entry, so the sort -V line still renders; its launcher reads a moved plugins root (0.14.2).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { formatOf, stringifyLike } from './install/json-file.mts';
import { applyTargets, backupOnce, report } from './plugin-settings-command.mts';
import type { HudPlan, BackupRun, Env, JsonObject } from './hud-statusline-types.mts';
import { LAUNCHER, HUD } from './hud-statusline-constants.mts';
import { lineAfter, setupRoute, rowTargets, resolveConfigDir, planHud } from './hud-statusline-plan.mts';
import { readJsonFile, catalogEntry } from './hud-statusline-classify.mts';
export { SHAPES, OWN_LAUNCHER_SHAS, LAUNCHER } from './hud-statusline-constants.mts';
export { fill, nodeOnPath } from './hud-statusline-platform.mts';
export { expected, classify } from './hud-statusline-classify.mts';
export { versionOf, resolveConfigDir, planHud } from './hud-statusline-plan.mts';
export type { PlanOptions } from './hud-statusline-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./hud-statusline.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

const require = createRequire(import.meta.url);

// `run` is this run's backup state (plugin-settings-command.mts backupOnce): `now` and `copy` for tests.
export function applyHud(plan: HudPlan, run: BackupRun = {}): { code: number; lines: string[] }
{
    const done = applyPlanned(plan, run);
    return plan.agentsNote ? { ...done, lines: [plan.agentsNote, ...done.lines] } : done;
}

function applyPlanned(plan: HudPlan, run: BackupRun): { code: number; lines: string[] }
{
    if (!plan.install.ok) return { code: 0, lines: [`hud: skipped - ${plan.install.why}`] };
    if (plan.error) return { code: 1, lines: [`hud: blocked - ${plan.error} - nothing written; fix it and run this again`] };
    const lines = [];
    let changes = 0;
    const statusLine = plan.statusLine;
    // The account settings file is copied before the run's first write to it (setup.md:487-505); a project's own
    // settings.local.json is not (F13) - a .bak there is a stray file in the project's tree.
    if (plan.account && (plan.writesLine || plan.targets.some((t) => t.file === path.basename(plan.settingsFile) && !t.skipped && t.rows.some((r) => r.status === 'missing'))))
    {
        try
        {
            const bak = backupOnce(plan.settingsFile, run);
            if (bak) lines.push(`hud: backup - ${bak}`);
        }
        catch (e)
        {
            if (!(e instanceof Error) || !('backup' in e) || !e.backup) throw e;
            return { code: 1, lines: [`hud: blocked - ${e.message} - nothing written; fix it and run this again`] };
        }
    }
    if (plan.writesLauncher && statusLine.launcher)
    {
        fs.mkdirSync(path.dirname(statusLine.launcher.file), { recursive: true });
        fs.writeFileSync(statusLine.launcher.file, LAUNCHER);
        lines.push(plan.refreshesLauncher ? `hud: launcher refreshed - ${statusLine.launcher.file} held an older one this stack wrote` : `hud: launcher written - ${statusLine.launcher.file}`);
        changes += 1;
    }
    else if (plan.writesLine && statusLine.launcher) lines.push(`hud: launcher kept - ${statusLine.launcher.file} is there already`);
    if (plan.writesLine)
    {
        const doc = plan.settings.doc || {};
        doc.statusLine = lineAfter(doc, statusLine.command);
        fs.mkdirSync(path.dirname(plan.settingsFile), { recursive: true });
        fs.writeFileSync(plan.settingsFile, stringifyLike(doc, formatOf(plan.settings.text)));
        lines.push(statusLine.state === 'absent'
            ? `hud: statusLine written - claude-hud's own shape for this platform${plan.where === 'account' ? '' : `, in the ${plan.where} - claude-hud is installed for this project`}`
            : 'hud: statusLine refreshed - the claude-hud line had a stale shape; its other keys kept');
        changes += 1;
        if (plan.runtimeMiss) lines.push(plan.runtimeMiss.line);
    }
    else if (statusLine.state === 'current') lines.push('hud: statusLine current - left as it is');
    else lines.push(`hud: statusLine kept - it is not claude-hud's (source: ${statusLine.label}); ${setupRoute(plan.install.newest)} replaces it, backing yours up first`);

    // Re-planned after the statusLine write: the row's refresh interval is gated on that block.
    const targets = rowTargets(plan);
    const applied = applyTargets(targets, false, run);
    changes += applied.changed;
    lines.push(...report([HUD], { [HUD]: rowTargets(plan) }, { applied }).text.split('\n').filter(Boolean));
    lines.push(`hud-statusline: ${changes} change(s)`);
    return { code: 0, lines };
}

const USAGE = 'usage: node scripts/hud-statusline.js [--config-dir <dir>] [--project <dir>] [--catalog <file>]';

// Strict: a flag this script does not know, one without a value, the `--flag=value` form or a flag
// given twice throws - never read as absent, which would fall back to the environment's account.
function parseArgs(argv: string[]): Record<string, string>
{
    const known = ['--config-dir', '--project', '--catalog'];
    const args: Record<string, string> = {};
    for (let i = 0; i < argv.length; i += 1)
    {
        const flag = argv[i] as string;
        if (!known.includes(flag)) throw new Error(`unknown argument '${flag}'`);
        if (Object.hasOwn(args, flag)) throw new Error(`${flag} is given twice`);
        const value = argv[i + 1];
        if (value === undefined || value === '' || value.startsWith('--')) throw new Error(`${flag} needs a value`);
        args[flag] = value;
        i += 1;
    }
    return args;
}

function main(argv: string[], { env = process.env, out = (s: string) => process.stdout.write(s) }: { env?: Env; out?: (text: string) => unknown } = {}): number
{
    let configDir: string;
    let project: string | undefined;
    let catalog: JsonObject | null = null;
    try
    {
        const args = parseArgs(argv);
        configDir = resolveConfigDir({ flag: args['--config-dir'], env });
        project = args['--project'] ? path.resolve(args['--project']) : undefined;
        if (args['--catalog'] && !(catalog = readJsonFile(args['--catalog']))) throw new Error(`--catalog ${args['--catalog']} is not readable JSON`);
        if (catalog && catalogEntry(catalog) === null) throw new Error(`--catalog ${args['--catalog']} is not a plugin-settings catalog`);
    }
    catch (e) { out(`hud: ${e instanceof Error ? e.message : String(e)} - nothing written; ${USAGE}\n`); return 2; }
    const res = applyHud(planHud({ configDir, project, env, catalog }));
    for (const line of res.lines) out(`${line}\n`);
    return res.code;
}

if (IS_MAIN)
{
    // Required here, not imported: the prelude applies the project's variables and blocks stdio as it loads, which only the CLI wants.
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exit(main(process.argv.slice(2)));
}
