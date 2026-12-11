// The web-command guard's shapes. Nothing here runs.

// The three ways a command runs text it did not write as code.
export type CriticalKind = 'download-run' | 'clipboard-run' | 'encoded-run';

// What riskOf names: a critical kind, or a persistence step that is not critical on its own.
export type RiskKind = CriticalKind | 'persistence';
