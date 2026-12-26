// The one file of the eval bundle that touches the disk (scripts/build-eval-bundle/): it wipes the output folder and copies the core and the library into it.
import fs from 'node:fs';
import path from 'node:path';
import { coreEntry } from '../build-marketplace.mts';
import { CORE, placement } from '../plugin-placement.mts';
import { BUNDLE_FOLDERS, CASES, DESCRIPTION, EVALS_TREE, PLUGIN_FILE, REPO, RESULTS_FOLDER, ROOT_TREES, ROUTER_SKILL } from './constants.mts';
import { scopePreloads } from './preloads.mts';

const copyTree = (from: string, to: string): void => fs.cpSync(from, to, { recursive: true });

function isEarlierBundle(folder: string): boolean
{
    try
    {
        const { description } = JSON.parse(fs.readFileSync(path.join(folder, PLUGIN_FILE), 'utf8')) as { description?: unknown };
        return description === DESCRIPTION.full || description === DESCRIPTION.core;
    }
    catch { return false; }
}

// The output is wiped first, so only an absent or empty folder, or a bundle this script wrote, is ever a target: `npm run eval-bundle -- .` must not
// take the working tree with it.
function prepareOutput(out: string): void
{
    const stat = fs.statSync(out, { throwIfNoEntry: false });
    const isReplaceable = stat === undefined || (stat.isDirectory() && (fs.readdirSync(out).length === 0 || isEarlierBundle(out)));
    if (!isReplaceable) throw new Error(`${out} is not an empty directory and not a previous eval bundle - pick a new directory`);
    fs.rmSync(out, { recursive: true, force: true });
    for (const folder of BUNDLE_FOLDERS) fs.mkdirSync(path.join(out, folder), { recursive: true });
}

// The core lists its commands FOLDER: copied whole, so a command one folder down keeps its path (and its name).
function copyCommands(repo: string, out: string, commands: readonly string[]): number
{
    const target = path.join(out, 'commands');
    for (const command of commands)
    {
        const from = path.join(repo, command);
        if (fs.statSync(from).isDirectory()) copyTree(from, target);
        else fs.copyFileSync(from, path.join(target, path.basename(command)));
    }
    return fs.readdirSync(target, { recursive: true }).filter((file) => String(file).endsWith('.md')).length;
}

function copyCases(repo: string, out: string, cases: (typeof CASES)[keyof typeof CASES]): number
{
    const folder = path.join(repo, cases.folder);
    if (!fs.existsSync(folder)) return 0;
    const names = fs.readdirSync(folder).filter((name) => name !== RESULTS_FOLDER && fs.existsSync(path.join(folder, name, cases.file)));
    for (const name of names) copyTree(path.join(folder, name), path.join(out, 'evals', name));
    return names.length;
}

/** Builds the bundle into `out` and counts what it holds. @throws where `out` holds anything but an earlier bundle. */
export function build(out: string, { repo = REPO, coreOnly = false }: { repo?: string; coreOnly?: boolean } = {}): { skills: number; agents: number; commands: number; cases: number }
{
    const place = placement();
    const core = coreEntry({ placement: place });
    const skills = [...place.plugins[CORE].skills, ...(coreOnly ? [] : place.library.skills)];
    const agents = [...place.plugins[CORE].agents, ...(coreOnly ? [] : place.library.agents)];
    const kind = coreOnly ? 'core' : 'full';

    prepareOutput(out);
    copyTree(path.join(repo, 'setup-plugin', 'skills', ROUTER_SKILL), path.join(out, 'skills', ROUTER_SKILL));
    for (const skill of skills) copyTree(path.join(repo, 'stack', 'skills', skill), path.join(out, 'skills', skill));
    const houseSkills = new Set(skills);
    for (const agent of agents)
        fs.writeFileSync(path.join(out, 'agents', `${agent}.md`), scopePreloads(fs.readFileSync(path.join(repo, 'stack', 'agents', `${agent}.md`), 'utf8'), houseSkills));
    const commands = copyCommands(repo, out, core.commands);
    for (const tree of ROOT_TREES)
        fs.cpSync(path.join(repo, tree), path.join(out, tree), { recursive: true, filter: (from) => path.relative(repo, from) !== EVALS_TREE });
    const cases = copyCases(repo, out, CASES[kind]);
    // `claude plugin validate --strict` refuses a manifest with no author.
    fs.writeFileSync(path.join(out, PLUGIN_FILE), `${JSON.stringify({ name: CORE, version: core.version, description: DESCRIPTION[kind], author: core.author }, null, 2)}\n`);
    return { skills: skills.length + 1, agents: agents.length, commands, cases };
}
