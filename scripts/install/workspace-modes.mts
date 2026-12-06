// The installer's readers of a workspace member's mode file (mode inheritance D3b), beside workspace.js: `chainModes`, the
// mode keys a member's MODE FILE wins in the loader, and the carry a leaving child takes into its own mode file. workspace.js
// is past the size rule, so the new code sits here; its `chain`, `readWorkspace` and `realOf` are required inside each
// function, since workspace.js requires this file first.
import { createRequire } from 'node:module';
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { readJson } from './json-file.mts';

const require = createRequire(import.meta.url);

type Env = NodeJS.ProcessEnv;

const FOREIGN_FILE = 'the mode file is another checkout\'s';
const plain = (o: unknown): o is Record<string, unknown> => o !== null && typeof o === 'object' && !Array.isArray(o);

// chainValues' sibling for the mode keys: the keys a member's MODE FILE wins in the loader, with the loader's own order -
// nearest member first, a member's mode file ahead of its `.variables`, `ignore env K` lines stopping K from that member
// on - and a mode file read only where the member owns it. Only pruneChained reads it: chainValues stays on the members'
// `.variables`, which envPlan and settings.mts applyEnv compare an answer with, and neither may read one person's
// untracked file.
export function chainModes(projectRoot: string, { env = process.env }: { env?: Env } = {}): Set<string>
{
    const { chain, readWorkspace, realOf } = require('./workspace.mts') as typeof import('./workspace.mts');
    const won: Set<string> = new Set();
    if (!layout.workspaceOn({ env, projectRoot })) return won;
    const modeKeys = new Set(layout.MODE_KEYS);
    const decided = new Set();
    const { members } = chain(projectRoot);
    const skip = new Set((readWorkspace(realOf(projectRoot)).view.ignores || []).filter((i) => i.category === 'env').map((i) => i.name));
    for (const member of members)
    {
        const read = layout.readDotenv(path.join(member.root, ...member.dataRoot.split('/'), '.variables'));
        const modeFile = layout.modeFile(member.root);
        const owned = layout.pathKey(path.dirname(modeFile)) === layout.pathKey(path.join(member.root, '.claude'));
        const data = owned ? readJson(modeFile) : null;
        const modeEnv = data && plain(data.env) ? data.env : null;
        for (const key of layout.VARIABLE_KEYS)
        {
            if (layout.MEMBER_NEVER.has(key) || skip.has(key) || decided.has(key)) continue;
            if (modeKeys.has(key) && layout.valueIn(modeEnv, key) !== undefined) { won.add(key); decided.add(key); }
            else if (read && layout.valueIn(read.values, key) !== undefined) decided.add(key);
        }
        for (const i of member.view.ignores || []) if (i.category === 'env') skip.add(i.name);
    }
    return won;
}

// What a leaving child took from a member's mode file, read while the chain still holds (keepOnLeave) and written by
// `carryModes` once the unlink holds: { updates, rels, writeEnv, autoRunFrom }, or null when there is nothing to carry.
// Auto-run is no variable and is not carried: it ends at the leave, and `autoRunFrom` names the member whose own,
// untracked `1` stood.
export function modeCarryOf(root: string, { env, values, from, modeUpdates }: { env: Env, values: Record<string, string | undefined>, from: Record<string, string>, modeUpdates: Record<string, string | null> }): { updates: Record<string, string | null>, rels: string, writeEnv: Env, autoRunFrom: string | null } | null
{
    const { autoRunInherited } = require('../../stack/hooks/mode-settings.mts') as typeof import('../../stack/hooks/mode-settings.mts');
    const standing = autoRunInherited(root, env);
    const keys = Object.keys(modeUpdates);
    const autoRunFrom = standing && standing.held === 'own' ? standing.from : null;
    if (!keys.length && autoRunFrom === null) return null;
    return { updates: modeUpdates, rels: [...new Set(keys.map((k) => from[k]))].join(', '), writeEnv: { ...env, ...values }, autoRunFrom };
}

// The carry's write, run only after the child is unlinked: the keys go into the child's OWN mode file through the one
// writer, never into the tracked `.variables`. A refused write (git tracks the file, or it cannot be read) keeps nothing
// and says so; the leave goes on. Returns the keys written.
export function carryModes(root: string, carry: ReturnType<typeof modeCarryOf> | undefined, { log = () => {} }: { log?: (line: string) => void } = {}): string[]
{
    if (!carry) return [];
    const { writeModes, WHY, said } = require('../../stack/hooks/mode-settings.mts') as typeof import('../../stack/hooks/mode-settings.mts');
    if (carry.autoRunFrom !== null)
        log(`workspace: auto-run was inherited from ${carry.autoRunFrom} - it ends here; /alfred-code:mode:auto-run on in this project keeps it`);
    const keys = Object.keys(carry.updates);
    if (!keys.length) return [];
    const r = (require('./modes.mts') as typeof import('./modes.mts')).ownsModeFile(root) ? writeModes(root, carry.updates, carry.writeEnv) : { why: 'foreign' };
    if (r.why)
    {
        log(`!! workspace: ${keys.join(', ')} were inherited from ${carry.rels}'s mode file and could not be kept here (${WHY[r.why] || FOREIGN_FILE}) - they read the stack's defaults now`);
        return [];
    }
    log(`workspace: ${keys.length} ${keys.length === 1 ? 'value' : 'values'} this project read from ${carry.rels}'s mode file written into its own .claude/settings.local.json (${keys.join(', ')}) - each reads the same after it leaves${said(r as ReturnType<typeof writeModes>)}`);
    return keys;
}
