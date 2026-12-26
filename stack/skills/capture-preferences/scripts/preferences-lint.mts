// preferences-lint.mts - the `lint` and `next` commands: the docs held to their shape, their locked git entries and their caps, and the id a new entry takes.
import path from 'node:path';
import type { Doc, PresentDoc } from './preferences-types.mts';
import { CAP, DOCS, OLD_CODE_DOC, PROJECT_CODE_DOC } from './preferences-constants.mts';
import { parseSections, retiredIds, takesScope } from './preferences-parse.mts';
import { readText, shown } from './preferences-io.mts';
import { isLink, prefsDir, presentDocs } from './preferences-docs.mts';
import { deadScopesIn, reachIn } from './preferences-files.mts';
import { plural, sampleOf } from './preferences-reach.mts';
import { docProblems, oldNameProblem, seedLocked, sizeProblems } from './preferences-lint-rules.mts';

// The house git lines the installer seeds GIT-PREFERENCES.md with; its locked entries are what lint holds the doc to.
const GIT_SEED = path.join(import.meta.dirname, '..', 'references', 'git-seed.md');

// What is worth naming and no problem: a glob for files not written yet is fair, and only the user knows the folder meant.
function notesOf(projectRoot: string, codeDocs: PresentDoc[]): string[]
{
    const label = (doc: PresentDoc): string => shown(projectRoot, doc.abs);
    const chars = codeDocs.reduce((n, d) => n + d.text.length, 0);
    return [
        ...deadScopesIn(projectRoot, codeDocs)
            .map((x) => `${label(x.doc)}: ${x.id} Scope: \`${x.glob}\` reaches no file in the project - the first-edit hold hands ${x.id} over for no edit until one exists; fix the pattern if it is a typo`),
        // A Check: that measures files the Scope: never hands the entry over for is the one wrong-folder sign a script can see.
        ...reachIn(projectRoot, codeDocs).filter((r) => r.outside.length)
            .map((r) => `${label(r.doc)}: ${r.id} Check: reaches ${plural(r.outside.length, 'file')} its Scope: does not (${sampleOf(r.outside)}) - the first-edit hold hands ${r.id} over only where its Scope: reaches; widen the Scope: or narrow the Check:`),
        ...(chars > CAP ? [`${shown(projectRoot, prefsDir(projectRoot))}/: the personal code and architecture docs are ${chars} chars, past ${CAP} - the first edit's hold hands them over in parts (each entry where its Scope: reaches, no Check: lines), and every editing actor and every judging seat reads them; no cut needed`] : []),
    ];
}

export function lint(projectRoot: string): number
{
    const docs = presentDocs(projectRoot);
    const codeDocs = docs.filter(takesScope);
    const dir = prefsDir(projectRoot);
    const own = (file: string): string | null => (isLink(path.join(dir, file)) ? null : readText(path.join(dir, file)));
    const locked = seedLocked(readText(GIT_SEED));
    const seen = new Map<string, string>();
    const problems = [
        ...[...DOCS.map((d) => d.file), PROJECT_CODE_DOC, OLD_CODE_DOC].filter((file) => isLink(path.join(dir, file)))
            .map((file) => `${shown(projectRoot, path.join(dir, file))} is a link - the hooks never read a linked doc; put the file itself there`),
        ...oldNameProblem(own(OLD_CODE_DOC), own(DOCS[0].file), shown(projectRoot, path.join(dir, OLD_CODE_DOC))),
        ...docs.flatMap((d) => docProblems(d, { file: shown(projectRoot, d.abs), locked, seen })),
        ...sizeProblems(docs, codeDocs, (d) => shown(projectRoot, d.abs)),
    ];
    for (const p of problems) console.log(`PROBLEM ${p}`);
    for (const note of notesOf(projectRoot, codeDocs)) console.log(`note: ${note}`);
    console.log(`lint: ${problems.length} problems`);
    return problems.length ? 1 : 0;
}

// One past the highest number the area's doc has used, a retired one included: C1 for an absent doc.
export function nextId(projectRoot: string, d: Doc): number
{
    const text = presentDocs(projectRoot, d.area)[0]?.text || '';
    const used = [...parseSections(text).map((s) => s.id), ...retiredIds(text)]
        .filter((id): id is string => id !== null && id !== '' && id.startsWith(d.prefix)).map((id) => Number(id.slice(1))).filter(Number.isInteger);
    console.log(`Next: ${d.prefix}${used.length ? Math.max(...used) + 1 : 1}`);
    return 0;
}
