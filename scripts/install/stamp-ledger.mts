// The ledger half of the stamp: the hashes, the row shapes, and how it is written and read.
import crypto from 'node:crypto';
import type { Ledger, HashByFile, LedgerRead } from './stamp-types.mts';
import { stampText } from './stamp-text.mts';
import { validItemName } from './stamp-items.mts';

// --- the ledger (R10) ----------------------------------------------------------------------------
export const valueHash = (value: unknown) => crypto.createHash('sha256').update(String(value)).digest('hex');
// An object with its keys sorted at every level, so one entry hashes the same whatever order a writer
// (the CLI, the verify pass) put its keys in.
const stable = (v: unknown): unknown => (Array.isArray(v) ? v.map(stable)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])])) : v);
export const entryHash = (entry: unknown) => valueHash(JSON.stringify(stable(entry)));
// The two labels of the variables rows, spelled as layout-variables-json.mts spells VARIABLES_LEDGER and OLD_VARIABLES_LEDGER
// (a test holds them equal). The session hooks load this file standalone, beside no `stack/hooks` copy, so it imports neither.
const VARIABLES_LEDGER = 'variables.json';
const OLD_VARIABLES_LEDGER = '.variables';
// The variables file (workspace roles and variables, D5): the stack's variables moved there in 3.0.0, their env rows with them.
// A 3.28 stamp names it under the old label: both are read, and readLedger folds the old rows into the new label.
const LEDGER_FILES = ['settings.json', 'settings.local.json', VARIABLES_LEDGER, OLD_VARIABLES_LEDGER];
const HEX = /^[0-9a-f]{64}$/;
export const ENV_KEY = /^[A-Z][A-Z0-9_]*$/;
const FILE_KINDS = ['hooks', 'skills', 'agents'];
// The copies that sit directly in .claude: the seeded AGENTS.md (a 2.1.6 ledger still names it CLAUDE.md - read, never written),
// the full copy route's serena context (I12) and the rules canary, the one rules row.
const ROOT_FILES = ['AGENTS.md', 'CLAUDE.md', 'navigation-context.yml', '.gitignore', 'rules/alfred-rules.md'];
// A model id holds no dot, so its window's dotted path (settings.mts compactAt) splits back into three keys; custom memory's
// switch-off is a top-level key.
// A workspace row is one MEMBER of an array (settings.mts syncMembers), keyed by the member's own hash, so two members never
// share a ledger key. A key of an object (settings-keys.mts, `skillOverrides{<hash of the key>}`) is a row the same way.
// until 4.0.0: the modelSettings.<id>.autoCompactWindow rows stay readable so a later release can take ledgered windows back.
const SETTINGS_PATH = /^(?:attribution\.(?:commit|pr|sessionUrl)|worktree\.baseRef|skillListingBudgetFraction|modelSettings\.[a-z0-9][a-z0-9-]{0,99}\.autoCompactWindow|autoMemoryEnabled|autoMemoryDirectory|(?:claudeMdExcludes|permissions\.additionalDirectories|permissions\.deny|disabledMcpjsonServers)\[[0-9a-f]{64}\]|skillOverrides\{[0-9a-f]{64}\})$/;
const MCP_SCOPES = ['local', 'user'];
// Workspace layering (spec 2.2): the one account settings key D5 writes, the MCP rows a child copies from its root
// (release 2) and the wraps it put in place of a registration, each by scope.
const ACCOUNT_FILES = ['settings.json'];
export const ACCOUNT_KEYS = ['pluginConfigs.cc-plugin-agents-md@builtin.options.instructionFiles'];
const WRAP_SCOPES = ['local', 'project', 'user'];
// A server name in those two kinds follows Claude Code's own rule (plan R5) - an item name's lowercase rule would drop a
// copy of `GitHub` or `my_server` from the ledger.
const SERVER_NAME = /^[A-Za-z0-9_-]+$/;
export const validServerName = (name: unknown) => typeof name === 'string' && SERVER_NAME.test(name);
export const emptyLedger = (): Ledger => ({ env: {}, deny: [], hooks: [], mcp: {}, mcpAt: {}, files: {}, settings: {} });

// The `managed-settings` line's value: every settings row of both settings files, `<file>:<row>=<hash>`. renderLedger writes
// it, and workspace.mts refreshBelow re-renders a child's line through it, so the two never spell a row apart.
export function settingsLine(settings: HashByFile | null | undefined)
{
    return Object.entries(settings || {}).flatMap(([file, keys]) => Object.entries(keys || {}).map(([n, h]) => `${file}:${n}=${h}`)).join(',');
}

