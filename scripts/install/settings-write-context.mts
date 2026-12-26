// The context of one writeSettings call (settings-write.mts): what its passes in settings-write-steps.mts, settings-write-seeds.mts,
// settings-write-rules.mts and settings-write-shared.mts read and change, as one type. writeSettings makes one object of it a call.
import type { WriteOptions, Settings, Rows, Env, Log, Report } from './settings-types.mts';

type Variables = typeof import('./variables.mts');
type Ledger = NonNullable<WriteOptions['ledger']>;

export type SettingsWriteContext = {
    /** the name of the file this run writes, in every log line */
    readonly label: string;
    data: Settings;
    changed: boolean;
    log: Log;
    readonly note: Log;
    readonly report: Report | null;
    readonly catalog: NonNullable<WriteOptions['catalog']>;
    readonly migrations: NonNullable<WriteOptions['migrations']>;
    readonly renamed: WriteOptions['renamed'];
    readonly onDisk: WriteOptions['onDisk'];
    readonly docsVersioning: WriteOptions['docsVersioning'];
    readonly memory: WriteOptions['memory'];
    readonly agents: WriteOptions['agents'];
    readonly denySpecs: string[];
    readonly mcpOff: string[];
    readonly dropEmptyApprovals: boolean;
    /** the seats whose `Agent(<core>:<seat>)` row is the stack's to remove: those named, and every old name a seat was renamed from */
    readonly seatRows: string[];
    readonly ledger: Ledger;
    /** the last run's ledger (R10), or null with no stamp or one from before it */
    readonly prior: NonNullable<Ledger['prior']> | null;
    /** the last run's env rows for this file */
    readonly hereRows: Rows;
    /** the hook wirings the release writes, whatever this run's selection wires */
    readonly releaseIds: Set<string>;
    /** the variables module where this run keeps the stack's variables in variables.json, or null where they stay in this file */
    readonly vars: Variables | null;
    readonly MOVED: Set<string>;
    readonly renameFrom: Set<string>;
    readonly renameTo: Map<string, string>;
    /** the held variables file is there and gives no values */
    readonly heldUnread: boolean;
    /** this file's own env block, before the values of variables.json join it; the passes that set keys aside change it in place */
    readonly settingsEnv: Env;
    readonly carried: Env;
    readonly childEnv: WriteOptions['childEnv'];
    readonly memberEnv: Env;
    readonly inheritedEnv: WriteOptions['inheritedEnv'];
    /** the machine's own overrides, set aside from the env passes (Ruling 12), or null */
    overlay: Env | null;
    readonly overrides: Set<string>;
};
