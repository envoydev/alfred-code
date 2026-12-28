// The shapes of the native rule files (install/native-rules.mts).
export type Stats = import('node:fs').Stats;
export type Log = (line: string) => void;
export type NativeWrite = { written: string[], updated: string[], kept: string[], skipped: string[], stale: string[] };
export type RuleLibrary = { rules?: Record<string, unknown> } | null | undefined;
