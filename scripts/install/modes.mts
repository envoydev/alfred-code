// The mode block and the installer (mode commands v2 stage 3): the five mode keys (auto-run, auto-compact, scoring, its level and its rounds) in the checkout's own settings.local.json
// are the user's typed modes. The settings pass sets them aside and puts them back as typed (setAside), one writeModes call
// after it refreshes Claude Code's own two keys from them (refresh), and uninstall takes the block out (remove).
import fs from 'node:fs';
import path from 'node:path';
import * as layoutModule from '../../stack/hooks/layout.mts';
import * as modeSettingsModule from '../../stack/hooks/mode-settings.mts';
import * as jsonFile from './json-file.mts';
import { CLAUDE_NOT_SERVED } from '../../stack/hooks/layout-variables.mts';

type Env = NodeJS.ProcessEnv;
type Plain = Record<string, unknown>;
// A settings file as the settings pass holds it: only its `env` block is read here.
interface SettingsFile { env?: unknown }
type PutBack = (after: SettingsFile, ledgerRows?: Record<string, unknown>) => boolean;
interface WriteResult { changed: boolean; why: string; windows: Record<string, unknown>; replaced: string[]; left: string[]; unignored: boolean }
// The stack's CommonJS modules have inferred types that do not hold here: the members this file uses.
interface LayoutApi
{
    MODE_KEYS: readonly string[];
    OLD_KEYS: Record<string, string>;
    modeFile(root: string): string;
    variablesOf(projectRoot: string, options: { env: Env; dataRoot: string | undefined }): { values: Record<string, string | undefined>; modeFrom: Set<string> };
}
interface ModeSettingsApi
{
    writeModes(root: string, updates: Record<string, string | null>, env: Env): WriteResult;
    WHY: Record<string, string>;
    said(result: WriteResult): string;
}
const layout = layoutModule as unknown as LayoutApi;
const { writeModes, WHY, said } = modeSettingsModule as unknown as ModeSettingsApi;
const { readJson } = jsonFile as unknown as { readJson(file: string): unknown };

const COMPACT = 'ALFRED_CODE_AUTO_COMPACT';
const MODE_SET = new Set(layout.MODE_KEYS);
const plain = (o: unknown): o is Plain => o !== null && typeof o === 'object' && !Array.isArray(o);

// A mode key's 3.10 name (until 4.0.0, layout.OLD_KEYS): held under its new name in its own place, as the rename would.
const OLD_NAME: Record<string, string> = Object.fromEntries(Object.entries(layout.OLD_KEYS).filter(([now]) => MODE_SET.has(now)).map(([now, old]) => [old, now]));

// Takes the mode keys out of a settings.local.json's env before the env passes; the returned putBack restores them in their
// place, as typed, and drops any mode key a pass added there. Any other file: nothing to set aside. `reseed(key, from,
// value)` may correct a value the stack itself seeded (its ledger row, B1's reseed list); putBack then returns true, as it
// does when a 3.10 name was renamed or dropped beside its new one - else the settings pass would not write the file.
export function setAside(data: SettingsFile, label: string, reseed: (key: string, from: string, value: unknown) => unknown = (key, from, value) => value): PutBack
{
    if (label !== 'settings.local.json') return () => false;
    const env: Plain = plain(data.env) ? data.env : {};
    const order = Object.keys(env);
    const held: Plain = {};
    let changedAside = false;
    for (const [i, key] of order.entries())
    {
        const now = MODE_SET.has(key) ? key : OLD_NAME[key];
        if (!now) continue;
        changedAside ||= key !== now;
        if (key === now || (!Object.hasOwn(held, now) && !Object.hasOwn(env, now)))
        {
            held[now] = reseed(now, key, env[key]);
            changedAside ||= held[now] !== env[key];
            order[i] = now;
        }
        delete env[key];
    }
    return (after, ledgerRows) =>
    {
        for (const key of layout.MODE_KEYS) if (ledgerRows) delete ledgerRows[key];
        if (!plain(after.env)) { if (Object.keys(held).length) after.env = { ...held }; return changedAside; }
        if (!Object.keys(held).length) { for (const key of layout.MODE_KEYS) delete after.env[key]; return changedAside; }
        const back: Plain = {};
        for (const key of order) if (Object.hasOwn(held, key)) back[key] = held[key]; else if (Object.hasOwn(after.env, key)) back[key] = after.env[key];
        for (const [key, value] of Object.entries(after.env)) if (!Object.hasOwn(back, key) && !MODE_SET.has(key)) back[key] = value;
        after.env = back;
        return changedAside;
    };
}

