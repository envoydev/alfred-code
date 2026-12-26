// The installer's JSON files: the one JSON reader lives beside the hooks, which read the mode file.
import fs from 'node:fs';
import { parseJson } from '../../stack/hooks/json-file.mts';
export * from '../../stack/hooks/json-file.mts';

/** A JSON file's value, a byte order mark passed over, or null where it is absent or no JSON. */
export const readParsedOrNull = (file: string): unknown => { try { return parseJson(fs.readFileSync(file, 'utf8')); } catch { return null; } };
