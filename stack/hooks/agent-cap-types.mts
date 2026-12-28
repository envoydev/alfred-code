// agent-cap-types.mts - the shapes of the agent cap (agent-cap.mts): the registry of one session, an entry file and its body, and the count.
// Types only: nothing here runs, so no hook loads this file.
export type Env = NodeJS.ProcessEnv;
export type Payload = Record<string, unknown>;
export type Probe = (kind: string, reason: string) => void;
export interface Registry { dir: string; sid: string; transcript?: string }
export interface EntryBody { type?: string; at?: number; parent?: string; transcript?: string; stop?: number; asked?: boolean; tool_use_id?: string; running?: number; cap?: number }
export interface Entry { kind: string; id: string; name: string; file: string; body: EntryBody | null; activity?: number }
export type LiveEntry = Entry & { body: EntryBody };
export interface Count { running: number; types: string[]; counted: Set<string>; live: LiveEntry[] }
