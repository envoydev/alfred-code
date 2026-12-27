// The permission-park hook's shapes. Nothing here runs.

// A PermissionRequest payload as it arrives, no member checked, and the environment it is read with.
export type Payload = Record<string, unknown>;
export type Env = NodeJS.ProcessEnv;

// What the decision says: nothing (the prompt shows as today), answer the prompt with an allow, or park the call.
export type ParkVerdict = 'none' | 'allow' | 'park';

// One settings scope as read: text, null where the file is missing, false where it exists and cannot be read.
export interface SettingsSource
{
    file: string;
    text: string | null | false;
}

// Everything the decision needs, gathered by the effects file. Each member is read once, so the decision stays pure.
export interface ParkFacts
{
    mode: string | null;            // payload permission_mode; null when absent
    tool: string;
    input: unknown;                 // payload tool_input, unvalidated
    cwd: string;                    // absolute
    agent: boolean;                 // payload agent_id present
    autoRun: boolean;               // prelude autoRunFor(payload)
    away: boolean;                  // prelude userAway(payload) and not heardLately(payload) - never guard level low
    level: string;                  // prelude guardLevel(env)
    walk: boolean;                  // prelude pluginWalkNow(payload) !== ''
    askRule: boolean;               // askRuleIn over every scope
    root: string;                   // real path of the project root
    pluginFolder: boolean;          // root holds .claude-plugin/plugin.json
    dataRoot: string;               // absolute real path (layout.dataRoot, ALFRED_CODE_DATA_PATH honoured)
    awarenessDir: string | null;    // <docs root>/awareness, real path, when outside dataRoot
    accountSkills: string;          // <config dir>/skills, real path
    settingsTargets: readonly string[]; // the settings files, real paths: a link's target is where the settings are
    scripts: Record<string, string> | null;   // root package.json scripts; null missing or unparseable
    runBook: string[][];            // allowed run book commands, each [name, ...argv]
    credential: (abs: string) => boolean;     // the secret guard's by-name test
    real: (abs: string) => string;            // real path; a missing tail kept under its nearest existing parent's real path
    localBranch: (name: string) => boolean;   // refs/heads/<name> exists
    isDir: (abs: string) => boolean;          // the path is a folder (a stat that follows links); a throw or a non-boolean parks
}

// A read verb's flags as an allow list: the exact long flags, a cluster made only of the short letters, and the flags that
// take the next word as a value, each with the pattern that value must match. Any other flag parks.
export interface FlagSpec
{
    long: readonly string[];
    cluster: RegExp;
    values: Readonly<Record<string, RegExp>>;
}

// One command of a shell call: its name as the reader gives it (no folder, lower case), its name as written, and its words.
export interface Call
{
    name: string;
    rawName: string;
    argv: string[];
    raw: string[];
}
