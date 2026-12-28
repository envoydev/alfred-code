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

// What a row hands back to block a call: the class (a critical act, or a route that has a safe way round), the label in the
// text's brackets, and the text.
export interface Block
{
    cls: 'critical' | 'route';
    kind: string;
    text: string;
}

// What the screen row finds in one computer-use call or batch: the worst class (route over critical over none), the label of
// that verdict, and the marks the call earns - each kind once, in the order its newest action wrote it.
export interface ScreenVerdict
{
    cls: 'critical' | 'route' | null;
    kind: string;
    marks: MarkKind[];
}

// Whether a note path, as a command writes it, is inert: nothing runs or loads what is there. It reads the disk.
export type NoteCheck = (target: string) => boolean;

// The note reader's shapes: one simple command of its text, and a heredoc a note write opens.
export interface Statement { words: string[], redirects: Array<{ op: string, word: string }> }
export interface NoteHeredoc { tag: string, strip: boolean }

// The shell row's options: `unread` says the call's text was cut short, so the reader has not seen all of it.
export interface ShellOptions
{
    unread?: boolean;
    // The call is the Bash tool's own, so a command that only writes a note may be read as one.
    notes?: boolean;
    // The command is AppleScript (macos-mcp's `Shell` in `osascript` mode): its string bodies are judged, not the text itself.
    appleScript?: boolean;
}

// What one screen action is judged as: the class and its label, or nothing.
export type Found = { cls: 'critical' | 'route'; kind: string } | null;

// What an action reads: the tool without its `app_` prefix, whether it was aimed at one app, and its fields.
export interface Action { base: string; scoped: boolean; fields: Record<string, unknown> }
// What the judge carries from one action to the next: the state, the clock and the marks this call has earned so far.
export interface Context { state: WebState; now: number; earned: MarkKind[] }

// One state file of a session: its name, the time its name carries, and whether it is a mark.
export interface StateFile { name: string; ms: number; mark: boolean }

// Where a phrase or a key stands in a page's text, and a word of a PowerShell statement with its place.
export interface Span { start: number; end: number }
export interface Token { text: string, at: number }
