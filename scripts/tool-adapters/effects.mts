// The adapter table over the committed sources, and the built copy that ships.
import fs from 'node:fs';
import { META, SHIPPED, SHIPPED_REL, TOOLS } from './constants.mts';
import { render, tableOf } from './table.mts';
import type { AdapterMeta, AdapterTable, PinnedTools } from './types.mts';
import { errorText } from '../core/values.mts';

const readJson = <T,>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8'));

/** The table of the committed sources; a caller may hand either one. Throws as `tableOf` does. */
export const build = ({ meta = readJson<AdapterMeta>(META), tools = readJson<PinnedTools>(TOOLS) }: { meta?: AdapterMeta; tools?: PinnedTools } = {}): AdapterTable => tableOf(meta, tools);

// The built copy against what the sources build now; a source that cannot be built is a finding too.
export function drift({ file = SHIPPED }: { file?: string } = {}): string[]
{
    let want: string;
    try { want = render(build()); }
    catch (err) { return [`meta/tool-adapters.json does not build: ${errorText(err)}`]; }
    let have: string;
    try { have = fs.readFileSync(file, 'utf8'); }
    catch { return [`${SHIPPED_REL} is missing - run npm run tool-adapters`]; }
    return have === want ? [] : [`${SHIPPED_REL} is not what meta/tool-adapters.json builds - run npm run tool-adapters`];
}

export const writeShipped = (): void => fs.writeFileSync(SHIPPED, render(build()));
