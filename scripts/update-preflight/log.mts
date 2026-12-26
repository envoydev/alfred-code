// `--log`, decided from the installer's own log after it ran: the RESTART and '!!' facts of the update close. Pure - text in, lines out.
//
// `--running <version>` names the release the session loaded (the RESOLVED line's `running=`; `?` or empty is no check - a
// shell `${CLAUDE_PLUGIN_ROOT}` reads '' there, 2026-11-10). Another release than this snapshot's means its hooks, commands
// and server plugins are all older, and the same release means the hooks a plugin-route stamp names are already live, so
// step 2's `--hooks` delta owes nothing.
import { PRUNED_LINE_RE, RENAMED_LINE_RE, RETIRED_KEPT_RE, ROOT_MOVED, SESSION_CHANGED, WARN_MARK } from './constants.mts';
import type { LogInput } from './types.mts';

function retiredKeptLine(lines: readonly string[]): string
{
    const names = new Set(lines.flatMap((line) => { const hit = RETIRED_KEPT_RE.exec(line); return hit ? [`${hit[1]} ${hit[2]}`] : []; }));
    return names.size ? `retired-kept: ${names.size} - ${[...names].join(', ')}` : 'retired-kept: none';
}

// One `<label>: <n> (<kind>=<n> ...)` row over the lines `re` matches, each name once; `named` adds the names, pasted verbatim.
function tallyLine(label: string, lines: readonly string[], re: RegExp, named: boolean): string
{
    const byKind = new Map<string, Set<string>>();
    for (const line of lines)
    {
        const [, kind, name] = re.exec(line) ?? [];
        if (kind === undefined || name === undefined) continue;
        byKind.set(kind, (byKind.get(kind) ?? new Set()).add(name));
    }
    if (!byKind.size) return `${label}: none`;
    const kinds = [...byKind];
    const total = kinds.reduce((sum, [, names]) => sum + names.size, 0);
    const counts = `${label}: ${total} (${kinds.map(([kind, names]) => `${kind}=${names.size}`).join(' ')})`;
    return named ? `${counts} - ${kinds.map(([kind, names]) => `${kind} ${[...names].join(', ')}`).join('; ')}` : counts;
}

// A log nobody can read says nothing of the run, so every count is unknown, the unread log is what the user is owed, and a
// restart is the safe answer - never 'nothing renamed, nothing owed'.
const unreadLines = ({ file, why }: LogInput): string[] => [
    `warn: ${WARN_MARK} the install log ${file} could not be read (${why}) - what this update renamed, pruned and left to do is not known`,
    'renamed: unknown', 'pruned: unknown', 'retired-kept: unknown', 'owed: 1', 'restart: yes',
];

export function logLines(input: LogInput): string[]
{
    const { text, hooks, running, snapshot } = input;
    if (text === null) return unreadLines(input);
    const lines = text.split('\n');
    const warned = lines.filter((line) => line.includes(WARN_MARK));
    const otherRelease = Boolean(running && snapshot && running !== snapshot);
    const hooksLive = Boolean(running) && running === snapshot && input.pluginRoute;
    const restart = [...SESSION_CHANGED, ...ROOT_MOVED].some((re) => re.test(text)) || otherRelease || (hooks > 0 && !hooksLive);
    return [
        ...warned.map((line) => `warn: ${line.trim()}`),
        tallyLine('renamed', lines, RENAMED_LINE_RE, false),
        tallyLine('pruned', lines, PRUNED_LINE_RE, true),
        retiredKeptLine(lines),
        // Every `!!` line is a thing the user still has to act on: the close says so and does not call the run finished.
        `owed: ${warned.length}`,
        `restart: ${restart ? 'yes' : 'no'}`,
    ];
}
