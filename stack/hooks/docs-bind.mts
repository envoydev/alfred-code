// docs-bind.mts - the engine's functions bound to one load's state. Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// docs-command.mts calls bindDocs once per load with its own state object (ctx), and exports the ones its callers read: each entry is the part's
// function with ctx passed as its first parameter, so the callers see the signatures the engine had before the split.
import type { DocsCtx } from './docs-ctx.mts';
import { branch, docsMode, domainDir, domains, git, gitVersioned, hasGit, isMainline, isShallow, mapDomain, outOfTime, resetDomains, setDeadline, tracked, versioningMismatch } from './docs-repo.mts';
import { STALE, namingSections, orientationState, stale, verifyBlock, where } from './docs-files.mts';
import { docFiles, domainFiles, fileDomain, findFile, isMapFile, overlayDir, parseRef, relKey } from './docs-versioning.mts';
import { blobOf, blobsOf, conflictView, isHistory, parse, sections } from './docs-read.mts';
import { overlayNames, refreshBaseMeta, set, shown } from './docs-write.mts';
import { askRef, ceilings, protectedRef, show, toc } from './docs-refs.mts';
import { autoPromote, deletedUnmerged, promote, prune, unpromotable } from './docs-promote.mts';
import { durableDomains, integrity, loadWatch, notOwnedOf, notOwnedOverride, recomputed, refRecomputed, seedIds, unowned, watchHits, watchMerge, watchOf, watchesSourceRoot } from './docs-watch.mts';
import { adrIndex, adrNew, changedSince, snapshot } from './docs-scan.mts';

type Rest<F> = F extends (ctx: DocsCtx, ...a: infer A) => unknown ? A : never;

