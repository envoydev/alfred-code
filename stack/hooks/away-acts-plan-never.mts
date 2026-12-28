// away-acts-plan-never.mts - the acts no `Act:` line of a plan opens. A line names one of a short list of programs, and on top
// of that nothing that leaves the machine, loses work, installs, spends, shows a secret or switches a guard off, and nothing
// that cannot be read whole. Every doubt and every throw reads as such an act.
// A flat hook module by contract (HOOK_MODULES).

import path from 'node:path';
import { folded, under } from './away-acts-lands.mts';
import { partsOf } from './away-acts-parts.mts';
import { namedPlace, realAhead } from './away-acts-places.mts';
import { GUARD_READS_RE } from './away-acts-prompts-constants.mts';
import { ACT_BARRED_RE, ACT_DOCKER_VERBS, ACT_ESCAPE_RE, ACT_FLAGS, ACT_GIT, ACT_NAMES, ACT_TEXT_MAX, CODE_RUN_RE, CONTAINER_NAME_RE, GIT_DIR_RE, INSTALL_WORDS, OUTWARD_TOOLS, PACKAGE_TOOLS, SHELL_NAMES_RE, VERSION_FILE_RE } from './away-acts-reads-constants.mts';
import type { Part, ReadCtx } from './away-acts-types.mts';
import { classifyCommand } from './forge.mts';
import { SWITCH_NAMES } from './guard-config-protection-switches.mts';
import { criticalKind, unreadRisk } from './guard-web-command-critical.mts';
import { OUTWARD_RE } from './permission-park-constants.mts';
import { alwaysAsks, startsSomething } from './run-made.mts';
import { gitCalls } from './shell-writes.mts';

// Every command of the line: its own, the ones inside its words and the later stages of its pipes.
export function everyPart(parts: readonly Part[]): Part[]
{
    const out: Part[] = [];
    const walk = (part: Part): void =>
    {
        if (out.includes(part)) return;
        out.push(part);
        for (const one of [...part.inner, ...part.next, ...(part.names ? [part.names] : [])]) walk(one);
    };
    parts.forEach(walk);
    return out;
}

export const atHome = (word: string, home: string): string => (word === '~' || word.startsWith('~/') || word.startsWith('~\\') ? `${home}${word.slice(1)}` : word);

const nameOf = (part: Part): string => path.basename(part.name || part.rawName).toLowerCase().replace(/\.exe$/, '');

// The word itself, the value of `--flag=value` or of an attached `-v<value>`, and each of those before the first colon and
// after the last.
const spellings = (word: string): string[] =>
{
    const whole = [word, ...(word.includes('=') ? [word.slice(word.indexOf('=') + 1)] : []), ...(/^-[A-Za-z]./.test(word) ? [word.slice(2)] : [])];
    return whole.flatMap((one) => (one.includes(':') ? [one, one.slice(0, one.indexOf(':')), one.slice(one.lastIndexOf(':') + 1)] : [one])).filter(Boolean);
};

// A program by its bare name, spelled as listed: no path, no script, no other letter case, no flag but its own.
function listed(part: Part): boolean
{
    const name = part.rawName;
    const flags = ACT_FLAGS.get(name);
    if (flags)
    {
        const end = name === 'rm' && part.argv.includes('--') ? part.argv.indexOf('--') : part.argv.length;
        return part.argv.slice(0, end).every((word) => !word.startsWith('-') || flags.test(word));
    }
    if (name !== 'docker' && name !== 'podman') return false;
    const [verb = '', ...words] = part.argv;
    if (verb === 'compose') return words.length === 1 && words[0] === 'stop';
    if (!ACT_DOCKER_VERBS.has(verb)) return false;
    let named = 0;
    for (let i = 0; i < words.length; i++)
    {
        if (words[i] === '-t' || words[i] === '--time') { if (!/^\d+$/.test(words[++i] ?? '')) return false; }
        else if (CONTAINER_NAME_RE.test(words[i] as string)) named++;
        else return false;
    }
    return named > 0;
}

