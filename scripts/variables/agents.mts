// The agents choice as the installer reads it: the listing of `variables.js agents`, and the line each value no reader accepts gets.
import path from 'node:path';
import { agentsPlace, agentsView } from '../install/agents-mine.mts';
import { agentsDataRoot } from '../install/agents-read.mts';
import type { AgentsShown } from './types.mts';
import { isDirectory } from '../core/disk-reads.mts';

/** The read a line about the choice is made from - the team's where a developer holds a value beside it - and one `!!` line per invalid value, its file named. */
export function agentsProblems(root: string, dataRoot: string, shown: AgentsShown): { read: AgentsShown['full']; problems: string[] }
{
    const read = shown.team && (shown.mine || shown.mineUnread) ? shown.team : shown.full;
    const problems = [read, shown.mine].flatMap((r) => (r && r.error !== '' ? [`!! ${r.error} (in ${agentsPlace(root, dataRoot, r)})`] : []));
    return { read, problems: [...new Set(problems)] };
}

/** The lines of `variables.js agents`, from the one read the installer makes (`readAgents`): a walk shows what an install or an update will read. */
export function agentsListing(projectRoot: string, env: NodeJS.ProcessEnv): string[]
{
    const dataRoot = agentsDataRoot(projectRoot);
    const { shown, lines } = agentsView(projectRoot, { configDir: env.CLAUDE_CONFIG_DIR, dataRoot });
    const { problems } = agentsProblems(path.resolve(projectRoot), dataRoot, shown);
    // The unread notes stay last.
    const notes = lines.findIndex((line) => line.startsWith('variables:'));
    const at = notes < 0 ? lines.length : notes;
    // Configure's ask keys on this: the plain line can show an account value while the team key is absent.
    const key = shown.keyUnknown ? 'unknown' : shown.team?.saved ? 'set' : 'absent';
    return [
        ...lines.slice(0, at), ...problems, ...lines.slice(at),
        `cursor-folder: ${isDirectory(path.join(projectRoot, '.cursor')) ? 'yes' : 'no'}`,
        `team-file: ${shown.team ? `yes - key ${key}` : 'no'}`,
    ];
}
