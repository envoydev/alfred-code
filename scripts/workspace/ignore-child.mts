// `workspace.js ignore-child` (W3 Task 7): a path below this root marked ignored.
import path from 'node:path';
import * as ws from '../install/workspace.mts';
import { ERROR_PREFIX, EXIT } from '../workspace-include/constants.mts';
import { Exit, arg, bad, exitFor } from './arguments.mts';
import { CASCADE_SHORT, IGNORED_BELOW_FAILED, IGNORED_NO_INSTALL, IGNORED_RELEASED, IGNORED_STAMPED, IGNORED_SWITCH_OFF } from './constants.mts';
import { env, exec, exists, rootArg, runCascade, runUpdate, sourceArg } from './effects.mts';
import { failureLines, hasFailed } from './run-report.mts';
import type { Carry, Out, TreeRow } from './types.mts';

// The projects joined to this root at or below the path: their own chain names it as the parent.
function joinedAt(root: string, rel: string, out: Out): TreeRow[]
{
    const rows = ws.subtree(root, { env, log: out }).filter((r) => r.depth === 1 && r.state === 'ok' && (r.rel === rel || r.rel.startsWith(`${rel}/`)));
    return rows.filter((r) =>
    {
        const first = ws.chain(r.root, { env, maxDepth: 1 }).members[0];
        return first && ws.realKey(first.root) === ws.realKey(root);
    });
}

// Each joined child keeps the values and rules it reads from the workspace [F12]. Returns the step that carries the mode
// files over, which waits for the mark: only then does the loader read no member for these children.
function keepValues(joined: TreeRow[], out: Out): () => void
{
    const childEnv = { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR };
    const carries: { root: string; carry: Carry; log: Out }[] = [];
    for (const { root, rel } of joined)
    {
        const log = (line: string): void => out(line.replace(/^workspace: /, `workspace: ${rel}: `));
        const kept = ws.keepOnLeave(root, { env: childEnv, log });
        if (kept.why) throw new Exit(EXIT.failed, `${ERROR_PREFIX}${rel} could not keep its values (${kept.why}) - nothing marked`);
        carries.push({ root, carry: kept.carry, log });
        ws.keepRules(root, { env: childEnv, log });
    }
    return () => { for (const { root, carry, log } of carries) ws.carryModes(root, carry, { log }); };
}

// The child's own update, which releases it, and the cascade below it. Returns whether both finished.
function release(child: TreeRow, source: string, out: Out): boolean
{
    const run = runUpdate(child.root, source);
    if (hasFailed(run))
    {
        for (const line of failureLines(run)) out(line);
        out(`${ERROR_PREFIX}${child.rel} is ignored but its own update did not finish - run /alfred-code:update there`);
        return false;
    }
    // A switch at 0 freezes the workspace part of that update: nothing was released, and nothing below runs.
    if (!ws.workspaceOn({ env, projectRoot: child.root })) { out(IGNORED_SWITCH_OFF(child.rel)); return true; }
    const below = runCascade(child.root, source);
    for (const line of below.said.split('\n').filter(Boolean)) out(line);
    const [, failed, skipped] = CASCADE_SHORT.exec(below.said) ?? [];
    const isWhole = !below.error && below.status === 0 && !Number(failed ?? 0) && !Number(skipped ?? 0);
    out(isWhole ? IGNORED_RELEASED(child.rel) : IGNORED_BELOW_FAILED(child.rel));
    return isWhole;
}

// The values are kept first, then the mark is written, then each child runs its own update and the cascade below it. A
// refusal or a missing --source writes nothing.
export function ignoreChild(out: Out): void
{
    const root = rootArg();
    const rel = arg('--add');
    if (rel === undefined) throw bad('ignore-child takes --add <rel>');
    const refused = ws.markRefusal(root, rel, { env, exec });
    if (refused) throw bad(refused);
    const joined = joinedAt(root, rel, out);
    const source = joined.length ? sourceArg() : '';
    const carryModes = keepValues(joined, out);
    const written = ws.writeWorkspace(root, (record) => ws.addIgnoredChild(record, rel, ws.diskFolds(root)), { log: out });
    if (!written.ok) throw new Exit(exitFor(written.why), `${ERROR_PREFIX}this project's workspace file could not be written (${written.why})`);
    carryModes();
    // Before each child's own update, which may fail: an ignored child reads nothing of the root unasked.
    for (const child of joined) ws.dropReadGrant(child.root, { log: out });
    const released = joined.map((child) => release(child, source, out));
    if (!joined.length)
    {
        // A plain folder holding installed projects that never joined: each of them is named, as a project there would be.
        const folder = path.join(root, ...rel.split('/'));
        const stamped = exists(folder) ? ws.stampedUnder(root, folder) : [];
        for (const line of stamped.length ? stamped.map(IGNORED_STAMPED) : [IGNORED_NO_INSTALL(rel)]) out(line);
    }
    if (released.includes(false)) throw new Exit(EXIT.failed, '');
}
