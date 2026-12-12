// The shared values of the gate suites (gate-*.test.mts): three commit ids and a temp folder maker.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SHA_A = 'a'.repeat(40);
export const SHA_B = 'b'.repeat(40);
export const ZERO = '0'.repeat(40);
export const tmp = (prefix: string) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
