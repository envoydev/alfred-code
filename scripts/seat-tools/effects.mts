// The files behind the seats' tool lines: the three meta files they are generated from and the seat files.
import fs from 'node:fs';
import path from 'node:path';
import { generatedLines, grantedTools, linesOf, registeredToolOf, rewrite } from './grants.mts';
import { REGISTERED_SERVER } from './constants.mts';
import type { DriftOptions, Generated, Intent, Pins } from './types.mts';
import { AGENTS_DIR } from '../lint-skills/constants.mts';

const ROOT = path.join(import.meta.dirname, '..', '..');
export const INTENT_FILE = path.join(ROOT, 'meta', 'seat-tools.json');
const TOOLS_FILE = path.join(ROOT, 'meta', 'mcp-tools.json');
const ADAPTERS_FILE = path.join(ROOT, 'meta', 'tool-adapters.json');

const readJson = (file: string): ReturnType<typeof JSON.parse> => JSON.parse(fs.readFileSync(file, 'utf8'));
const loadPins = (): Pins => readJson(TOOLS_FILE).servers || {};
/** Reads what each seat holds. */
export const loadIntent = (): Intent => readJson(INTENT_FILE).seats || {};
/** Reads the navigation tools of the user's registered server. */
export const navigationTools = (file: string = ADAPTERS_FILE): string[] => readJson(file).types?.[REGISTERED_SERVER]?.jobs?.navigation ?? [];
/** Reads the same tools as the exact names a seat's `tools:` line holds. */
export const navigationGrants = (file?: string): string[] => navigationTools(file).map(registeredToolOf);

/** `generatedLines` over the repository's pinned lists and navigation tools. */
export const generate = (seat: string, tokens: readonly unknown[], pins: Pins = loadPins()): Generated => generatedLines(seat, tokens, pins, navigationTools);
/** `grantedTools` over the repository's pinned lists. */
export const effectiveTools = (toolsLine: unknown, disallowedLine: unknown, pins: Pins = loadPins()): Set<string> => grantedTools(toolsLine, disallowedLine, pins);

/**
 * Compares the seat files with their rows.
 * @param options - The rows, the pinned lists and the seats' folder; the repository's own by default.
 * @returns One line per seat whose file differs from its row, per seat with no row and per row with no seat.
 */
export function drift({ intent = loadIntent(), pins = loadPins(), dir = AGENTS_DIR }: DriftOptions = {}): string[]
{
    const out: string[] = [];
    const seats = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
    for (const seat of seats)
    {
        if (!intent[seat]) { out.push(`stack/agents/${seat}.md has no row in meta/seat-tools.json - add what it holds there, then run node scripts/seat-tools.mts --write`); continue; }
        const want = generate(seat, intent[seat], pins);
        for (const e of want.errors) out.push(`meta/seat-tools.json: ${e}`);
        if (want.errors.length) continue;
        const have = linesOf(fs.readFileSync(path.join(dir, `${seat}.md`), 'utf8'));
        if (have.tools !== want.tools || have.disallowed !== want.disallowed)
            out.push(`stack/agents/${seat}.md: its tools: / disallowedTools: lines differ from meta/seat-tools.json - the lines are generated: edit the json, then run node scripts/seat-tools.mts --write`);
    }
    for (const seat of Object.keys(intent))
        if (!seats.includes(seat)) out.push(`meta/seat-tools.json names '${seat}', which has no stack/agents/${seat}.md`);
    return out;
}

/**
 * Writes the two lines of every seat that has a row.
 * @param options - As `drift` takes them.
 * @returns How many files changed, and a line per seat that could not be written; the other seats are written.
 */
export function writeAll({ intent = loadIntent(), pins = loadPins(), dir = AGENTS_DIR }: DriftOptions = {}): { changed: number; errors: string[] }
{
    let changed = 0;
    const errors: string[] = [];
    for (const [seat, tokens] of Object.entries(intent))
    {
        const file = path.join(dir, `${seat}.md`);
        if (!fs.existsSync(file)) { errors.push(`no stack/agents/${seat}.md`); continue; }
        const want = generate(seat, tokens, pins);
        if (want.errors.length) { errors.push(...want.errors); continue; }
        const text = fs.readFileSync(file, 'utf8');
        let next: string;
        try { next = rewrite(text, want); }
        catch (err) { errors.push(`stack/agents/${seat}.md: ${err instanceof Error ? err.message : String(err)}`); continue; }
        if (next !== text) { fs.writeFileSync(file, next); changed += 1; }
    }
    return { changed, errors };
}
