// The docs-versioning decision of a project install: read at its scope, probed from the docs git holds, and written once.
import fs from 'node:fs';
import path from 'node:path';
import { RESERVED_DOMAIN_NAMES } from '../../stack/hooks/docs-constants.mts';
import { envOf } from '../../stack/hooks/hook-prelude.mts';
import { variablesOf } from '../../stack/hooks/layout.mts';
import { dataRootOf } from '../../stack/mcp/data-root.mts';
import { stampFile } from '../install/brand.mts';
import * as copy from '../install/copy.mts';
import { docsVersioningAdvice } from '../install/docs.mts';
import { parseJson } from '../install/json-file.mts';
import type { CommandOptions } from '../install/runtime-types.mts';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { settingsTarget } from '../install/settings.mts';
import { readStampScope } from '../install/stamp-command.mts';
import * as variables from '../install/variables.mts';
import { KEY as VERSIONING_KEY } from '../install/versioning/constants.mts';
import { chainAnswers, normaliseValue } from '../install/versioning/rank.mts';
import { chainValues } from '../install/workspace.mts';
import { ARCHITECTURE } from './constants.mts';
import { WATCH_FILE } from '../install/docs-constants.mts';

// R87 / R89: which settings a PROJECT run reads and writes, by the install's scope (the stamp's
// `scope:` line) - the rule the installer follows. At `local` scope the hooks see settings.local.json
// laid over settings.json (the N6 merge), so the docs root and a stored versioning decision are read
// from that view, and a write goes to settings.local.json, the file that scope writes. Any other
// scope: settings.json alone. The docs root itself comes from the installer's own resolver
// (`copy.resolveDocsRoot`), so the two can never stamp different roots.
function scopedSettings(root: string): { file: string; scope: string; docs: string }
{
    const claudeDir = path.join(root, '.claude');
    const scope = readStampScope(stampFile(claudeDir).read || '') === 'local' ? 'local' : 'project';
    return {
        file: settingsTarget(claudeDir, scope),
        scope,
        docs: String(copy.resolveDocsRoot(root, scope)).replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
    };
}

