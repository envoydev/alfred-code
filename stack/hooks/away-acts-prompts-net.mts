// away-acts-prompts-net.mts - a fetch in a permission prompt: a `curl` or a `wget` that gets one plain address and sends nothing of
// this machine, reads no config file and writes only into the scratchpad.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import { absOf, landsIn, under } from './away-acts-lands.mts';
import { UNREAD } from './away-acts-part.mts';
import { PRESET_STOPS } from './away-acts-constants.mts';
import {
    ADDRESS_BAD_CHARS, ADDRESS_MAX, AUTHORITY_RE, CASELESS_MIN, CODE_NAME_RE, CURL_BARE, CURL_CONFIGS, CURL_FIRST, CURL_NUMBER, CURL_OUT, CURL_PROXY, CURL_WRITE,
    HOST_LABEL_MAX, LINK_LOCAL_RE, LOOPBACK, METADATA_HOSTS, NUMBER_VALUE, PROXY_NAME_RE, QUERY_MAX, TOKEN_PARAM_RE, TOKEN_PATH_RE, WGET_BARE, WGET_CONFIGS,
    WGET_NUMBER, WGET_OUT,
} from './away-acts-prompts-constants.mts';
import type { PromptKind, PromptPart } from './away-acts-prompts-types.mts';
import { GIT_QUIET } from './away-acts-reads-constants.mts';
import { searchRepo } from './guard-data-class-command.mts';
import { elapsedMs } from './guard-data-class-effects.mts';
import { redactShapes } from './hook-prelude-host.mts';

const NO: PromptKind = { kind: 'no' };

function urlOf(address: string): URL | null
{
    try { return new URL(address); }
    catch { return null; }
}
const loopbackProxy = (value: string): boolean =>
{
    const url = urlOf(value.includes('://') ? value : `http://${value}`);
    return Boolean(url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && LOOPBACK.includes(url.hostname));
};

// A name of the hook's own environment that changes where the program sends or what it reads.
function environmentStops(program: string): boolean
{
    return Object.entries(process.env).some(([name, value]) =>
    {
        if (!value || !PRESET_STOPS.test(name)) return false;
        if (PROXY_NAME_RE.test(name)) return !loopbackProxy(value);
        return name.toUpperCase() === (program === 'curl' ? 'CURL_HOME' : 'WGETRC');
    });
}

