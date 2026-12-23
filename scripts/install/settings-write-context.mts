// settings-write-context.mts - the locals of writeSettings that its lifted functions and runs read, as one type (Rule L of the file-splits plan, task H6).
// A part of settings-write.mts, whose writeSettings they were lifted out of. It holds no state of its own: writeSettings makes one object of this type per call.
// Nothing here is a value.
import type { WriteOptions, Settings, Rows, Env, Log } from './settings-types.mts';

type Variables = typeof import('./variables.mts');
type Layout = typeof import('../../stack/hooks/layout.mts');
type Ledger = NonNullable<WriteOptions['ledger']>;

export type SettingsWriteContext = {
    carried: Env;
    catalog: NonNullable<WriteOptions['catalog']>;
    denySpecs: string[];
    docsVersioning: WriteOptions['docsVersioning'];
    dropEmptyApprovals: boolean;
    hereRows: Rows;
    label: string;
    log: Log;
    mcpOff: string[];
    migrations: NonNullable<WriteOptions['migrations']>;
    prior: NonNullable<Ledger['prior']> | null;
    renameFrom: Set<string>;
    renameTo: Map<string, string>;
    settingsEnv: Env;
    vars: Variables | null;
    MOVED: Set<string>;
    overrides: Set<string>;
    acwPrior: Rows | null;
    deny: string[] | null;
    ledger: Ledger;
    NEVER_CHAINED: Layout['MEMBER_NEVER'];
    childEnv: WriteOptions['childEnv'];
    data: Settings;
    memberEnv: Env;
    inheritedEnv: WriteOptions['inheritedEnv'];
    overlay: Env | null;
    memory: WriteOptions['memory'];
    agents: WriteOptions['agents'];
    changed: boolean;
    memOwned: boolean;
    /** The held variables file is there and gives no values. */
    heldUnread: boolean;
};
