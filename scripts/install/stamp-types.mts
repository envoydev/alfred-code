// The shapes the install stamp and its ledger use.
export type HashByFile = Record<string, Record<string, string>>;
export type DenyRow = { file: string, entry: string };
export type HookRow = { file: string, hook: string, id: string };
export type Ledger = { env: HashByFile, deny: DenyRow[], hooks: HookRow[], mcp: Record<string, string>, mcpAt: HashByFile, files: Record<string, string>, settings: HashByFile, account?: HashByFile, workspaceMcp?: HashByFile, workspaceWrap?: HashByFile };
export type LedgerRead = { env: HashByFile | null, deny: DenyRow[] | null, hooks: HookRow[] | null, mcp: Record<string, string> | null, mcpAt: HashByFile | null, files: Record<string, string> | null, settings: HashByFile | null, account?: HashByFile, workspaceMcp?: HashByFile, workspaceWrap?: HashByFile };
export type StoodDown = { scope: string, spec: string };
export type McpDenied = { scope: string, name: string };
export type LinkRow = { path: string, kind: string, hash?: string | undefined };
type LibraryHashes = { skills?: Record<string, string | null> | undefined, agents?: Record<string, string | null> | undefined, rules?: Record<string, string | null> | undefined };
export type StampSource = { sha: string, repoUrl: string, ref: string, dir: string };
export type StackNamesShape = { hooks: Set<string>, skills: Set<string>, agents: Set<string>, rules: Set<string>, renamedSkills: Record<string, string>, renamedAgents: Record<string, string> };
/** The fields of the stamp text, as renderStamp lays them out. */
export type StampFields = {
  repoUrl: string,
  ref: string,
  sha: string,
  version: string,
  installed: string,
  installedMs?: number | undefined,
  action: string,
  scope: string,
  initialised?: string | undefined,
  hooks: string[],
  hooksRoute?: string | null | undefined,
  seatsRoute?: string | null | undefined,
  alwaysRules: string[],
  picked?: { skills?: string[] | undefined, agents?: string[] | undefined } | undefined,
  stoodDown?: StoodDown[] | undefined,
  mcpDenied?: McpDenied[] | undefined,
  toolIgnores?: Record<string, string> | undefined,
  library?: LibraryHashes | undefined,
  ledger?: Partial<Ledger> | null | undefined,
  data?: { secrets?: { by: string | null } | null } | null | undefined,
  instructionsFile?: string | undefined,
  ownPicks?: string[] | null | undefined,
  ownEnv?: string[] | null | undefined,
  instructionsBoth?: string | undefined,
  memoryLift?: string | undefined,
  untrackTold?: string[] | undefined,
  answeredEnv?: string[] | undefined,
  toldTracked?: string[] | undefined,
  createdDirs?: string[] | undefined,
  links?: LinkRow[] | undefined,
  memberPicks?: string[] | undefined,
  keptOnly?: string[] | undefined,
  cursorRules?: Record<string, string> | undefined,
};
/** What writeStamp takes: the fields renderStamp lays out, in the shape the installer holds them. */
export type WriteStampOptions = {
  source: StampSource | null | undefined,
  action: string,
  scope: string,
  configDir?: string | undefined,
  projectRoot: string,
  hooksCatalog?: Array<string | { file?: unknown }> | null | undefined,
  hooksRoute?: string | null | undefined,
  seatsRoute?: string | null | undefined,
  picked?: StampFields['picked'],
  stoodDown?: StampFields['stoodDown'],
  mcpDenied?: StampFields['mcpDenied'],
  toolIgnores?: StampFields['toolIgnores'],
  library?: StampFields['library'],
  ledger?: StampFields['ledger'],
  data?: StampFields['data'],
  initialised?: string | undefined,
  instructionsFile?: string | undefined,
  ownPicks?: string[] | null | undefined,
  ownEnv?: string[] | null | undefined,
  instructionsBoth?: string | undefined,
  memoryLift?: string | undefined,
  untrackTold?: string[] | undefined,
  answeredEnv?: string[] | undefined,
  toldTracked?: string[] | undefined,
  createdDirs?: string[] | undefined,
  links?: LinkRow[] | undefined,
  memberPicks?: string[] | undefined,
  keptOnly?: string[] | undefined,
  cursorRules?: Record<string, string> | undefined,
  version?: string | undefined,
  now?: Date | undefined,
  log?: ((line: string) => void) | undefined,
  note?: ((line: string) => void) | undefined,
};
