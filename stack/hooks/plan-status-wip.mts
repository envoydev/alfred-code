// The wip route's pure half (stack-auto-run plan, task 4): which paths a failed step's work moves to its wip branch, and
// which files a plan card names. The effects - git, the start records, the branch record - are plan-status-wip-store.mts.
// The permission-park shell rules and the commit gate import WIP_BRANCH_RE from here, never the reverse, since the plugin
// route copies only the engines.
import { PATH_ESCAPES, PATH_QUOTE_RE } from './plan-status-model.mts';
import type { MovePlan, PathHashes, Task, TaskSnap } from './plan-status-model.mts';

// A branch the stack makes for a failed step's work: `wip/` and one or more name parts of letters, digits, dot, dash.
export const WIP_BRANCH_RE = /^wip\/[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

// What a start record keeps of each task, and whether a task still reads as it was.
export function snapOf(tasks: Task[]): Record<string, TaskSnap>
{
    const out: Record<string, TaskSnap> = {};
    for (const t of tasks) out[t.id] = { status: t.status, startedAt: t.startedAt, doneAt: t.doneAt };
    return out;
}
export const sameSnap = (a: TaskSnap, b: TaskSnap): boolean => a.status === b.status && a.startedAt === b.startedAt && a.doneAt === b.doneAt;

// A file that holds credentials, by its name alone (a short copy of the secret guard's by-name list: the engine is copied to a
// project by itself and cannot import the guard). `start` never hashes one - `git hash-object -w` would leave its text as a loose
// object in .git/objects - and `fail` never lists one to move, so no credential is committed to a wip branch. A dotenv template is no credential.
const SECRET_NAME_RE = /(?:^|\/)(?:\.envrc|\.env(?:\.(?!(?:example|sample|template|dist)$)[^/]*)?|\.secrets|\.mcps-secrets|\.sensitive-data|\.netrc|_netrc|\.pgpass|\.npmrc|\.pypirc|\.git-credentials|\.vault-token|\.htpasswd|id_(?:rsa|dsa|ecdsa|ed25519)(?:_[\w-]+)?|credentials\.json|client_secrets?\.json|service[-_]?account[\w.-]*\.json|[^/]+\.(?:pem|key|ppk|p12|pfx|jks|keystore|kdbx))$/i;
export const isSecretName = (rel: string): boolean => SECRET_NAME_RE.test(rel);

const FILES_LINE_RE = /^\s*[-*]\s*files:[ \t]*(.*)$/i;
const NESTED_ITEM_RE = /^\s{2,}[-*]\s+(.+)$/;
// One path of a card's line, with the mark after it and the comma that leads to the next: a backticked one whole, else the words
// up to the card's own mark, else one word.
const CARD_PATH_RE = /^\s*(?:`([^`]+)`|`?([^`,\s]+(?: (?!- )[^`,\s]+)*?)(?=\s*\((?:create|modify)\b)|`?([^`,\s]+)`?)\s*(?:\([^)]*\))?\s*(,)?/;

// A path in `now` and not in `start` moves. In both with another hash it moves and is mixed: the task changed text that was
// dirty before it began. In `start` and not in `now` the task cleaned it, which is mixed too and moves nothing. An equal
// hash stays. A moving path another task holds is kept for that task (path -> its id) and neither moves nor is mixed.
export function pathsToMove(start: PathHashes, now: PathHashes, held: Map<string, string>): MovePlan
{
    const move: string[] = [];
    const mixed: string[] = [];
    const kept: Array<[string, string]> = [];
    for (const path of Object.keys(now).sort())
    {
        const had = path in start;
        if (had && start[path] === now[path]) continue;
        const holder = held.get(path);
        if (holder !== undefined) { kept.push([path, holder]); continue; }
        move.push(path);
        if (had) mixed.push(path);
    }
    for (const path of Object.keys(start).sort()) if (!(path in now) && !held.has(path)) mixed.push(path);
    return { move, mixed: mixed.sort(), kept };
}

// A path a card names, as the project spells it: forward slashes, no leading './'. One that is absolute, has a '..' part
// or is empty names nothing in the project.
function cleanPath(word: string): string | null
{
    const slashed = word.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
    if (!slashed || slashed.startsWith('/') || /^[A-Za-z]:/.test(slashed) || slashed.split('/').includes('..')) return null;
    return slashed;
}

// The paths of one entry: parted by commas, and what follows the last one is its note.
function entryPaths(item: string): string[]
{
    const out: string[] = [];
    for (let rest = item; ;)
    {
        const m = CARD_PATH_RE.exec(rest);
        if (!m) return out;
        const clean = cleanPath((m[1] ?? m[2] ?? m[3] ?? '').trim());
        if (clean !== null) out.push(clean);
        if (!m[4]) return out;
        rest = rest.slice(m[0].length);
    }
}
// The `- files:` entries of a plan card: one `- files: <path> (create | modify) - why` line each, or a `- files:` line over
// an indented list.
export function cardPaths(card: string | null): string[]
{
    const out: string[] = [];
    let nested = false;
    for (const line of String(card ?? '').replace(/\r/g, '').split('\n'))
    {
        const head = FILES_LINE_RE.exec(line);
        const inline: string = head?.[1] ?? '';
        const listed: string | null = !head && nested ? NESTED_ITEM_RE.exec(line)?.[1] ?? null : null;
        const item: string | null = head ? inline : listed;
        nested = head ? !inline.trim() : nested && listed !== null;
        if (item !== null) out.push(...entryPaths(item));
    }
    return out;
}

// A moving path held by another task: the path is that task's own card path, or a path under a folder it names.
export function heldBy(paths: string[], owners: Array<{ id: string; paths: string[] }>): Map<string, string>
{
    const held = new Map<string, string>();
    for (const path of paths)
        for (const owner of owners)
            if (!held.has(path) && owner.paths.some((p) => path === p || path.startsWith(`${p.replace(/\/+$/, '')}/`))) held.set(path, owner.id);
    return held;
}

// One character as a quoted path spells it: octal as git does below 256, `\uXXXX` for a line or paragraph separator.
const escapeOf = (ch: string): string => { const code = ch.charCodeAt(0); return code > 0xff ? `\\u${code.toString(16).padStart(4, '0')}` : `\\${code.toString(8).padStart(3, '0')}`; };
// A path as one line of output: C-quoted, as git quotes it, where it holds a newline, a tab or another control character, a C1 one or a line or paragraph separator (or a
// quote or backslash, so a quoted path is never mistaken for a plain one) - a file name can never end a line and start another.
export function quotePath(path: string): string
{
    if (!PATH_QUOTE_RE.test(path)) return path;
    const body = [...path].map((ch) => PATH_ESCAPES[ch] ?? (PATH_QUOTE_RE.test(ch) ? escapeOf(ch) : ch)).join('');
    return `"${body}"`;
}
