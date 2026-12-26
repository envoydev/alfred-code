#!/usr/bin/env node
// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// rules-summary.mts - the native rules summary line the prompt reminder carries (communication-reminder.js requires it):
// how many `.claude/rules` files Claude Code holds in context, a count pair per level from the topmost ancestor below the
// home folder down to the session folder, then each touched child's total. A module, never a hook: no `main`, nothing wired.
// `noteTouch` and `editNote` have their caller in rules-session.js's PreToolUse branch, which file-guards folds onto the
// file tools. Every function fails open.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keyLine, mdFiles, pathGlob, pathsOf, RULE_FILES } from './rules-session-read.mts';

type Env = Record<string, string | undefined>;
type PathModule = Pick<typeof path, 'relative' | 'sep' | 'isAbsolute'>;
interface RuleCounts { always: number; scoped: number }
interface RuleLevel extends RuleCounts { root: string; name: string }
interface ToolInput { cwd?: string; session_id?: string; agent_id?: string; tool_name?: string; tool_input?: { file_path?: string; notebook_path?: string } }

const require = createRequire(import.meta.url);

// THE SUMMARY LINE (card 'Layered native rules', 2026-11-23): how many native rules Claude Code holds in context, one count
// pair per level from the topmost ancestor below the home folder down to the session folder, then each touched child's total.
const SUMMARY_HEAD = 'Native rules, full text in context - follow them: ';
// THE EDIT-TIME REMINDER: the key lines of the path rules that match a file about to change, sent once per session, actor and file.
const EDIT_HEAD = (relative: string): string => `Rules for ${relative} (key lines - the full text is in context):`;
const EDIT_TOOLS = Object.freeze(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const AWARENESS_RULE = 'alfred-awareness.md';
const EDIT_PREFIX = 'rules-edit-';
const TOUCH_PREFIX = 'rules-touched-';
// State hygiene when a record is written: this hook's session files past 7 days go (hook-prelude.mts sweepStale); no prelude, no sweep.
const sweepOld = (dir: string, prefix: string): void => { try { (require(path.join(import.meta.dirname, 'hook-prelude.mts')) as typeof import('./hook-prelude.mts')).sweepStale(dir, prefix); } catch { /* no prelude */ } };
const editFile = (session: unknown, actor: unknown): string => `${EDIT_PREFIX}${String(session || 'nosession').replace(/[^\w.-]/g, '_')}-${String(actor || 'main').replace(/[^\w.-]/g, '_')}.json`;
const SETTINGS_FILES = ['settings.local.json', 'settings.json'];
const touchFile = (session: unknown): string => `${TOUCH_PREFIX}${String(session || 'nosession').replace(/[^\w.-]/g, '_')}.json`;
const homeOf = (env: Env): string => path.resolve(env.HOME || env.USERPROFILE || os.homedir());
const realOf = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const readJson = (file: string): unknown => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

// The claudeMdExcludes patterns of the session folder's two settings files and the account's own, each as a RegExp: Claude Code
// merges the lists of every settings layer (code.claude.com/docs/en/memory). A pattern that is no glob is dropped, and so is
// one with no slash: they match an absolute path, here without its leading separator, and no such pattern matches one.
function excludesOf(session: string, env: Env): RegExp[]
{
    const account = path.join(env.CLAUDE_CONFIG_DIR || path.join(homeOf(env), '.claude'), 'settings.json');
    const patterns = [...SETTINGS_FILES.map((f) => path.join(session, '.claude', f)), account].flatMap((file) =>
    {
        const doc = readJson(file);
        const list = doc && typeof doc === 'object' && 'claudeMdExcludes' in doc ? doc.claudeMdExcludes : undefined;
        return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && x.includes('/')) : [];
    });
    return patterns.map(pathGlob).filter((re): re is RegExp => Boolean(re));
}
const asGlobPath = (file: string): string => file.split(path.sep).join('/').replace(/^\//, '');
// A linked rule is out where a pattern matches its own path or the file it links to.
const isExcluded = (file: string, excludes: readonly RegExp[]): boolean => excludes.length > 0
    && [file, realOf(file)].some((at) => excludes.some((re) => re.test(asGlobPath(at))));

// The rule files of one folder that count, as { always, scoped }: a `paths:` frontmatter makes a rule scoped; an excluded one is out.
function countRules(root: string, excludes: readonly RegExp[]): RuleCounts
{
    const counts: RuleCounts = { always: 0, scoped: 0 };
    const dir = path.join(root, ...RULE_FILES);
    for (const f of mdFiles(dir))
    {
        const file = path.join(dir, f);
        if (isExcluded(file, excludes)) continue;
        let text = '';
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        counts[pathsOf(text).length ? 'scoped' : 'always'] += 1;
    }
    return counts;
}

// Every folder from the topmost ancestor below the home folder (or the filesystem root) down to `start`, top first.
function ancestorsOf(start: string, env: Env): string[]
{
    const home = realOf(homeOf(env));
    const out: string[] = [];
    for (let at = realOf(start); at !== path.dirname(at) && at !== home; at = path.dirname(at)) out.unshift(at);
    return out;
}

// The levels that hold native rules: [{ root, name, always, scoped }], top first, after the settings' claudeMdExcludes.
export function levelsOf(start: string, env: Env = process.env): RuleLevel[]
{
    const folders = ancestorsOf(start, env);
    const excludes = excludesOf(realOf(start), env);
    return folders.map((root) => ({ root, name: path.basename(root), ...countRules(root, excludes) })).filter((l) => l.always + l.scoped > 0);
}

// The touched-children record of a session: the child roots (folders below the project holding their own `.claude/rules`)
// a file was touched in. Never throws.
export function touchedOf(project: string, sessionId: unknown, env: Env = process.env): string[]
{
    try
    {
        const list = readJson((require(path.join(import.meta.dirname, 'layout.mts')) as typeof import('./layout.mts')).statePath(project, 'sessions', touchFile(sessionId), env));
        return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
    }
    catch { return []; }
}

// True when `at` sits strictly below `top` on the same drive: the relative path is no parent step and no absolute path
// (a file on another Windows drive relates to `top` as an absolute path). `pathModule` lets a test use path.win32.
export function isBelow(top: string, at: string, pathModule: PathModule = path): boolean
{
    const rel = pathModule.relative(top, at);
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${pathModule.sep}`) && !pathModule.isAbsolute(rel);
}

// The real path of `file`'s folder, or of its nearest existing ancestor with the rest appended as given.
function realFolderOf(file: string): string
{
    const tail: string[] = [];
    let at = path.dirname(path.resolve(file));
    for (; at !== path.dirname(at); at = path.dirname(at))
    {
        try { return path.join(fs.realpathSync.native(at), ...tail.reverse()); }
        catch { tail.push(path.basename(at)); }
    }
    return path.join(at, ...tail.reverse());
}

// Add to the record each child root `file` sits in below `project` (both real-pathed, the roots stored real). Never throws.
export function noteTouch(project: string, sessionId: unknown, file: string, env: Env = process.env): void
{
    try
    {
        const top = realOf(project);
        const kept = touchedOf(project, sessionId, env);
        const found: string[] = [];
        for (let at = realFolderOf(file); isBelow(top, at); at = path.dirname(at))
            if (mdFiles(path.join(at, ...RULE_FILES)).length) found.push(at);
        const fresh = found.filter((root) => !kept.includes(root));
        if (!fresh.length) return;
        const target = (require(path.join(import.meta.dirname, 'layout.mts')) as typeof import('./layout.mts')).statePath(project, 'sessions', touchFile(sessionId), env);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, JSON.stringify([...kept, ...fresh]));
        sweepOld(path.dirname(target), TOUCH_PREFIX);
    }
    catch { /* the record is a hint */ }
}

// The one line the prompt reminder carries; '' when no level holds a rule. Never throws.
export function summaryLine(start: string, sessionId: unknown, env: Env = process.env): string
{
    try
    {
        const levels = levelsOf(start, env);
        if (!levels.length) return '';
        const shown = new Set(levels.map((l) => l.root));
        const excludes = excludesOf(realOf(start), env);
        const touched = touchedOf(start, sessionId, env).filter((root) => !shown.has(root)).map((root) =>
        {
            const n = countRules(root, excludes);
            return { name: path.basename(root), total: n.always + n.scoped };
        }).filter((c) => c.total > 0);
        return SUMMARY_HEAD + [...levels.map((l) => `${l.name} (${l.always} always-on, ${l.scoped} by path)`), ...touched.map((c) => `${c.name} (${c.total})`)].join(' + ');
    }
    catch { return ''; }
}

const posixRelative = (from: string, to: string): string => path.relative(from, to).split(path.sep).join('/');

// The path rules of `folder` that match `real` (the file's real path), as '- <name>: <key line>' lines; an excluded rule is out.
function matchingRules(folder: string, real: string, excludes: readonly RegExp[]): string[]
{
    const dir = path.join(folder, ...RULE_FILES);
    const rel = posixRelative(folder, real);
    const lines: string[] = [];
    for (const f of mdFiles(dir))
    {
        const file = path.join(dir, f);
        if (isExcluded(file, excludes)) continue;
        let text = '';
        try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
        const hit = pathsOf(text).some((glob) => { const re = pathGlob(glob); return re && re.test(rel); });
        if (hit) lines.push(`- ${f.slice(0, -3)}: ${keyLine(text)}`);
    }
    return lines;
}

// The reminder for one file: the matching rules' key lines from every level between the topmost ancestor (the summary's top level)
// and the file's folder, top first (a file at or below the session folder only), and the line naming the nearest child folder below the session folder that holds its own
// alfred-awareness rule. '' when no path rule matched, the file sits outside the session folder, or anything throws.
export function editReminder(file: string, start: string, env: Env = process.env): string
{
    try
    {
        const top = ancestorsOf(start, env)[0];
        if (!top) return '';
        const session = realOf(start);
        const real = path.join(realFolderOf(file), path.basename(file));
        if (!isBelow(session, real)) return '';   // a file outside the session folder: Claude Code loaded none of that tree's rules
        const excludes = excludesOf(session, env);
        const lines: string[] = [];
        let child = '';
        for (let at = path.dirname(real); at === top || isBelow(top, at); at = path.dirname(at))
        {
            lines.unshift(...matchingRules(at, real, excludes));
            if (!child && isBelow(session, at) && fs.existsSync(path.join(at, ...RULE_FILES, AWARENESS_RULE))) child = path.basename(at);
        }
        if (!lines.length) return '';
        if (child) lines.push(`- ${child}'s alfred-awareness wins for this file.`);
        return [EDIT_HEAD(posixRelative(session, real)), ...lines].join('\n');
    }
    catch { return ''; }
}

