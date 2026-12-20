// What the release changed, from the compare's own lines.
import fs from 'node:fs';
import path from 'node:path';
import { hookDisabled } from '../stack/hooks/hook-prelude.mts';
import { stackSeat } from './derive-state-command.mts';
import * as stampLib from './install/stamp-command.mts';
import type { ChangedItems, ChangedHereInput, Settings } from './update-preflight-types.mts';

// The compare's stack-owned paths, bucketed by the install class they land in. The update
// close names what the release actually refreshed from THIS, not from the installer's log
// tail (which counts everything it copied - it re-copies every file on every run).
function changedItems(compareLines: string[]): ChangedItems
{
    const seen: ChangedItems = { skills: new Set(), agents: new Set(), rules: new Set(), hooks: new Set(), template: false };
    for (const line of compareLines)
    {
        const m = /^(modified|added|removed|renamed)\t([^\t]+)/.exec(line);
        if (!m) continue;
        const p = m[2] ?? '';
        // Distinct ITEMS, not files: a skill is its folder, so SKILL.md plus its references count once
        // (measured: skills=108 reported against 78 shipped).
        const item = /^stack\/(skills|agents|rules|hooks)\/([^/]+)/.exec(p);
        if (item) seen[item[1] as 'skills' | 'agents' | 'rules' | 'hooks'].add(item[2] ?? '');
        else if (/^stack\/(?:AGENTS|CLAUDE)\.template\.md$/.test(p)) seen.template = true;
    }
    return seen;
}

export function changedClasses(compareLines: string[])
{
    const seen = changedItems(compareLines);
    return { skills: seen.skills.size, agents: seen.agents.size, rules: seen.rules.size, hooks: seen.hooks.size, template: seen.template };
}

// The release delta narrowed to what THIS install carries (audit 2026-10-11, session 5e550052: the close named
// 'changed: skills=10 agents=44' as this install's refresh while the installer copied 9 of the 10 skills and the
// install enabled 21 seats). A skill or rule counts when its copy is on disk; a seat when its copy is, or when it rides
// the core and no deny names it; a hook file when its copy is, or when the plugin route carries it and
// ALFRED_CODE_HOOKS_OFF does not name it. The capture suggestion keys on this half.
// A compare the API cut at its file cap lists only part of the release (stamp-compare.js prints the `TRUNCATED` line),
// so a count taken from it could read 0 for items past the cap. The line says it was not counted instead.
export const TRUNCATED_LINE_RE = /^TRUNCATED\b/;
const NOT_COUNTED_LINE = 'changed-here: not counted (the compare stops at 300 files)';
export const NOT_COUNTED_CHANGED_LINE = 'changed: not counted (the compare stops at 300 files)';
// A compare with no stamp to start from (exit 2) knows no delta: the walk takes no fast path on it, and the close claims no counts.
export const UNKNOWN_CHANGED_LINE = 'changed: unknown';
export const COMPARE_NO_STAMP_EXIT = 2;
// A hook's code on the plugin route: its thin `.js` entry and the `.mts` modules beside it. A `<hook>-command.mts` is
// switched off with its hook, so HOOKS_OFF is read for the hook's name.
const HOOK_CODE_RE = /\.(js|mts)$/;
const COMMAND_MODULE_RE = /-command\.mts$/;
export function changedHere(compareLines: string[], { claudeDir, stampFile, settings, routes }: ChangedHereInput): string
{
    if (compareLines.some((line) => TRUNCATED_LINE_RE.test(line))) return NOT_COUNTED_LINE;
    const seen = changedItems(compareLines);
    const s: Settings = settings && typeof settings === 'object' ? settings : {};
    const env: Record<string, unknown> = s.env && typeof s.env === 'object' ? s.env : {};
    const denied = new Set((s.permissions && Array.isArray(s.permissions.deny) ? s.permissions.deny : []).map(stackSeat).filter(Boolean));
    const seatsOnCore = [null, 'plugin'].includes(stampLib.readSeatsRoute(stampFile));
    const hooksRoute = stampLib.readHooksRoute(stampFile);
    const hooksOnPlugin = hooksRoute ? hooksRoute === 'plugin' : Boolean(routes && routes.hooks);
    const has = (...p: string[]) => fs.existsSync(path.join(claudeDir, ...p));
    const here = {
        skills: [...seen.skills].filter((n) => has('skills', n, 'SKILL.md')),
        agents: [...seen.agents].map((f) => f.replace(/\.md$/, '')).filter((n) => has('agents', n, `${n}.md`) || has('agents', `${n}.md`) || (seatsOnCore && !denied.has(n))),
        rules: [...seen.rules].filter((f) => has('rules', f) || fs.existsSync(path.join(path.dirname(claudeDir), '.alfred', 'stack', 'rules', f))),
        hooks: [...seen.hooks].filter((f) => has('hooks', f)
            || (hooksOnPlugin && HOOK_CODE_RE.test(f) && !hookDisabled(f.replace(COMMAND_MODULE_RE, ''), { ALFRED_CODE_HOOKS_OFF: String(env.ALFRED_CODE_HOOKS_OFF || '') }))),
    };
    return `changed-here: skills=${here.skills.length} agents=${here.agents.length} rules=${here.rules.length} hooks=${here.hooks.length}`;
}

// Version-delta span, from the compare's own `version: <old> -> <new>` line - no second call,
// no re-derivation: the same string stamp-compare already printed. Major/minor moving is always
// multi-release; a patch-only move is multi-release past a single step.
function parseVersion(v: unknown): [number, number, number] | null
{
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v || ''));
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function spansMultipleReleases(versionLine: string | undefined): boolean
{
    const m = /^version: (\S+) -> (\S+)$/.exec(versionLine || '');
    if (!m) return false;
    const a = parseVersion(m[1]);
    const b = parseVersion(m[2]);
    if (!a || !b) return false;
    if (a[0] !== b[0] || a[1] !== b[1]) return true;
    return (b[2] - a[2]) > 1;
}
