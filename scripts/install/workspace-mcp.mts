// A linked member's MCP registrations as a child sees them: the servers it ignores, and the hint for one it cannot reach (D8).
import fs from 'node:fs';
import path from 'node:path';
import { parseJson } from './json-file.mts';
import { registrationsAt } from './mcp.mts';
import * as stamp from './stamp-command.mts';
import { accountPaths } from './workspace-account.mts';
import { chain } from './workspace-chain.mts';
import { wideRange } from './workspace-excludes.mts';
import { APPROVE_ONCE } from './workspace-constants.mts';
import { readWorkspace, realOf } from './workspace-record.mts';
import type { Ancestors, Ctx, Env, Ignore, LocalRegistrations } from './workspace-types.mts';
import { isPlainObject } from '../core/values.mts';

const ignoredMcp = (ignores: Ignore[] | null | undefined): string[] => (ignores || []).filter((i) => i.category === 'mcp').map((i) => i.name);
// The `ignore mcp` names some ancestor's .mcp.json registers, then (D16) every server of a .mcp.json in the range that
// `self`'s own .mcp.json does not declare.
export function mcpJsonIgnores(ancestors: Ancestors, ignores: Ignore[], self: string | null | undefined): string[]
{
    const names = ignoredMcp(ignores);
    const range = wideRange(ancestors);
    if (!names.length && !range.length) return [];
    const servers = (root: string) => registrationsAt({ scope: 'project', mcpFile: path.join(root, '.mcp.json'), projectRoot: root }).servers;
    const held = ancestors.map(servers);
    const out = names.filter((n) => held.some((s) => Object.hasOwn(s, n)));
    const own = range.length && self ? servers(self) : {};
    for (const dir of range) for (const n of Object.keys(servers(dir))) if (!Object.hasOwn(own, n) && !out.includes(n)) out.push(n);
    return out;
}

