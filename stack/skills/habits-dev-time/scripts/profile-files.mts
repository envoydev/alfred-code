// profile-files.mts - `show`, `save` and `remove`: what each reads, writes and says.
import { EXIT, HISTORY_NOTE, KEYS, LAYER, NAMES, NO_ENGINE, OWN_LAYERS, UNIGNORED_NOTE, UNKNOWN } from './profile-constants.mts';
import { isTracked, isUnignored, readSettings, writeProblem, writeSettings } from './profile-effects.mts';
import { holdersOf, localFile, ownFiles, shown } from './profile-holders.mts';
import { experienceProblem } from './profile-json.mts';
import type { Found, Holder, Place, Report } from './profile-types.mts';

const isOwn = (holder: Holder): boolean => OWN_LAYERS.includes(holder.layer);
const heldIn = (file: string, key: string): boolean =>
{
    const read = readSettings(file);
    return read.ok && Object.hasOwn(read.data.env ?? {}, key);
};
const whereOf = (place: Place, { file, layer }: Holder): string =>
{
    if (OWN_LAYERS.includes(layer)) return `yours, ${shown(place, file)}`;
    return layer === LAYER.teamParent ? `shared, ${shown(place, file)}` : 'shared, this project';
};

/** The first value found wins; `unknown` yields to a real value further on; a text out of bounds is passed over and named in `notes`. */
export function findValue(place: Place, key: string, holders: Holder[], notes: string[]): Found
{
    let skipped: Found = { state: 'missing' };
    for (const holder of holders)
    {
        if (holder.why !== undefined || holder.layer === LAYER.ownWorktree) continue;
        const where = whereOf(place, holder);
        const why = experienceProblem(holder.value);
        if (why !== null) { notes.push(`note: the ${NAMES[key]} value (${where}) is not used - ${why}`); continue; }
        if (holder.value !== UNKNOWN) return { state: 'set', value: String(holder.value), where };
        if (skipped.state === 'missing') skipped = { state: 'unknown', value: UNKNOWN, where };
    }
    return skipped;
}

/**
 * Both values with their source, then one `held:` line for each file that holds a key: the first value found hides the ones behind it, and a
 * removal has to name them all. A value's text stands last on its line, as a JSON string, so nothing in it reads as another field.
 */
export function show(place: Place): Report
{
    const notes: string[] = [];
    const held: string[] = [];
    const lines = KEYS.map((key) =>
    {
        const holders = holdersOf(place, key);
        for (const { file, layer, why } of holders)
        {
            if (why === undefined) held.push(`held: ${NAMES[key]} in ${shown(place, file)} (${layer})`);
            else notes.push(`note: ${shown(place, file)} was not read - ${why}`);
        }
        const found = findValue(place, key, holders, notes);
        if (found.state === 'missing') return `${NAMES[key]}: missing`;
        return `${NAMES[key]}: ${found.state} (${found.where})${found.state === 'set' ? ` ${JSON.stringify(found.value)}` : ''}`;
    });
    if (place.loader === null) notes.push(NO_ENGINE);
    return { lines: [...lines, ...held, ...new Set(notes)], exitCode: EXIT.ok };
}

// One key into one file: what was done, or why it was not. Another writer in between costs one more read and write, then the file is left.
function put(file: string, key: string, value: string | null): { why: string } | { changed: boolean }
{
    const done = putOnce(file, key, value);
    return 'stale' in done ? putOnce(file, key, value) : done;
}

function putOnce(file: string, key: string, value: string | null): ReturnType<typeof writeSettings>
{
    const read = readSettings(file);
    if (!read.ok) return { why: read.why };
    const env = { ...read.data.env };
    if (value === null) delete env[key];
    else env[key] = value;
    const data = { ...read.data, env };
    if (Object.keys(env).length === 0) delete (data as { env?: unknown }).env;
    return writeSettings(file, data, read.text);
}

/**
 * Each value goes into the first own file that already holds its key, `unknown` included, else the development experience into the
 * last file of its list and the project's into the checkout. A parent file that takes no write gives way to the checkout's own.
 */
export function save(place: Place, pairs: [string, string][]): Report
{
    const own = localFile(place.base);
    const plans = pairs.map(([key, value]) =>
    {
        const files = ownFiles(place, key);
        const target = files.find((file) => heldIn(file, key)) ?? files.at(-1) ?? own;
        const why = writeProblem(target);
        return why !== null && target !== own ? { key, value, target: own, turned: `${shown(place, target)} was not written (${why})`, why: writeProblem(own) } : { key, value, target, turned: '', why };
    });
    const refused = plans.filter((plan) => plan.why !== null);
    if (refused.length > 0)
        return { lines: [...refused.map((plan) => `${NAMES[plan.key]}: refused - ${shown(place, plan.target)}: ${plan.why}`), 'nothing was saved'], exitCode: EXIT.refused };
    const lines: string[] = [];
    let exitCode: number = EXIT.ok;
    const written = new Set<string>();
    for (const { key, value, target, turned } of plans)
    {
        let [at, note] = [target, turned];
        let done = put(at, key, value);
        if ('why' in done && at !== own)
        {
            [note, at] = [`${shown(place, at)} was not written (${done.why})`, own];
            // No plan judged this file: it is the second choice, taken only now.
            const why = writeProblem(own);
            done = why === null ? put(own, key, value) : { why };
        }
        if ('why' in done) { lines.push(`${NAMES[key]}: refused - ${shown(place, at)}: ${done.why}`); exitCode = EXIT.refused; continue; }
        lines.push(`${NAMES[key]}: ${done.changed ? 'saved in' : 'already so in'} ${shown(place, at)}${note === '' ? '' : ` - ${note}`}`);
        if (done.changed) written.add(at);
    }
    if ([...written].some(isUnignored)) lines.push(UNIGNORED_NOTE);
    if (place.loader === null) lines.push(NO_ENGINE);
    return { lines, exitCode };
}

/** Takes both keys out of the person's own files that `show` lists as holding them, and names each file it changed and each it could not. */
export function remove(place: Place): Report
{
    const lines: string[] = [];
    let left = false;
    const tracked = new Set<string>();
    for (const key of KEYS)
    {
        const own = holdersOf(place, key).filter(isOwn);
        for (const { file, why: unread } of own)
        {
            const why = unread ?? writeProblem(file, true);
            const done = why === null ? put(file, key, null) : { why };
            if ('why' in done) { left = true; lines.push(`${NAMES[key]}: left in ${shown(place, file)} - ${done.why}`); }
            else
            {
                lines.push(`${NAMES[key]}: removed from ${shown(place, file)}`);
                if (isTracked(file)) tracked.add(file);
            }
        }
        if (own.length === 0) lines.push(`${NAMES[key]}: no value of yours`);
    }
    if (tracked.size > 0) lines.push(HISTORY_NOTE);
    if (place.loader === null) lines.push(NO_ENGINE);
    return { lines, exitCode: left ? EXIT.refused : EXIT.ok };
}
