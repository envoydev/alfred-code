// The values `/alfred-code:status` step 2 reads, as plain data: the effects file gathers them, the rows file turns them into the table.
export type PluginRead =
    | { state: 'no-cli' }
    | { state: 'not-listed' }
    | { state: 'listed'; version: string; market: string; scope: string; enabled: boolean };

export type WorkspaceRead =
    | { state: 'ok'; lines: string[]; own: number; ignored: number; gone: number; /** Why `children` gave no count, when it failed. */ goneWhy?: string }
    | { state: 'unavailable'; why: string };

export type PlansRead =
    | { state: 'no-engine' }
    | { state: 'unavailable'; why: string }
    | { state: 'ok'; list: string[]; problems: string[] };

export interface GeneralInput
{
    /** The text of the install stamp, or null where there is none. */
    stamp: string | null;
    plugin: PluginRead;
    /** The stack view of the settings `env`: settings.json with settings.local.json laid over it. */
    env: Record<string, string>;
    workspace: WorkspaceRead;
    plans: PlansRead;
}
