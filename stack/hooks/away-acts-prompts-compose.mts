// away-acts-prompts-compose.mts - `docker compose up` and `stop` in a permission prompt: the project's own compose files, tracked
// and as committed. A `.env` beside them is only seen to be there, never opened.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import path from 'node:path';
import { under } from './away-acts-lands.mts';
import { noFilters } from './away-acts-git.mts';
import { UNREAD } from './away-acts-part.mts';
import {
    CLEAN_SWITCHES, COMPOSE_BASE, COMPOSE_BYTES_MAX, COMPOSE_ENV_RE, COMPOSE_KEEPS, COMPOSE_NAMES, COMPOSE_OVERRIDE, COMPOSE_READS_RE, COMPOSE_SERVICE_RE, COMPOSE_UP,
} from './away-acts-prompts-constants.mts';
import type { PromptKind, PromptPart } from './away-acts-prompts-types.mts';
import { GIT_QUIET } from './away-acts-reads-constants.mts';

const NO: PromptKind = { kind: 'no' };

const there = (file: string): boolean => Boolean(fs.lstatSync(file, { throwIfNoEntry: false }));

// A compose file that is a plain file, tracked, as committed, and that opens no other file.
function ownFile(cwd: string, name: string, at: PromptPart): boolean
{
    try
    {
        const file = path.join(cwd, name);
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.size > COMPOSE_BYTES_MAX) return false;
        const quiet = [...GIT_QUIET, ...CLEAN_SWITCHES, ...noFilters(cwd, at.tools)];
        const rows = at.tools.git(cwd, [...quiet, 'ls-files', '-v', '-z', '--', name]).split('\0').filter(Boolean);
        if (rows.length !== 1 || !(rows[0] as string).startsWith('H ')) return false;
        if (at.tools.git(cwd, [...quiet, 'check-attr', '-z', 'filter', '--', name]).split('\0')[2] !== 'unspecified') return false;
        if (at.tools.git(cwd, [...quiet, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', name]) !== '') return false;
        return !COMPOSE_READS_RE.test(fs.readFileSync(file, 'utf8'));
    }
    catch { return false; }
}

// What a `docker compose` call is.
export function composeKind(at: PromptPart): PromptKind
{
    const { part } = at;
    if (part.argv.some((word) => word.includes(UNREAD)) || Object.keys(process.env).some((name) => COMPOSE_ENV_RE.test(name))) return NO;
    const argv = part.argv.slice(1);
    const named: string[] = [];
    let i = 0;
    for (; i < argv.length && (argv[i] as string).startsWith('-'); i += 1)
    {
        const word = argv[i] as string;
        const glued = /^--file=(.+)$/s.exec(word)?.[1];
        if (glued) named.push(glued);
        else if (word === '-f' && argv[i + 1] !== undefined) named.push(argv[++i] as string);
        else return NO;
    }
    const verb = argv[i] ?? '';
    const after = argv.slice(i + 1);
    if (verb !== 'up' && verb !== 'stop') return NO;
    if (!after.every((word) => COMPOSE_SERVICE_RE.test(word) || (verb === 'up' && COMPOSE_UP.includes(word)))) return NO;
    const cwd = fs.realpathSync.native(part.cwd);
    if (!at.ctx.root || !under(cwd, fs.realpathSync.native(at.ctx.root))) return NO;
    let files: string[];
    if (named.length)
    {
        files = named.map((word) => word.replace(/^\.\//, ''));
        if (!files.every((name) => COMPOSE_NAMES.includes(name))) return NO;
    }
    else
    {
        files = COMPOSE_NAMES.filter((name) => there(path.join(cwd, name)));
        if (!files.some((name) => COMPOSE_BASE.includes(name))) return NO;
    }
    if (!files.every((name) => ownFile(cwd, name, at))) return NO;
    const keeps = verb === 'stop' || after.includes(COMPOSE_KEEPS);
    if (!there(path.join(cwd, '.env')) || (named.length && keeps)) return { kind: 'fine' };
    // `-f` drops the override Compose would take by itself, so both are named.
    const added = named.length ? [] : [COMPOSE_BASE, COMPOSE_OVERRIDE].flatMap((list) =>
    {
        const first = list.find((name) => files.includes(name));
        return first ? ['-f', first] : [];
    });
    const flag = verb === 'up' && !after.includes(COMPOSE_KEEPS) ? [COMPOSE_KEEPS] : [];
    return { kind: 'env', command: [part.rawName, 'compose', ...added, ...argv.slice(0, i), verb, ...flag, ...after].join(' ') };
}
