// The shapes of the walk-answers record (scripts/walk-answers/): what the setup walks keep of the user's answers.

// The stack set the user confirmed, and the day they did.
export interface ConfirmedStacks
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
