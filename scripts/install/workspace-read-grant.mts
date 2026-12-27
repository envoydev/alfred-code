// A child that leaves its workspace, or that its root ignores, loses the root's read row and its secret denies at once,
// not at its next update: the row reads every file of a workspace the project is no longer part of.
import fs from 'node:fs';
import path from 'node:path';
import * as brand from './brand.mts';
import { formatOf, stringifyLike } from './json-file.mts';
import { readSettings, putFile } from './settings-files.mts';
import { MEMBER_PATH } from './settings-keys-constants.mts';
import { arrayAt, dropEmptyArray } from './settings-shape.mts';
import * as stamp from './stamp-command.mts';
import type { Log } from './workspace-types.mts';

const LOCAL = 'settings.local.json';

// Takes out of `project`'s settings.local.json the allow rows its stamp ledgers and the ledgered `Read(//...)` denies,
// in one write, so the row never outlives its denies; then their ledger rows. A member with no row is the user's. A
// file that cannot be read or written is named, and the project's next update takes the rows out.
export function dropReadGrant(project: string, { log = () => {} }: { log?: Log } = {}): void
{
    const claudeDir = path.join(project, '.claude');
    const stampFile = path.join(claudeDir, brand.BRAND.stamp);
    const ledger = stamp.readLedger(stampFile);
    const prior = ledger?.settings?.[LOCAL];
    if (!ledger || !prior) return;
    const file = path.join(claudeDir, LOCAL);
    const stays = (why: string) => log(`!! workspace: the workspace read rows stay in ${file} (${why}) - its next update takes them out`);
    try
    {
        const { data, existed, text } = readSettings(file);
        if (!existed) return;
        const gone: string[] = [];
        for (const [row, hash] of Object.entries(prior))
        {
            const arrayPath = MEMBER_PATH.exec(row)?.[1];
            if (arrayPath !== 'permissions.allow' && arrayPath !== 'permissions.deny') continue;
            const { list } = arrayAt(data, arrayPath);
            const i = list ? list.findIndex((m) => typeof m === 'string' && stamp.valueHash(m) === hash
                && (arrayPath === 'permissions.allow' || m.startsWith('Read(//'))) : -1;
            if (!list || i < 0) continue;
            list.splice(i, 1);
            dropEmptyArray(data, arrayPath);
            gone.push(row);
        }
        if (!gone.length) return;
        putFile(file, stringifyLike(data, formatOf(text)));
        const kept = Object.fromEntries(Object.entries(prior).filter(([row]) => !gone.includes(row)));
        stamp.markLine(stampFile, 'managed-settings', stamp.settingsLine({ ...ledger.settings, [LOCAL]: kept }));
        log('workspace: the workspace read rows are out of settings.local.json');
    }
    catch (e) { stays((e as Error).message); }
}
