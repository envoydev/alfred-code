// The first-look scan's document (--orientation): the same manifests the evidence scan reads, for what a newcomer needs first -
// the stack, the modules, the build / test / run commands and the entry points - as a PROVISIONAL block, so a project with no
// architecture capture still starts every session with a map, for the price of one script run instead of the capture's. Every
// row is read from a manifest or from a file a manifest names that exists on disk; a convention nothing declares is never
// guessed. Pure: the manifests in, the text out.
import { KIND, ROOT_DIR } from '../scan-evidence-stacks/constants.mts';
import { KIND_LABELS, NET_CORE, NET_FRAMEWORK, NET_MODERN, NET_STANDARD, ORIENTATION_CAP, PROVISIONAL, ROW_CAPS } from './constants.mts';
import type { Manifests } from './types.mts';

interface Rows { stack: string[]; modules: string[]; build: string[]; test: string[]; run: string[]; entries: string[] }

function frameworkLabel(tfm: string): string
{
    const modern = NET_MODERN.exec(tfm);
    if (modern) return `.NET ${modern[1]}`;
    const core = NET_CORE.exec(tfm);
    if (core) return `.NET Core ${core[1]}`;
    const standard = NET_STANDARD.exec(tfm);
    if (standard) return `.NET Standard ${standard[1]}`;
    const framework = NET_FRAMEWORK.exec(tfm);
    return framework ? `.NET Framework ${framework.slice(1).filter(Boolean).join('.')}` : tfm;
}

const code = (text: string): string => `\`${text}\``;
const inFolder = (dir: string): string => (dir ? `${code(`${dir}/`)} ` : '');
const declared = (commands: readonly (string | null)[]): string[] => commands.filter(command => command !== null);

function stackRow({ projects, packages, extensions, nx }: Manifests): string[]
{
    const versions = [...new Set(projects.flatMap(project => project.tfms).map(frameworkLabel))];
    const kinds = [...new Set(projects.map(project => KIND_LABELS[project.kind]).filter(Boolean))];
    return [
        ...(projects.length ? [`${versions.join(', ') || '.NET'} (C#)${kinds.length ? ` - ${kinds.join(', ')}` : ''}`] : []),
        ...(nx.projects.length ? [`Nx workspace (${nx.projects.length} project${nx.projects.length === 1 ? '' : 's'})`] : []),
        ...packages.map(row => `${inFolder(row.dir)}${row.label}`),
        ...extensions.map(row => `${inFolder(row.dir)}browser extension (MV${row.version})`),
    ];
}

function rowsOf(manifests: Manifests): Rows
{
    const { projects, packages, extensions, nx, solutions } = manifests;
    const nxCommands = (target: string): string[] =>
    {
        const having = nx.projects.filter(project => project.targets.includes(target));
        return [...(having.length > 1 ? [code(`${nx.runner} run-many -t ${target}`)] : []), ...having.map(project => code(`${nx.runner} ${target} ${project.name}`))];
    };
    const tests = projects.filter(project => project.kind === KIND.test);
    const runnable = projects.filter(project => project.runnable);
    const built = runnable.length ? runnable : projects.filter(project => project.kind !== KIND.test);
    const entries = [...runnable.map(project => project.entry), ...nx.projects.map(project => project.entry), ...packages.flatMap(row => row.entries), ...extensions.flatMap(row => row.entries)];
    return {
        stack: stackRow(manifests),
        modules: [
            ...projects.map(project => `${code(project.dir)} (${project.kind})`),
            ...nx.projects.map(project => `${code(project.dir)} (nx ${project.type})`),
            ...packages.map(row => `${code(row.dir || ROOT_DIR)} (package)`),
            ...extensions.map(row => `${code(row.dir || ROOT_DIR)} (extension)`),
        ],
        build: [...(solutions.length ? solutions : built.map(project => project.rel)).map(target => code(`dotnet build ${target}`)), ...nxCommands('build'), ...declared(packages.map(row => row.build))],
        test: [
            ...(tests.length ? (solutions.length ? solutions : tests.map(project => project.rel)) : []).map(target => code(`dotnet test ${target}`)),
            ...nxCommands('test'), ...declared(packages.map(row => row.test)),
        ],
        run: [...runnable.map(project => code(`dotnet run --project ${project.rel}`)), ...nxCommands('serve'), ...declared(packages.map(row => row.run))],
        entries: [...new Set(declared(entries))].map(code),
    };
}

/**
 * Writes the orientation document. Each list is capped and the rest counted; the caps shrink until the whole file fits the
 * bytes every session pays for.
 * @param manifests - What the project declares.
 * @param captured - The capture stamp the document opens with.
 * @returns The document, at most `ORIENTATION_CAP` characters long.
 */
export function orientationText(manifests: Manifests, captured: string): string
{
    const rows = rowsOf(manifests);
    const capped = (list: readonly string[], cap: number): string[] => (list.length > cap ? [...list.slice(0, cap), `(+${list.length - cap} more)`] : [...list]);
    const compose = (rowCap: number, moduleCap: number): string =>
    {
        const row = (name: string, list: readonly string[]): string => `| ${name} | ${list.length ? capped(list, rowCap).join('; ') : 'none declared'} |`;
        return [
            captured, '',
            `# Orientation (${PROVISIONAL})`, '',
            'A first-look scan of the manifests, not the architecture capture: each row is read from a manifest or a file it names, nothing is inferred. Verify a row against the code before relying on it.', '',
            '| | |', '|---|---|',
            `| Stack | ${capped(rows.stack, moduleCap).join('; ')} |`,
            `| Modules | ${capped(rows.modules, moduleCap).join(', ')} |`,
            row('Build', rows.build), row('Test', rows.test), row('Run', rows.run), row('Entry points', rows.entries), '',
        ].join('\n');
    };
    let doc = '';
    for (const [rowCap, moduleCap] of ROW_CAPS)
    {
        doc = compose(rowCap, moduleCap);
        if (Buffer.byteLength(doc) <= ORIENTATION_CAP) return doc;
    }
    return doc.slice(0, ORIENTATION_CAP);
}
