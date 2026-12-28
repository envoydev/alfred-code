// A team project on disk: a variables.json git tracks, and a developer's own settings.local.json - for the displays' tests.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/** `team` and `local` are file texts, so a broken one can be laid; `tracked: false` leaves the file out of git's index. */
export function layTeam(root: string, o: { team: string; local?: string; tracked?: boolean }): void
{
    fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.alfred', 'variables.json'), o.team);
    if (o.local !== undefined) fs.writeFileSync(path.join(root, '.claude', 'settings.local.json'), o.local);
    execFileSync('git', ['init', '-q', root]);
    if (o.tracked !== false) execFileSync('git', ['-C', root, 'add', '--', '.alfred/variables.json']);
}

export const teamText = (...agents: string[]): string => JSON.stringify(agents.length ? { Agents: agents } : {});
export const localText = (value: string): string => JSON.stringify({ env: { ALFRED_CODE_AGENTS: value } });

/** A team file that is there and gives no agents value, with the reader's reason for it. */
export const UNREAD_TEAM: readonly [string, string][] = [
    ['{ not json', 'not valid JSON, line 1, column \\d+'],
    ['{"Agents": null}', 'Agents holds a value that is not a string or a list of strings'],
];
export const BROKEN_LOCAL = '{ not json';
export const YOURS_UNKNOWN = 'unknown - .claude/settings.local.json cannot be read (not valid JSON)';
