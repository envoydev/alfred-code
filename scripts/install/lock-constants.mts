// How long a run waits for a lock file (file-lock.mts takeLock), one home for the workspace file and the variables file.
// A write waits LOCK_RETRY_MS, a pass over many projects SHORT_LOCK_RETRY_MS for each; a lock older than STALE_LOCK_MS is a
// dead run's and is taken over.
export const LOCK_RETRY_MS = 2000;
export const SHORT_LOCK_RETRY_MS = 500;
export const STALE_LOCK_MS = 30000;
// The codes a rename onto a file another process holds open fails with on Windows: tried again, any other is not.
export const BUSY: ReadonlySet<string> = new Set(['EPERM', 'EACCES', 'EBUSY']);