export function renderLedger(ledger: Partial<Ledger>)
{
    const { env = {}, deny = [], hooks = [], mcp = {}, mcpAt = {}, files = {}, settings = {}, account = {}, workspaceMcp = {}, workspaceWrap = {} } = ledger;
    const pairs = (map: Record<string, string> | null | undefined) => Object.entries(map || {}).map(([n, h]) => `${n}=${h}`);
    const scoped = (map: HashByFile | null | undefined) => Object.entries(map || {}).flatMap(([at, keys]) => pairs(keys).map((kv) => `${at}:${kv}`));
    // The workspace kinds write a line only when they hold a row, so a standalone stamp stays byte for byte as before.
    const kinds: Array<[string, string[]]> = [['managed-account', scoped(account)], ['workspace-mcp', scoped(workspaceMcp)], ['workspace-wrap', scoped(workspaceWrap)]];
    const optional = kinds.filter(([, rows]) => rows.length).map(([key, rows]) => `${key}: ${rows.join(',')}`);
    return [
        `managed-env: ${Object.entries(env).flatMap(([file, keys]) => pairs(keys).map((kv) => `${file}:${kv}`)).join(',')}`,
        `managed-deny: ${deny.map((d) => `${d.file}:${d.entry}`).join(',')}`,
        `managed-hooks: ${hooks.map((h) => `${h.file}:${h.hook}:${h.id}`).join(',')}`,
        `managed-mcp: ${[...pairs(mcp), ...Object.entries(mcpAt || {}).flatMap(([scope, map]) => pairs(map).map((kv) => `${scope}:${kv}`))].join(',')}`,
        `managed-files: ${pairs(files).join(',')}`,
        `managed-settings: ${settingsLine(settings)}`,
        ...optional,
    ];
}

// The ledger a stamp recorded, each kind null when its line is absent; null as a whole when the stamp
// has no ledger line at all (no stamp, or one from before R10). Every entry is checked against the
// shape the installer writes and dropped otherwise (the N1 rule: a clone can fill a stamp with any
// text, and these names reach path joins and settings writes).
export function readLedger(file: string | null): LedgerRead | null
{
    const text = stampText(file);
    if (text === null) return null;
    if (!/^(?:managed-(?:env|deny|hooks|mcp|files|settings|account)|workspace-(?:mcp|wrap)):/m.test(text)) return null;
    const items = (key: string) =>
    {
        const m = new RegExp(`^${key.includes('-') ? key : `managed-${key}`}: ?(.*)$`, 'm').exec(text);
        return m ? (m[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean) : null;
    };
    const cut = (s: string, sep: string): [string, string] => { const i = s.indexOf(sep); return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)]; };
    const out: LedgerRead = { env: null, deny: null, hooks: null, mcp: null, mcpAt: null, files: null, settings: null };
    const perFile = (kind: string, valid: RegExp) =>
    {
        const list = items(kind);
        if (!list) return null;
        const map: HashByFile = {};
        for (const item of list)
        {
            const [f, rest] = cut(item, ':');
            const [key, hash] = cut(rest, '=');
            if (LEDGER_FILES.includes(f) && valid.test(key) && HEX.test(hash)) (map[f] ||= {})[key] = hash;
        }
        return map;
    };
    const rows = perFile('env', ENV_KEY);
    // Rows under the old label join the new one; where both hold a key, the new label's row wins.
    if (rows && rows[OLD_VARIABLES_LEDGER])
    {
        rows[VARIABLES_LEDGER] = { ...rows[OLD_VARIABLES_LEDGER], ...(rows[VARIABLES_LEDGER] || {}) };
        delete rows[OLD_VARIABLES_LEDGER];
    }
    out.env = rows;
    out.settings = perFile('settings', SETTINGS_PATH);
    const deny = items('deny');
    if (deny) out.deny = deny.map((item) => { const [f, entry] = cut(item, ':'); return { file: f, entry }; })
        .filter((d) => LEDGER_FILES.includes(d.file) && d.entry);
    const hooks = items('hooks');
    if (hooks) out.hooks = hooks.map((item) => { const [f, rest] = cut(item, ':'); const [hook, id] = cut(rest, ':'); return { file: f, hook, id }; })
        .filter((h) => LEDGER_FILES.includes(h.file) && validItemName(h.hook) && HEX.test(h.id));
    const mcp = items('mcp');
    if (mcp) out.mcp = Object.fromEntries(mcp.map((item) => cut(item, '=')).filter(([n, h]) => validItemName(n) && HEX.test(h)));
    if (mcp)
    {
        out.mcpAt = {};
        for (const item of mcp)
        {
            const [scope, rest] = cut(item, ':');
            const [n, h] = cut(rest, '=');
            if (rest && MCP_SCOPES.includes(scope) && validItemName(n) && HEX.test(h)) (out.mcpAt[scope] ||= {})[n] = h;
        }
    }
    const files = items('files');
    if (files) out.files = Object.fromEntries(files.map((item) => cut(item, '=')).filter(([rel, h]) =>
    {
        const parts = rel.split('/');
        return HEX.test(h) && (ROOT_FILES.includes(rel) || (parts.length === 2 && FILE_KINDS.includes(parts[0] ?? '') && validItemName(parts[1])));
    }));
    // The workspace kinds join the read only where their line is present.
    const scopedRows = (key: string, scopes: string[], valid: (name: string) => boolean) =>
    {
        const list = items(key);
        if (!list) return undefined;
        const map: HashByFile = {};
        for (const item of list)
        {
            const [at, rest] = cut(item, ':');
            const [name, hash] = cut(rest, '=');
            if (scopes.includes(at) && valid(name) && HEX.test(hash)) (map[at] ||= {})[name] = hash;
        }
        return map;
    };
    const account = scopedRows('account', ACCOUNT_FILES, (k) => ACCOUNT_KEYS.includes(k));
    const workspaceMcp = scopedRows('workspace-mcp', MCP_SCOPES, validServerName);
    const workspaceWrap = scopedRows('workspace-wrap', WRAP_SCOPES, validServerName);
    if (account) out.account = account;
    if (workspaceMcp) out.workspaceMcp = workspaceMcp;
    if (workspaceWrap) out.workspaceWrap = workspaceWrap;
    return out;
}
