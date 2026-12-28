// The hook command text and the wiring of a hooks block.
import * as shellGuards from '../../stack/hooks/shell-guards-command.mts';
import * as fileGuards from '../../stack/hooks/file-guards-command.mts';
import { HOOKS_DIR_MARK } from './settings-write-constants.mts';
import type { HookCommandText, Settings, HookWire, HookGroup } from './settings-types.mts';
import { timeoutFor, asyncFor, onFailureFor, statusFor, hookEntry } from './settings-hook-rows.mts';

// A hook spec is `file::matcher::args`. A matcher starting with '@' wires a non-PreToolUse
// lifecycle event (`@Stop`), optionally with its own matcher key (`@SessionStart:compact`) - some
// events key on one, and without it the entry fires on every session start.
export function hookCommand(file: string, args?: string): HookCommandText
{
    const tail = args ? ` ${args}` : '';
    // The placeholder is QUOTED so a project path with a space survives the shell. `legacy` is the
    // unquoted text earlier installs wired, migrated in place so an update never leaves two entries.
    const quoted = `"$CLAUDE_PROJECT_DIR/.claude/hooks/${file}"${tail}`;
    const legacy = `$CLAUDE_PROJECT_DIR/.claude/hooks/${file}${tail}`;
    // The instrumentation hook was wired behind a shell test of ALFRED_CODE_INSTRUMENT until 3.0.0: the switch moved into
    // variables.json (workspace roles and variables, D5), which no shell test reads, so the hook decides for itself as it does
    // on the plugin route, and an update migrates the gated text in place (`older`).
    if (file === 'instrument-tool-usage.js')
    {
        const gate = '[ "$ALFRED_CODE_INSTRUMENT" != "1" ] || ';
        return { command: quoted, legacy, older: [gate + quoted, gate + legacy] };
    }
    return { command: quoted, legacy, older: [] };
}

export const fileOf = (command: string): string => (command.includes(HOOKS_DIR_MARK) ? (command.split(HOOKS_DIR_MARK).pop() ?? '').split('"')[0] ?? '' : '');

export function wireHooks(data: Settings, specs: HookWire[], retiredHooks: Iterable<string>): boolean
{
    let changed = false;
    const hooks = data.hooks || {};
    const every = () => Object.entries(hooks);

    // Migrate the unquoted command text earlier installs wired, on any event.
    for (const { command, legacy, older = [] } of specs)
        for (const [, entries] of every())
            for (const entry of entries)
                for (const h of entry.hooks || [])
                    if (h.command !== undefined && (h.command === legacy || older.includes(h.command))) { h.command = command; changed = true; }

    // Backfill the timeout onto entries an earlier install wrote bare - they carry the 600s default.
    const ours = new Set(specs.flatMap((s) => [s.command, s.legacy, ...(s.older || [])]));
    for (const [event, entries] of every())
        for (const entry of entries)
            for (const h of entry.hooks || [])
            {
                const { command } = h;
                if (command === undefined || !ours.has(command)) continue;
                if (h.timeout !== timeoutFor(fileOf(command), event)) { h.timeout = timeoutFor(fileOf(command), event); changed = true; }
                // ...and the async flag onto a side-effect hook an earlier install wired blocking.
                if (asyncFor(fileOf(command), event) && h.async !== true) { h.async = true; changed = true; }
                // ...and the block-on-failure flag onto a dispatcher an earlier install wired without it - and off an entry of
                // ours the table no longer names, so dropping a row is a rollback on this route too (HK-21).
                if (onFailureFor(fileOf(command), event) && h.onFailure !== onFailureFor(fileOf(command), event)) { h.onFailure = onFailureFor(fileOf(command), event); changed = true; }
                else if (!onFailureFor(fileOf(command), event) && h.onFailure === 'block') { delete h.onFailure; changed = true; }
                // ...and the spinner's line, where the entry has none of its own.
                if (statusFor(fileOf(command), event) && h.statusMessage === undefined) { h.statusMessage = statusFor(fileOf(command), event); changed = true; }
            }

    // Prune OUR hook file from a PreToolUse matcher this version no longer wires. Keyed on the
    // SELECTED specs, so a hook the user de-selected keeps its entries - that is configure's job.
    const ourFiles = new Set(specs.map((s) => fileOf(s.command)).filter(Boolean));
    const DISPATCHED: [string, string[]][] = [[shellGuards.SELF, shellGuards.GUARDS], [fileGuards.SELF, fileGuards.NAMES]];
    // A guard a dispatcher runs is ours too: its own shell- or file-tool row, which an older install wired,
    // goes now that the dispatcher judges for it.
    for (const s of specs)
        for (const [self, all] of DISPATCHED)
            if (fileOf(s.command) === `${self}.js`)
            {
                const named = (s.command.split('"').pop() ?? '').trim().split(/\s+/).filter(Boolean);
                for (const g of named.length ? named : all) ourFiles.add(`${g}.js`);
            }
    const pairs = new Set(specs.filter((s) => !s.matcher.startsWith('@')).map((s) => `${s.matcher}\u0000${s.command}`));
    const pre = hooks.PreToolUse || [];
    for (const entry of [...pre])
    {
        const group = entry.hooks || [];
        for (const h of [...group])
        {
            const file = fileOf(h.command || '');
            if (file && ourFiles.has(file) && !pairs.has(`${entry.matcher || ''}\u0000${h.command}`))
            { group.splice(group.indexOf(h), 1); changed = true; }
        }
        if (!(entry.hooks || []).length) { pre.splice(pre.indexOf(entry), 1); changed = true; }
    }

    // Unwire a hook file this stack RETIRED, across EVERY event - a retired hook may have been wired
    // outside PreToolUse. Left wired, the entry keeps spawning a command whose file is gone.
    const retired = new Set(retiredHooks);
    for (const [event, entries] of every())
    {
        for (const entry of [...entries])
        {
            const group = entry.hooks || [];
            for (const h of [...group])
            {
                const file = fileOf(h.command || '');
                if (file && retired.has(file)) { group.splice(group.indexOf(h), 1); changed = true; }
            }
            if (!(entry.hooks || []).length) { entries.splice(entries.indexOf(entry), 1); changed = true; }
        }
        if (!entries.length) { delete hooks[event]; changed = true; }
    }

    for (const { matcher, command } of specs)
    {
        if (matcher.startsWith('@'))
        {
            const [event = '', eventMatcher = ''] = matcher.slice(1).split(':');
            const list = (data.hooks ??= {})[event] ??= [];
            const already = list.some((e) => (e.matcher || '') === eventMatcher
                && (e.hooks || []).some((h) => h.command === command));
            if (already) continue;
            const entry: HookGroup = { hooks: [hookEntry(command, timeoutFor(fileOf(command), event), fileOf(command), event)] };
            if (eventMatcher) entry.matcher = eventMatcher;
            list.push(entry);
            changed = true;
            continue;
        }
        const list = (data.hooks ??= {}).PreToolUse ??= [];
        // Keyed on (matcher, command): one hook file wired on two tools is TWO entries, and keying
        // on the command alone dropped the second (measured - no install carried the Bash matcher).
        const have = new Set(list.flatMap((e) => (e.hooks || []).map((h) => `${e.matcher || ''}\u0000${h.command}`)));
        if (have.has(`${matcher}\u0000${command}`)) continue;
        list.push({ matcher, hooks: [hookEntry(command, timeoutFor(fileOf(command), 'PreToolUse'), fileOf(command), 'PreToolUse')] });
        changed = true;
    }

    if (Object.keys(hooks).length && !data.hooks) data.hooks = hooks;
    return changed;
}
