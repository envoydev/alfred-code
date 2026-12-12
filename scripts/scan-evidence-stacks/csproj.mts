import { COMPILE_INCLUDE, CS_SUFFIX, IMPORT_TAG, KIND, LINK_UNREAD, PROJECT_SDK, ROOT_DIR, SDK_ATTR, SDK_ELEMENT, SDK_PROPS_PROJECT } from './constants.mts';

const isUnder = (dir: string, base: string): boolean => base === ROOT_DIR || dir === base || dir.startsWith(`${base}/`);

// The SDK a csproj names: the `<Project Sdk>` value, else the `<Sdk Name>` value, else the `Sdk` of the first
// `<Import Project="Sdk.props">` tag (any attribute order), else ''. No MSBuild evaluation: a property or a version suffix is read as written.
export function sdkOf(text: string): string
{
    const direct = PROJECT_SDK.exec(text)?.[1] ?? SDK_ELEMENT.exec(text)?.[1];
    if (direct !== undefined) return direct;
    const imported = [...text.matchAll(IMPORT_TAG)].find((tag) => SDK_PROPS_PROJECT.test(tag[0]));
    return (imported && SDK_ATTR.exec(imported[0])?.[1]) || '';
}

// The .cs files a csproj links in with `<Compile Include>`, with `/` for `\`; a glob and a property are left out.
export function linkedSources(text: string): string[]
{
    return [...text.matchAll(COMPILE_INCLUDE)]
        .map((match) => match[1] ?? '')
        .filter((include) => include.toLowerCase().endsWith(CS_SUFFIX) && !LINK_UNREAD.test(include))
        .map((include) => include.replaceAll('\\', '/'));
}

// A manifest counts for an evidence entry, unless the entry is not fed by tests and the manifest is a test project's.
export function countsFor(entry: { notFromTests?: boolean }, rel: string, testRels: ReadonlySet<string>): boolean
{
    return !(entry.notFromTests && testRels.has(rel));
}

// The manifests that belong to test projects: each test csproj, and each props file with at least one csproj at or below its
// folder where every such csproj is a test project (a `tests/Directory.Build.props`).
export function testRelsOf(projects: readonly { rel: string; dir: string; kind: string }[], propsRels: readonly string[]): Set<string>
{
    const rels = new Set(projects.filter((project) => project.kind === KIND.test).map((project) => project.rel));
    for (const props of propsRels)
    {
        const dir = props.includes('/') ? props.slice(0, props.lastIndexOf('/')) : ROOT_DIR;
        const below = projects.filter((project) => isUnder(project.dir, dir));
        if (below.length > 0 && below.every((project) => project.kind === KIND.test)) rels.add(props);
    }
    return rels;
}
