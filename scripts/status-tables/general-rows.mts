// The general-info table of `/alfred-code:status` step 2: one function turns the values read into the eight rows and the
// lines pasted under them. Pure - the reads are in general.mts.
import { CHILD_ROLE, DATA_LEFTOVER, DATE_PREFIX, DOCS_LEFTOVER, DOCS_ROOT, FLAT_LINE, FULL_COMMIT, LIST_NOTE, NOT_LISTED, NO_CLI, NO_ENGINE, NO_PLAN, NO_STAMP, PASTED_WORKSPACE, PENDING, SHORT_SHA } from './constants.mts';
import type { GeneralInput, PlansRead, PluginRead, WorkspaceRead } from './types.mts';
import { DATA_ROOT, DATA_ROOT_KEY } from '../core/file-names.mts';
import { DOCS_KEY } from '../install/docs-constants.mts';
import { DEFAULT_SCOPE } from '../install/stamp-constants.mts';

const stampValue = (stamp: string | null, key: string): string | null => (stamp === null ? null : (new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(stamp)?.[1] ?? '').trim() || null);

function versionRow(stamp: string | null): string
{
    const version = stampValue(stamp, 'version');
    if (stamp === null || version === null) return NO_STAMP;
    const sha = stampValue(stamp, 'sha');
    // Only a full commit is cut; a tag such as `v3.25.10` (the plugin cache records one) prints whole.
    return sha === null ? version : `${version} @ ${FULL_COMMIT.test(sha) ? sha.slice(0, SHORT_SHA) : sha}`;
}

function pluginRow(plugin: PluginRead): string
{
    if (plugin.state === 'no-cli') return NO_CLI;
    if (plugin.state === 'not-listed') return NOT_LISTED;
    const at = plugin.scope === '' ? '' : ` at ${plugin.scope} scope`;
    return `${plugin.version} - \`alfred-code@${plugin.market}\`, ${plugin.enabled ? 'enabled' : 'disabled'}${at}`;
}

// The folder a root row shows: the fixed one, or the folder a leftover key names with its mark.
const rootRow = (env: Record<string, string>, key: string, fixed: string, mark: string): string => (env[key] ? `${env[key]} ${mark}` : fixed);

function initialisedRow(stamp: string | null): string
{
    const value = stampValue(stamp, 'initialised');
    if (value === null || value === 'pending') return PENDING;
    return DATE_PREFIX.exec(value)?.[0] ?? value;
}

function workspaceRow(workspace: WorkspaceRead): string
{
    if (workspace.state === 'unavailable') return `unavailable - ${workspace.why}`;
    const role = (workspace.lines.find((l) => l.startsWith('role: ')) ?? 'role: workspace off').slice('role: '.length).trim();
    const gone = workspace.goneWhy !== undefined ? `, gone: unavailable - ${workspace.goneWhy}` : workspace.gone > 0 ? `, ${workspace.gone} gone` : '';
    if (!CHILD_ROLE.test(role)) return `${role}${gone}`;
    const check = (workspace.lines.find((l) => l.startsWith('check: ')) ?? 'check: never').slice('check: '.length).trim() || 'never';
    return `${role}${gone} - own ${workspace.own}, ignored ${workspace.ignored} - load check ${check}`;
}

// The `plans` row: the one plan's own line, else a count; no plan as printed.
function plansRow(plans: PlansRead): string
{
    if (plans.state === 'no-engine') return NO_ENGINE;
    if (plans.state === 'unavailable') return `unavailable - ${plans.why}`;
    const planLines = plans.list.filter((l) => !LIST_NOTE.test(l));
    const flat = Number(plans.list.map((l) => FLAT_LINE.exec(l)?.[1]).find((n) => n !== undefined) ?? 0);
    if (planLines.length === 1) return planLines[0] as string;
    if (planLines.length === 0 && flat === 0) return NO_PLAN;
    return `${planLines.length} plans${flat > 0 ? `, ${flat} flat` : ''}`;
}

// The table rows, `[item, value]` each, in the fixed order.
export function generalRows(input: GeneralInput): string[][]
{
    const values = [
        versionRow(input.stamp), pluginRow(input.plugin), stampValue(input.stamp, 'scope') ?? DEFAULT_SCOPE, rootRow(input.env, DATA_ROOT_KEY, DATA_ROOT, DATA_LEFTOVER),
        rootRow(input.env, DOCS_KEY, DOCS_ROOT, DOCS_LEFTOVER), initialisedRow(input.stamp), workspaceRow(input.workspace), plansRow(input.plans),
    ];
    const items = ['stack version (stamp)', 'running plugin', 'scope', 'data root', 'docs root', 'initialised', 'workspace', 'plans'];
    return items.map((item, i) => [item, values[i] as string]);
}

// The lines pasted under the table as they are: the workspace's own, the plan list, then each problem `check --all` found.
export function generalLines(input: GeneralInput): string[]
{
    const workspace = input.workspace.state === 'ok' ? input.workspace.lines.filter((l) => PASTED_WORKSPACE.test(l)) : [];
    const plans = input.plans.state === 'ok' ? [...input.plans.list, ...input.plans.problems] : [];
    return [...workspace, ...plans];
}
