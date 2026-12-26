// The lines about the project itself, read through the installer's own readers: its docs root, its instruction file, its
// place in a workspace, its agents choice and its policy revision.
import path from 'node:path';
import { DATA_ROOT_DEFAULT, dataRootOf } from '../../stack/mcp/data-root.mts';
import { agentsPlace, agentsShown, choiceUnknown, teamTracked } from '../install/agents-mine.mts';
import { AGENTS_ASKED, claudeServedAt, teamAgents } from '../install/agents-read.mts';
import { resolveDocsRoot } from '../install/copy.mts';
import * as docsLib from '../install/docs.mts';
import * as seeds from '../install/seeds.mts';
import * as stampLib from '../install/stamp-command.mts';
import * as ws from '../install/workspace.mts';
import { agentsProblems } from '../variables/agents.mts';
import { AWARENESS_DOC, AWARENESS_RULES, POLICY_REV_RE, SNAPSHOT_POLICY } from './constants.mts';
import { env, exists, installPaths, readText } from './effects.mts';
import type { ProjectPlace } from './types.mts';

// The data root this run reads, through the one reader: `.alfred`, or an older install's folder until the update moves it.
// The docs-move ask plans against that folder, where the docs sit now, and names `.alfred/docs`, where the run lands them.
export const dataRootNow = (root: string, stampFile?: string) => dataRootOf({ projectDir: path.resolve(root), stampFile }).root;

// The agents gate of the name line, read as the installer reads it (the `agents:` line below): never from an exported ALFRED_CODE_AGENTS.
// In a team project the name is the team's choice, so its value alone decides - never a developer's own or account value. A
// choice this run cannot know counts as served, so the line never says `update=agents-only` on it.
function claudeServed(root: string, stampFile: string): boolean
{
    const at = path.resolve(root);
    const where = { configDir: stampLib.accountDir(env), dataRoot: dataRootNow(root, stampFile) };
    if (choiceUnknown(at, where)) return true;
    return teamTracked(at, where.dataRoot) ? teamAgents(at, where).claude : claudeServedAt(at, where);
}

const instructionsFileLine = (root: string, stampFile: string): string =>
    seeds.instructionsFileLine(path.resolve(root), stampLib.readInstructionsAnswer(stampFile), claudeServed(root, stampFile));

/** The `instructions:` and `instructions-file:` lines of `--offers` - none for an account dir. `apply-plan plan` reads the same lines. */
export function instructionsFacts(root: string, stampArg?: string): string[]
{
    const { accountDir, stampFile } = installPaths(root, stampArg);
    return accountDir ? [] : [seeds.instructionsLine(path.resolve(root)), instructionsFileLine(root, stampFile)];
}

// The docs-move ask (docs.docsMovePlan `handSet`, the user's answer of 2026-10-20): only a hand-set root holding the
// stack's docs is offered - every other leftover root moves unasked, and a clash is the installer's to name.
function docsMoveLine({ root, claudeDir, stampFile }: ProjectPlace): string
{
    const ledger = stampLib.readLedger(stampFile);
    const ledgered = Object.values((ledger && ledger.env) || {}).map((m) => m && m.ALFRED_CODE_DOCS_PATH).filter((v): v is string => Boolean(v));
    const p = docsLib.docsMovePlan({
        projectRoot: path.resolve(root), ...docsLib.docsMoveViews({ claudeDir }), scope: stampLib.readStampScope(stampFile) === 'local' ? 'local' : 'project',
        stamped: exists(stampFile) || stampLib.legacyUnstamped(root), to: `${dataRootNow(root, stampFile)}/docs`, ledgered,
    });
    if (p.state === 'move' && p.handSet)
        return `docs-move: offer ${p.from} -> ${DATA_ROOT_DEFAULT}/docs\tmoves=${p.moves.join(',')}\tstack=${p.tracked.length + p.untracked.length}\town=${p.left.length ? p.left.join(',') : 'none'}`;
    if (p.state === 'move') return 'docs-move: none (the stack\'s own root - it moves unasked)';
    if (p.state === 'clash') return `docs-move: none (${p.why} - the update names the clash)`;
    return `docs-move: none (${p.state === 'none' && !p.keys.length ? 'no leftover ALFRED_CODE_DOCS_PATH' : p.why})`;
}

