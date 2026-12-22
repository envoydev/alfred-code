// alfred-code-context.mts - the locals of the installer's main that its lifted steps read or write, as one type (Rule L of the file-splits plan, task H8).
// Nothing here is a value: main makes one object of this type per call and passes it to every step.

import type * as selection from './selection.mts';
import type * as workspace from './workspace.mts';
import type { readJson } from './json-file.mts';
import type { Args, Cli, Ctx, DataInfo, droppedByDrop, Effective, Env, Homes, Ledger, LinkRow, Lists, Log, MainIo, Manifest, PickLists, Records, Resolved, Routes, Rt, SkillTest } from './alfred-code-types.mts';
import type { flatSeatRecords } from './alfred-code-copy.mts';
import type { AgentsChoice } from './agents-step.mts';
import type { UnreadVariables } from '../../stack/hooks/layout-variables.mts';

export type InstallerContext = {
    env: Env;
    out: MainIo['out'];
    rt: Rt;
    failures: number;
    args: Args;
    home: string;
    configDir: string;
    cliEnv: Env;
    accountFile: string;
    projectRoot: string;
    claudeDir: string;
    mcpFile: string;
    dataInfo: DataInfo;
    backupDirs: string[];
    claudeBroken: string | null;
    hasClaude: boolean;
    cli: Cli;
    refreshed: Set<string>;
    market: string;
    marketSeen: Ctx['marketSeen'];
    resolved: Resolved;
    stampFile: string | null;
    manifest: Manifest;
    legacyUnstamped: boolean;
    priorLedger: Ledger | null;
    cliScope: string;
    routes: Routes;
    routeKeyWrite: string | null;
    leavingLocal: boolean;
    docsReseed: string | null;
    lists: Lists;
    picked: Set<string> | null;
    stampPicks: Set<string> | null;
    carriedPicks: PickLists | null;
    listing: Effective | null;
    dropEntries: ReturnType<typeof droppedByDrop>;
    leftOut: ReturnType<typeof selection.leftOut>;
    always: ReturnType<typeof readJson>;
    answered: { hooks: boolean; agents: boolean; };
    formerSaid: Set<string>;
    renaming: { renamed: Manifest['renamed'], log: Log, said: Set<string>, owed: Map<string, string> };
    wsPrep: ReturnType<typeof workspace.prepare>;
    agentRecord: Ctx['agentRecord'];
    homes: Homes;
    report: Ctx['report'];
    said: Set<string>;
    flatSeats: ReturnType<typeof flatSeatRecords> | null;
    skillsDir: string;
    agentsDir: string;
    rulesDir: string;
    heldTwice: string[];
    recorded: LinkRow[];
    child: Ctx['child'];
    skillCheck: SkillTest;
    records: Records;
    userAdds: string[];
    userDrops: string[];
    readBlind: boolean;
    installedBefore: string[] | null;
    defaultText: string | null;
    defaultStacks: string[];
    defaultEvidence: string[];
    defaultSurface: boolean;
    keptByDefault: boolean;
    /** The run's choice of agents (agents-step.mts) and whether its mark is owed to the stamp. */
    agents: AgentsChoice;
    agentsAsked: boolean;
    /** git tracks the project's variables file, so `agents` is the team's read and a developer's own value serves beside it. */
    agentsTeam: boolean;
    /** This run's --agents-mine answer once it passed its checks: a literal, 'remove', or null. */
    agentsMine: string | null;
    /** What serves this developer: `agents`, or their own choice in a team project. */
    agentsServed: AgentsChoice;
    /** settings.local.json held a value of the developer's own as the run began. */
    agentsOwnHeld: boolean;
    /** A variables file the run cannot read or parse left the saved choice unknown: both are served and nothing is removed for either. */
    agentsUnread: boolean;
    /** Why the developer's served value is unknown this run, or '' (agents-mine.mts). */
    agentsDoubt: import('./agents-mine.mts').AgentsDoubt;
    /** Whether the instruction files keep their names this run, and a name answer was taken out for it (agents-step.mts). */
    nameHold: import('./agents-mine.mts').NameHold;
    /** The project's variables file where it is there and gives no values: no variable is taken from the defaults in its place. */
    heldUnread?: UnreadVariables | null | undefined;
    /** Set when --auto-compact is held back (agents-step.mts, or the layers' variables step): the mode file is left as it is. */
    compactHeld?: boolean | undefined;
    answeredEnv?: string[] | undefined;
};