// Whether a config file the program reads unasked stands there: it can add a body or an output file to the plain call.
function configured(files: readonly string[]): boolean
{
    return files.some((file) =>
    {
        const name = /^\$([A-Z_]+)/.exec(file)?.[1];
        const base = name ? process.env[name] : file.startsWith('~') ? process.env.HOME || process.env.USERPROFILE : '';
        if (!base) return false;
        const whole = `${base}${file.slice(name ? name.length + 1 : 1)}`;
        try { fs.lstatSync(whole); return true; }
        catch (error) { return !['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''); }
    });
}

// Whether the address names a file or a piece of code of the project.
function ofProject(address: string, at: PromptPart): boolean
{
    const decoded = decodeURIComponent(address);
    const pieces = decoded.split(/[^A-Za-z0-9_$]+/).filter(Boolean);
    // The search counts its time from the start of the process, in whole milliseconds, as a child's limit must be.
    // The path alone too: a file of the project is found by its own path, not inside an address.
    const file = decoded.replace(AUTHORITY_RE, '').split(/[?#]/)[0]?.replace(/^\/+/, '') ?? '';
    const found = searchRepo(`${address} ${decoded} ${file} ${pieces.join(' ')}`,at.ctx.root, elapsedMs() + Math.floor(Math.max(at.tools.left(), 0)), at.ctx.root);
    if (found.unjudged || found.paths.length || found.names.length) return true;
    const long = [...new Set(pieces)].filter((piece) => piece.length >= CASELESS_MIN && /^[A-Za-z_$]/.test(piece));
    if (!long.length) return false;
    try
    {
        const lines = at.tools.git(at.ctx.root, [...GIT_QUIET, 'grep', '--no-textconv', '-h', '-o', '-i', '-w', '-F', ...long.flatMap((piece) => ['-e', piece])]);
        return lines.split('\n').some((line) => CODE_NAME_RE.test(line));
    }
    // 1: nothing found. 128: no repository, which the search above took the same way.
    catch (error) { return ![1, 128].includes((error as { status?: number }).status as number); }
}

// Whether one typed address is a plain GET of nothing the machine holds.
function plainAddress(address: string, at: PromptPart): boolean
{
    if (address.length > ADDRESS_MAX || ADDRESS_BAD_CHARS.test(address) || !AUTHORITY_RE.test(address)) return false;
    // curl opens each address a brace or a bracket names; `[::1]` is a host.
    if (/[{}[\]]/.test(address.replace(/^https?:\/\/\[::1\]/i, ''))) return false;
    const url = urlOf(address);
    if (!url || url.username || url.password || redactShapes(address) !== address) return false;
    const host = url.hostname.replace(/\.$/, '');
    if (LINK_LOCAL_RE.test(host) || METADATA_HOSTS.includes(host) || host.split('.').some((label) => label.length > HOST_LABEL_MAX && !label.startsWith('['))) return false;
    const rest = address.slice((AUTHORITY_RE.exec(address) as RegExpExecArray)[0].length);
    const cut = rest.search(/[?#]/);
    const query = cut < 0 ? '' : rest.slice(cut);
    if (query.length > QUERY_MAX || TOKEN_PARAM_RE.test(query) || TOKEN_PATH_RE.test(cut < 0 ? rest : rest.slice(0, cut))) return false;
    return !ofProject(address, at);
}

interface Fetch { flags: [string, string][]; bare: string[]; addresses: number[] }

// The words by the lists: a flag alone, a flag with its value as the next word or behind `=`, or an address.
function fetchWords(argv: readonly string[], bare: RegExp, valued: readonly string[]): Fetch | null
{
    const out: Fetch = { flags: [], bare: [], addresses: [] };
    for (let i = 0; i < argv.length; i += 1)
    {
        const word = argv[i] as string;
        const [, name, value] = /^(--[a-z-]+)=(.*)$/s.exec(word) ?? [];
        if (name && valued.includes(name)) out.flags.push([name, value as string]);
        else if (valued.includes(word)) { if (i + 1 >= argv.length) return null; out.flags.push([word, argv[++i] as string]); }
        else if (bare.test(word)) out.bare.push(word);
        else if (word.startsWith('-') || word.startsWith('@')) return null;
        else out.addresses.push(i);
    }
    return out.addresses.length === 1 ? out : null;
}

const writesTo = (value: string, at: PromptPart): boolean => value === '-' || value === '/dev/null' || landsIn(absOf(value, at.part.cwd), at.before, at.ctx);

function valueFits(name: string, value: string, at: PromptPart): boolean
{
    if (value.includes(UNREAD)) return false;
    if (CURL_OUT.includes(name) || WGET_OUT.includes(name)) return writesTo(value, at);
    if (CURL_PROXY.includes(name)) return loopbackProxy(value);
    if (CURL_WRITE.includes(name)) return !value.startsWith('@') && !value.includes('%output{');
    return NUMBER_VALUE.test(value);
}

// What a `curl` or a `wget` is.
export function fetchKind(at: PromptPart): PromptKind
{
    const { part } = at;
    const curl = part.name === 'curl';
    const quiet = curl && part.argv[0] === CURL_FIRST;
    const argv = quiet ? part.argv.slice(1) : part.argv;
    const read = curl ? fetchWords(argv, CURL_BARE, [...CURL_NUMBER, ...CURL_OUT, ...CURL_PROXY, ...CURL_WRITE]) : fetchWords(argv, WGET_BARE, [...WGET_NUMBER, ...WGET_OUT]);
    if (!read || environmentStops(part.name)) return NO;
    if (curl ? !quiet && configured(CURL_CONFIGS) : !read.bare.includes('--no-config') && configured(WGET_CONFIGS)) return NO;
    if (!read.flags.every(([name, value]) => valueFits(name, value, at))) return NO;
    // With no file named, wget writes into the folder it runs in.
    if (!curl && !read.bare.some((flag) => flag === '-qO-' || flag === '--spider') && !read.flags.some(([name]) => WGET_OUT.includes(name)))
    {
        const folder = fs.realpathSync.native(part.cwd);
        if (!at.ctx.scratch || !under(folder, fs.realpathSync.native(at.ctx.scratch))) return NO;
    }
    const address = argv[read.addresses[0] as number] as string;
    // Only a variable with no value leaves the address for the way; a `$(...)` typed in it is another command's text.
    if (address.includes(UNREAD)) return part.inner.length ? NO : { kind: 'get-unread' };
    return plainAddress(address, at) ? { kind: 'get' } : NO;
}