// The project's own asks, which the full read and `--asks` both print: the docs root, the instruction file, the account's
// instructions key (D5: a joined child with a CLAUDE.md on its path, asked once per account) and the role.
export function askLines(place: ProjectPlace): string[]
{
    const root = path.resolve(place.root);
    const docsMove = docsMoveLine(place);
    const fileLine = instructionsFileLine(place.root, place.stampFile);
    const both = ws.instructionsBothLine(ws.instructionsBothState({ projectRoot: root, env, ...ws.accountPaths(env) }));
    const ask = exists(place.stampFile) ? ws.roleAsk(root, { env, when: 'update' }) : null;
    return [docsMove, fileLine, ...(both ? [both] : []), ...(ask ? [`workspace: role-ask ${ask.case} ${ask.rel}`] : [])];
}

/**
 * The `agents:` line and its notes: the saved value, or whether the guided ask has been put to this project (the stamp's `agents-asked`
 * mark). In a team project where the developer holds a value, or may (their file cannot be read), the line is the team's with `yours` added.
 */
export function agentsLines({ root, stampFile }: ProjectPlace): string[]
{
    const at = path.resolve(root);
    const where = { configDir: stampLib.accountDir(env), dataRoot: dataRootNow(root, stampFile) };
    const shown = agentsShown(at, where);
    const { read, problems } = agentsProblems(at, where.dataRoot, shown);
    const mine = shown.mineUnread || (shown.mine ? (shown.mine.error === '' ? shown.mine.value : 'invalid') : '');
    const yours = mine === '' ? '' : `yours ${mine}`;
    const after = yours === '' ? '' : ` (${yours})`;
    const notes = [...problems, ...(shown.note === '' ? [] : [shown.note])];
    if (shown.unread) return [`agents: ${shown.unread}${after}`, ...notes];
    if (read.saved && read.error === '') return [`agents: ${read.value} (saved${yours === '' ? '' : `; ${yours}`})`, ...notes];
    // An invalid account value in a team project with no team key: the walk asks nothing about the team over it.
    if (shown.team && read.error !== '' && agentsPlace(at, where.dataRoot, read) === 'the account settings.json') return [`agents: invalid, account${after}`, ...notes];
    const asked = stampLib.readToldTracked(stampFile).includes(AGENTS_ASKED) ? 'asked' : 'not asked';
    return [`agents: ${read.error === '' ? 'absent' : 'invalid'}, ${asked}${after}`, ...notes];
}

const policyRevOf = (file: string): string | undefined => POLICY_REV_RE.exec(readText(file).text ?? '')?.[1];

// The policy-rev second VALIDATE trigger - was two greps the caller ran by hand and then
// re-confirmed 3 extra times in one audited run (~275k tokens): one printed row instead.
export function policyRevLine(root: string, snapshot: string): string
{
    // The awareness doc first (the user's ruling of 2026-10-16); the rules it replaced are read too - the pre-2.1.6 name
    // among them - until the update this preflight precedes has moved them. The snapshot is the one this script runs
    // from, so its policy is always the merged skill's agents reference.
    let docs = `${DATA_ROOT_DEFAULT}/docs`;
    try { docs = resolveDocsRoot(root).replace(/[\\/]+$/, ''); } catch { /* the default root */ }
    const installedFile = [path.resolve(root, docs, ...AWARENESS_DOC), ...AWARENESS_RULES.map((name) => path.join(root, '.claude', 'rules', name))].find(exists);
    if (installedFile === undefined) return 'policy-rev: none';
    const installed = policyRevOf(installedFile);
    const shipped = policyRevOf(path.join(snapshot, ...SNAPSHOT_POLICY));
    if (installed && shipped && installed === shipped) return 'policy-rev: current';
    return `policy-rev: stale installed=${installed || 'none'} snapshot=${shipped || 'none'}`;
}
