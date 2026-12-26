// The one file of the manifest builder that touches the disk (scripts/build-marketplace/): it reads what the entry is made of and writes the generated files.
import fs from 'node:fs';
import path from 'node:path';
import * as fileGuards from '../../stack/hooks/file-guards-command.mts';
import * as historySession from '../../stack/hooks/history-session-command.mts';
import * as shellGuards from '../../stack/hooks/shell-guards-command.mts';
import { loadManifest } from '../install/manifest.mts';
import { placement } from '../plugin-placement.mts';
import { AUTHOR, NO_VERSION, REPO, SETUP_MANIFEST } from './constants.mts';
import { composeCore } from './core-entry.mts';
import { blockOf, wiringsOf } from './hooks-block.mts';
import type { BuildOptions, CoreEntry, HooksBlock, SetupManifest, Wiring } from './types.mts';
import { errorText } from '../core/values.mts';

export function readJson<T>(file: string, what: string): T
{
    let raw: string;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (err) { throw new Error(`${what}: cannot read ${file} - ${errorText(err)}`, { cause: err }); }
    try { return JSON.parse(raw); }
    catch (err) { throw new Error(`${what}: ${file} is not valid JSON - ${errorText(err)}`, { cause: err }); }
}

/** The file's text, or null where it cannot be read: a generated file that is absent is a stale one. */
export function readGenerated(file: string): string | null
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch { return null; }
}

export function writeGenerated(file: string, text: string): void
{
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
}

/**
 * The stack hooks the core carries. The wiring table has ONE home, the `hooks` list of meta/stack-manifest.json, which the installer's seed reads too:
 * that keeps the plugin's wiring and the settings.json wiring from drifting. The shell guards' rows fold into one shell-guards.js row, the file guards'
 * into one file-guards.js row and the turn check's Stop row into history-session's, so each event starts one process and not one per guard.
 */
export function parseHookWirings(sourceDir: string = REPO): Wiring[]
{
    const { hooks } = loadManifest(sourceDir).catalogs;
    if (hooks.length === 0) throw new Error('build-marketplace: meta/stack-manifest.json hooks[] is empty - the wiring table moved');
    const wirings = wiringsOf(historySession.wiringRows(fileGuards.wiringRows(shellGuards.wiringRows(hooks))));
    if (wirings.length === 0) throw new Error('build-marketplace: the manifest hooks[] parsed to nothing');
    return wirings;
}

/** The hooks are declared INLINE in the entry: a hooks/hooks.json at a shared plugin root is auto-discovered by every entry over it. */
export const hooksBlock = (wirings: readonly Wiring[] = parseHookWirings()): HooksBlock => blockOf(wirings);

/** The core's entry. The version is setup-plugin's, where the release workflow reads it (lint 21 holds the two equal). */
export function coreEntry(options: BuildOptions = {}): CoreEntry
{
    const setup = readJson<SetupManifest>(options.setupManifest ?? SETUP_MANIFEST, 'setup-plugin/plugin.json');
    return composeCore({
        place: options.placement ?? placement(options),
        setup,
        version: options.version ?? setup.version ?? NO_VERSION,
        author: options.author ?? AUTHOR,
        stackHooks: hooksBlock(options.wirings ?? parseHookWirings(options.sourceDir)),
    });
}

/** One entry, the core. Every other skill and agent is LIBRARY: listed by no entry, copied into a project per pick (plugin-placement.mts says why). */
export const buildEntries = (options: BuildOptions = {}): CoreEntry[] => [coreEntry(options)];
