// The named values of the plugin layer: the route switches, the install scopes and the entries it knows by name.

// claude-hud: the user's OFF wins. A user who disabled it keeps it off. Measured on Claude Code 2.1.282: `plugin update` over a user-disabled
// claude-hud leaves `enabledPlugins` false, `plugin install --scope user -y` flips it back to true - so
// a listed, disabled one is only ever updated, never enabled or re-installed. An absent one is installed.
export const USER_OFF_WINS = ['claude-hud'];

// The two route switches: the suffix `envOf` reads, and the full key a settings file holds. `--seats-route` writes the skills one.
export const HOOKS_ROUTE_SUFFIX = 'HOOKS_VIA_PLUGIN';
export const HOOKS_ROUTE_KEY = 'ALFRED_CODE_HOOKS_VIA_PLUGIN';
export const SKILLS_ROUTE_SUFFIX = 'SKILLS_VIA_PLUGIN';
export const SKILLS_ROUTE_KEY = 'ALFRED_CODE_SKILLS_VIA_PLUGIN';
// What decided the skills route.
export const SKILLS_FROM = Object.freeze({ flag: 'flag', shared: 'shared', ledgered: 'ledgered', env: 'env' });

// What `--print-plan` tells configure about the seats-route ask: put it (`open`), skip it because settings.json decides
// (`shared`), because settings.local.json cannot be written (`local` - the key's home), or because a workspace's top and
// members share one route (`workspace`).
export const SEATS_SWITCH = Object.freeze({ open: 'open', shared: 'shared', local: 'local', workspace: 'workspace' });

// The install scopes `claude plugin list --json` reports, narrowest first: a plugin at several loads its
// narrowest row here (enabledPlugins precedence - local over project over user). `managed` is the admin's:
// `claude plugin update --scope managed` is the only call it takes.
export const MANAGED = 'managed';
export const SCOPES = ['local', 'project', 'user', MANAGED];
// The scopes with a settings file the CLI writes, narrowest first.
export const SETTINGS_SCOPES = ['local', 'project', 'user'] as const;

// The hooks entry of 2.0.0, folded into the core since: still the stack's own name under its marketplace key.
export const FORMER_HOOKS_ENTRY = 'alfred-code-hooks';
