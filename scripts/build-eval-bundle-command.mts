#!/usr/bin/env node
// The EVAL BUNDLE - the core plus the whole library, flattened into ONE plugin, for
// `claude plugin eval` only. Nothing installs it.
//
//   node scripts/build-eval-bundle.js [--core] <out>
//
// Library items are project copies, listed by no marketplace entry, so the eval CLI - which loads a
// plugin into an isolated session - cannot see them any other way. The bundle is named
// `alfred-code`, the core's own name, so a bundled agent's `alfred-code:<skill>` preload resolves;
// every agent is a library item (the core carries none since 2026-11-23), and its BARE preload (a project copy
// resolves it by name) is rewritten to that spelling here, in the copy, never in the source. `meta/evals/library/*` travel
// as the bundle's `evals/`: one case per stack profile, each graded on both arms so the
// with/without-plugin delta is measured, not assumed, plus the size-first cases of task-solve
// (a library skill since 2.1.0, so only the bundle carries it).
//
// The core's commands and router call `${CLAUDE_PLUGIN_ROOT}/scripts/...`, `.../setup-plugin/references/...`
// and `.../stack/hooks/...` - the core's plugin root is the repo root. The bundle copies those trees
// (and `meta/`, which the scripts read) to the same relative paths, so every path a bundled body names
// resolves inside the bundle as it does in the core (the 2.1.4 audit, I9).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as pluginPlacement from './plugin-placement.mts';
import { coreEntry } from './build-marketplace.mts';
const ENTRY_FILE = fileURLToPath(new URL('./build-eval-bundle.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const require = createRequire(import.meta.url);
const { placement, CORE } = pluginPlacement;

const REPO = path.resolve(import.meta.dirname, '..');
const BUNDLE_DESCRIPTION = 'Eval bundle: the alfred-code core plus the full library, for claude plugin eval only.';
// `--core` (D7, 2026-11-03, the user's design): the core ALONE - its commands, router and the trees they name, no seat - with
// setup-plugin/evals/ as its evals/. `claude plugin eval alfred-code@envoydev` resolved setup-plugin/ on 2.1.317, where
// `${CLAUDE_PLUGIN_ROOT}/scripts/install/stamp.js` does not exist; a path target to this folder loads what an install loads.
const CORE_DESCRIPTION = 'Eval bundle: the alfred-code core alone with its own eval cases, for claude plugin eval only.';

// Bare house preloads in the frontmatter `skills:` list become `alfred-code:<n>`; a name with a
// colon belongs to another plugin and is left alone.
export function scopePreloads(text: string, houseSkills: Set<string>): string
{
    const m = /^---\n([\s\S]*?)\n---/.exec(text);
    if (!m) return text;
    let inSkills = false;
    const lines = (m[1] ?? '').split('\n').map((line) =>
    {
        if (/^skills:\s*$/.test(line)) { inSkills = true; return line; }
        if (inSkills && !/^\s*-/.test(line) && line.trim()) inSkills = false;
        if (!inSkills) return line;
        return line.replace(/^(\s*-\s*)([a-z0-9-]+)\s*$/, (all: string, lead: string, name: string) => (houseSkills.has(name) ? `${lead}${CORE}:${name}` : all));
    });
    return `---\n${lines.join('\n')}\n---${text.slice(m[0].length)}`;
}

export function build(out: string, { repo = REPO, coreOnly = false }: { repo?: string; coreOnly?: boolean } = {}): { skills: number; agents: number; commands: number; cases: number }
{
    const place = placement();
    const core = coreEntry({ placement: place });
    const skills = [...place.plugins[CORE].skills, ...(coreOnly ? [] : place.library.skills)];
    const agents = [...place.plugins[CORE].agents, ...(coreOnly ? [] : place.library.agents)];
    const house = new Set(skills);

    // The output is wiped first, so only an absent or empty directory, or a bundle this script wrote,
    // is ever a target - `npm run eval-bundle -- .` must not take the working tree with it.
    // A FILE there is refused too: reading it as a directory throws, which must never read as absent.
    const stat = fs.statSync(out, { throwIfNoEntry: false });
    const entries = stat && stat.isDirectory() ? fs.readdirSync(out) : [];
    let ours = false;
    try { ours = [BUNDLE_DESCRIPTION, CORE_DESCRIPTION].includes(JSON.parse(fs.readFileSync(path.join(out, '.claude-plugin', 'plugin.json'), 'utf8')).description); } catch { ours = false; }
    if (stat && (!stat.isDirectory() || (entries.length && !ours))) throw new Error(`${out} is not an empty directory and not a previous eval bundle - pick a new directory`);
    fs.rmSync(out, { recursive: true, force: true });
    for (const d of ['skills', 'agents', 'commands', 'evals', '.claude-plugin']) fs.mkdirSync(path.join(out, d), { recursive: true });

    fs.cpSync(path.join(repo, 'setup-plugin', 'skills', 'alfred-code'), path.join(out, 'skills', 'alfred-code'), { recursive: true });
    for (const s of skills) fs.cpSync(path.join(repo, 'stack', 'skills', s), path.join(out, 'skills', s), { recursive: true });
    for (const a of agents)
        fs.writeFileSync(path.join(out, 'agents', `${a}.md`), scopePreloads(fs.readFileSync(path.join(repo, 'stack', 'agents', `${a}.md`), 'utf8'), house));
    // The core lists its commands FOLDER: copied whole, so a command one folder down keeps its path (and its name).
    for (const c of core.commands)
    {
        if (fs.statSync(path.join(repo, c)).isDirectory()) fs.cpSync(path.join(repo, c), path.join(out, 'commands'), { recursive: true });
        else fs.copyFileSync(path.join(repo, c), path.join(out, 'commands', path.basename(c)));
    }

    // The trees the bundled bodies name under ${CLAUDE_PLUGIN_ROOT} - and what the scripts read - at the
    // core's own relative paths. The library cases already travel as evals/, so meta/evals is left out.
    const ROOT_TREES = ['scripts', 'meta', 'stack', path.join('setup-plugin', 'references')];
    for (const tree of ROOT_TREES)
        fs.cpSync(path.join(repo, tree), path.join(out, tree), { recursive: true, filter: (src: string) => path.relative(repo, src) !== path.join('meta', 'evals') });

    // the library cases are case.yaml dirs; the core's own (setup-plugin/evals/) are prompt.md + graders/ dirs
    const casesDir = coreOnly ? path.join(repo, 'setup-plugin', 'evals') : path.join(repo, 'meta', 'evals', 'library');
    const caseFile = coreOnly ? 'prompt.md' : 'case.yaml';
    const cases = fs.existsSync(casesDir) ? fs.readdirSync(casesDir).filter((c: string) => c !== 'results' && fs.existsSync(path.join(casesDir, c, caseFile))) : [];
    for (const c of cases) fs.cpSync(path.join(casesDir, c), path.join(out, 'evals', c), { recursive: true });

    fs.writeFileSync(path.join(out, '.claude-plugin', 'plugin.json'), `${JSON.stringify({
        name: CORE,
        version: core.version,
        description: coreOnly ? CORE_DESCRIPTION : BUNDLE_DESCRIPTION,
        // `claude plugin validate --strict` refuses a manifest without it (measured, 2026-09-24).
        author: core.author,
    }, null, 2)}\n`);
    return { skills: skills.length + 1, agents: agents.length, commands: fs.readdirSync(path.join(out, 'commands'), { recursive: true }).filter((f) => String(f).endsWith('.md')).length, cases: cases.length };
}

if (IS_MAIN)
{
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    const args = process.argv.slice(2);
    const coreOnly = args.includes('--core');
    const rest = args.filter((a) => a !== '--core');
    // one output folder and no other flag: a typo builds nothing rather than the wrong bundle
    const [out] = rest;
    if (rest.length !== 1 || out === undefined || out.startsWith('-')) { console.error('usage: build-eval-bundle.js [--core] <out>'); process.exit(1); }
    try { console.log(JSON.stringify(build(path.resolve(out), { coreOnly }))); }
    catch (err) { console.error(String((err instanceof Error ? err.message : undefined) || err)); process.exit(1); }
}
