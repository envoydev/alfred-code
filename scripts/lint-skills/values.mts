// The small readers every check shares: a caught value as text, an object test, and a name made safe for a pattern. Pure.

/** What a catch clause binds: the message when it is an Error, else the value as text. */
export function errorMessage(err: unknown): string
{
    return err instanceof Error ? err.message : String(err);
}

/** A js-yaml failure reads `reason` before `message`. */
export function yamlFailure(err: unknown): string
{
    if (err instanceof Error) return String(('reason' in err && err.reason) || err.message);
    return String(undefined);
}

export const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
