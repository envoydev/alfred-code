// The hooks block of the core entry: the manifest's wiring rows read, each hook's launch line, and the one merge of two blocks. Pure.
import { asyncFor, onFailureFor, statusFor, timeoutFor } from '../install/settings.mts';
import { CURSOR_ONLY_PARTS, DEFAULT_EVENT } from './constants.mts';
import type { HookCommand, HookGroup, HooksBlock, Wiring } from './types.mts';

/**
 * Every plugin hook runs in EXEC form: `node` itself, the script under the plugin root its first argument (code.claude.com/docs/en/hooks, 'Exec form
 * and shell form', Claude Code 2.1.139+). No shell reads it, so the path needs no quoting and Windows starts one process per hook, not Git Bash's
 * launcher, bash and node. Through `node` because a bare script path needs the exec bit, which git carries into the plugin cache as it was
 * committed, and a shebang Windows never honours.
 */
export const launch = (file: string, args: readonly string[] = []): { command: string; args: string[] } => ({ command: 'node', args: [`\${CLAUDE_PLUGIN_ROOT}/${file}`, ...args] });

/** Two hooks blocks as one: per event `first`'s groups lead, and a matcher both carry is one group with `first`'s hooks ahead. Neither input is mutated. */
export function mergeHooks(first: HooksBlock | undefined, second?: HooksBlock): HooksBlock
{
    const merged: HooksBlock = {};
    for (const block of [first, second])
        for (const [event, groups] of Object.entries(block ?? {}))
        {
            const list = merged[event] ??= [];
            for (const group of groups)
            {
                const same = list.find((held) => held.matcher === group.matcher);
                if (same) same.hooks.push(...group.hooks);
                else list.push({ ...group, hooks: [...group.hooks] });
            }
        }
    return merged;
}

/** One `file::matcher::args` row of meta/stack-manifest.json: a matcher that starts with `@` names its own event (`@Stop`, `@SessionStart:compact`). */
function wiringOf(row: string): Wiring
{
    const [file = '', matcher = '', args = ''] = row.split('::');
    const [event = '', eventMatcher] = matcher.startsWith('@') ? matcher.slice(1).split(':') : [DEFAULT_EVENT, matcher];
    const words = args.split(/\s+/).filter(Boolean);
    return { file, event, ...(eventMatcher ? { matcher: eventMatcher } : {}), ...(words.length > 0 ? { args: words } : {}) };
}

/** The rows as wirings, less the Cursor-only rule parts: a Claude Code start exits at once on them, and each wasted node spawn counts against the start budget. */
export const wiringsOf = (rows: readonly string[]): Wiring[] => rows.map(wiringOf).filter(({ file, args = [] }) => !CURSOR_ONLY_PARTS.test([file, ...args].join(' ')));

// A side-effect hook runs async, off the call's path (settings.mts asyncFor). Its env gate stays inside the hook: the copy route's `[ ... ] ||` shell
// test fails under PowerShell, the shell form's runner where Git Bash is absent (code.claude.com/docs/en/hooks, 'Exec form and shell form').
function groupOf({ file, event, matcher, args }: Wiring): HookGroup
{
    const onFailure = onFailureFor(file, event);
    const statusMessage = statusFor(file, event);
    const hook: HookCommand = { type: 'command', ...launch(`stack/hooks/${file}`, args), timeout: timeoutFor(file, event), ...(asyncFor(file, event) ? { async: true } : {}), ...(onFailure ? { onFailure } : {}), ...(statusMessage ? { statusMessage } : {}) };
    return { ...(matcher === undefined ? {} : { matcher }), hooks: [hook] };
}

export const blockOf = (wirings: readonly Wiring[]): HooksBlock =>
    wirings.reduce<HooksBlock>((block, wiring) => mergeHooks(block, { [wiring.event]: [groupOf(wiring)] }), {});
