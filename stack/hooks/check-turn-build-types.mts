// check-turn-build-types.mts - the shapes of the turn's build check: a root to check, its outcome, the Stop payload and the Stop result.
// Types only: nothing here runs, so no hook loads this file.
import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from 'node:child_process';

export type Spawn = (command: string, args: string[], options: SpawnSyncOptionsWithStringEncoding) => Partial<SpawnSyncReturns<string>> & { error?: NodeJS.ErrnoException | undefined };
export interface Root
{
  kind: 'ts' | 'cs';
  config: string;
  cwd: string;
  bin: string | null;
}
export interface Outcome
{
  root: string;
  outcome: string;
  errors?: number;
}
export interface StopResult
{
  code: number;
  stderr: string;
}
// The Stop payload's fields this file reads; it is parsed JSON, so each may be absent.
export interface StopPayload
{
  hook_event_name?: string;
  cwd?: string;
  session_id?: string;
  transcript_path?: string;
  stop_hook_active?: boolean;
  [key: string]: unknown;
}
