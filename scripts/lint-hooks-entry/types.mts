// The shapes of lint check 48 (scripts/lint-hooks-entry/).

/** One launch of a hook, as the plugin manifest writes it. */
export interface Launch
{
    command?: unknown;
    args?: unknown;
}

/** The manifest's hooks block: an event's groups, each with its launches. */
export type LaunchesByEvent = Record<string, readonly { hooks: readonly Launch[] }[]>;

/** A dispatcher, by its file, and the hook files its one process runs. */
export type Riders = Record<string, readonly string[]>;
