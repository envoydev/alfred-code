// The seat files and the skills' own files behind the seats' `skills:` lines.
import fs from 'node:fs';
import path from 'node:path';
import { frontmatterOf, frontmatterValue } from '../core/frontmatter.mts';
import { placement } from '../plugin-placement.mts';
import { MANUAL_KEY } from './constants.mts';
import { rowFor } from './preloads.mts';
import type { PreloadRow, ScopedOptions } from './types.mts';
import { AGENTS_DIR } from '../lint-skills/constants.mts';
import { SEAT_SUFFIX } from '../core/file-names.mts';

const REPO = path.resolve(import.meta.dirname, '..', '..');

// Read from the source SKILL.md's frontmatter, the flag's only home; a skill with no file here has no flag to read.
function manualOnly(skill: string): boolean
{
    let text: string;
    try { text = fs.readFileSync(path.join(REPO, 'stack', 'skills', skill, 'SKILL.md'), 'utf8'); }
    catch { return false; }
    return frontmatterValue(frontmatterOf(text), MANUAL_KEY) === 'true';
}

/**
 * Reads every seat's preloads against the placement.
 * @param options - A test's own placement or seats' folder.
 * @returns One row per seat with a `skills:` list, by file name.
 */
export function scopedFor(options: ScopedOptions = {}): PreloadRow[]
{
    const place = options.placement || placement(options);
    const agentsDir = options.agentsDir || AGENTS_DIR;
    const seats = fs.readdirSync(agentsDir).filter(file => SEAT_SUFFIX.test(file)).sort();
    return seats.map(file => rowFor({ file, text: fs.readFileSync(path.join(agentsDir, file), 'utf8') }, place, manualOnly)).filter(row => row !== null);
}

/** Writes a row's block into its seat file. */
export function writeRow(row: PreloadRow): void
{
    fs.writeFileSync(path.join(AGENTS_DIR, row.file), row.text.slice(0, row.at) + row.wanted + row.text.slice(row.at + row.block.length));
}