// A word that names a place no line opens: a credential, a version file, a file git or a guard reads. Another user's `~name` is one too.
const closedPlace = (word: string, cwd: string, ctx: ReadCtx): boolean => spellings(word).some((one) =>
{
    const typed = atHome(one, ctx.home);
    if (one.startsWith('~') && typed === one) return true;
    if (VERSION_FILE_RE.test(typed) || GIT_DIR_RE.test(typed) || GUARD_READS_RE.test(typed.replace(/\\/g, '/'))) return true;
    const abs = path.resolve(cwd, typed);
    // The account folders and the running plugin's code, whatever their names: the settings, the transcripts and the guards.
    const kept = [path.join(ctx.home, '.claude'), process.env.CLAUDE_CONFIG_DIR, process.env.CLAUDE_PLUGIN_ROOT].filter(Boolean).map((dir) => folded(realAhead(path.resolve(dir as string))));
    // As typed and where it lands: a link on the way changes what is reached.
    return [abs, realAhead(abs)].some((file) => alwaysAsks(file) || startsSomething(file) || GIT_DIR_RE.test(file) || namedPlace(file, ctx.shared)
        || kept.some((dir) => under(folded(file), dir) || under(dir, folded(file)))) || alwaysAsks(typed) || startsSomething(typed);
});

function closedPart(part: Part, ctx: ReadCtx): boolean
{
    if (part.variable || part.looped || part.dash || part.inner.length || part.bare.some(Boolean)) return true;
    const name = nameOf(part);
    if (!name || ACT_NAMES.has(name) || OUTWARD_RE.test(name)) return true;
    const operands = part.argv.filter((word) => !word.startsWith('-'));
    const first = operands[0] ?? '';
    if (ACT_NAMES.has(first.toLowerCase()) || OUTWARD_RE.test(path.basename(first))) return true;
    if (OUTWARD_TOOLS.has(name))
    {
        if (operands.some((word) => OUTWARD_RE.test(path.basename(word)))) return true;
        if (PACKAGE_TOOLS.has(name) && INSTALL_WORDS.has(first)) return true;
        if (/^(?:docker|podman|docker-compose)$/.test(name) && operands.some((word) => word === 'up' || word === 'login' || word === 'logout')) return true;
    }
    if (SHELL_NAMES_RE.test(name) && (part.fed || part.piped || part.argv.some((word) => CODE_RUN_RE.test(word)))) return true;
    if (name === 'find' && part.argv.some((word) => /^-(?:exec|ok)/.test(word))) return true;
    // a git call's own settings can rename any verb
    if (name === 'git' && part.argv.some((word) => word === '-c' || /^--(?:config-env|exec-path)/.test(word))) return true;
    return [...part.argv, ...part.redirects.map((redirect) => redirect.target)].some((word) => closedPlace(word, part.cwd, ctx));
}

export function neverOpened(command: string, cwd: string, ctx: ReadCtx): boolean
{
    try
    {
        if (!command.trim() || command.length > ACT_TEXT_MAX || ACT_BARRED_RE.test(command.trim())) return true;
        if (process.platform !== 'win32' && ACT_ESCAPE_RE.test(command)) return true;
        if (criticalKind(command) !== null || unreadRisk(command)) return true;
        const parts = partsOf(command, cwd);
        if (!parts) return true;
        const all = everyPart(parts);
        const calls = gitCalls(command);
        if (calls.some((call) => ACT_GIT.includes(String(call.sub))) || (!calls.length && all.some((part) => nameOf(part) === 'git'))) return true;
        if (classifyCommand(command, cwd).length) return true;
        const joined = all.map((part) => [part.rawName, ...part.argv, ...part.redirects.map((redirect) => redirect.target)].join(' ')).join(' ');
        if (SWITCH_NAMES.some((pattern) => pattern.test(command) || pattern.test(joined))) return true;
        return all.some((part) => !listed(part) || closedPart(part, ctx));
    }
    catch { return true; }
}
