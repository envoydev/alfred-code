// The one reader of a command this guard uses, or none.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

// The reader every git guard shares (heredoc bodies are data there, carried scripts are shell); never a second, weaker
// reader here - without it the command is asked about (askUnread, guard-catastrophic-rm-command.mts).
// null until the require below; a missing module reaches no reader, since main() asks (askUnread) before one runs
export let shellWrites: typeof import('./shell-writes.mts') | null = null;
try { shellWrites = require('./shell-writes.mts') as typeof import('./shell-writes.mts'); } catch { /* askUnread, once the command is read */ }
// an empty copy loads with nothing in it
if (typeof shellWrites?.gitText !== 'function') shellWrites = null;
// Every call past main()'s askUnread has the module; one reached without it fails as a call on null always did.
export function reader(): typeof import('./shell-writes.mts')
{
    if (!shellWrites) throw new TypeError('shell-writes.mts did not load');
    return shellWrites;
}
