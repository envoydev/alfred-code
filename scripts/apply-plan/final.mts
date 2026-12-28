// Validate's final selection: the read-back's installed set, plus each accepted add, minus each accepted remove. Pure - no file, no process.
import { CATEGORY_LAYER } from '../stack-select/constants.mts';
import { CARRIED_KEYS, LAYER_KEYS, SIGNS } from './final-constants.mts';
import type { Accepted, Category, Entry, FinalSelection } from './final-types.mts';

/** A line of the accepted file that is no `+ <category> <name>`, `- <category> <name>` or `+ plugin <name> [<scope>]`. */
export class AcceptedLineError extends Error
{
    readonly line: string;
    constructor(line: string)
    {
        super(`malformed accepted line: ${line}`);
        this.line = line;
    }
}

const isCategory = (word: string): word is Category => Object.hasOwn(CATEGORY_LAYER, word);
const nameOf = (entry: Entry): string => (typeof entry === 'object' ? entry.name : String(entry));

/** The accepted lines: blank and `#` lines skipped, any other not of the forms `+ <category> <name>`, `- <category> <name>` or `+ plugin <name> [<scope>]` throws with the line. */
export function parseAccepted(text: string): Accepted[]
{
    const out: Accepted[] = [];
    for (const raw of text.split(/\r?\n/))
    {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const [sign, category, name, scope, ...rest] = line.split(/\s+/);
        if ((sign !== SIGNS.add && sign !== SIGNS.remove) || !category || !isCategory(category) || !name || rest.length > 0) throw new AcceptedLineError(line);
        const plugin = category === 'plugin';
        // Only an added plugin may carry a scope, and it need not.
        if (scope !== undefined && !(plugin && sign === SIGNS.add)) throw new AcceptedLineError(line);
        out.push({ sign, category, name, ...(scope !== undefined ? { scope } : {}), text: line });
    }
    return out;
}

/** The selection `apply-plan check --selection` reads, and one note per accepted line that changed nothing. */
export function applyAccepted(installed: Record<string, unknown>, accepted: Accepted[]): { selection: FinalSelection; notes: string[]; added: number; removed: number }
{
    const selection: FinalSelection = {};
    for (const layer of LAYER_KEYS) selection[layer] = Array.isArray(installed[layer]) ? [...(installed[layer] as Entry[])] : [];
    for (const key of CARRIED_KEYS) if (key in installed) selection[key] = installed[key];
    const notes: string[] = [];
    let added = 0;
    let removed = 0;
    for (const item of accepted)
    {
        const list = selection[CATEGORY_LAYER[item.category]] as Entry[];
        const at = list.findIndex((e) => nameOf(e) === item.name);
        if (item.sign === SIGNS.add)
        {
            if (at >= 0) { notes.push(`skipped: ${item.text} - already installed`); continue; }
            list.push(item.scope === undefined ? item.name : { name: item.name, scope: item.scope });
            added += 1;
        }
        else
        {
            if (at < 0) { notes.push(`skipped: ${item.text} - not installed`); continue; }
            list.splice(at, 1);
            removed += 1;
        }
    }
    return { selection, notes, added, removed };
}
