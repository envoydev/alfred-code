// The named values of `apply-plan.js final` (scripts/apply-plan/final.mts).
export const SIGNS = { add: '+', remove: '-' } as const;
/** The keys of the read-back the final selection takes along unchanged. */
export const CARRIED_KEYS = ['plugins_disabled', 'left_out', 'parked_plugins'] as const;
export const LAYER_KEYS = ['skills', 'agents', 'rules', 'mcps', 'hooks', 'plugins'] as const;
