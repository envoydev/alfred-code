// Shared by the run-dir gate's test files: a stand-in body of the walk, its generated table, and the names the forms use.
import fs from 'node:fs';
import path from 'node:path';
import { buildTable, type BodyFile, type Table } from './run-dir-gate/table.mts';
import { RESOLVE_LINE } from './run-dir-gate/constants.mts';
import { inlineSkillsIn, stackText } from './run-dir-gate/calls.mts';
import type { GateContext } from './run-dir-gate/state.mts';

export const ROOT = path.join(import.meta.dirname, '..');
export const BODY_FILE = 'setup-plugin/commands/init.md';
export const D = '/t/alfred-code.AbC123';
export const MARKER = '/m/alfred-code-run.x.path';
export const PLUGIN_ROOT = '/plug';
export const PROJECT = '/p';

export function readBodies(): BodyFile[]
{
    const files: BodyFile[] = [];
    const walk = (dir: string): void =>
    {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true }))
        {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith('.md')) files.push({ file: path.relative(ROOT, full).split(path.sep).join('/'), text: fs.readFileSync(full, 'utf8') });
        }
    };
    walk(path.join(ROOT, 'setup-plugin/commands'));
    walk(path.join(ROOT, 'setup-plugin/references'));
    for (const skill of new Set(files.flatMap(({ text }) => inlineSkillsIn(text)))) files.push({ file: skill, text: stackText(fs.readFileSync(path.join(ROOT, skill), 'utf8')) });
    return files;
}

export const call = (script: string, args: string): string => `node "$TMP/repo/${script}" ${args}`;
const resolveFence = `\`\`\`bash\n${RESOLVE_LINE}\n\`\`\``;
export const bodyOf = (lines: readonly string[]): string => [resolveFence, '```bash', ...lines, '```'].join('\n');
export const tableOf = (lines: readonly string[]): Table => buildTable([{ file: BODY_FILE, text: bodyOf(lines) }]);

// What a walk body writes for the scripts the gate tests call.
export const LINES = [
    call('scripts/install/stamp.js', 'scope .'),
    call('scripts/install/stamp.js', 'state .'),
    call('scripts/install/stamp.js', 'mark .'),
    call('scripts/install/stamp.js', 'x'),
    call('scripts/install/stamp.js', 'x .'),
    call('scripts/install/stamp.js', 'x --root . --root "./<rel>" --out "$TMP/<name>"'),
    call('scripts/install/stamp.js', 'y .'),
    call('scripts/install/alfred-code.js', 'update --source "$TMP/repo" [--scope <scope>] [--installed-only] --print-plan --plan-out "$TMP/parent.json"'),
    call('scripts/install/alfred-code.js', 'update --source "$TMP/repo" [--scope <scope>] [--installed-only] --add \'<line>\' --drop "<category> <name>" --memory default|docs'),
    call('scripts/install/alfred-code.js', 'install --source "$TMP/repo" [--scope <scope>] --selection "$TMP/selection.txt" [--memory docs]'),
    call('scripts/install/alfred-code.js', 'uninstall --source "$TMP/repo"'),
    call('scripts/stack-select.js', '--inherited-check "$TMP/parent.json" [--emit "$TMP/selection.txt"]'),
    call('scripts/scan-evidence.js', '--root . --catalog "$TMP/repo/meta/evidence.json" --out "$TMP/found.json"'),
    call('scripts/scan-evidence.js', '--root <rel> [--out "$TMP/found-<n>.json"]'),
    call('scripts/update-preflight.js', '--snapshot "$TMP/repo" --root .'),
    call('scripts/plugin-settings.js', '--catalog "$TMP/repo/meta/plugin-settings.json" --config-dir <account dir> --installed <kept plugins csv> --apply'),
    call('scripts/workspace.js', 'answer --file "$TMP/answers.json" --project <rel> -- <flag> <value>'),
    call('scripts/workspace.js', 'answer --file "$TMP/answers.json" --hold'),
    call('scripts/workspace.js', 'cascade --root . --source "$TMP/repo" --answers "$TMP/answers.json"'),
    call('scripts/workspace.js', 'role --root . [--answer <answer>]'),
    call('scripts/variables.js', 'set --root . --scope <scope> KEY=value'),
    call('stack/hooks/guard-secret-value.js', '--redacted <settings.json>'),
];
const table = tableOf(LINES);
export const SHAPES = table.scripts;
export const ctx: GateContext = { runDir: D, cwd: PROJECT, pluginRoot: PLUGIN_ROOT, scripts: SHAPES, markerPath: MARKER };
export const node = (script: string): string => `node "${D}/repo/${script}"`;
export const stamp = node('scripts/install/stamp.js');
export const alfred = node('scripts/install/alfred-code.js');
export const own = { raw: D, path: D, real: D, inTemp: true, session: 's1', owned: true };
export const foreign = { raw: '/t/alfred-code.Other1', path: '/t/alfred-code.Other1', real: '/t/alfred-code.Other1', inTemp: true, session: 's2', owned: true };

export const SHIPPED: Table = JSON.parse(fs.readFileSync(path.join(ROOT, 'setup-plugin/hooks/protocol-blocks.json'), 'utf8'));
export const shippedCtx: GateContext = { ...ctx, scripts: SHIPPED.scripts };
export const WIN_RUN = 'C:\\Temp\\alfred-code.AbC123';
export const winShipped: GateContext = { ...shippedCtx, runDir: WIN_RUN, cwd: 'C:\\p', pluginRoot: 'C:\\plug' };
export const atWin = (script: string): string => `node "${WIN_RUN}\\repo\\${script.split('/').join('\\')}"`;
