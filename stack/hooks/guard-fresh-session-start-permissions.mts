// The auto-run start contract's permissions line: it names the session's permission mode and what the user does about
// it before leaving. Pure - the mode comes in from the hook payload; a non-string, or a word that is no mode name, reads as absent.
import { MODE_WORD, NOTES_BY_WHO } from './guard-fresh-session-start-permissions-constants.mts';
import type { Presence } from './hook-prelude-presence.mts';

/** The line the contract tells the model to say word for word, one text per permission mode and by who is there. */
export function permissionModeLine(mode: unknown, who: Presence = 'clock'): string
{
    const word = typeof mode === 'string' && MODE_WORD.test(mode) ? mode : 'default';
    const notes = NOTES_BY_WHO[who];
    if (word === 'default' || word === 'acceptEdits') return `Permissions (${word}): calls no allow rule covers will prompt. ${notes.prompts}`;
    if (word === 'auto') return `Permissions (auto): ${notes.auto}`;
    if (word === 'plan') return `Permissions (plan): ${notes.plan}`;
    return `Permissions (${word}).`;
}
