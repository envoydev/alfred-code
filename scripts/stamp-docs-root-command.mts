#!/usr/bin/env node
// Stamp the deployed alfred-docs-root.md rule with the CURRENT docs root: <data root>/docs (`.alfred`, or the folder an older
// install named until an update moves it), or a leftover ALFRED_CODE_DOCS_PATH an update has not cleared yet
// (2.8.0 retired it). Handles both the fresh copy (the
// __DOCS_ROOT__ placeholder) and a previously stamped value - so the guided commands can re-stamp
// after an env change without re-running the installer (the installers stamp fresh copies with
// their own embedded logic; this script is the between-runs re-stamp).
//
// Usage: node stamp-docs-root.js [project-root]        (default: cwd - rules/ + settings.json under <root>/.claude)
//        node stamp-docs-root.js --claude-dir <dir>    (a global install: the account dir itself, e.g. ~/.claude-work)
//        node stamp-docs-root.js [project-root] --reprobe-versioning <value-this-run-seeded>
//                                                   (re-probe the docs-versioning mode at the path the file now
//                                                    holds; refused unless the file still holds that value)
//        node stamp-docs-root.js [project-root] --seed-versioning
//                                                   (ALFRED_CODE_DOCS_VERSIONING absent -> write probeVersioning's
//                                                    answer for the docs root the file holds; present -> untouched.
//                                                    Project root only - a global install is skipped with a message.)
// Exit 0 always - a missing rule file or unreadable settings is a fail-soft no-op with a message.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as rt from './install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import * as hookPrelude from '../stack/hooks/hook-prelude.mts';
import * as layoutModule from '../stack/hooks/layout.mts';
import * as jsonFile from './install/json-file.mts';
import { KEY as VERSIONING_KEY } from './install/versioning/constants.mts';
import { normaliseValue, chainAnswers } from './install/versioning/rank.mts';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const ENTRY_FILE = fileURLToPath(new URL('./stamp-docs-root.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const require = createRequire(import.meta.url);

interface Layout
{
    variablesOf(root: string, options: { env: Record<string, string>; layers: string; dataRoot: string }): { values: Record<string, string> };
}
const layout = layoutModule as unknown as Layout;
interface Variables
{
    set(root: string, pairs: string[], options: { scope: string; team: boolean; log: (line: unknown) => void }): { refused: unknown[]; toLocal: unknown[]; toSettings: unknown[] };
    fileOf(root: string): string;
}
interface Workspace
{
    chainValues(root: string, options: { env: NodeJS.ProcessEnv }): Record<string, string | undefined>;
}
interface Docs
{
    docsVersioningAdvice(options: { projectRoot: string; docsPath: string; scope: string; child: boolean }): { value: string; firm?: boolean };
}
const { envOf } = hookPrelude;
const { parseJson } = jsonFile;

const STAMP_RE = /(This install's root: `)[^`]*(`)/;

// The docs root when none is handed: a leftover docs key in the folder's own settings.json (a global install's account
// dir holds it directly), else `<the data root>/docs` by the one reader, over the project the folder is in.
export function resolveDocsRoot(claudeDir: string): string
{
    let env: Record<string, string | undefined> = {};
    try { env = parseJson(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8')).env || {}; } catch { /* no value here */ }
    return envOf(env, 'DOCS_PATH') || `${require('../stack/mcp/data-root.mts').dataRootOf({ projectDir: path.dirname(claudeDir) }).root}/docs`;
}

// R87 / R89: which settings a PROJECT run reads and writes, by the install's scope (the stamp's
// `scope:` line) - the rule the installer follows. At `local` scope the hooks see settings.local.json
// laid over settings.json (the N6 merge), so the docs root and a stored versioning decision are read
// from that view, and a write goes to settings.local.json, the file that scope writes. Any other
// scope: settings.json alone. The docs root itself comes from the installer's own resolver
// (`copy.resolveDocsRoot`), so the two can never stamp different roots.
function scopedSettings(root: string)
{
    const claudeDir = path.join(root, '.claude');
    const { stampFile } = require('./install/brand.mts') as typeof import('./install/brand.mts');
    const { readStampScope } = require('./install/stamp-command.mts') as typeof import('./install/stamp-command.mts');
    const { settingsTarget } = require('./install/settings.mts') as typeof import('./install/settings.mts');
    const scope = readStampScope(stampFile(claudeDir).read || '') === 'local' ? 'local' : 'project';
    return {
        file: settingsTarget(claudeDir, scope),
        scope,
        docs: String((require('./install/copy.mts') as typeof import('./install/copy.mts')).resolveDocsRoot(root, scope)).replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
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
    const dataRoot = (require('../stack/mcp/data-root.mts') as typeof import('../stack/mcp/data-root.mts')).dataRootOf({ projectDir: path.resolve(root) }).root;
    return envOf(layout.variablesOf(root, { env: {}, layers: scope === 'local' ? 'files' : 'team', dataRoot }).values, 'DOCS_VERSIONING');
}

// Writes the decision through the variables writer: the project's .variables (settings.local.json where a local-scope
// install holds the key there, or where git ignores the data root), .variables at project scope even where
// settings.local.json holds the key (C7). Returns where it landed, or null when it was refused (the writer's `!!` line
// says why).
function writeDecision(root: string, scope: string, value: string): string | null
{
    const variables = require('./install/variables.mts') as Variables;
    const lines: string[] = [];
    const got = variables.set(root, [`ALFRED_CODE_DOCS_VERSIONING=${value}`], { scope, team: scope !== 'local', log: (l) => lines.push(String(l)) });
    for (const l of lines) if (l.startsWith('!!')) console.log(l);
    if (got.refused.length) return null;
    if (got.toLocal.length) return 'settings.local.json env';
    if (got.toSettings.length) return 'settings.local.json env';
    return path.relative(root, variables.fileOf(root)).split(path.sep).join('/');
}

// The installer hashes alfred-docs-root.md AFTER it substitutes the placeholder (R29) - this
// script does the SAME substitution again, later, so a re-stamp here is the same kind of rewrite
// and must re-record the same hash, or the very next library check reads the rule as drift for a
// change this script's own protocol asked for. Owns exactly one key: a sibling rule's recorded
// hash, and everything else in the stamp, is left untouched. A 1.x install's stamp keeps its old
// name until the next update writes the new one; read whichever exists, same as every other reader.
function restampLibraryHash(claudeDir: string, ruleFile: string): void
{
    let stampFile: typeof import('./install/brand.mts').stampFile, hashItem: typeof import('./install/library.mts').hashItem;
    try
    {
        ({ stampFile } = require('./install/brand.mts') as typeof import('./install/brand.mts'));
        ({ hashItem } = require('./install/library.mts') as typeof import('./install/library.mts'));
    }
    catch { return; }
    const target = stampFile(claudeDir).read;
    if (!target) return;
    let text: string;
    try { text = fs.readFileSync(target, 'utf8'); } catch { return; }
    const line = /^library-rules: (.*)$/m.exec(text);
    const recorded = line?.[1];
    if (!line || recorded === undefined || !/(^|,)alfred-docs-root=/.test(recorded)) return;
    const hash = hashItem(ruleFile);
    if (!hash) return;
    const updated = recorded.replace(/(^|,)alfred-docs-root=[^,]*/, `$1alfred-docs-root=${hash}`);
    if (updated === recorded) return;
    fs.writeFileSync(target, text.replace(line[0], `library-rules: ${updated}`));
}

// claudeDir holds rules/ + settings.json: <project>/.claude for a project install, the account dir
// (~/.claude, or CLAUDE_CONFIG_DIR) for a 1.x global one. `value` is the root a project run resolved at
// its scope; the account-dir mode reads that dir's settings.json alone.
export function stampDir(claudeDir: string, value?: string): void
{
    const inStore = path.join(path.dirname(claudeDir), '.alfred', 'stack', 'rules', 'alfred-docs-root.md');   // workspace stage 4c's store
    const ruleFile = fs.existsSync(inStore) ? inStore : path.join(claudeDir, 'rules', 'alfred-docs-root.md');
    if (!fs.existsSync(ruleFile))
    {
        console.log(`stamp-docs-root: no ${ruleFile} - nothing to stamp`);
        return;
    }
    const val = value || resolveDocsRoot(claudeDir);
    const text = fs.readFileSync(ruleFile, 'utf8');
    if (!STAMP_RE.test(text))
    {
        console.log(`stamp-docs-root: no stamp line in ${ruleFile} - left unchanged (env value still wins at session start)`);
        return;
    }
    fs.writeFileSync(ruleFile, text.replace(STAMP_RE, `$1${val}$2`));
    console.log(`stamp-docs-root: stamped '${val}' into ${ruleFile}`);
    restampLibraryHash(claudeDir, ruleFile);
}

export function stamp(root: string): void
{
    stampDir(path.join(root, '.claude'), (require('./install/copy.mts') as typeof import('./install/copy.mts')).resolveDocsRoot(root));
}

// The rule an ABSENT ALFRED_CODE_DOCS_VERSIONING is seeded by - the same rule as both installer seeds and docs.js
// keptOutOfGit(), and a table-driven test runs all four over the same repos: 'local' only when the docs are kept OUT
// of git - no domain is tracked AND either (a) a domain exists or (b) git ignores the docs root - and 'git' otherwise,
// a fresh project whose docs root is not ignored included. A tracked domain wins over an ignored root. `docs` is the
// docs path relative to `root`, forward slashes; the ignore probe asks `<docs>/` so a directory-only pattern matches a
// root that does not exist yet. Every DOMAIN is probed, never architecture/ alone: a watch.json is what makes a folder
// a domain (architecture/ is grandfathered in without one), so a project documented only in preferences/, decisions/ or
// awareness/ is an ordinary shape. Same rule as docs.js domains(), reserved names and all; a folder with no watch.json is
// no domain and no vote, and a domain whose watch.json says `"recomputed": true` (quality/) is a domain with no vote.
export function probeVersioning(root: string, docs: string): string
{
    const base = `${root.replace(/\\/g, '/').replace(/\/+$/, '')}/${docs}`;
    let domainDirs: string[] = [];
    try
    {
        domainDirs = fs.readdirSync(base, { withFileTypes: true })
            .filter(e => e.isDirectory() && !e.name.startsWith('.') && !['references', 'history'].includes(e.name))
            .map(e => e.name)
            .filter(n => n === 'architecture' || fs.existsSync(path.join(base, n, 'watch.json')))
            .filter(n => { try { return JSON.parse(fs.readFileSync(path.join(base, n, 'watch.json'), 'utf8')).recomputed !== true; } catch { return true; } })
            .sort();
    }
    catch { domainDirs = []; }
    const quiet: rt.CommandOptions = { cwd: root, stdio: 'ignore' };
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
    const inherited = normaliseValue((require('./install/workspace.mts') as Workspace).chainValues(root, { env: process.env })[VERSIONING_KEY]);
    const advice = inherited ? (require('./install/docs.mts') as Docs).docsVersioningAdvice({ projectRoot: root, docsPath: docs, scope, child: true }) : undefined;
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

if (IS_MAIN)
{
    const argv = process.argv.slice(2);
    const i = argv.indexOf('--claude-dir');
    const reprobeAt = argv.indexOf('--reprobe-versioning');
    const seedAt = argv.indexOf('--seed-versioning');
    // The word after a flag is that flag's VALUE, never the positional project root - both value-taking flags do this;
    // --seed-versioning takes none, so it never claims the next word.
    const values = new Set([i + 1, reprobeAt + 1].filter(k => k > 0));
    const root = path.resolve(argv.find((a, k) => !a.startsWith('--') && !values.has(k)) || '.');
    const claudeDirArg = argv[i + 1];
    if (i >= 0 && claudeDirArg) stampDir(path.resolve(claudeDirArg));
    else stamp(root);
    if (reprobeAt >= 0)
    {
        // A global install has no project repo to probe, and its docs root is not a path in one.
        if (i >= 0 && argv[i + 1]) console.log('stamp-docs-root: --reprobe-versioning needs a project root - skipped for a global install');
        else reprobeVersioning(root, argv[reprobeAt + 1]);
    }
    if (seedAt >= 0)
    {
        if (i >= 0 && argv[i + 1]) console.log('stamp-docs-root: --seed-versioning needs a project root - skipped for a global install');
        else seedVersioning(root);
    }
}