// `editReminder` once per session, actor and file: the record is `rules-edit-<session>-<actor>.json`, the real paths already sent.
export function editNote(project: string, sessionId: unknown, actor: unknown, file: string, env: Env = process.env): string
{
    try
    {
        const target = (require(path.join(import.meta.dirname, 'layout.mts')) as typeof import('./layout.mts')).statePath(project, 'sessions', editFile(sessionId, actor), env);
        const kept = readJson(target);
        const sent = Array.isArray(kept) ? kept.filter((x): x is string => typeof x === 'string') : [];
        const real = path.join(realFolderOf(file), path.basename(file));
        if (sent.includes(real)) return '';
        const text = editReminder(file, project, env);
        if (!text) return '';
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, JSON.stringify([...sent, real]));
        sweepOld(path.dirname(target), EDIT_PREFIX);
        return text;
    }
    catch { return ''; }
}

// B16: a file under the data root (`.alfred/`) other than the docs root is the plugin's own state, no project file: the docs root holds
// the user's own docs, so its rules attach. A copy without layout.mts attaches as before.
function isPluginState(project: string, file: string): boolean
{
    try { return (require(path.join(import.meta.dirname, 'layout.mts')) as typeof import('./layout.mts')).underStateOnly(project, file); }
    catch { return false; }
}

// A PreToolUse call on a file tool (file-guards folds rules-session.js onto the file tools): the touch is recorded for the summary
// line, and an edit tool hears the key lines of the path rules that match its file, once per session, actor and file. Prints the
// hook answer itself; a payload with no file prints nothing.
export function onFileTool(input: ToolInput, env: Env = process.env): void
{
    const given = input.tool_input && (input.tool_input.file_path || input.tool_input.notebook_path);
    if (typeof given !== 'string' || !given) return;
    const start = env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
    const file = path.resolve(input.cwd || process.cwd(), given);
    noteTouch(start, input.session_id, file, env);
    if (!EDIT_TOOLS.includes(String(input.tool_name || ''))) return;
    if (isPluginState(start, file)) return;   // B16: the plugin's own state is no project file, so no path rule attaches
    const text = editNote(start, input.session_id, String(input.agent_id || 'main'), file, env);
    if (text) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: text } }));
}
