// layout-agents.mts - the saved agents value and the two experience values as text: the parse, the bound, and the form a line shows each in. Pure; the
// read is layout-variables.mts agentsOf. Part of the layout engine, copied beside layout.mts (HOOK_ENGINES); layout.mts re-exports what others read.
import { AGENTS_DEFAULT, AGENTS_KEY, AGENTS_SHOWN, AGENTS_VALUES, CONTROL_CHAR, EXPERIENCE_MAX, EXPERIENCE_UNKNOWN } from './layout-variables-constants.mts';
import { VARIABLES_FILE } from './layout-variables-json.mts';
import type { AgentsRead } from './layout-types.mts';

// A value is named in an error only when it is letters, commas and spaces up to 40 characters; any other shows by its length, so no
// free text, newline or secret is echoed. The one form for the reader, the installer's flag, the plan command and `variables.js set`.
export const shownAgents = (raw: string): string => (AGENTS_SHOWN.test(raw) ? `'${raw}'` : `(${raw.length} chars)`);
/** Why a text is no experience value, or null: one line, 1 to 200 characters, no control character. profile-json.mts of habits-dev-time holds the same rule. */
export function experienceProblem(value: unknown): string | null
{
    if (typeof value !== 'string' || value.trim() === '') return 'it holds no text';
    if (CONTROL_CHAR.test(value)) return 'it holds a line break or a control character';
    const length = [...value].length;
    return length > EXPERIENCE_MAX ? `it has ${length} characters, over ${EXPERIENCE_MAX}` : null;
}
/** The one form a report shows an experience value in: its length, `unknown` or `absent`, never the text. */
export const experienceShown = (value: string): string => (value === '' ? 'absent' : value === EXPERIENCE_UNKNOWN ? value : `set (${[...value].length} chars)`);
const agentsRead = (value: string, saved: boolean, error: string, from: string): AgentsRead =>
    ({ value, claude: value.includes('claude'), cursor: value.includes('cursor'), saved, error, from });
export function parseAgents(raw: string | undefined): AgentsRead
{
    if (raw === undefined || raw.trim() === '') return agentsRead(AGENTS_DEFAULT, false, '', '');
    if (AGENTS_VALUES.includes(raw)) return agentsRead(raw, true, '', '');
    // The model reads the error, so a value that is long or holds other characters shows by its length, never quoted.
    return agentsRead(AGENTS_DEFAULT, true, `${AGENTS_KEY} is ${shownAgents(raw)} - it takes claude, cursor or claude,cursor`, '');
}
export function agentsLine(read: AgentsRead): string
{
    if (read.error !== '') return `agents: invalid - ${read.error}; read as ${AGENTS_DEFAULT} until fixed`;
    return read.saved ? `agents: ${read.value} (saved)` : `agents: ${AGENTS_DEFAULT} (default - both)`;
}
/**
 * The two lines of a team project where the developer holds a value of their own: theirs, then the team's. `ownFile` names the
 * checkout's variables file; settings.json reads as 'env', and any other place is a workspace member.
 */
export function agentsBothLines(mine: AgentsRead, team: AgentsRead, o: { ownFile?: string } = {}): string[]
{
    const first = mine.error !== '' ? agentsLine(mine) : `agents: ${mine.value} (yours, .claude/settings.local.json)`;
    if (team.error !== '') return [first, agentsLine(team).replace(/^agents:/, 'team:')];
    if (!team.saved) return [first, `team: absent - read as ${AGENTS_DEFAULT}`];
    const place = team.from === 'own' ? o.ownFile ?? `.alfred/${VARIABLES_FILE}` : team.from === 'env' ? '.claude/settings.json' : team.from;
    return [first, `team: ${team.value} (${place})`];
}
