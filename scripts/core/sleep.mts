/**
 * Stops this thread for some milliseconds: a wait between two looks at a lock or a machine, where nothing can be awaited.
 * `Atomics.wait` blocks without spinning.
 */
export const sleepSync = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