export function bindDocs(ctx: DocsCtx)
{
    return {
        STALE: (...a: Rest<typeof STALE>) => STALE(ctx, ...a),
        adrIndex: (...a: Rest<typeof adrIndex>) => adrIndex(ctx, ...a),
        adrNew: (...a: Rest<typeof adrNew>) => adrNew(ctx, ...a),
        askRef: (...a: Rest<typeof askRef>) => askRef(ctx, ...a),
        autoPromote: (...a: Rest<typeof autoPromote>) => autoPromote(ctx, ...a),
        blobOf: (...a: Rest<typeof blobOf>) => blobOf(ctx, ...a),
        blobsOf: (...a: Rest<typeof blobsOf>) => blobsOf(ctx, ...a),
        branch: (...a: Rest<typeof branch>) => branch(ctx, ...a),
        ceilings: (...a: Rest<typeof ceilings>) => ceilings(ctx, ...a),
        changedSince: (...a: Rest<typeof changedSince>) => changedSince(ctx, ...a),
        conflictView: (...a: Rest<typeof conflictView>) => conflictView(ctx, ...a),
        deletedUnmerged: (...a: Rest<typeof deletedUnmerged>) => deletedUnmerged(ctx, ...a),
        docFiles: (...a: Rest<typeof docFiles>) => docFiles(ctx, ...a),
        docsMode: (...a: Rest<typeof docsMode>) => docsMode(ctx, ...a),
        domainDir: (...a: Rest<typeof domainDir>) => domainDir(ctx, ...a),
        domainFiles: (...a: Rest<typeof domainFiles>) => domainFiles(ctx, ...a),
        domains: (...a: Rest<typeof domains>) => domains(ctx, ...a),
        durableDomains: (...a: Rest<typeof durableDomains>) => durableDomains(ctx, ...a),
        fileDomain: (...a: Rest<typeof fileDomain>) => fileDomain(ctx, ...a),
        findFile: (...a: Rest<typeof findFile>) => findFile(ctx, ...a),
        git: (...a: Rest<typeof git>) => git(ctx, ...a),
        gitVersioned: (...a: Rest<typeof gitVersioned>) => gitVersioned(ctx, ...a),
        hasGit: (...a: Rest<typeof hasGit>) => hasGit(ctx, ...a),
        integrity: (...a: Rest<typeof integrity>) => integrity(ctx, ...a),
        isHistory: (...a: Rest<typeof isHistory>) => isHistory(ctx, ...a),
        isMainline: (...a: Rest<typeof isMainline>) => isMainline(ctx, ...a),
        isMapFile: (...a: Rest<typeof isMapFile>) => isMapFile(ctx, ...a),
        isShallow: (...a: Rest<typeof isShallow>) => isShallow(ctx, ...a),
        loadWatch: (...a: Rest<typeof loadWatch>) => loadWatch(ctx, ...a),
        mapDomain: (...a: Rest<typeof mapDomain>) => mapDomain(ctx, ...a),
        namingSections: (...a: Rest<typeof namingSections>) => namingSections(ctx, ...a),
        notOwnedOf: (...a: Rest<typeof notOwnedOf>) => notOwnedOf(ctx, ...a),
        notOwnedOverride: (...a: Rest<typeof notOwnedOverride>) => notOwnedOverride(ctx, ...a),
        orientationState: (...a: Rest<typeof orientationState>) => orientationState(ctx, ...a),
        outOfTime: (...a: Rest<typeof outOfTime>) => outOfTime(ctx, ...a),
        overlayDir: (...a: Rest<typeof overlayDir>) => overlayDir(ctx, ...a),
        overlayNames: (...a: Rest<typeof overlayNames>) => overlayNames(ctx, ...a),
        parse: (...a: Rest<typeof parse>) => parse(ctx, ...a),
        parseRef: (...a: Rest<typeof parseRef>) => parseRef(ctx, ...a),
        promote: (...a: Rest<typeof promote>) => promote(ctx, ...a),
        protectedRef: (...a: Rest<typeof protectedRef>) => protectedRef(ctx, ...a),
        prune: (...a: Rest<typeof prune>) => prune(ctx, ...a),
        recomputed: (...a: Rest<typeof recomputed>) => recomputed(ctx, ...a),
        refRecomputed: (...a: Rest<typeof refRecomputed>) => refRecomputed(ctx, ...a),
        refreshBaseMeta: (...a: Rest<typeof refreshBaseMeta>) => refreshBaseMeta(ctx, ...a),
        relKey: (...a: Rest<typeof relKey>) => relKey(ctx, ...a),
        resetDomains: (...a: Rest<typeof resetDomains>) => resetDomains(ctx, ...a),
        sections: (...a: Rest<typeof sections>) => sections(ctx, ...a),
        seedIds: (...a: Rest<typeof seedIds>) => seedIds(ctx, ...a),
        set: (...a: Rest<typeof set>) => set(ctx, ...a),
        setDeadline: (...a: Rest<typeof setDeadline>) => setDeadline(ctx, ...a),
        show: (...a: Rest<typeof show>) => show(ctx, ...a),
        shown: (...a: Rest<typeof shown>) => shown(ctx, ...a),
        snapshot: (...a: Rest<typeof snapshot>) => snapshot(ctx, ...a),
        stale: (...a: Rest<typeof stale>) => stale(ctx, ...a),
        toc: (...a: Rest<typeof toc>) => toc(ctx, ...a),
        tracked: (...a: Rest<typeof tracked>) => tracked(ctx, ...a),
        unowned: (...a: Rest<typeof unowned>) => unowned(ctx, ...a),
        unpromotable: (...a: Rest<typeof unpromotable>) => unpromotable(ctx, ...a),
        verifyBlock: (...a: Rest<typeof verifyBlock>) => verifyBlock(ctx, ...a),
        versioningMismatch: (...a: Rest<typeof versioningMismatch>) => versioningMismatch(ctx, ...a),
        watchHits: (...a: Rest<typeof watchHits>) => watchHits(ctx, ...a),
        watchMerge: (...a: Rest<typeof watchMerge>) => watchMerge(ctx, ...a),
        watchOf: (...a: Rest<typeof watchOf>) => watchOf(ctx, ...a),
        watchesSourceRoot: (...a: Rest<typeof watchesSourceRoot>) => watchesSourceRoot(ctx, ...a),
        where: (...a: Rest<typeof where>) => where(ctx, ...a),
    };
}
