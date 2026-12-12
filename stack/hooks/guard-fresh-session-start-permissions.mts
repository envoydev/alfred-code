// The auto-run start contract's permissions line: it names the session's permission mode and what the user does about
// it before leaving. Pure - the mode comes in from the hook payload; a non-string, or a word that is no mode name, reads as absent.
import { AUTO_NOTE, AWAY_NOTE, MODE_WORD, PLAN_NOTE } from './guard-fresh-session-start-permissions-constants.mts';

/** The line the contract tells the model to say word for word, one text per permission mode. */
export function permissionModeLine(mode: unknown): string
{
    const word = typeof mode === 'string' && MODE_WORD.test(mode) ? mode : 'default';
    if (word === 'default' || word === 'acceptEdits') return `Permissions (${word}): calls no allow rule covers will prompt. ${AWAY_NOTE}`;
    if (word === 'auto') return `Permissions (auto): ${AUTO_NOTE}`;
    if (word === 'plan') return `Permissions (plan): ${PLAN_NOTE}`;
    return `Permissions (${word}).`;
}
