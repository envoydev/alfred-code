// The installer command's instruction files step: the seed's move, the name and place answers, the seed's refresh and its re-spelling.
import path from 'node:path';
import * as selection from './selection.mts';
import { CORE } from '../plugin-placement.mts';
import * as seeds from './seeds.mts';
import { cursorPicked, cursorPlaced } from './agents-mine.mts';
import { LOCAL_SCOPE } from './cursor-rules/constants.mts';
import * as library from './library.mts';
import { findFiles } from '../agents-md-check-command.mts';
import type { Ctx } from './alfred-code-types.mts';
import { gitTracks, gitIgnores, gitShowsNew } from './alfred-code-copy.mts';
import { ledgerPath } from './alfred-code-ledger.mts';

// The clone's own exclude file, when the project is a git checkout - a re-include there follows a rename too.
function excludeFileOf(ctx: Ctx): string[]
{
    try
    {
        const rel = String(ctx.rt.execCommand('git', ['rev-parse', '--git-path', 'info/exclude'], { cwd: ctx.projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim();
        return rel ? [path.resolve(ctx.projectRoot, rel)] : [];
    }
    catch { return []; }
}

// An unedited `.claude/CLAUDE.md` seed: the file still holds what the ledger's CLAUDE.md row recorded (moveSeededClaudeMd's own test).
function isSeededClaudeMd(ctx: Ctx): boolean
{
    const row = (ctx.ledger && ctx.ledger.files && ctx.ledger.files['CLAUDE.md']) || '';
    return row !== '' && library.hashItem(path.join(ctx.projectRoot, '.claude', 'CLAUDE.md')) === row;
}

// Each part's own instruction file (`web/AGENTS.md`) the AGENTS.md check finds - git's tracked and unignored files, or a
// walk outside git; dependency folders and nested repositories are skipped. The root and .claude/ ones are not parts.
function instructionParts(ctx: Ctx): string[]
{
    try { return findFiles(ctx.projectRoot).filter((rel) => rel.includes('/') && !rel.startsWith('.claude/')); }
    catch { return []; }
}

/**
 * Leaves the project's instruction files under the name and at the place this run settles, the seed on this release's text.
 * @param docsPath - The docs root this run leaves in effect, relative to the project.
 */
export function instructionFilesStep(ctx: Ctx, docsPath: string): void
{
    const { args } = ctx;
    const tracked = (at: string): boolean => gitTracks(ctx, at);
    const gitMv = (from: string, to: string): unknown => ctx.rt.execCommand('git', ['mv', '--', from, to], { cwd: path.dirname(from), stdio: 'ignore' });
    // An update moves the seed an earlier release wrote as .claude/CLAUDE.md - only while it is still unedited, only while
    // the install works with AGENTS.md (on a CLAUDE.md answer that file already has the name the user picked), and only
    // when no name answer came this run: an answer renames through renameInstructionFiles below.
    const moveSeed = args.action === 'update' && ctx.instructionsKind === 'agents' && !args.instructionsFile;
    // A CLAUDE.md is git-tracked team content: what leaves Claude Code out for one developer, or leaves it unknown, renames none
    // of it (agents-step.mts).
    if (ctx.nameHold && (ctx.nameHold.answered || (moveSeed && isSeededClaudeMd(ctx)))) ctx.log(ctx.nameHold.line);
    // The files this run lays down, moves or renames, as paths from the project's root.
    const made: string[] = [];
    if (moveSeed && !ctx.nameHold)
        ctx.stackAgentsMd = seeds.moveSeededClaudeMd({
            projectRoot: ctx.projectRoot, sourceDir: ctx.source.dir, ledgerHash: (ctx.ledger && ctx.ledger.files && ctx.ledger.files['CLAUDE.md']) || '',
            hash: library.hashItem, tracked,
            gitMv,
            log: ctx.log, note: ctx.note,
        }) === 'moved';
    // The name question's answer (init's, configure's and update's --instructions-file): each file of the other name is
    // renamed, a part's own included (seeds.mts says why), unless a root or .claude/ file already carries the answer - before
    // the place move below, so a renamed file travels too.
    if (args.instructionsFile)
    {
        const renamed = seeds.renameInstructionFiles({
            // Over an unread team file, or one git cannot speak for, Claude Code may be left out, so no CLAUDE.md moves.
            projectRoot: ctx.projectRoot, kind: args.instructionsFile, keepClaude: ctx.agentsUnread || ctx.agentsDoubt === 'git' || !ctx.agents.claude,
            seedClaude: !ctx.agentsUnread && ctx.agentsDoubt !== 'git' && isSeededClaudeMd(ctx), cursorSays: cursorPicked(ctx),
            tracked, ignoreFiles: excludeFileOf(ctx), parts: instructionParts(ctx),
            gitMv,
            log: ctx.log, note: ctx.note,
        });
        made.push(...renamed.map((pair) => pair.split(' -> ')[1] as string));
        // The renamed seed stays the stack's: its ledger row follows the new name (seeds.seedRowAfterRename says why).
        const files = ctx.ledger && ctx.ledger.files;
        if (renamed.length && files && files['AGENTS.md'])
            files['AGENTS.md'] = seeds.seedRowAfterRename(files['AGENTS.md'], ledgerPath(ctx, 'AGENTS.md'));
        // A 2.1.6 seed under its CLAUDE.md row, renamed on an `agents` answer, is the seed under its new name - taken over
        // as moveSeededClaudeMd's move takes it while unedited, so it is refreshed, ledgered and uninstalled; without this
        // the answer skipped that move and the seed passed to the project unsaid (review 2026-10-23).
        else if (files && files['CLAUDE.md'] && args.instructionsFile === 'agents' && renamed.includes('.claude/CLAUDE.md -> .claude/AGENTS.md'))
        {
            const row = seeds.seedRowAfterRename(files['CLAUDE.md'], path.join(ctx.projectRoot, '.claude', 'AGENTS.md'));
            if (row !== files['CLAUDE.md']) { files['AGENTS.md'] = row; delete files['CLAUDE.md']; ctx.stackAgentsMd = true; }
        }
    }
    // The place question's answer (init's and configure's --instructions-at): each instruction file at the other place
    // moves - after the renames above, so a renamed seed travels too, and before a seed is laid down there.
    if (args.instructionsAt)
        made.push(...seeds.placeInstructionFiles({
            projectRoot: ctx.projectRoot, at: args.instructionsAt,
            tracked, ignored: (at) => gitIgnores(ctx, at),
            gitMv,
            log: ctx.log, note: ctx.note,
        }).map((pair) => pair.split(' -> ')[1] as string));
    // With no place answer, a project that names Cursor seeds at the root, the one AGENTS.md Cursor reads as the project's.
    const placed = cursorPlaced(ctx);
    const at = args.instructionsAt || (placed ? 'root' : '');
    if (args.action === 'install') ctx.stackAgentsMd = seeds.seedAgentsMd({ projectRoot: ctx.projectRoot, sourceDir: ctx.source.dir, at, kind: ctx.instructionsKind, log: ctx.log, note: ctx.note });
    if (args.action === 'install' && ctx.stackAgentsMd && at === 'root') made.push(seeds.instructionName(ctx.instructionsKind));
    // A local install leaves a root file for its user to commit or exclude: an excluded one is hidden from them and a pull
    // writes over it. '??' is git's word for a file it shows and does not track.
    if (args.scope === LOCAL_SCOPE)
        for (const name of new Set(made.filter((rel) => !rel.includes('/'))))
            if (gitShowsNew(ctx, name)) ctx.log(`  instructions: git shows ${name} - it is yours to commit or to exclude`);
    // The line is for whoever Cursor serves here; what it says to do is the project's to decide where the team did not pick it.
    const unread = cursorPicked(ctx) ? seeds.cursorInstructionsLine({ projectRoot: ctx.projectRoot, teamPlaces: placed, teamClaude: ctx.agents.claude, claudeServed: ctx.agentsServed.claude, tracked }) : '';
    if (unread) ctx.log(unread);
    // Every move above done: where the seed the ledger records sits now, under either name (seeds.locateSeed) - read for its
    // refresh, its re-spelling, its ledger row and nothing else.
    ctx.seedFile = seeds.locateSeed(ctx.projectRoot, ctx.instructionsKind, (ctx.ledger && ctx.ledger.files && ctx.ledger.files['AGENTS.md']) || '');
    // An update brings a seed the stack still owns - just moved, or held by the ledger at its hash - onto this release's
    // template, so a template change reaches it; an edited one is the project's and only re-spelled below.
    if (args.action === 'update')
    {
        const held = ctx.ledger && ctx.ledger.files && ctx.ledger.files['AGENTS.md'];
        let unedited = false;
        try { unedited = Boolean(held) && library.hashItem(ledgerPath(ctx, 'AGENTS.md')) === held; } catch { /* unreadable: not ours to judge */ }
        if (ctx.stackAgentsMd || unedited)
            ctx.stackAgentsMd = seeds.refreshSeededAgentsMd({ projectRoot: ctx.projectRoot, sourceDir: ctx.source.dir, kind: ctx.instructionsKind, file: ctx.seedFile, log: ctx.log, note: ctx.note }) || ctx.stackAgentsMd;
    }
    // Only a seed the ledger still holds at its hash is the stack's to re-spell; a re-spelled one keeps its ledger row. The
    // AGENTS.md row is the seed under the install's name at the seed's place (the root on --instructions-at root), never
    // another file; the CLAUDE.md row is the 2.1.6 seed's.
    const seedRow = (rel: string) =>
    {
        const at = path.join(ctx.projectRoot, ...rel.split('/'));
        if (at === ledgerPath(ctx, 'AGENTS.md')) return 'AGENTS.md';
        return rel === '.claude/CLAUDE.md' && at === ledgerPath(ctx, 'CLAUDE.md') ? 'CLAUDE.md' : '';
    };
    ctx.respelledSeeds = new Set();
    selection.respellRenamed({
        // No MCP server ships since 2.10.1, so an old server spelling has no current one to take: skills and seats only.
        projectRoot: ctx.projectRoot, renamed: { ...ctx.manifest.renamed, mcps: {} }, docsPath,
        owned: (rel) =>
        {
            const row = seedRow(rel);
            if (!row) return false;
            if (row === 'AGENTS.md' && ctx.stackAgentsMd) return true;
            const held = ctx.ledger && ctx.ledger.files && ctx.ledger.files[row];
            return Boolean(held) && library.hashItem(ledgerPath(ctx, row)) === held;
        },
        onWrite: (rel) => ctx.respelledSeeds.add(seedRow(rel)),
        log: ctx.log, note: ctx.note,
    });
    // On every route: a roster written while the core carried the seats names them `<core>:<seat>`, and none resolves there now.
    selection.respellRosterSeats({ projectRoot: ctx.projectRoot, core: CORE, docsPath, log: ctx.log, note: ctx.note });
    // The two desktop rows of the same doc said 'no guard' up to 3.28.0.
    selection.respellDesktopRows({ projectRoot: ctx.projectRoot, docsPath, log: ctx.log, note: ctx.note });
}