// A folder's account-file key, compared case-folded with `\` as `/` (A8: Windows keeps the case typed at `cd`).
const foldKey = (p: string): string => String(p).replace(/\\/g, '/').replace(/(.)\/+$/, '$1').toLowerCase();
// The account file's local-scope registrations for `root`: { state, servers, keys, user } - state 'ok', 'unreadable' (the
// file cannot be read, parsed or is no object), 'ambiguous' (two or more `projects` keys name the folder) or 'nokey' (none
// does, or there is no file); `user` is the top-level (user-scope) list. Read only, through json-file.mts.
function localRegistrations({ accountFile, root }: { accountFile: string, root: string }): LocalRegistrations
{
    const none = (state: LocalRegistrations['state'], keys: string[] = [], user: Record<string, unknown> = {}): LocalRegistrations => ({ state, servers: {}, keys, user });
    let text;
    try { text = fs.readFileSync(accountFile, 'utf8'); }
    catch (e) { return none((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'nokey' : 'unreadable'); }
    let data;
    try { data = parseJson(text); }
    catch { return none('unreadable'); }
    if (!isPlainObject(data)) return none('unreadable');
    const user = isPlainObject(data.mcpServers) ? data.mcpServers : {};
    const projects = isPlainObject(data.projects) ? data.projects : {};
    const want = new Set([foldKey(path.resolve(root)), foldKey(realOf(root))]);
    const keys = Object.keys(projects).filter((k) => want.has(foldKey(k)) || want.has(foldKey(realOf(k))));
    if (keys.length > 1) return none('ambiguous', keys, user);
    if (!keys.length) return none('nokey', keys, user);
    const held = projects[(keys[0] as string)];
    return { state: 'ok', servers: isPlainObject(held) && isPlainObject(held.mcpServers) ? held.mcpServers : {}, keys, user };
}
export const parentRegistrations = ({ accountFile, parentRoot }: { accountFile: string, parentRoot: string }): LocalRegistrations => localRegistrations({ accountFile, root: parentRoot });

// Since 2.10.1 the stack writes no MCP registration, so a child is told about a linked member's local-scope server it
// cannot see and is never given a copy (spec D8): one line per server, names only - never the entry's JSON or a value.
// `approval` is APPROVE_ONCE's verdict, a parameter so a test can pin the line both ways.
export function hintLine(name: string, rel: string, { approval = APPROVE_ONCE }: { approval?: boolean | undefined } = {}): string
{
    const n = stamp.validServerName(name) ? name : JSON.stringify(name);
    return `mcp ${n}: registered for ${rel} only (local scope) - not seen here. Share it: claude mcp add-json -s user, or the root's .mcp.json${approval ? ' - approve it once in this folder' : ''}; or copy it here: claude mcp get ${n} in ${rel}, then claude mcp add-json -s local ${n}`;
}

// The hint for `projectRoot`: each linked member's local-scope server not registered here at any scope, not in a
// .mcp.json here or in a folder above (which reaches this project natively, probe P2) and not under `ignore mcp` -
// the nearest member naming it wins. An unreadable account file, or two keys for this project or a member, is one
// `!!` line; a member with no key registers nothing locally, so it says nothing. Read only.
export function hintLines(projectRoot: string, { env = process.env, accountFile = accountPaths(env).accountFile, approval }: { env?: Env, accountFile?: string | undefined, approval?: boolean | undefined } = {}): string[]
{
    const linked = chain(projectRoot);
    if (!linked.members.length) return [];
    const here = localRegistrations({ accountFile, root: projectRoot });
    if (here.state === 'unreadable') return [`!! workspace: ${accountFile} could not be read - no MCP hint for the linked folders`];
    if (here.state === 'ambiguous') return [`!! workspace: ${accountFile} holds ${here.keys.length} entries for this project (${here.keys.join(', ')}) - no MCP hint for it`];
    const seen = new Set([...Object.keys(here.servers), ...Object.keys(here.user), ...ignoredMcp(readWorkspace(projectRoot, { env }).view.ignores)]);
    for (let dir = realOf(projectRoot); ; dir = path.dirname(dir))
    {
        for (const n of Object.keys(registrationsAt({ scope: 'project', mcpFile: path.join(dir, '.mcp.json'), projectRoot: dir }).servers)) seen.add(n);
        if (path.dirname(dir) === dir) break;
    }
    const lines: string[] = [];
    for (const member of linked.members)
    {
        const reg = localRegistrations({ accountFile, root: member.root });
        if (reg.state === 'ambiguous') { lines.push(`!! workspace: ${accountFile} holds ${reg.keys.length} entries for ${member.rel} (${reg.keys.join(', ')}) - no MCP hint for it`); continue; }
        for (const name of Object.keys(reg.servers).sort())
        {
            if (seen.has(name)) continue;
            seen.add(name);
            lines.push(hintLine(name, member.rel, { approval }));
        }
    }
    return lines;
}

export const keptCopiesLine = (names: string[]): string => `workspace: the MCP registrations an earlier release copied here (${names.join(', ')}) are kept as yours - nothing records them now; claude mcp remove <name> -s local takes one out`;

// An earlier release's D2 copies: the stamp's `workspace-mcp` rows and `state/workspace-mcp.json` go, the registrations
// stay as the user's, named in one line. Never a registration or the account file. Runs after the hint, which skips a
// server registered here, so a copy is never hinted.
function retireMcpCopies(ctx: Ctx): { rows: number, stateRemoved: boolean }
{
    const names = Object.keys(((ctx.ledger && ctx.ledger.workspaceMcp) || {}).local || {}).sort();
    const stateFile = path.join(ctx.projectRoot, ctx.dataInfo.root, 'state', 'workspace-mcp.json');
    const stateRemoved = fs.existsSync(stateFile);
    if (stateRemoved) fs.rmSync(stateFile, { force: true });
    if (names.length) ctx.log(`  ${keptCopiesLine(names)}`);
    ctx.workspaceMcp = null;
    return { rows: names.length, stateRemoved };
}

// After the excludes, in a child: the hint, then the older copies' record goes. Off, it is frozen: the rows stay as
// recorded and nothing is printed.
export function mcpHint(ctx: Ctx): void
{
    const w = ctx.workspace || { on: false, members: [] };
    const prior = ((ctx.ledger && ctx.ledger.workspaceMcp) || {}).local || {};
    ctx.workspaceMcp = Object.keys(prior).length ? { local: prior } : null;
    if (!w.on) return;
    if (w.members.length) for (const line of hintLines(ctx.projectRoot, { env: ctx.env, accountFile: ctx.accountFile })) ctx.log(`  ${line}`);
    retireMcpCopies(ctx);
}
