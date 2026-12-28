// The named values of the install stamp and its ledger (install/stamp-*.mts). The session hooks load these files standalone, so
// this one imports nothing but another constants file.
import { STACK_KEY_PREFIX } from './settings-env-constants.mts';

// A sha256 as the stamp writes it.
export const SHA256_HEX = /^[0-9a-f]{64}$/;
// One path segment, the shape the installer itself gives an item name (stamp-items.mts `validItemName`).
export const ITEM_NAME = /^[a-z0-9][a-z0-9._-]*$/;
// The name of an env key a ledger row or an `own-env:` line holds.
export const ENV_KEY = /^[A-Z][A-Z0-9_]*$/;
// An env key the stack owns.
export const STACK_ENV_KEY = new RegExp(`^${STACK_KEY_PREFIX}`);
// The kinds of a `managed-files` row outside `.claude` itself.
export const FILE_KINDS = ['hooks', 'skills', 'agents'];
// The copies that sit directly in .claude: the seeded AGENTS.md (a 2.1.6 ledger still names it CLAUDE.md - read, never written),
// the full copy route's serena context (I12) and the rules canary, the one rules row.
export const ROOT_FILES = ['AGENTS.md', 'CLAUDE.md', 'navigation-context.yml', '.gitignore', 'rules/alfred-rules.md'];
// A model id holds no dot, so its window's dotted path (settings-shape.mts compactAt) splits back into three keys; custom memory's
// switch-off is a top-level key.
// A workspace row is one MEMBER of an array (settings-files.mts syncMembers), keyed by the member's own hash, so two members never
// share a ledger key. A key of an object (settings-key-rows.mts, `skillOverrides{<hash of the key>}`) is a row the same way.
// until 4.0.0: the modelSettings.<id>.autoCompactWindow rows stay readable so a later release can take ledgered windows back.
export const SETTINGS_PATH = /^(?:attribution\.(?:commit|pr|sessionUrl)|worktree\.baseRef|skillListingBudgetFraction|modelSettings\.[a-z0-9][a-z0-9-]{0,99}\.autoCompactWindow|autoMemoryEnabled|autoMemoryDirectory|(?:claudeMdExcludes|permissions\.additionalDirectories|permissions\.deny|permissions\.allow|disabledMcpjsonServers)\[[0-9a-f]{64}\]|permissions\.deny\[r[0-9a-f]{64}\]|skillOverrides\{[0-9a-f]{64}\})$/;
// The scopes whose server registrations sit in the account file.
export const MCP_SCOPES = ['local', 'user'];
// Workspace layering (spec 2.2): the one account settings key D5 writes, the MCP rows a child copies from its root
// (release 2) and the wraps it put in place of a registration, each by scope.
export const ACCOUNT_FILES = ['settings.json'];
export const ACCOUNT_KEYS = ['pluginConfigs.cc-plugin-agents-md@builtin.options.instructionFiles'];
export const WRAP_SCOPES = ['local', 'project', 'user'];
// A server name in those two kinds follows Claude Code's own rule (plan R5) - an item name's lowercase rule would drop a
// copy of `GitHub` or `my_server` from the ledger.
export const SERVER_NAME = /^[A-Za-z0-9_-]+$/;

// The kinds of an `own-picks:` entry, and of a `member-picks:` or `kept-only:` one.
export const OWN_CATEGORIES = ['skill', 'agent', 'rule', 'hook', 'mcp', 'plugin'];
export const PICK_CATEGORIES = ['skill', 'agent', 'rule'];
// A `stood-down:` entry: the scope the disable was written at, and the plugin's `<name>@<marketplace>`.
export const STOOD_DOWN = /^(project|local):([\w.-]+@[\w.-]+)$/;
// The settings files a `memory-lift:` line may name.
export const MEMORY_LIFT_FILES = ['settings.json', 'settings.local.json'];

export const INIT_LINE = /^initialised: *(.*)$/m;
// What the `initialised:` line holds until init dates it.
export const INIT_PENDING = 'pending';
// The scopes a `scope:` line may name, and the one read for any other value.
export const INSTALL_SCOPES = ['project', 'user', 'local'];
export const DEFAULT_SCOPE = 'project';
// A tree with no install record is a legacy install from this many of the three signs on, and names count as a sign from this
// many of the stack's own on (stamp-install.mts `legacySignature`).
export const LEGACY_SIGNS = 2;
export const LEGACY_NAMES = 3;
