// The shared fixture of the rule-rename suites (install-rules-rename-*.test.mts): the selection, the old-install builders and the snapshot of what a run left.

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import retiredRuleTexts from '../scripts/fixtures/retired-rules.js';
import * as library from '../scripts/install/library.mts';

const { hashItem } = library;

export const textOf = (files: Record<string, string>, name: string): string =>
{
    const text = files[name];
    assert.ok(text !== undefined, `${name} is there`);
    return text;
};
interface Snapshot { files: Record<string, string>; stamp: Record<string, string> }
export interface SeedState { text: string; template: string | null; hash: string | null; ledgered: string | undefined }

// alfred-git retired on 2026-10-21 (its lines are the seeded GIT-PREFERENCES.md); baseline-git's successor is the preferences rule.
// alfred-memory retired on 2026-10-24 (the stack depends on no MCP server): baseline-memory's successor is gone, so its old
// copy goes on its shipped text alone.
export const SHIPPED = ['docs-root', 'interaction', 'navigation', 'preferences', 'quality-gates', 'security'];
export const SEL = `skill markdown-style\nrule markdown-docs\n${SHIPPED.map((n) => `rule alfred-${n}`).join('\n')}\n`;
// The install is the walk's; the update is what /alfred-code:update runs - the read-back of what is on disk.
export const UPDATE = (scope = 'project') => ['--scope', scope, '--installed-only'];
export const GENERATED = ['agent-capabilities', 'related-context', 'architecture', 'run-book'];
// The name each generated pointer carries since the 2026-10-13 rename (selection.mts GENERATED_RULES).
export const NOW: Record<string, string> = { 'agent-capabilities': 'alfred-agent-awareness', 'related-context': 'alfred-related-context', architecture: 'alfred-architecture', 'run-book': 'alfred-project-awareness' };
export const body = (n: string) => `---\ndescription: generated ${n}\n---\n\n${n} body - kept byte for byte\n`;

export const rulesOf = (repo: string) => path.join(repo, '.claude', 'rules');
// Workspace stage 4c: a fresh install keeps its rules in the store; an install from before it held them in .claude/rules,
// so a case that builds an older install first moves them back there. A run's result is read from both folders.
const storeOf = (repo: string) => path.join(repo, '.alfred', 'stack', 'rules');
export function oldShape(repo: string)
{
    fs.mkdirSync(rulesOf(repo), { recursive: true });
    for (const f of fs.existsSync(storeOf(repo)) ? fs.readdirSync(storeOf(repo)) : []) fs.renameSync(path.join(storeOf(repo), f), path.join(rulesOf(repo), f));
    return rulesOf(repo);
}
export const ruleFiles = (repo: string) => [...new Set([storeOf(repo), rulesOf(repo)].flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d) : [])))].sort();
export const ruleFile = (repo: string, f: string) => (fs.existsSync(path.join(storeOf(repo), f)) ? path.join(storeOf(repo), f) : path.join(rulesOf(repo), f));
export const stampOf = (repo: string) => path.join(repo, '.claude', 'alfred-code.stamp');
export const stampRules = (repo: string) => Object.fromEntries((((/^library-rules: (.*)$/m.exec(fs.readFileSync(stampOf(repo), 'utf8')) || [])[1]) || '')
    .split(',').filter((s) => s.includes('=')).map((s): [string, string] =>
    {
        const [name = '', hash = ''] = s.split('=');
        return [name, hash];
    }));

// What a run left: the rule files with their bytes, and the stamp's library-rules names.
export function snap(repo: string): Snapshot
{
    const files: Record<string, string> = {};
    for (const f of ruleFiles(repo)) files[f] = fs.readFileSync(ruleFile(repo, f), 'utf8');
    return { files, stamp: stampRules(repo) };
}

// Turn a fresh (new-shape) install into what 2.1.5 left: the seven library copies under their old names with
// the stamp's hashes to match (the file name is part of a copy's hash), the generated files under theirs,
// and two files the stack never wrote.
export function makeOld(repo: string, { edit = [] }: { edit?: string[] } = {})
{
    const dir = oldShape(repo);
    const text = fs.readFileSync(stampOf(repo), 'utf8');
    const rows = Object.entries(stampRules(repo));
    const moved = rows.map(([name, hash]): [string, string | null] =>
    {
        const m = /^alfred-(docs-root|interaction|navigation|quality-gates|security)$/.exec(name);
        if (!m) return [name, hash];
        const old = `baseline-${m[1]}`;
        fs.renameSync(path.join(dir, `${name}.md`), path.join(dir, `${old}.md`));
        return [old, hashItem(path.join(dir, `${old}.md`))];
    }).filter(([name]) => name !== 'alfred-preferences');
    // 2.1.5 had no preferences rule and shipped the git rule as baseline-git, and the memory rule as baseline-memory:
    // their real texts, recorded.
    fs.rmSync(path.join(dir, 'alfred-preferences.md'));
    for (const old of ['baseline-git', 'baseline-memory'] as const)
    {
        fs.writeFileSync(path.join(dir, `${old}.md`), SHIPPED_OLD[old]);
        moved.push([old, hashItem(path.join(dir, `${old}.md`))]);
    }
    fs.writeFileSync(stampOf(repo), text.replace(/^library-rules: .*$/m, `library-rules: ${moved.map(([n, h]) => `${n}=${h}`).join(',')}`));
    for (const g of GENERATED) fs.writeFileSync(path.join(dir, `baseline-project-${g}.md`), body(g));
    fs.writeFileSync(path.join(dir, 'project-code-style.md'), body('code-style'));
    fs.writeFileSync(path.join(dir, 'baseline-mine.md'), 'my own rule\n');
    fs.writeFileSync(path.join(dir, 'baseline-project-notes.md'), 'my own project rule\n');
    for (const n of edit) fs.appendFileSync(path.join(dir, `baseline-${n}.md`), 'a hand edit\n');
}

// audit 2026-10-10 C10: a 0.2.x / 1.x install updated by 2.2.0 or 2.2.1 kept its seven baseline-* copies unjudged and the
// stamp that run wrote records the alfred-* rules, so the opening-line claim above (no rule recorded) never ran again and
// both sets loaded on every message (34,059 chars). The copies are real shipped texts (scripts/fixtures/retired-rules.js -
// three of the seven, whose history holds a text free of the retired 1.x name).
export const SHIPPED_OLD = retiredRuleTexts;
