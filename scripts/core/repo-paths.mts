// Places of this repository that more than one feature reads.
import path from 'node:path';

/** The folder of the seat files the stack ships. */
export const AGENTS_DIR = path.resolve(import.meta.dirname, '..', '..', 'stack', 'agents');
