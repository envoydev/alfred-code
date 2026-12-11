// The commit gate's wip pass: the facts it is decided from (stack-auto-run plan, task 4). Types only.

// What the gate reads from the command, the repo and the session, never from a variable the model can set.
export interface WipFacts
{
    autoRun: boolean;          // a live auto-run stamp names this session
    away: boolean;             // the user's newest typed row is old, and the transcript was read
    branch: string | null;     // the branch HEAD names now, read before the command runs; null on a detached HEAD
    recorded: string[];        // the branches this session's `plan-status.js fail --wip-branch` recorded
    argv: string[];            // the commit call's words after `commit`
    othersOnlyAdd: boolean;    // the rest of the command is plain `git add` calls in this repo, and nothing else
}

// One git call of the command as the shell reader gives it - the fields the pass reads.
export interface WipCall
{
    at?: number | undefined;      // where the `git` word starts in the command text
    subAt?: number | undefined;   // where the verb word starts
    sub: string | null;
    argv: string[];
    dirs: unknown[];
    config: unknown[];
    configEnv: unknown[];
    gitDir?: unknown;
    workTree?: unknown;
    opaque?: boolean | undefined;
    xargs?: boolean | undefined;
}
