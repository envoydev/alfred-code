// The web-command guard's constants for the forms of a shell call: PowerShell's and cmd's own flags, a script URL and the mark kinds.
// The rest stands in guard-web-command-constants.mts.
import { PS_ENCODED_FLAG, PS_SCRIPT_FLAGS } from './guard-web-command-constants.mts';
import type { MarkKind } from './guard-web-command-types.mts';

// The flags of PowerShell that hand it a script, by full name; a flag is read as a prefix of one.
export const PS_SCRIPT_FLAGS_FULL: readonly string[] = [...PS_SCRIPT_FLAGS, PS_ENCODED_FLAG];
// The flags of PowerShell that take a value, by full name; a flag is read as a prefix of one (`-wd` and `-w` are the short forms of two).
export const PS_VALUE_FLAGS_FULL: readonly string[] = ['version', 'workingdirectory', 'configurationname', 'settingsfile', 'executionpolicy', 'windowstyle', 'inputformat', 'outputformat'];
export const PS_VALUE_FLAGS_SHORT: ReadonlySet<string> = new Set(['wd', 'ep', 'w', 'v', 'o', 'in']);

// cmd runs a command of its own only after /c or /r with a word following it; its other switches (/q, /d, /e:on) and /k, which
// keeps reading stdin after its command, leave the pipe as the script.
export const CMD_RUN_SWITCH = /^\/[cr]$/i;
export const CMD_KEEP_SWITCH = /^\/k$/i;
export const CMD_SWITCH = /^\/[a-z?]/i;

// A command position in `cmd`'s own syntax: the text right after `cmd /c` (or /k, /r, with any other `/x` switch before it) starts a command.
export const AFTER_CMD_RUN = /(?:^|[\s|({&;])cmd(?:\.exe)?(?:\s+\/[a-z])*\s+\/[ckr]\s+$/;

// A script URL handed to rundll32, whose text is the code.
export const JAVASCRIPT_URL = /^javascript:/i;

// The marks a state file may hold.
export const MARK_KINDS: ReadonlySet<string> = new Set<MarkKind>(['terminal', 'launcher']);