// The project the mode file belongs to: a same-repository child or a linked worktree resolves it to another checkout's file.
export const ownsModeFile = (projectRoot: string): boolean => path.resolve(layout.modeFile(projectRoot)) === path.join(path.resolve(projectRoot), '.claude', 'settings.local.json');
const modeEnv = (file: string): Plain => { const d = readJson(file); return plain(d) && plain(d.env) ? d.env : {}; };

// After the settings pass: one writeModes call. `autoCompact` is the run's --auto-compact answer ('on', 'off' or none);
// `held` says the flag was refused (a tracked variables.json at local scope), so nothing is copied from the team's value.
export function refresh({ projectRoot, configDir, dataRoot, autoCompact, held = false, log }: { projectRoot: string; configDir: string; dataRoot?: string | undefined; autoCompact?: string | undefined; held?: boolean | undefined; log: (line: string) => void }): WriteResult | null
{
    if (!ownsModeFile(projectRoot)) return null;
    const file = layout.modeFile(projectRoot);
    const { values, modeFrom } = layout.variablesOf(projectRoot, { env: { CLAUDE_CONFIG_DIR: configDir }, dataRoot });
    // A value a workspace member's mode file holds is read live by the loader: copied here it would freeze, and a later `off` at the root would not reach this project.
    const update: Record<string, string | null> = autoCompact === 'on' ? { [COMPACT]: '1' } : autoCompact === 'off' ? { [COMPACT]: null }
        : !held && !Object.hasOwn(modeEnv(file), COMPACT) && !modeFrom.has(COMPACT) && values[COMPACT] === '1' ? { [COMPACT]: '1' } : {};
    const r = writeModes(projectRoot, update, { ...values, CLAUDE_CONFIG_DIR: configDir });
    if (r.why) log(`  !! modes: not written - ${WHY[r.why]}`);
    else if (r.changed)
    {
        const current = readJson(file);
        const enabled = (plain(current) ? current.autoCompactEnabled : undefined) ?? 'absent';
        log(`  modes: ${Object.keys(r.windows).length} window rows, autoCompactEnabled ${enabled}${said(r)}`);
    }
    return r;
}

// With Claude Code left out the refresh does not run. The tuning an earlier run wrote - autoCompactEnabled and the
// autoCompactWindow rows - stays as it is; this line names it once. Null where the mode file is not this project's or holds neither.
export function tuningLeftLine(projectRoot: string): string | null
{
    if (!ownsModeFile(projectRoot)) return null;
    const data = readJson(layout.modeFile(projectRoot));
    if (!plain(data)) return null;
    const windows = plain(data.modelSettings) ? Object.values(data.modelSettings).filter((row) => plain(row) && row.autoCompactWindow !== undefined).length : 0;
    const parts = [...(Object.hasOwn(data, 'autoCompactEnabled') ? ['autoCompactEnabled'] : []), ...(windows ? [`${windows} autoCompactWindow rows`] : [])];
    if (!parts.length) return null;
    return `modes: ${CLAUDE_NOT_SERVED} - ${parts.join(' and ')} in .claude/settings.local.json stay as they are; remove them by hand if you like`;
}

// Uninstall: the five keys leave the mode file, Claude Code's two keys only when the compact key was there; an emptied file goes.
export function remove({ projectRoot, log }: { projectRoot: string; log: (line: string) => void }): WriteResult | null
{
    if (!ownsModeFile(projectRoot)) return null;
    const file = layout.modeFile(projectRoot);
    const env = modeEnv(file);
    const keys = layout.MODE_KEYS.filter((k) => Object.hasOwn(env, k));
    if (!keys.length) return null;
    const r = writeModes(projectRoot, Object.fromEntries(keys.map((k) => [k, null])), {});
    if (r.why) { log(`  !! modes: the mode block was left - ${WHY[r.why]}`); return r; }
    const left = readJson(file);
    if (plain(left) && !Object.keys(left).length)
    {
        fs.rmSync(file, { force: true });
        log('  settings.local.json removed - it held nothing but the mode block');
    }
    else log(`  settings.local.json: the mode block removed (${keys.join(', ')})`);
    return r;
}
