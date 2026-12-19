export const RECONCILE_FLAG = '--reconcile';
export const RECONCILE_FILE_FLAGS = {
    redundant: '--reconcile-redundant',
    missing: '--reconcile-missing',
    evidence: '--reconcile-evidence',
    migrations: '--reconcile-migrations',
    installed: '--reconcile-installed',
} as const;

export const RECONCILE_LAYERS = ['rules', 'agents', 'skills', 'hooks', 'mcps', 'plugins'] as const;

/** The audit lines' category word to the layer it belongs to. */
export const CATEGORY_LAYER = { rule: 'rules', agent: 'agents', skill: 'skills', hook: 'hooks', mcp: 'mcps', plugin: 'plugins' } as const;
export const LAYER_CATEGORY = { rules: 'rule', agents: 'agent', skills: 'skill', hooks: 'hook', mcps: 'mcp', plugins: 'plugin' } as const;

export const STATE = { redundant: 'REDUNDANT', missing: 'MISSING', disabled: 'DISABLED', yours: 'MISSING (yours)' } as const;

/** The layers whose MISSING rows can be a user's own copy of the same name, and the `own_copies` kind each reads. */
export const OWN_COPY_KIND = { agents: 'agent', skills: 'skill' } as const;

export const AUDIT_LINE = /^(redundant|missing|evidence-missing|no-evidence): (\w+) (\S+) - (.*)$/;
export const NOT_INSTALLED_TAIL = /, not installed$/;
export const MIGRATION_HEAD = /^migration: (\S+)/;
export const MIGRATION_FIELD = /^\s+(why|remove|unwire): (.*)$/;
/** A path a migration removes: `.claude/<kind>/<name>[.ext]`, the name stopping at the next slash. */
export const MIGRATION_PATH = /(?:^|\/)\.claude\/(hooks|skills|agents|rules)\/([^/]+?)(?:\.(?:js|mjs|mts|md))?(?:\/|$)/;
export const MIGRATION_PATH_LAYER = { hooks: 'hooks', skills: 'skills', agents: 'agents', rules: 'rules' } as const;
export const HOOK_FILE_EXTENSION = /\.js$/;
export const UNWIRE_MATCHER_SUFFIX = /::.*$/;

export const DISABLED_REASON = 'installed but disabled for this project';
export const CLAUDE_HUD = 'claude-hud';
export const CLAUDE_HUD_ADVISORY = 'advisory: claude-hud is not active - an optional pick, kept off; /alfred-code:configure adds it';
export const TRUNCATION_NOTE = 'if fewer rows are visible above, the render was truncated: re-paste it verbatim';
export const HEADER_CELLS = { number: '#', state: 'state', reason: 'reason' } as const;