// What is wrong with the scope's settings file, or null when it is absent or a JSON object with an env object (or none):
// a decision held in a file nobody can parse is unknown, so neither the seed nor the re-probe writes over it.
function unreadable(file: string): string | null
{
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (err) { return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT' ? null : `cannot read ${file}`; }
    let data: unknown;
    try { data = parseJson(text); }
    catch { return `cannot read ${file}`; }
    // An array is typeof 'object' too, and a string env threw under strict mode - each shape is named, never written past.
    const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
    if (!isObject(data)) return `${file} is not a JSON object`;
    if (data.env !== undefined && !isObject(data.env)) return `${file} has an env that is not a JSON object`;
    return null;
}

// The docs-versioning decision (one of the stack's variables, D4) as the scope's files hold it, through the hooks'
// loader: at local scope the project's three files, else the two the team shares - a personal settings.local.json value
// never answers for the committed one (C7). The process env is not read: a session carries settings.local.json's values.
function decided(root: string, scope: string)
{
    const dataRoot = dataRootOf({ projectDir: path.resolve(root) }).root;
    return envOf(variablesOf(root, { env: {}, layers: scope === 'local' ? 'files' : 'team', dataRoot }).values, 'DOCS_VERSIONING');
}

// Writes the decision through the variables writer: the project's variables.json (settings.local.json where a local-scope
// install holds the key there, or where git ignores the data root), variables.json at project scope even where
// settings.local.json holds the key (C7). Returns where it landed, or null when it was refused (the writer's `!!` line
// says why).
function writeDecision(root: string, scope: string, value: string): string | null
{
    const lines: string[] = [];
    const got = variables.set(root, [`${VERSIONING_KEY}=${value}`], { scope, team: scope !== 'local', log: (l) => lines.push(String(l)) });
    for (const l of lines) if (l.startsWith('!!')) console.log(l);
    if (got.refused.length) return null;
    if (got.toLocal.length || got.toSettings.length) return 'settings.local.json env';
    return path.relative(root, variables.fileOf(root)).split(path.sep).join('/');
}

// The rule an ABSENT ALFRED_CODE_DOCS_VERSIONING is seeded by - the same rule as both installer seeds and docs-versioning.mts
// keptOutOfGit(), and a table-driven test runs all four over the same repos: 'local' only when the docs are kept OUT
// of git - no domain is tracked AND either (a) a domain exists or (b) git ignores the docs root - and 'git' otherwise,
// a fresh project whose docs root is not ignored included. A tracked domain wins over an ignored root. `docs` is the
// docs path relative to `root`, forward slashes; the ignore probe asks `<docs>/` so a directory-only pattern matches a
// root that does not exist yet. Every DOMAIN is probed, never architecture/ alone: a watch.json is what makes a folder
// a domain (architecture/ is grandfathered in without one), so a project documented only in preferences/, decisions/ or
// awareness/ is an ordinary shape. Same rule as docs-repo.mts domains(), reserved names and all; a folder with no watch.json is
// no domain and no vote, and a domain whose watch.json says `"recomputed": true` (quality/) is a domain with no vote.
function probeVersioning(root: string, docs: string): string
{
    const base = `${root.replace(/\\/g, '/').replace(/\/+$/, '')}/${docs}`;
    let domainDirs: string[] = [];
    try
    {
        domainDirs = fs.readdirSync(base, { withFileTypes: true })
            .filter(e => e.isDirectory() && !e.name.startsWith('.') && !RESERVED_DOMAIN_NAMES.has(e.name))
            .map(e => e.name)
            .filter(n => n === ARCHITECTURE || fs.existsSync(path.join(base, n, WATCH_FILE)))
            .filter(n =>
            {
                let watch: unknown;
                try { watch = parseJson(fs.readFileSync(path.join(base, n, WATCH_FILE), 'utf8')); } catch { return true; }
                return !(typeof watch === 'object' && watch !== null && 'recomputed' in watch && watch.recomputed === true);
            })
            .sort();
    }
    catch { domainDirs = []; }
    const quiet: CommandOptions = { cwd: root, stdio: 'ignore' };
    if (domainDirs.some(n => rt.spawnCommand('git', ['ls-files', '--error-unmatch', '--', `${base}/${n}`], quiet).status === 0)) return 'git';
    if (domainDirs.length) return 'local';
    return docs && rt.spawnCommand('git', ['check-ignore', '-q', '--', `${docs}/`], quiet).status === 0 ? 'local' : 'git';
}

// ALFRED_CODE_DOCS_VERSIONING is seeded by that rule, probed at the docs path the settings
// held when the INSTALL ran. On the setup route the user's chosen docs root is applied AFTER that, so a key seeded
// against the old path can describe the wrong folder. The walk that MOVES the path re-probes here, in the same
// step that re-stamps the rule, and only when its own run seeded the key: a value an earlier install wrote is a
// decision, and re-probing it would silently switch an existing install. That condition is CHECKED, not trusted:
// the caller passes the value its own install seeded and the re-probe refuses when the file holds anything else -
// a user's answer on the environment screen, or an older install's value, reads as a mismatch and is left alone.
// Forward slashes on every OS, like the installers' own probe - a mixed-separator pathspec can fail to match under
// Git for Windows.
export function reprobeVersioning(root: string, seeded: string | undefined): void
{
    if (seeded !== 'git' && seeded !== 'local')
    {
        console.log("stamp-docs-root: --reprobe-versioning needs the value the install seeded ('git' or 'local') - nothing re-probed");
        return;
    }
    const { file: settingsFile, scope, docs } = scopedSettings(root);
    const bad = unreadable(settingsFile);
    if (bad) { console.log(`stamp-docs-root: ${bad} - docs versioning left as it is`); return; }
    const stored = decided(root, scope);
    if (!stored)
    {
        console.log('stamp-docs-root: no ALFRED_CODE_DOCS_VERSIONING in the env block - nothing to re-probe');
        return;
    }
    if (stored !== seeded)
    {
        console.log(`stamp-docs-root: the env block holds '${stored}', not the '${seeded}' this run seeded - that is a decision, so docs versioning is left as it is`);
        return;
    }
    if (rt.spawnCommand('git', ['rev-parse', '--git-dir'], { cwd: root, stdio: 'ignore' }).status !== 0)
    {
        console.log('stamp-docs-root: not a git repository - docs versioning left as it is');
        return;
    }
    const value = probeVersioning(root, docs);
    if (stored === value)
    {
        console.log(`stamp-docs-root: docs versioning already '${value}' at ${docs}/ - unchanged`);
        return;
    }
    if (!writeDecision(root, scope, value)) { console.log(`stamp-docs-root: docs versioning left as '${stored}' at ${docs}/ - the re-probed '${value}' was not written`); return; }
    console.log(`stamp-docs-root: docs versioning re-probed at ${docs}/: '${value}'`);
}

// The MISSING-row case `validate.md` (and any other reader) uses instead of the environment.json catalog default:
// that default is a CONSTANT ('git'), but this one key is DETECTED - writing the constant over a project whose docs
// are kept out of git is the exact silent switch the rule exists to prevent. Present already: left byte-for-byte,
// same guard as reprobeVersioning's 'a decision is never touched'. Writes only this one key, through the variables writer.
export function seedVersioning(root: string): void
{
    const { file: settingsFile, scope, docs } = scopedSettings(root);
    const bad = unreadable(settingsFile);
    if (bad) { console.log(`stamp-docs-root: ${bad} - nothing seeded`); return; }
    const stored = decided(root, scope);
    if (stored)
    {
        console.log(`stamp-docs-root: ALFRED_CODE_DOCS_VERSIONING already '${stored}' - nothing seeded`);
        return;
    }
    // Workspace versioning D10: a linked child whose workspace root answers the key inherits it, so no seed is written.
    // A firm answer of the child's own layout that differs from the chain's outranks it (chainAnswers), as in the walk's default.
    const inherited = normaliseValue(chainValues(root, { env: process.env })[VERSIONING_KEY]);
    const advice = inherited ? docsVersioningAdvice({ projectRoot: root, docsPath: docs, scope, child: true }) : undefined;
    const chain = chainAnswers({ ...(inherited ? { chain: inherited } : {}), ...(advice ? { advice } : {}) });
    if (chain)
    {
        console.log(`stamp-docs-root: docs versioning: ${chain} from the workspace - nothing seeded`);
        return;
    }
    const value = probeVersioning(root, docs);
    const why = value === 'local' ? 'the docs are kept out of git' : 'the docs are not kept out of git';
    const where = writeDecision(root, scope, value);
    if (!where) { console.log('stamp-docs-root: ALFRED_CODE_DOCS_VERSIONING not written - nothing seeded'); return; }
    console.log(`stamp-docs-root: ${where}: ALFRED_CODE_DOCS_VERSIONING seeded '${value}' at ${docs}/ - ${why}`);
}
