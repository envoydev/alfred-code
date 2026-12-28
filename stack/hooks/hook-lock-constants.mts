// hook-lock-constants.mts - the waits of the lock beside a record (hook-lock.mts).

// A lock older than the stale time is a dead call's and is taken over; one not had within the wait leaves the call unlocked.
export const LOCK_WAIT_MS = 3000;
export const LOCK_STALE_MS = 10000;
export const LOCK_POLL_MS = 15;
export const LOCK_SKEW_MS = 1000;

// Windows refuses a rename onto, a read of or a create over a file another process holds or is removing, for a moment:
// tried again so often, so long apart. The waits add to 360 ms: timers run late, and all of them are to end under 500 ms.
export const HELD_FILE_CODES: ReadonlySet<string | undefined> = new Set(['EPERM', 'EBUSY', 'EACCES']);
export const HELD_LOCK_CODES: ReadonlySet<string | undefined> = new Set(['EPERM', 'EBUSY']);
export const HELD_RETRIES = 12;
export const HELD_WAIT_MS = 30;
