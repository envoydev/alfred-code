// TEST HELPER (not shipped): the walk texts a typed selection reads, and the run-dir gate's answer to a call they lead to.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { approvesForms, approvesPluginRead } from '../scripts/run-dir-gate/forms.mts';
import { buildTable } from '../scripts/run-dir-gate/table.mts';
import { USAGE } from '../scripts/typed-selection/constants.mts';
import type { Command } from '../scripts/typed-selection/types.mts';

const PLUGIN = path.join(import.meta.dirname, '..', 'setup-plugin');
export const body = (file: string): string => fs.readFileSync(path.join(PLUGIN, file), 'utf8');
export const flat = (text: string): string => text.replace(/\s*\n\s*/g, ' ');

const RUN_DIR = '/t/alfred-code.AbC123';
const bodies = ['commands', 'references'].flatMap((dir) => fs.readdirSync(path.join(PLUGIN, dir)).filter((f) => f.endsWith('.md')).map((f) => ({ file: `setup-plugin/${dir}/${f}`, text: body(`${dir}/${f}`) })));
const table = buildTable(bodies);
/** Whether the run-dir gate runs `call` with no prompt; `$TMP` stands for the run dir. */
export function approved(call: string): boolean
{
    const ctx = { runDir: RUN_DIR, cwd: '/p', pluginRoot: '/plug', scripts: table.scripts, markerPath: '/t/m', accountDir: '/a', accountDirReal: '/a' };
    const run = call.replaceAll('$TMP', RUN_DIR);
    return approvesForms(run, ctx) || approvesPluginRead(run, ctx);
}

/** The menu's hint and the usage line a command prints are the one string the script prints. */
export function headOf(command: Command): void
{
    const text = body(`commands/${command}.md`);
    assert.ok(text.includes(`\nargument-hint: "${USAGE[command].replace(`usage: /alfred-code:${command} `, '')}"\n`), `${command}: the hint`);
    assert.ok(text.includes(`\`${USAGE[command]}\``), `${command}: the usage line`);
    if (command !== 'status') assert.ok(flat(text).includes('a character outside letters, digits, spaces and `. _ : @ , = + -`'), `${command}: the characters`);
}
