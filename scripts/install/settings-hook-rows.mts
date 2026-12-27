// What the hook tables (settings-hook-table.mts) say of one hook file on one event, the hook entry built from it, and the folded dispatcher rows.
import * as shellGuards from '../../stack/hooks/shell-guards-command.mts';
import * as fileGuards from '../../stack/hooks/file-guards-command.mts';
import * as historySession from '../../stack/hooks/history-session-command.mts';
import { ASYNC_HOOKS, BLOCK_ON_FAILURE, EVENT_TIMEOUTS, HOOK_TIMEOUT, HOOK_TIMEOUTS, STATUS_MESSAGES } from './settings-hook-table.mts';
import type { HookSpecRow, HookCommand } from './settings-types.mts';

// Both dispatchers fold their guards' rows into one row each (R11 for the shell tools, 2.1.5 M3 for the file tools).
// The turn check's Stop row rides history-session's Stop process too (the user's ruling of 2026-10-16).
export const foldDispatchers = (rows: HookSpecRow[], opts?: { listGuards?: boolean }): HookSpecRow[] => historySession.wiringRows(fileGuards.wiringRows(shellGuards.wiringRows(rows, opts), opts));

export const onFailureFor = (file: string, event: string): 'block' | undefined => ((BLOCK_ON_FAILURE[file] || []).includes(event) ? 'block' : undefined);
export const timeoutFor = (file: string, event: string): number => (HOOK_TIMEOUTS as Readonly<Record<string, Readonly<Record<string, number>> | undefined>>)[file]?.[event]
    || (onFailureFor(file, event) !== 'block' && EVENT_TIMEOUTS[event]) || HOOK_TIMEOUT;
export const asyncFor = (file: string, event: string): boolean => { const on = ASYNC_HOOKS[file]; return on === '*' || (typeof on === 'object' && on.includes(event)); };
export const statusFor = (file: string, event: string): string | undefined => STATUS_MESSAGES[file]?.[event];
export const hookEntry = (command: string, timeout: number, file: string, event: string): HookCommand => ({ type: 'command', command, timeout, ...(asyncFor(file, event) ? { async: true } : {}),
    ...(onFailureFor(file, event) ? { onFailure: onFailureFor(file, event) } : {}), ...(statusFor(file, event) ? { statusMessage: statusFor(file, event) } : {}) });
