// A child that leaves its workspace, or that its root ignores, loses the root's read row and its secret denies at once,
// not at its next update: the row reads every file of a workspace the project is no longer part of.
import fs from 'node:fs';
import path from 'node:path';
import * as brand from './brand.mts';
import { formatOf, stringifyLike } from './json-file.mts';
import { readSettings, putFile } from './settings-files.mts';
import { ALLOW_ROW, MEMBER_PATH, READ_DENY_ROW } from './settings-keys-constants.mts';
import { arrayAt, dropEmptyArray } from './settings-shape.mts';
import * as stamp from './stamp-command.mts';
import { workspaceOn } from './workspace-record.mts';
import type { Log } from './workspace-types.mts';

const LOCAL = 'settings.local.json';

// What brings the rows out where they could not be taken: the project's own update, frozen while its switch is off.
function nextStep(project: string): string
{
    const env = { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
    let on = true;
    try { on = workspaceOn({ env, projectRoot: project }); }
    catch { /* an unreadable switch reads as on */ }
    return on ? 'its next update takes them out once the file can be read and written'
        : 'its update is frozen while ALFRED_CODE_WORKSPACE is 0 - set the switch on there and update it';
}

// Takes out of `project`'s settings.local.json the allow rows its stamp ledgers and the denies ledgered as the grant's,
// in one write, so the row never outlives its denies; then their ledger rows. A member with no row is the user's. What
// cannot be finished is said as it stands.
export function dropReadGrant(project: string, { log = () => {} }: { log?: Log } = {}): void
{
    const claudeDir = path.join(project, '.claude');
    const stampFile = path.join(claudeDir, brand.BRAND.stamp);
    const file = path.join(claudeDir, LOCAL);
    let out = false;
    try
    {
        const ledger = stamp.readLedger(stampFile);
        const prior = ledger?.settings?.[LOCAL];
        if (!ledger || !prior) return;
        const { data, existed, text } = readSettings(file);
        if (!existed) return;
        const gone: string[] = [];
        for (const [row, hash] of Object.entries(prior))
        {
            if (!row.startsWith(ALLOW_ROW) && !row.startsWith(READ_DENY_ROW)) continue;
            const arrayPath = MEMBER_PATH.exec(row)?.[1] ?? '';
            const { list } = arrayAt(data, arrayPath);
            const i = list ? list.findIndex((m) => typeof m === 'string' && stamp.valueHash(m) === hash) : -1;
            if (!list || i < 0) continue;
            list.splice(i, 1);
            dropEmptyArray(data, arrayPath);
            gone.push(row);
        }
        if (!gone.length) return;
        putFile(file, stringifyLike(data, formatOf(text)));
        out = true;
        const kept = Object.fromEntries(Object.entries(prior).filter(([row]) => !gone.includes(row)));
        stamp.markLine(stampFile, 'managed-settings', stamp.settingsLine({ ...ledger.settings, [LOCAL]: kept }));
        log('workspace: the workspace read rows are out of settings.local.json');
    }
    catch (e)
    {
        const why = (e as Error).message;
        log(out ? `!! workspace: the workspace read rows are out of ${file}, but its stamp could not be updated (${why}) - its next update clears the record`
            : `!! workspace: the workspace read rows stay in ${file} (${why}) - ${nextStep(project)}`);
    }
}

// The ledger rows of a grant that stands in the child's file with no record - after a release that reads none of these
// rows ran there, or a run killed before it wrote the stamp. Only the WHOLE set of this run is taken: the allow row and
// every one of its denies, the same texts, and none of it ledgered; a part of it is the user's.
export function unrecordedGrant(file: string, prior: Record<string, string>, allow: string[], reads: string[]): Record<string, string>
{
    if (!allow.length) return {};
    const held = new Set(Object.values(prior));
    if ([...allow, ...reads].some((value) => held.has(stamp.valueHash(value)))) return {};
    let data;
    try { ({ data } = readSettings(file)); }
    catch { return {}; }
    const rows: Record<string, string> = {};
    for (const [arrayPath, label, values] of [['permissions.allow', ALLOW_ROW, allow], ['permissions.deny', READ_DENY_ROW, reads]] as const)
    {
        const { list } = arrayAt(data, arrayPath);
        if (!list || !values.every((value) => list.includes(value))) return {};
        for (const value of values) rows[`${label}${stamp.valueHash(value)}]`] = stamp.valueHash(value);
    }
    return rows;
}
