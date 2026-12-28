// One derivation, from the command line to the exit code.
import path from 'node:path';
import { BRAND, stampFile } from '../install/brand.mts';
import { committedRoutesAt, ledgerEnvOf } from '../install/plugins-command.mts';
import type { PlanOut } from '../install/workspace.mts';
import { EXIT, USAGE } from './constants.mts';
import { delta, deltaLines, ignoresOf, inheritedSelection } from './delta.mts';
import { REPO, complain, deriveState, floor, readText, say } from './effects.mts';
import { writable } from './state.mts';
import type { DerivedRoutes } from './types.mts';

type ArgOf = (flag: string) => string | undefined;

// A file that is missing, unreadable or no JSON object holds none of the settings asked for.
function settingsIn(file: string): { deny: unknown[]; overrides: Record<string, unknown> }
{
    let stored: { permissions?: { deny?: unknown }; skillOverrides?: unknown } | null;
    try { stored = JSON.parse(readText(file)); } catch { stored = null; }
    const deny = stored?.permissions?.deny;
    const overrides = stored?.skillOverrides;
    return { deny: Array.isArray(deny) ? deny : [], overrides: overrides && typeof overrides === 'object' && !Array.isArray(overrides) ? { ...overrides } : {} };
}

function runFloor(argv: readonly string[], arg: ArgOf): number
{
    // Every --settings file counts: deny rules merge across the account, project and local
    // scopes, so a seat switched off in any of them is off. An unreadable file denies nothing.
    // `skillOverrides` the same way, a later file over an earlier one - pass them account, project,
    // local, the order Claude Code ranks them.
    const settings = argv.flatMap((flag, i) => (flag === '--settings' && argv[i + 1] ? [settingsIn(argv[i + 1] as string)] : []));
    const plugins = (arg('--plugins') || '').split(',').map((name) => name.trim()).filter(Boolean);
    const skills = arg('--skills-dir');
    const agents = arg('--agents-dir');
    const skillsDir = skills ? path.resolve(skills) : null;
    // The seat copies sit beside the skill copies unless `--agents-dir` says otherwise.
    const agentsDir = agents ? path.resolve(agents) : skillsDir && path.join(path.dirname(skillsDir), 'agents');
    const overrides = Object.assign({}, ...settings.map((found) => found.overrides));
    say(JSON.stringify(floor({ plugins, deny: settings.flatMap((found) => found.deny), skillsDir, agentsDir, overrides }), null, 2));
    return EXIT.clean;
}

function runDelta(selection: string, arg: ArgOf): number
{
    const installedFile = arg('--installed');
    if (!installedFile) { complain('derive-state: --delta needs --installed <inventory.json>'); return EXIT.failed; }
    const installed = JSON.parse(readText(installedFile));
    const pickedFile = arg('--picked');
    const changes = delta({ installed, selectionText: readText(selection), picked: pickedFile ? JSON.parse(readText(pickedFile)) : null });
    say(deltaLines(changes).join('\n'));
    return EXIT.clean;
}

// A joined child's selection with what its parent's plan hands down (F18). An unreadable plan is an error - a preview
// missing what the child inherits is the misreport this flag exists to stop.
function childSelection(selection: string, planFile: string, ignoresFile: string | undefined): { text: string } | { problem: string }
{
    let plan: PlanOut;
    try { plan = JSON.parse(readText(planFile)); }
    catch (err) { return { problem: `derive-state: --inherited ${planFile} - ${err instanceof Error && 'code' in err && err.code === 'ENOENT' ? 'not found' : 'does not parse'}` }; }
    let ignores = '';
    try { ignores = ignoresFile ? readText(ignoresFile) : ''; } catch { ignores = ''; }
    return { text: inheritedSelection(readText(selection), plan, ignoresOf(ignores)) };
}

// What THIS environment's routes write, by the installer's own rule - so a walk reporting the
// derivation before the install reports the copy routes as writing no off-state. N6: read the way the
// installer reads them (C5) - a switch only settings.local.json holds yields to settings.json at
// project and user scope - from the project `--root` names (the cwd by default) at `--scope`.
function routesAt(root: string, scope: string): DerivedRoutes
{
    const claudeDir = path.join(path.resolve(root), '.claude');
    const { hooks, skills } = committedRoutesAt({ env: process.env, claudeDir, scope, ledgerEnv: ledgerEnvOf(stampFile(claudeDir).read) });
    return { hooks, skills };
}

// `argv` is what follows the script's name; the answer is the exit code.
export function deriveCommand(argv: readonly string[]): number
{
    const arg: ArgOf = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
    if (argv.includes('--floor')) return runFloor(argv, arg);
    const selection = arg('--selection');
    if (!selection) { complain(USAGE); return EXIT.failed; }
    if (argv.includes('--delta')) return runDelta(selection, arg);
    const planFile = arg('--inherited');
    const child = planFile ? childSelection(selection, planFile, arg('--ignores')) : null;
    if (child && 'problem' in child) { complain(child.problem); return EXIT.failed; }
    const source = arg('--source');
    const state = deriveState({
        selection: path.resolve(selection),
        selectionText: child?.text,
        sourceDir: source ? path.resolve(source) : REPO,
        marketplace: arg('--marketplace') || BRAND.marketplace,
    });
    const routes = routesAt(arg('--root') || '.', arg('--scope') || 'project');
    say(JSON.stringify({ ...state, routes, written: writable(state, { routes }) }, null, 2));
    return EXIT.clean;
}
