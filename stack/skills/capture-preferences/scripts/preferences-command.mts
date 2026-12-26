// preferences-command.mts - the scripted half of /capture-preferences: measures each preference's `Check:` over the changed
// files or the tree, holds the four entry docs to their shape and their size caps and the git doc to its locked
// entries. No rule is written: the shipped alfred-preferences.md names the docs and says when each is read (the user's
// ruling of 2026-10-21). Node built-ins only - no install, no network.
//
// Usage, from the project root:
//   node .claude/skills/capture-preferences/scripts/preferences.js check [--diff [<base>] | --all] [--area code|architecture|git]
//                     --diff alone reads the files changed since HEAD plus the untracked ones; after a commit, name the base
//   node .../preferences.js lint      the docs' shape, the locked git entries and the three caps; exits 1 on a problem
//   node .../preferences.js next --area personal|code|architecture|git   the id a new entry takes
//   node .../preferences.js reach [--id <id>]   what each code or architecture entry's Scope: takes, and its Check: outside it
//   --project <dir>   the project root (default: the current directory)
//
// A `Check:` is DATA, never a command: regex `<pattern>` in `<glob>`[, `<glob>`] [excluding `<glob>`[, `<glob>`]].
// A shell command in a committed doc would run whatever a teammate wrote; a regex cannot. `check` always exits 0:
// its report is read, and a violation is never an exit code.
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AREAS, DOCS } from './preferences-constants.mts';
import { check } from './preferences-check.mts';
import { reach } from './preferences-files.mts';
import { lint, nextId } from './preferences-lint.mts';

// The exports other files read, kept here so no importer changes.
export { CAP, GIT_CAP, PERSONAL_CAP } from './preferences-constants.mts';
export { dataRoot, docsRoot, prefsDirs, readDirs } from './preferences-docs.mts';
export { parseDoc, parseSections, retiredIds, scopeOf } from './preferences-parse.mts';
export { deadScopes, scopeDocsKey, scopeMismatches, scopeWitnesses } from './preferences-files.mts';
export { runCheck } from './preferences-check.mts';

const ENTRY_FILE = fileURLToPath(new URL('./preferences.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// ---------------------------------------------------------------- the command line

function main(argv: string[]): number
{
    const [cmd, ...rest] = argv;
    const flag = (name: string): boolean => rest.includes(name);
    const value = (name: string): string | undefined => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
    const projectRoot = path.resolve(value('--project') || process.cwd());
    if (cmd === 'check')
    {
        const area = value('--area');
        if (area && !DOCS.some((d) => d.area === area)) { console.error(`preferences: --area is ${AREAS.join(', ')}, not '${area}'`); return 2; }
        const base = value('--diff');
        return check(projectRoot, { mode: flag('--all') ? 'all' : 'diff', area: area || null, base: base && !base.startsWith('--') ? base : null });
    }
    if (cmd === 'lint') return lint(projectRoot);
    if (cmd === 'reach') return reach(projectRoot, value('--id') || null);
    if (cmd === 'next')
    {
        const doc = DOCS.find((d) => d.area === value('--area'));
        if (!doc) { console.error('preferences: next needs --area personal|code|architecture|git'); return 2; }
        return nextId(projectRoot, doc);
    }
    console.error('usage: preferences.js check [--diff [<base>] | --all] [--area code|architecture|git] | lint | next --area personal|code|architecture|git | reach [--id <id>]  [--project <dir>]');
    return 2;
}

if (IS_MAIN) process.exitCode = main(process.argv.slice(2));
