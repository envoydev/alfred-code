// away-acts-parts.mts - a shell command as its simple commands, for the away judge. A stub: it reads no command, so no caller can take
// one for harmless.
// A flat hook module by contract (HOOK_MODULES).

import type { Part } from './away-acts-types.mts';

// Every simple command, literal values filled in; null where one word cannot be read.
export function partsOf(_command: string, _cwd: string): Part[] | null
{
    return null;
}
