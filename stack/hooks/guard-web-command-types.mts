// The web-command guard's shapes. Nothing here runs.

// The three ways a command runs text it did not write as code.
export type CriticalKind = 'download-run' | 'clipboard-run' | 'encoded-run';

// What riskOf names: a critical kind, or a persistence step that is not critical on its own.
export type RiskKind = CriticalKind | 'persistence';

export type Env = NodeJS.ProcessEnv;

// A hook payload as Claude Code sends it: only the members this guard reads, each checked where it is used.
export interface Payload
{
    session_id?: unknown;
    agent_id?: unknown;
    tool_name?: unknown;
    tool_input?: unknown;
    tool_response?: unknown;
    [key: string]: unknown;
}

// What one record call keeps of a web result: its risky lines, or every line of a lure page.
export interface WebRecord
{
    version: 1;
    at: number;
    source: string;
    lure: boolean;
    lines: string[];
}

// A step the computer-use route took toward a terminal: a terminal app was opened, or a launcher was.
export type MarkKind = 'terminal' | 'launcher';

export interface WebMark
{
    version: 1;
    at: number;
    mark: MarkKind;
}

// One session's state files, merged: records and marks, oldest first.
export interface WebState
{
    records: WebRecord[];
    marks: WebMark[];
}

// A stored line that a command repeats: from a lure page, or a risky line of any page.
export interface LineHit
{
    kind: 'risky' | 'lure';
    line: string;
    source: string;
    at: number;
}

// The guard's one door to the state files. `read` never throws; `record` and `mark` write nothing where canWrite is false.
export interface WebIo
{
    canWrite: boolean;
    read: (session: string) => WebState;
    record: (session: string, record: WebRecord) => void;
    mark: (session: string, mark: WebMark) => void;
}

// What the shell row hands back to block a call: the class (a critical act, in this task), the label in the text's
// brackets, and the text.
export interface Block
{
    cls: 'critical';
    kind: string;
    text: string;
}

// The shell row's options: `unread` says the call's text was cut short, so the reader has not seen all of it.
export interface ShellOptions
{
    unread?: boolean;
}
