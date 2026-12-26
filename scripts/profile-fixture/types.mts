// The shapes of the profile fixture (scripts/profile-fixture/).

/** File texts by their path in the project. */
export type Files = Record<string, string>;
export type Print = (line: string) => void;

/** The keys of meta/recommendations.json the fixture reads: the always seed and each stack's, each layer a list of names. */
export interface Recommendations
{
    always?: Record<string, unknown>;
    stacks?: Record<string, Record<string, unknown>>;
}
export interface FixtureOptions
{
    exportDir?: string | undefined;
    scope?: string | undefined;
    dryRun?: boolean;
    out?: Print;
}

/** Where one fixture's parts sit; `source` is the export it installs from. */
export interface FixturePaths
{
    base: string;
    project: string;
    account: string;
    home: string;
    source: string;
    log: string;
    raw: string;
    selection: string;
}
export type Fixture = { profile: string } & Pick<FixturePaths, 'project' | 'account' | 'home' | 'source' | 'log' | 'selection'>;

/** One external command: its name in a failure, the program and its arguments. */
export interface Step
{
    name: string;
    program: string;
    args: readonly string[];
}
export interface StepPlace
{
    cwd: string;
    env: NodeJS.ProcessEnv;
    log: string;
}
