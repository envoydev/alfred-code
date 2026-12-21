// One reader per line of the stamp, and the line marker.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { stampText } from './stamp-text.mts';
import { validItemName } from './stamp-items.mts';
import type { LinkRow, StoodDown, McpDenied } from './stamp-types.mts';
import { ENV_KEY } from './stamp-ledger.mts';

const require = createRequire(import.meta.url);

// The two picked lines of a stamp. A stamp that carries neither (an older stamp, the shell twin's, no
// stamp) reads as null - it never recorded picks, which is not the same answer as recording none.
export function readPicked(file: string | null)
{
    const text = stampText(file) ?? '';
    if (!/^picked-(skills|agents):/m.test(text)) return null;
    const list = (key: string) => ((new RegExp(`^${key}: (.*)$`, 'm').exec(text) || [])[1] || '').split(',').map((s) => s.trim()).filter(Boolean);
    return { skills: list('picked-skills'), agents: list('picked-agents') };
}

// Workspace layering (spec 2.2): the picks that are this project's own (`own-picks: <category>/<name>,...`) and the env
// keys it set itself (`own-env:`), each null when the line is absent - no line is the first child run, an empty line
// is an answer. An entry of any other shape is dropped (the N1 rule: a stamp is project text).
const OWN_CATEGORIES = ['skill', 'agent', 'rule', 'hook', 'mcp', 'plugin'];
function lineOf(file: string | null, key: string)
{
    const text = stampText(file);
    if (text === null) return null;
    const m = new RegExp(`^${key}:[ \\t]?(.*)$`, 'm').exec(text);
    return m ? (m[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean) : null;
}

export function readOwnPicks(file: string | null)
{
    const items = lineOf(file, 'own-picks');
    if (!items) return items;
    return items.map((s) => s.split('/')).filter((p) => p.length === 2 && OWN_CATEGORIES.includes(p[0] ?? '') && validItemName(p[1])).map(([c, n]) => `${c} ${n}`);
}

// Workspace stage 3: the links a run made (`links: <kind>/<file>=<symlink|junction|copy>[@<sha256>],...`) and the picks a
// workspace root holds for its members (`member-picks: skill/<name>,...`). An entry of any other shape is dropped (N1).
export const linksValue = (record: LinkRow[]) => record.map((e) => `${e.path}=${e.kind}${e.hash ? `@${e.hash}` : ''}`).join(',');
export const readLinks = (file: string | null) => (lineOf(file, 'links') || []).map((s) => /^(skills\/([^/=]+)|agents\/([^/=]+?)(?:\.md)?)=(symlink|junction|copy)(?:@([0-9a-f]{64}))?$/.exec(s))
    .filter((m): m is RegExpExecArray => m !== null && validItemName(m[2] || m[3]) && (m[4] === 'copy') === Boolean(m[5])).map((m) => ({ path: m[1] ?? '', kind: m[4] ?? '', hash: m[5] || '' }));
const readPickLine = (file: string | null, key: string) =>
{
    const items = lineOf(file, key);
    return items && items.map((s) => s.split('/')).filter((p) => p.length === 2 && ['skill', 'agent', 'rule'].includes(p[0] ?? '') && validItemName(p[1]))
        .map(([c, n]) => `${c} ${n}`);
};
export const readMemberPicks = (file: string | null) => readPickLine(file, 'member-picks');
// The items a root's store holds only for a set-aside child's keep (`kept-only: skill/<name>,...`), a subset of member-picks.
export const readKeptOnly = (file: string | null) => readPickLine(file, 'kept-only');

export function readOwnEnv(file: string | null)
{
    const items = lineOf(file, 'own-env');
    return items ? items.filter((k) => ENV_KEY.test(k)) : items;
}

// 'declined' when the D5 ask was answered 'Leave it' for this project, else ''.
export const readInstructionsBoth = (file: string | null) => ((lineOf(file, 'instructions-both') || [])[0] === 'declined' ? 'declined' : '');
// True when a join answered between runs left this project's 2.12 values in settings for the next run to prune
// (workspace.mts pruneChained under `seeds`); the stamp that run writes carries no such line.
export const readJoinPrune = (file: string | null) => (lineOf(file, 'join-prune') || [])[0] === 'settings';

// One `key: value` line set, replaced or (value null) removed in place, the rest of the stamp left byte for byte - for
// the workspace CLI, which answers an ask between installer runs. A new line goes before `library-skills:`. True when
// the file changed.
export function markLine(file: string, key: string, value: string | null)
{
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return false; }
    const re = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:.*(?:\r?\n|$)`, 'm');
    const line = value === null ? '' : `${key}: ${value}\n`;
    let next;
    if (re.test(text)) next = text.replace(re, line);
    else if (value === null) return false;
    else
    {
        const at = text.search(/^library-skills:/m);
        next = at < 0 ? `${text}${text.endsWith('\n') || !text ? '' : '\n'}${line}` : `${text.slice(0, at)}${line}${text.slice(at)}`;
    }
    if (next === text) return false;
    fs.writeFileSync(file, next);
    return true;
}

// I3 (R47): the `scope:` line alone - what `update` with no `--scope` resolves against, since the
// stamp is the only record of what the LAST install actually used (args.mts leaves the flag '' rather
// than default it, exactly like docsVersioning/memoryLevel already do).
export function readStampScope(file: string | null)
{
    const text = stampText(file);
    if (text === null) return '';
    return ((/^scope: (.*)$/m.exec(text) || [])[1] || '').trim();
}

// The library hashes of a stamp - what each copy held when this install wrote it. Null when the
// stamp has no library lines at all (an older release, the shell twin, no stamp): nothing to
// compare. A stamp with skills/agents but no `library-rules:` line (a pre-R29 release) still reads
// as a stamp - rules just come back empty, so the first update after this release records fresh
// hashes instead of every rule reading as missing or drift.
export function readLibrary(file: string | null)
{
    const text = stampText(file);
    if (text === null) return null;
    if (!/^library-(skills|agents|rules):/m.test(text)) return null;
    // Review finding 4: the N1 rule - a stamp is project text, and these names reach path joins and the
    // uninstall's removal, so a name of any other shape than the installer's own is dropped here, and
    // counted (`invalid`: library-check reports a corrupted stamp as a finding).
    let invalid = 0;
    const map = (key: string) => Object.fromEntries(((new RegExp(`^${key}: (.*)$`, 'm').exec(text) || [])[1] || '')
        .split(',').map((s) => s.trim()).filter((s) => s.includes('=')).map((s) => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)])
        .filter(([name]) => { if (validItemName(name)) return true; invalid += 1; return false; }));
    return {
        version: ((/^version: (.*)$/m.exec(text) || [])[1] || '').trim(),
        skills: map('library-skills'), agents: map('library-agents'), rules: map('library-rules'), invalid,
    };
}

// When the last run wrote the stamp, in ms: its `installed-ms:` line (precise), else - a stamp from before 2.1.6 -
// its whole-second `installed:` line, not precise; NaN when there is neither. The account-file loss check compares a
// CLI backup's own millisecond stamp with it (mcp.accountLoss).
export function readInstalledAt(file: string | null)
{
    const text = stampText(file);
    if (text === null) return { ms: NaN, precise: false };
    const exact = Number(((/^installed-ms: (\d+)$/m.exec(text) || [])[1]) || NaN);
    if (Number.isFinite(exact)) return { ms: exact, precise: true };
    return { ms: Date.parse(((/^installed: (.*)$/m.exec(text) || [])[1] || '').trim()), precise: false };
}

// The release the last install recorded (`version:`), or '' - no stamp, or none on it. Read from any
// stamp: the retirements key on it.
export function readVersion(file: string | null)
{
    const text = stampText(file);
    if (text === null) return '';
    return ((/^version: (.*)$/m.exec(text) || [])[1] || '').trim();
}

// The route the last run delivered the hooks by - `copy` or `plugin`, else null (no stamp, no line, or
// a value this release does not write).
export function readHooksRoute(file: string | null)
{
    const text = stampText(file);
    if (text === null) return null;
    const route = ((/^hooks-route: (.*)$/m.exec(text) || [])[1] || '').trim();
    return route === 'copy' || route === 'plugin' ? route : null;
}

// The route the last run delivered the SEATS by - `library`, `copy` or `plugin` - else null: no stamp, or one from
// before 2.1.0 (its core carried the always closure).
export function readSeatsRoute(file: string | null)
{
    const text = stampText(file);
    if (text === null) return null;
    const route = ((/^seats-route: (.*)$/m.exec(text) || [])[1] || '').trim();
    return route === 'copy' || route === 'plugin' || route === 'library' ? route : null;
}

// The `stood-down` record - [] with no stamp or no line. An entry of any other shape is not ours and is
// dropped, so a hand-edited line can never make a run enable something at a scope it did not name.
const STOOD_DOWN = /^(project|local):([\w.-]+@[\w.-]+)$/;
export function readStoodDown(file: string | null): StoodDown[]
{
    const text = stampText(file);
    if (text === null) return [];
    const m = /^stood-down:(.*)$/m.exec(text);
    if (!m) return [];
    return (m[1] ?? '').split(',').map((s) => STOOD_DOWN.exec(s.trim())).filter((e): e is RegExpExecArray => e !== null).map((e) => ({ scope: e[1] ?? '', spec: e[2] ?? '' }));
}
// The `tool-ignores` record - {} with no stamp or no line; only the files tool-ignores.mts knows, so a hand-edited line
// never names a path the run would write or delete.
export function readToolIgnores(file: string | null)
{
    const text = stampText(file);
    if (text === null) return {};
    const m = /^tool-ignores:(.*)$/m.exec(text);
    if (!m) return {};
    const known = (require('./tool-ignores.mts') as typeof import('./tool-ignores.mts')).TOOLS.map((t) => t.file);
    return Object.fromEntries((m[1] ?? '').split(',').map((s) => /^([^=]+)=(created|appended)$/.exec(s.trim())).filter((e): e is RegExpExecArray => e !== null && known.includes(e[1] ?? '')).map(([, f, how]) => [f, how]));
}
// The `mcp-denied` record - [] with no stamp or no line; an entry of any other shape is dropped, so a hand-edited
// line never makes a run lift an entry from a file it did not name.
export function readMcpDenied(file: string | null): McpDenied[]
{
    const text = stampText(file);
    if (text === null) return [];
    const m = /^mcp-denied:(.*)$/m.exec(text);
    if (!m) return [];
    return (m[1] ?? '').split(',').map((s) => /^(project|local):(.+)$/.exec(s.trim())).filter((e): e is RegExpExecArray => e !== null && validItemName(e[2])).map((e) => ({ scope: e[1] ?? '', name: e[2] ?? '' }));
}
// The data lines - { root: '' when none, pending: [], secrets } with no stamp or none of them. `secrets` is item 3's
// `secrets: dual <by>` as { by } (`by` '' for a bare line), null with none or any other value.
export function readDataLines(file: string | null)
{
    const text = stampText(file);
    if (text === null) return { root: '', pending: [], secrets: null };
    const dr = require('../../stack/mcp/data-root.mts') as typeof import('../../stack/mcp/data-root.mts');
    const dual = /^secrets: *dual(?: +(\S+))? *$/m.exec(text);
    return { root: dr.readRootLine(text), pending: dr.readPending(text), secrets: dual ? { by: dual[1] || '' } : null };
}

// E-batch mcp-A6: `memory-lift: pending <file>` - the 2.10.1 lift of Claude's own memory switch-off could not read that
// settings file, so a later run retries it there whatever the stamp's release (alfred-code-mcps.mts liftMemorySwitchOff). '' with no
// stamp, no line or a file name that is neither settings file.
export const MEMORY_LIFT_FILES = ['settings.json', 'settings.local.json'];
export function readMemoryLift(file: string | null)
{
    const text = stampText(file);
    if (text === null) return '';
    const named = (/^memory-lift: *pending +(\S+) *$/m.exec(text) || [])[1] || '';
    return MEMORY_LIFT_FILES.includes(named) ? named : '';
}

// The record lines a run keeps for the next one: [] with no stamp or no line. E-batch ab-C5: `untrack-told: <path>,<path>` -
// the tracked state files under the ignored data root an earlier run named with their `git rm --cached` command
// (docs.migrateLayout), so it names each once.
const recordReader = (key: string) => (file: string | null) =>
{
    const text = stampText(file);
    if (text === null) return [];
    const m = new RegExp(`^${key}: *(.*?) *$`, 'm').exec(text);
    return m ? (m[1] ?? '').split(',').map((p) => p.trim()).filter(Boolean) : [];
};
export const readUntrackTold = recordReader('untrack-told');
export const readAnsweredEnv = recordReader('answered-env');
export const readToldTracked = recordReader('told-tracked');
export const readCreatedDirs = recordReader('created-dirs');

// `cursor-rules: <name>=<hash>,...` - the `.mdc` files the stack wrote. {} with no stamp or no line. A stamp is project text and
// a name reaches a path join and a removal, so an entry whose name fails `validItemName` or whose hash is not 64 lowercase hex is dropped.
export function readCursorRules(file: string | null): Record<string, string>
{
    const text = stampText(file);
    const found: Record<string, string> = Object.create(null) as Record<string, string>; // no prototype: a rule named `constructor` is only a key
    if (text === null) return found;
    const m = /^cursor-rules: *(.*?) *$/m.exec(text);
    for (const entry of m ? (m[1] ?? '').split(',') : [])
    {
        const cut = entry.indexOf('=');
        const name = entry.slice(0, Math.max(cut, 0)).trim();
        const hash = entry.slice(cut + 1).trim();
        if (cut > 0 && validItemName(name) && /^[0-9a-f]{64}$/.test(hash)) found[name] = hash;
    }
    return found;
}

// The instruction file's name the user answered (`instructions-file: agents|claude`) - '' with no stamp, no line or a
// garbage one: an install from 2.9.0 or earlier was never asked, so its first update asks (seeds.instructionsFileLine).
export function readInstructionsAnswer(file: string | null)
{
    const text = stampText(file);
    if (text === null) return '';
    return (/^instructions-file: *(agents|claude) *$/m.exec(text) || [])[1] || '';
}

// The name the install works with: the answer, else AGENTS.md.
export function readInstructionsFile(file: string | null)
{
    return readInstructionsAnswer(file) || 'agents';
}
