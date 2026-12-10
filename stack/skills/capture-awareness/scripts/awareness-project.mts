// awareness-project.mts - the project: its docs root, its install stamp, the precheck and the live rule's sections.
import path from 'node:path';
import type { PolicyBlock, Precheck, PrecheckHit } from './awareness-types.mts';
import { readDir, readText, relTo, statOf } from './awareness-io.mts';
import { dataRoot } from './awareness-routing.mts';

// ---------------------------------------------------------------- the project, and the live rule

// This script has no hook-prelude.mts to share, so it reads the key itself. The docs root is <data root>/docs (2.8.0, the
// user's ruling of 2026-10-20); a leftover ALFRED_CODE_DOCS_PATH, which an update moves and removes, is still read first,
// for an install not updated since.
const DOCS_PATH_KEYS = ['ALFRED_CODE_DOCS_PATH'];

export function docsRoot(projectRoot: string): { value: string; from: string }
{
    for (const key of DOCS_PATH_KEYS)
    {
        if (process.env[key]) return { value: process.env[key], from: `${key} in the environment` };
    }
    // A local-scope install writes the key into settings.local.json, which is read over settings.json (R99).
    for (const file of ['settings.local.json', 'settings.json'])
    {
        try
        {
            const env: Record<string, string> = (JSON.parse(readText(path.join(projectRoot, '.claude', file)) || '{}') || {}).env || {};
            for (const key of DOCS_PATH_KEYS)
            {
                if (env[key]) return { value: env[key], from: `${key} in .claude/${file} env` };
            }
        }
        catch { /* a malformed settings file is the next one's case, not a failure */ }
    }
    return { value: `${dataRoot(projectRoot)}/docs`, from: 'the data root\'s docs/' };
}

// This script ships inside a skill with no installer module beside it, so it names the stamp itself.
const STAMPS = ['.claude/alfred-code.stamp'];

export function installStamp(projectRoot: string): string | null
{
    const text = STAMPS.map((f) => readText(path.join(projectRoot, f))).find((t) => t !== null) ?? null;
    if (text === null) return null;
    const pick = (k: string) => (new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(text) || [])[1];
    const sha = (pick('sha') || '').trim();
    const version = (pick('version') || '').trim();
    if (!sha && !version) return null;
    return `${version || 'no version'}@${sha.slice(0, 7) || 'no sha'}`;
}

// The precheck the shell form could never make print empty: its `find ... -newer` listed the start
// DIRECTORIES, whose mtime moves on every child create or rename (the rule's own save included),
// and `head -3` then filled with those three directories and hid the real changed files. FILES
// only, the generated rules excluded, newest first, and a COUNT before the names.
export function precheck(projectRoot: string, rulePath: string): Precheck
{
    const ruleStat = statOf(rulePath);
    if (!ruleStat) return { first: true, hits: [] };
    const skipName = (n: string) => /^(alfred|baseline)-project-/.test(n) || ['project-code-style.md', 'alfred-awareness.md', 'alfred-agent-awareness.md', 'alfred-related-context.md', 'alfred-architecture.md'].includes(n);
    const hits: PrecheckHit[] = [];
    const visit = (p: string, depth: number): void =>
    {
        const st = statOf(p);
        if (!st) return;
        if (st.isDirectory())
        {
            if (depth > 6) return;
            for (const e of readDir(p)) visit(path.join(p, e.name), depth + 1);
            return;
        }
        if (!st.isFile() || skipName(path.basename(p)) || path.resolve(p) === path.resolve(rulePath)) return;
        if (st.mtimeMs > ruleStat.mtimeMs) hits.push({ path: relTo(projectRoot, p), mtime: st.mtimeMs });
    };
    for (const src of ['.claude/skills', '.claude/agents', '.claude/rules', '.alfred/stack/rules', '.mcp.json', ...STAMPS])
    {
        visit(path.join(projectRoot, src), 0);
    }
    hits.sort((a, b) => b.mtime - a.mtime);
    const captured = ((/^Captured:\s*(.+)$/m.exec(readText(rulePath) || '') || [])[1] || 'no Captured: line').trim();
    // Every update rewrites the stamp, a no-op one included, so a newer stamp alone said drift after each update and
    // the full compose that followed came out identical. When the stamp is the ONLY newer file, its revision is
    // compared with the one the rule's `Captured: <date> from <version>@<sha>` line recorded: the same revision is
    // no drift. A stamp with no revision, or a rule with no `from`, stays drift.
    const recorded = (/\bfrom\s+(\S+)\s*$/.exec(captured) || [])[1];
    const live = installStamp(projectRoot);
    if (hits.length && hits.every((h) => STAMPS.includes(h.path)) && live && recorded === live)
    {
        return { first: false, hits: [], captured, stampSame: live };
    }
    return { first: false, hits, captured };
}

export const sectionsOf = (text: string | null): Map<string, string> =>
{
    const map = new Map<string, string>();
    let head = '(preamble)';
    let buf: string[] = [];
    for (const line of (text || '').split(/\r?\n/))
    {
        if (/^## /.test(line)) { map.set(head, buf.join('\n').trim()); head = line.trim(); buf = []; }
        else buf.push(line);
    }
    map.set(head, buf.join('\n').trim());
    return map;
};

export const normalize = (t: string | null): string => (t || '').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n+$/, '\n');

// The Captured line is the run's date, so it never counts as a change: an identical rewrite stays skipped on a later day.
export const withoutCaptured = (t: string): string => t.replace(/^Captured:.*\n/m, '');

// The policy block ships VERBATIM from the skill - it is the ONE home of the house usage policy and
// its `policy-rev` stamp is what tells a current copy from a two-release-old one. The skill's copy
// carries the `<docs-path>` placeholder the generated rule must resolve, so the comparison puts it
// back before it compares.
export function policyBlock(text: string | null): PolicyBlock
{
    const lines = (text || '').split(/\r?\n/);
    const at = lines.findIndex((l) => /<!--\s*policy-rev:\s*[0-9a-f]+\s*-->/.test(l));
    if (at === -1) return { rev: null, lines: [] };
    const rev = (/policy-rev:\s*([0-9a-f]+)/.exec(lines[at] as string) || [])[1];
    const body = [];
    for (let i = at + 1; i < lines.length; i++)
    {
        const line = lines[i] as string;
        if (/^#{1,6} /.test(line) || /^```/.test(line)) break;
        body.push(line);
    }
    return { rev, lines: body.map((l) => l.trim()).filter(Boolean) };
}

export function mcpRowsOf(text: string | null): string[] | null
{
    const lines = (text || '').split(/\r?\n/);
    const at = lines.findIndex((l) => /^## MCP routing\s*$/.test(l));
    if (at === -1) return null;
    const rows: string[] = [];
    for (let i = at + 1; i < lines.length; i++)
    {
        const l = lines[i] as string;
        if (/^## /.test(l)) break;
        if (/^- /.test(l)) rows.push(l.trim());
        else if (rows.length && /^[ \t]+\S/.test(l)) rows[rows.length - 1] += ` ${l.trim()}`;
    }
    return rows;
}
