// The shapes of the session surface map.

/** What a JSON file read from disk holds: the shape is the file's, not the type's. */
export type Json = ReturnType<typeof JSON.parse>;
/** `readJson`'s answer: the parsed value, the parse error, or a flag for a file that is not there. */
export interface JsonRead { value?: Json; error?: string; missing?: true }
/** One settings layer the session merges: its scope and file, and what reading the file gave. */
export interface Layer extends JsonRead { scope: string; file: string }
export interface Account { dir: string; accountFile: string; plugins: string }
/** The names this repo ships, so an installed copy reads as the stack's and anything else as the project's own. */
export interface Inventory { skills: Set<string>; rules: Set<string>; generated: Set<string>; plugins: Set<string> }
interface PluginMissing { name: string; market: string; missing: true }
export interface PluginFound
{
    name: string; market: string; missing?: undefined; root: string; version: string; skills: string[]; commands: string[];
    commandNames: Record<string, string>; agents: string[]; hooks: Json[]; servers: Json; lsp: Json;
}
export type Plugin = PluginMissing | PluginFound;
export interface MemoryFile { source: string; chars: number; note: string; text?: string }

/** A loader marker's first line, read: the member, its size, the session and the actor, and when the file was written. */
export interface Marker { member: string; chars: number; session: string; actor: string; unsent: string[]; at: number }
export interface Member { member: string; actor: string; parts: number; chars: number; unsent: string[] }

/** The options `surface` reads; `main` fills them from the command line, so a flag's value is text. */
export interface SurfaceOptions
{
    configDir?: string | undefined; env?: NodeJS.ProcessEnv; home?: string; inventory?: Inventory; withUser?: boolean; runHooks?: boolean;
    window?: string | number | undefined; listingFraction?: string | number | undefined; model?: string | undefined;
}

/** Where hooks come from (a settings layer or a plugin). */
export interface HookSource { owner: string; label: string; map: Json; pluginRoot?: string | undefined; pluginData?: string | undefined }
/** One hook as the map lists it. */
export interface Hook
{
    event: string; matcher: Json; owner: string; label: string; type: string; command: string; args: string[] | null; timeout: Json;
    script: string; pluginRoot: string | undefined; pluginData: string | undefined;
}
export interface HookContext { tmp: string; env: NodeJS.ProcessEnv; projectRoot: string; base: Record<string, string>; model: string | undefined }
/** How a hook is started: node on a script, a command with its arguments, or a shell line. */
export type HookStart = { how: 'node' | 'command'; command: string; args: string[] } | { how: 'shell'; command: string };
/** What one hook run answered: skipped, timed out, or its status, time, injected text and decision. */
export type HookRun =
    | { skipped: `type ${string} - not run`; timedOut?: undefined }
    | { skipped?: undefined; timedOut: true; ms: number; seconds: number }
    | { skipped?: undefined; timedOut?: undefined; status: number | null; ms: number; context: string; decision: string };
export interface Snapshot { project: Map<string, string>; account: Map<string, string> }
export interface Writes { project: string[]; stray: string[] }

/** One line of the map; `counted: false` leaves its characters out of the totals. */
export interface Row
{
    loadPoint: string; owner: string; source: string; chars: number; note: string; loader?: boolean; listing?: 'skill' | 'agent';
    seat?: boolean; hook?: boolean; run?: string; counted?: boolean;
}
export interface Flag { kind: string; detail: string }
export interface SkillEntry { file: string; owner: string; name: string; listed: string; fm: string; body: string; source: string }
export interface AgentEntry { file: string; owner: string; name: string; listed: string; fm: string; body: string }
export interface Server { name: string; tool: string; owner: string; scope: string; spec: Json; note?: string; pluginRoot?: string }
/** A text the map counts as sent to the model: a memory file, a rule or a hook's output. */
export interface Injection { path: string; text: string; loader?: boolean }
export interface RuleFile { file: string; owner: string; loader?: true }
export interface RuleText { owner: string; source: string; text: string; loader: boolean }
/** One hook run the probe makes: the event, the matcher value it fires on, and the payload. */
export interface ProbeRun { event: string; value: string; point: string; payload: Record<string, unknown>; label?: string }

/** What a stage of the map adds to it. */
export interface Part { rows: Row[]; flags: Flag[]; notMeasured: string[] }
/** What the settings layers say together. */
export interface Settings { deniedAgents: Set<string>; overrides: Record<string, unknown>; maxDesc: number; approvedServers: Set<string> }
/** Everything the map is computed from, read once; `part` holds the rows and flags the reading itself gave. */
export interface Install
{
    projectRoot: string; account: Account; layers: Layer[]; settings: Settings; memory: MemoryFile[]; rules: RuleText[]; skills: SkillEntry[]; agents: AgentEntry[];
    hookSources: HookSource[]; servers: Server[]; hiddenServerTools: Set<string>; part: Part;
}
export interface Totals
{
    perLoadPoint: Record<string, number>; sessionStartByOwner: Record<string, number>;
    skillListing: { chars: number; entries: number; manualOnly: number; budget: number | null; status: string };
    agentListing: { chars: number; entries: number; denied: number };
    alwaysOnCap: number | null; window: number;
}
export interface Surface { project: string; rows: Row[]; flags: Flag[]; totals: Totals; notMeasured: string[]; writes: Writes; members: Member[] }
