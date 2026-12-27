// The words of the rm guard's asks: a recursive delete, a discard and an unscoped marketplace removal. Pure.
import { ROWS_SHOWN } from './guard-catastrophic-rm-constants.mts';
import type { Group, Loss } from './guard-catastrophic-rm-types.mts';

export const wipeText = (target: string, route: string): string =>
    `Blocked: this command recursively deletes \`${target}\`.\n` +
    'The rule blocks a recursive rm of a catastrophic, unrecoverable target (/, ~, $HOME, the cwd, the project or a folder holding ' +
    'it, a folder on your outside list, a bare *, a .git directory or anything in it, or several top-level system dirs at once - read after the command\'s ' +
    'own cd and the variables it sets) - or an unfiltered find -delete / -exec rm, a piped Remove-Item, or a runtime\'s ' +
    'recursive delete (rmtree, rmSync recursive, rm_rf, Directory.Delete), over one - the filesystem has no reflog. A house ' +
    'rule enforced here, no prose copy to consult. ' +
    'Delete a specific subdirectory by name, or filter the find (-name, -path) BEFORE its -delete / -exec, ' +
    'in the same -o branch, instead. A .git directory holds the unpushed commits, stashes and reflog: if the user ' +
    'wants it gone, they run that themselves.\n' + route;
// Two harms in one ask: the delete first, then the lesser one.
export const joined = (wipe: string, text: string): string => `${wipe.replace(/\n?$/, '\n')}And ${text.replace(/^BLOCKED: |^Blocked: /, '')}`;

// A marketplace removed with no --scope goes from EVERY settings scope, and the CLI uninstalls every plugin
// installed from it, in every project on the machine (`claude plugin marketplace remove --help`: 'Omit to remove
// it from every scope'). Measured 2026-10-06: a session asked to drop a retired key at user scope ran the bare
// form and four plugins other projects used went with it. The scoped form passes; nothing is lost by naming it.
// The binary may be spelled by its path (`/usr/local/bin/claude`).
export function unscopedMarketplace(text: string): boolean
{
    const bare = text.replace(/'[^'\n]*'/g, (m) => m.replace(/[^\n]/g, 'x')).replace(/"[^"\n]*"/g, (m) => m.replace(/[^\n]/g, 'x'));
    return bare.split(/&&|\|\||[;|&\n]/).some((seg) =>
    {
        const m = /(?:^|[\s(/\\])claude(?:\.exe|\.cmd)?\s+plugins?\s+marketplace\s+(?:remove|rm)\b(.*)$/.exec(seg);
        return m !== null && !/(?:^|\s)(?:--scope(?:=|\s)|-h\b|--help\b)/.test(m[1] as string);
    });
}
export const MARKETPLACE_TEXT = 'BLOCKED: `claude plugin marketplace remove` with no --scope removes the marketplace from EVERY scope and '
    + 'uninstalls every plugin installed from it, in every project on this machine. Name the scope the declaration '
    + 'sits at - `--scope user`, `project` or `local` (`claude plugin marketplace list --json` shows it) - and run it '
    + 'once per scope the user asked for.\n';
export const MARKETPLACE_ROUTE = 'run `claude plugin marketplace remove <name> --scope user|project|local`, with the one scope the user asked for';

// ONE block for the whole command: the losses grouped by what they destroy, every row named.
export function groupsOf(losses: Loss[]): Map<string, Group>
{
    const groups: Map<string, Group> = new Map();
    for (const loss of losses)
    {
        if (!loss.rows.length) continue;
        const group = groups.get(loss.kind) || { kind: loss.kind, rows: [], named: true };
        for (const row of loss.rows) if (!group.rows.includes(row)) group.rows.push(row);
        group.named = group.named && Boolean(loss.named);
        groups.set(loss.kind, group);
    }
    return groups;
}

// A '!!' row is an ignored or hidden file a worktree holds.
const isUnseen = (row: string): boolean => row.startsWith('!! ');
const entries = (n: number): string => `entr${n === 1 ? 'y' : 'ies'}`;
// The prompt shows the first sentence alone, so the names of the unseen files stand in it.
function lossHead(group: Group): string
{
    const { rows } = group;
    if (group.kind === 'stash') return `this destroys ${rows.length} stash ${entries(rows.length)}: 'drop' deletes the stash ${entries(rows.length)}, and ${rows.length === 1 ? 'its' : 'their'} changes are gone.\nA dropped stash leaves no reflog entry to recover it from.`;
    const where = group.named ? 'the path(s) this command names' : 'the working tree';
    const unseen = rows.filter(isUnseen).map((row) => row.slice(3)).join('; ');
    if (rows.every(isUnseen)) return `this deletes ${unseen} under ${where}, and git keeps no copy of them.`;
    return `this ${unseen ? `deletes ${unseen} and ` : ''}discards uncommitted work in ${rows.filter((row) => !isUnseen(row)).length} file(s) under ${where}, and there is\nno reflog for a working tree - once it is gone it is gone.`;
}
// The '!!' rows of a removal go first, so no cut of the list loses them.
const lossRows = (group: Group): string =>
    [...group.rows].sort((a, b) => Number(isUnseen(b)) - Number(isUnseen(a))).slice(0, ROWS_SHOWN).map((row) => `  ${row}`).join('\n') +
    (group.rows.length > ROWS_SHOWN ? `\n  ... and ${group.rows.length - ROWS_SHOWN} more` : '');
export function lossText(groups: Map<string, Group>): string
{
    const kinds = [...groups.values()];
    const body = kinds.map((group, k) => `${k ? 'And ' : 'Blocked: '}${lossHead(group)}\n${lossRows(group)}`).join('\n');
    const one = kinds.length === 1 ? (kinds[0] as Group).kind : '';
    const onlyUnseen = one === 'tree' && (kinds[0] as Group).rows.every(isUnseen);
    const keep = one === 'stash' ? 'Keep the stash instead: leave it, or `git stash apply` it first.'
        : onlyUnseen ? 'Keep them instead: copy them out of the worktree first - `git stash -u` leaves ignored files behind.'
        : one === 'tree' ? 'Keep the work instead: `git stash -u`, or commit it.'
            : 'Keep it all instead: run none of it; `git stash -u` or commit the work first.';
    const narrow = one === 'stash' ? 'Narrow it: drop ONE named entry instead of every one.\n'
        : groups.has('tree') && !onlyUnseen ? 'Narrow it: name the ONE file to revert instead of the whole tree.\n' : '';
    return body +
        `\nA house rule enforced here, no prose copy to consult - same class as the recursive-rm gate in this file.` +
        `\n${keep}\n` + narrow +
        `Reverting these files with Edit or Write instead is the same discard. A line this session added itself - a debug\n` +
        `probe, a temporary log - is not that work: take out only those lines with Edit and leave the rest.\n`;
}
