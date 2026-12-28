// The shapes of the library check: a stamp and its copies, the rows the check returns, and the facts the layout rows judge.

export type Env = Record<string, string | undefined>;
// The kinds of copy a stamp lists, by its own key.
export type CopyKind = 'skills' | 'agents' | 'rules';
export type LinkedKind = 'skills' | 'agents';

// What the stamp recorded of each kind: a name to the hash its copy held when it was written.
export interface Library
{
    skills: Record<string, string>;
    agents: Record<string, string>;
    rules: Record<string, string>;
}
export interface LibraryStamp extends Library
{
    version: string;
    invalid: number;
}

export interface CheckInput
{
    project: string;
    source: string | null;
    configDir: string | null | undefined;
}
// One stamped copy as the disk has it: the hash it holds now, the hash the running stack would write (null where no source
// was named, or where the copy is not the recorded one), and whether the account holds a skill of that name.
export interface CopyFact
{
    kind: CopyKind;
    name: string;
    recorded: string;
    have: string | null;
    shipped: string | null;
    shadowed: boolean;
}
// The `skillOverrides` of a project: a name to its mode, the local file's value before the shared one's.
export interface Overrides
{
    settings: Record<string, unknown>;
    local: Record<string, unknown>;
}
export interface CheckRow
{
    kind: string;
    name: string;
    state: string;
    mode?: unknown;
    shadowedByAccount?: boolean;
}
export interface RefusedSkill
{
    skill: string;
    mode: unknown;
}
export interface RuleText
{
    name: string;
    text: string;
}
export interface BlockedRow extends RefusedSkill
{
    rules: string[];
}
export interface CheckResult
{
    version: string;
    sourceVersion: unknown;
    rows: CheckRow[];
    invalid: number;
    stale: boolean;
    moved: boolean;
    blocked: BlockedRow[];
    unrecorded: string[];
    layout: LayoutRow[];
}

export interface LayoutRow
{
    row: string;
    path: string;
    why: string;
    note: boolean;
}
export interface RuleFacts
{
    picked: string[];
    hasText: string[];
    onDisk: Record<string, 'marked' | 'unmarked'>;
    exempt: string[];
    // False where ALFRED_CODE_AGENTS leaves Claude Code out: a marked file is then left over from an earlier run, not an unpicked rule.
    claudeServed?: boolean;
}
interface LinkEntry
{
    link: boolean;
    live: boolean;
    intoStore: boolean;
    listed: boolean;
}
export interface LinkFacts
{
    expected: string[];
    picked: string[];
    onDisk: Record<string, LinkEntry>;
}
export interface DenyFact
{
    file: string;
    seat: string;
}
export interface ExcludeFacts
{
    missing: number;
    stale: number;
}
export interface LayoutFacts
{
    rules: RuleFacts | null;
    links: { skills: LinkFacts | null; agents: LinkFacts | null };
    denies: DenyFact[];
    excludes: ExcludeFacts | null;
    sharedRepo: string | null;
}

export interface LayoutInput
{
    project: string;
    source: string | null;
    own: string | null;
    stamp: Library;
    env: Env;
}
export interface Picks
{
    own: string[];
    member: string[];
}
