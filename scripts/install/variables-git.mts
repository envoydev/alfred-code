// THE VARIABLES WRITER'S GIT HALF: whether git tracks a file, and whether it ignores the held variables file (D6). A caller that
// writes on the answer reads an unanswered question as the careful one: `heldByGit`, and `unknown` on a verdict.
import fs from 'node:fs';
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { DATA_IGNORE_HEAD } from '../../stack/mcp/data-root.mts';
import { isStackText } from './agent-folders/plan.mts';
import { linkTarget } from './replace-file.mts';
import * as rt from './runtime.mts'; // every external command through the one Windows-safe spawn (M6)
import { GIT_CODE, GIT_TIMEOUT_MS } from './variables-constants.mts';
import type { IgnoreVerdict, TrackedState } from './variables-types.mts';
import { hasGitEntry } from '../../stack/hooks/variables-trust.mts';
import { nativeRealPath } from '../core/disk-reads.mts';
import { relPosix } from '../core/paths.mts';

// What git says of the file (TrackedState): a missing git, a timeout, or exit 128 for a repository it refuses, such as dubious
// ownership, is no answer - the same split `ignoreVerdict` makes for its own verdict.
export function trackedState(file: string): TrackedState
{
    // A folder the tree lost (`rm -rf .alfred`) still holds files git tracks: git is asked from the nearest folder that exists, with the
    // path below it. A spawn with a missing cwd would answer 'unknown' for every fresh project in a repository.
    // GIT_LITERAL_PATHSPECS: a lost folder's name sits in that path, and one holding `*`, `?` or `[` is an exact name, not a pattern.
    let cwd = path.dirname(file);
    while (!fs.existsSync(cwd) && path.dirname(cwd) !== cwd) cwd = path.dirname(cwd);
    const rel = relPosix(cwd, file);
    let status: number | null = null;
    try
    {
        status = rt.spawnCommand('git', ['-c', 'core.fsmonitor=false', 'ls-files', '--error-unmatch', '--', rel],
            { cwd, stdio: 'ignore', timeout: GIT_TIMEOUT_MS, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_LITERAL_PATHSPECS: '1' } }).status;
    }
    catch { status = null; }
    if (status === GIT_CODE.yes) return 'tracked';
    if (status === GIT_CODE.no) return 'untracked';
    return hasGitEntry(cwd) ? 'unknown' : 'untracked';
}
// git tracks the file. No git, or no repository: not tracked. An unanswered question reads as not tracked here - a caller that
// WRITES on 'not tracked' uses `heldByGit` instead.
export const tracked = (file: string): boolean => trackedState(file) === 'tracked';
// The file is the team's, or git did not say it is not: a caller that would write over a shared file must refuse on this.
// A link is judged at its end too, since a write goes through it.
export const heldByGit = (file: string): boolean => [...new Set([file, linkEnd(file)])].some((at) => trackedState(at) !== 'untracked');
function linkEnd(file: string): string
{
    try { return linkTarget(file); }
    catch { return file; }
}

// A `check-ignore` that exited with neither 0 (ignored) nor 1 (not ignored) did not answer. With no `.git` entry (a file or a
// folder) at the project or above it there is no repository, which is the documented 'not ignored'. Anywhere a `.git` entry
// exists the verdict is UNKNOWN - git missing, a timeout, `fatal: ... beyond a symbolic link`, a repository git refuses
// (dubious ownership) or a broken gitfile - and a caller that writes on 'not ignored' must refuse it. The tree is walked, never
// asked of git: git exits 128 for 'no repository' and for a repository it refuses alike, and its ownership check stays on.
function notIgnoredOrUnknown(projectRoot: string, asked: ReturnType<typeof rt.spawnCommand>): IgnoreVerdict
{
    if (!hasGitEntry(projectRoot)) return { ignored: false };
    const why = asked.status === null
        ? (asked.signal ? `git was stopped by ${asked.signal}` : `git did not run${(asked.error as NodeJS.ErrnoException | undefined)?.code ? ` (${(asked.error as NodeJS.ErrnoException).code})` : ''}`)
        : `git exited ${asked.status}`;
    return { ignored: false, unknown: true, reason: why };
}
// D6's verdict on the held variables file in `<dataRoot>` (variables.json, else an unconverted old one): `git check-ignore -q` decides (exit 0: ignored) - `-v` exits 0 on a negated
// match too, so it only names the rule: { ignored: false } | { ignored: true, source?, line?, own? }. `own` says the rule
// is the data root's own .gitignore AND the stack's text (its head), which the install re-includes the held variables file in - a
// file the user wrote there is kept as it is (docs.ensureDataIgnore), so it is not - or an agent folder's `.gitignore`
// holding one of the stack's texts byte for byte (agent-folders: a docs root kept under `.claude` is no rule of the project's). No repository: not ignored. A check git
// could not answer (git missing, a timeout, a fatal error) reads `ignored: false` too, with `unknown: true` and a `reason`
// - a caller that WRITES on 'not ignored' must refuse it.
// `rel` (3.12): another path under the root - the docs root's, read when an install leaves local scope.
export function ignoreVerdict(projectRoot: string, dataRoot: string, rel: string | null = null): IgnoreVerdict
{
    const root = String(dataRoot).replace(/\\/g, '/').replace(/\/+$/, '');
    rel ??= `${root}/${layout.variablesName(path.resolve(projectRoot, ...root.split('/')))}`; // the held file, else the file a write makes next
    const git = (args: string[]) => rt.spawnCommand('git', ['-c', 'core.fsmonitor=false', ...args],
        { cwd: projectRoot, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
    const asked = git(['check-ignore', '-q', '--', rel]);
    if (asked.status === GIT_CODE.no) return { ignored: false };
    if (asked.status !== GIT_CODE.yes) return notIgnoredOrUnknown(projectRoot, asked);
    const m = /^(.*?):(\d+):/.exec(String(git(['check-ignore', '-v', '--', rel]).stdout || ''));
    if (!m) return { ignored: true };
    // -v names a .gitignore from the repository's top, never the cwd.
    const top = String(git(['rev-parse', '--show-toplevel']).stdout || '').trim();
    const mine = path.join(projectRoot, ...root.split('/'), '.gitignore');
    let head = '';
    try { head = fs.readFileSync(mine, 'utf8'); } catch { /* the rule's file is elsewhere */ }
    const ruleFile = Boolean(top) && nativeRealPath(path.resolve(top, (m[1] as string)));
    let ruleText: string | null = null;
    try { if (ruleFile) ruleText = fs.readFileSync(ruleFile, 'utf8'); } catch { /* the rule's file is unreadable */ }
    const own = Boolean(top) && ((ruleFile === nativeRealPath(mine) && head.startsWith(DATA_IGNORE_HEAD)) || isStackText(ruleText));
    return { ignored: true, source: m[1], line: Number(m[2]), own };
}
