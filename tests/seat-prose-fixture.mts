// The repo root the seat-prose suites (seat-prose-*.test.mts) read from.

import path from 'node:path';
import { meta } from '../scripts/seat-files.mts';

export const ROOT = path.join(import.meta.dirname, '..');
