// scorecard-values.mts - small helpers of scorecard-command.mts that touch nothing outside the process: key checks, a call's parse, a stop and the text of an error.
import path from 'node:path';
import type { Args } from './scorecard-types.mts';

// A key of an object the call named, by an own-property check: a name the object holds narrows to its key type.
export function hasOwnKey<T extends object>(object: T, key: PropertyKey): key is keyof T { return Object.hasOwn(object, key); }
// A value a check earlier already proved there; a miss is a broken invariant, not an input.
export function present<T>(value: T | null | undefined): T
{
    if (value === null || value === undefined) throw new Error('scorecard: a value an earlier check proved is missing');
    return value;
}
export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
// What a caught value says: its code, else its message, else the value itself.
export function errorText(e: unknown): string
{
  if (typeof e === 'object' && e !== null)
  {
    if ('code' in e && e.code) return String(e.code);
    if ('message' in e && e.message) return String(e.message);
  }
  return String(e);
}

export class Stop extends Error {
  code: number;
  constructor(code: number, message: string) { super(message); this.code = code; }
}
export function fail(code: number, message: string): never { throw new Stop(code, message); }

export function parseArgs(argv: string[]): Args {
  const out: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === undefined) continue;
    if (a === '--self' || a === '--auto' || a === '--floor') { out[a.slice(2)] = true; continue; }
    if (a.startsWith('--')) { out[a.slice(2)] = i + 1 < argv.length ? argv[++i] : ''; continue; }
    out._.push(a);
  }
  return out;
}

// A whole number in min..max, else `otherwise` - the runtime parse of the level and the run cap. The hooks hold the same
// text (prelude-whole-in in meta/shared-rules.json pins the copies), since a skill folder has no hook file beside it.
export function wholeIn<T>(value: unknown, min: number, max: number, otherwise: T): number | T {
  const s = String(value === undefined || value === null ? '' : value).trim();
  if (!/^\d+$/.test(s)) return otherwise;
  const n = Number(s);
  return n >= min && n <= max ? n : otherwise;
}
// A session id as a folder name, the hooks' own text (R31; prelude-safe-session in meta/shared-rules.json pins the copies): a separator, a space or any other
// character outside [\w.-] becomes `_`, and a whole `.` or `..` is `_`, so no id names a path outside scoring/.
export function safeSession(id: unknown): string {
  const s = String(id === undefined || id === null ? '' : id).replace(/[^\w.-]/g, '_');
  return /^\.*$/.test(s) ? '_' : s;
}
export const slash = (p: string): string => p.split(path.sep).join('/');
export const unique = <T,>(items: T[]): T[] => [...new Set(items)];

// The grader's spend (W3.7): --spend when it is a whole number written in digits, else null.
export const spendOf = (value: unknown): string | null => (typeof value === 'string' && /^\d+$/.test(value) ? value.replace(/^0+(?=\d)/, '') : null);
