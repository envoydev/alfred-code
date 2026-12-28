// The shapes of remove-nested (install/nested.mts, install/nested-guard.mts).
import type { execCommand } from './runtime.mts';

export type Log = (line: string) => void;
type Exec = typeof execCommand;
export interface RefusalOptions { nested: string; rel: string; extra?: readonly string[] }
export interface Guard { canRemove: (target: string) => boolean; canEnter: (dir: string) => boolean; canWrite: (target: string) => boolean }
export interface Segments { why: string; parts?: undefined }
export interface Named { why?: undefined; parts: string[] }
export interface Refused { why: string; nested?: undefined; file?: undefined; rel?: undefined }
export interface Checked { why?: undefined; nested: string; file: string; rel: string }
export interface CheckOptions { root: string; rel: unknown; exec?: Exec | undefined }
export interface RemoveOptions { nested: string; file: string; rel: string; sourceDir: string; shippedDeny: string[]; out: Log }
/** What one run's steps kept, removed and could not finish. */
export interface Collected { kept: string[]; removed: number; problems: string[] }
