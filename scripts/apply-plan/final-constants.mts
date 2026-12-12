/** The category word of an accepted line to the layer of the read-back it changes. */
export const CATEGORY_LAYER = { skill: 'skills', agent: 'agents', rule: 'rules', hook: 'hooks', mcp: 'mcps', plugin: 'plugins' } as const;
export const SIGNS = { add: '+', remove: '-' } as const;
/** The keys of the read-back the final selection takes along unchanged. */
export const CARRIED_KEYS = ['plugins_disabled', 'left_out', 'parked_plugins'] as const;
export const LAYER_KEYS = ['skills', 'agents', 'rules', 'mcps', 'hooks', 'plugins'] as const;
