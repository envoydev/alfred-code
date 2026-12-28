// hook-lock-constants.mts - the waits of the lock beside a record (hook-lock.mts).

// A lock older than the stale time is a dead call's and is taken over; one not had within the wait leaves the call unlocked.
export const LOCK_WAIT_MS = 3000;
export const LOCK_STALE_MS = 10000;
export const LOCK_POLL_MS = 15;
export const LOCK_SKEW_MS = 1000;
