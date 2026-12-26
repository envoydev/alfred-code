// The shapes of the walk-answers record (scripts/walk-answers/): what the setup walks keep of the user's answers.
import type { COMMANDS } from './constants.mts';

// The stack set the user confirmed, and the day they did.
interface ConfirmedStacks
{
    set: string[];
    at: string;
}

// `leftRows` holds the sha1 of each check row the user left, `runHere` each session id whose fresh-session ask the
// user answered 'Run here'.
export interface WalkAnswers
{
    stacks: ConfirmedStacks | null;
    leftRows: string[];
    runHere: string[];
}

export type Env = Record<string, string | undefined>;
export type Out = (line: string) => void;
/** One parsed call: the record's root and the one answer it checks or records. */
export interface Args { command: (typeof COMMANDS)[number], root: string, found?: string, rows?: string, runHere?: string }
