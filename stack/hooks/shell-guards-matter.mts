// shell-guards-matter.mts - whether a call names the matter of a guard that gave no answer: a commit, a push or a merge, or a guard
// switched off (shell-guards-constants.mts CRITICAL_MATTER). shell-guards-merge.mts unjudged asks on such a call.
// A part of the dispatcher shell-guards-command.mts: it keeps no state and does no work at load.
import { createRequire } from 'node:module';
import { preludeOf } from './shell-guards-base.mts';
import { COMMIT_GATE, CRITICAL_MATTER, FORGE_PATH } from './shell-guards-constants.mts';
import type { Payload } from './shell-guards-types.mts';
const require = createRequire(import.meta.url);

const showsWords = (name: string, text: string): boolean => CRITICAL_MATTER[name]?.every((re) => re.test(text)) === true;
export function namesItsMatter(name: string, payload: Payload | null): boolean
{
    const input = payload?.tool_input;
    if (!payload || !input || !Object.hasOwn(CRITICAL_MATTER, name)) return false;
    try { if (name === COMMIT_GATE && preludeOf()?.cursorStandDown(payload, `${name}.js`)) return false; } // the gate judges nothing in Cursor
    catch { /* a prelude that is not whole: the gate counts as on */ }
    const text = [input.command, input.file_path, input.notebook_path].filter((v) => typeof v === 'string').join('\n');
    return name === COMMIT_GATE ? publishes(input.command, folderOf(payload)) : showsWords(name, text) && !onlyReads(input.command, folderOf(payload));
}
const folderOf = (payload: Payload): string => payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
const shellReader = () => require('./shell-writes.mts') as typeof import('./shell-writes.mts');

// Whether the shell reader finds nothing but reads in a line ('ls .claude'): no write, no git write, no script, no inline code and
// nothing it could not read. A plugin command may be the switch itself, and a reader that fails has shown nothing: both ask.
function onlyReads(command: unknown, cwd: string): boolean
{
    if (typeof command !== 'string' || /\bplugins?\b/i.test(command)) return false;
    try
    {
        const scan = shellReader().scanShell(command, { cwd, landing: true });
        return [scan.targets, scan.unread, scan.carried, scan.gitWrites, scan.runtimes].every((found) => !found?.length);
    }
    catch { return false; }
}

// What the commit gate holds: a commit, a push, a git call whose verb is an alias or built by the shell, and a merge or a branch write
// through a forge's CLI or its API (curl, Invoke-RestMethod, inline code). A local merge and a release count too. The gate's own
// readers say it, so a read asks nothing here. Where a reader does not load or fails, the words above or a forge's API path decide,
// in the line and in the scripts it runs.
function withScripts(command: string, cwd: string): string
{
    try { return [command, ...shellReader().carriedScripts(command, { cwd, files: true }).map((script) => script.text)].join('\n'); }
    catch { return command; }
}
function publishes(command: unknown, cwd: string): boolean
{
    if (typeof command !== 'string' || !command.trim()) return false;
    try
    {
        const read = shellReader().gitText(command, cwd);
        if (read.unreadAt >= 0 || read.calls.some((call) => call.opaque || (call.xargs && !call.sub) || call.sub === 'commit' || call.sub === 'push'
            || (call.sub === 'merge' && !call.argv.includes('--abort')))) return true;
        const forge = require('./forge.mts') as typeof import('./forge.mts');
        return forge.classifyCommand(read.command, cwd, { parsed: read.parsed }).some((act) => act.strength === 'unknown' || forge.PUBLISH.has(act.concept)
            || act.concept === forge.CONCEPTS.RELEASE || (act.concept === forge.CONCEPTS.CREATE && act.transport === 'shell'));
    }
    catch
    {
        const text = withScripts(command, cwd);
        return showsWords(COMMIT_GATE, text) || FORGE_PATH.test(text);
    }
}
