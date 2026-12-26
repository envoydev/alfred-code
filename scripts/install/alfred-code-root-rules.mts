// What a workspace's top root holds as its own, read for main's read-back and for its selection.
import fs from 'node:fs';
import path from 'node:path';
import type { InstallerContext } from './alfred-code-context.mts';
import { hasMarker } from './native-rules.mts';
import * as stampLayer from './stamp-command.mts';
import * as workspace from './workspace.mts';

/**
 * What a workspace's top root holds as its own, and the line to say where it held none of the always-on rules; null where this
 * project is no such root. A root is one with a joined child, the answered role, or a rule held for members, and no parent -
 * a root whose last child left, or with the workspace switched off, is one still.
 *
 * Its own: the locked always-on rules, a rule its store records that is not held for members (the test `addToStore` uses), and
 * one with a marked native copy that no child's keep asks for - a root writes none for a rule a member alone picked. A release
 * that marked the root's own rules as held for a member pruned them.
 */
export function rootRules(ctx: InstallerContext): { own: Set<string>; notice: string | null } | null
{
    if (ctx.wsPrep.parent) return null;
    const { view, record } = workspace.readWorkspace(ctx.projectRoot, { dataRoot: ctx.dataInfo.root });
    const held = ((ctx.stampFile && stampLayer.readMemberPicks(ctx.stampFile)) || []).filter((line) => line.startsWith('rule ')).map((line) => line.slice(5));
    if (view.parent || !(view.children.length || record.role === 'root' || held.length)) return null;
    const marked = (name: string): boolean =>
    {
        const file = path.join(ctx.claudeDir, 'rules', `${name}.md`);
        try { return fs.lstatSync(file).isFile() && hasMarker(fs.readFileSync(file, 'utf8')); }
        catch { return false; }
    };
    const always = (ctx.always.rules || []) as string[];
    const recorded = Object.keys(((ctx.stampFile && stampLayer.readLibrary(ctx.stampFile)) || {}).rules || {});
    const strayed = held.filter((name) => !marked(name));
    // A rule kept for a set-aside child has a marked copy too, and is not the root's for that.
    const kept = new Set([...((ctx.stampFile && stampLayer.readKeptOnly(ctx.stampFile)) || []), ...Object.values(view.keptFor || {}).flat()]);
    const own = new Set([...always, ...recorded.filter((name) => !held.includes(name)), ...held.filter((name) => marked(name) && !kept.has(`rule ${name}`))].map((name) => `rule ${name}`));
    // Read from the stamp, not from the run's lines: a selection that names no rule says nothing about what the root holds.
    if (!ctx.stampFile || !always.length || !always.every((name) => !recorded.includes(name) || strayed.includes(name))) return { own, notice: null };
    const named = strayed.filter((name) => !always.includes(name)).join(', ');
    const beyond = named ? `${named} stands for members only, and the root may have picked ${named}` : 'A stack rule the root picked beyond these may be recorded nowhere';
    return { own, notice: `  !! workspace: this root did not hold the always-on rules as its own - they are added now. ${beyond}: add it with /alfred-code:configure` };
}
