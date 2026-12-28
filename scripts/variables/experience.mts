// The two experience values on the installer's side: the JSON file `set --from` reads, and whether a team can get a value here.
import fs from 'node:fs';
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { errorText, isPlainObject } from '../core/values.mts';
import { parseJson } from '../install/json-file.mts';
import * as stamp from '../install/stamp-command.mts';
import * as variables from '../install/variables.mts';
import type { Args } from './types.mts';

/** The pairs of a JSON object holding one or both experience keys, or why nothing is taken from the file. */
export function experiencePairs(file: string): { pairs: [string, string][] } | { why: string }
{
    const name = path.basename(file);
    let data: unknown;
    try { data = parseJson(fs.readFileSync(file, 'utf8')); }
    catch (error) { return { why: error instanceof SyntaxError ? `${name} is not valid JSON` : `${name} cannot be read (${errorText(error)})` }; }
    if (!isPlainObject(data)) return { why: `${name} is not a JSON object` };
    const names = Object.keys(data);
    if (names.length === 0) return { why: `${name} names no key` };
    const other = names.find((key) => !layout.EXPERIENCE_KEYS.includes(key));
    if (other !== undefined) return { why: `${name} names another key - --from takes ${layout.EXPERIENCE_KEYS.join(' and ')} alone` };
    const pairs: [string, string][] = [];
    for (const key of layout.EXPERIENCE_KEYS)
    {
        if (!Object.hasOwn(data, key)) continue;
        const why = layout.experienceProblem(data[key]);
        if (why !== null) return { why: `${key}: ${why}` };
        pairs.push([key, String(data[key])]);
    }
    return { pairs };
}

/** `recommend --experience`: the check `set()` itself makes before it writes a team's value. */
export function experienceLine(args: Args): string
{
    const root = path.resolve(args.root);
    const scope = args.scope || stamp.installScope(root);
    if (scope === 'local') return 'experience: team no - a local install writes no file a team shares';
    const dataRoot = variables.rootOf(root);
    const file = `${dataRoot}/${path.basename(variables.fileOf(root))}`;
    return variables.ignoreVerdict(root, dataRoot, file).ignored ? `experience: team no - git ignores ${file} here` : 'experience: team yes';
}
