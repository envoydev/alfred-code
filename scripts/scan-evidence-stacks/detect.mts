import {
    ANGULAR_JSON, CAPACITOR_CONFIG, CONFIG_FILE, DOCKERFILE, DOTNET_STACKS, EXECUTABLE_KINDS, EXTENSION_CONFIG, EXTENSION_MANIFEST,
    EXTENSION_PACKAGE, FRAMEWORK_PACKAGE, FRAMEWORK_STACKS, IONIC_CONFIG, JS_SOURCE, KIND, LIBRARY_KINDS, MANIFEST_VERSION, MODEL_SNAPSHOT, PACKAGE_JSON, ROOT_DIR,
    STACK, TS_CONFIGS, WORKFLOWS_PREFIX,
    FOLDER_NEEDS_QUOTES, FOLDER_SEPARATOR,
} from './constants.mts';
import type { DotnetProject, StackFacts, StackReport } from './types.mts';

const baseName = (rel: string): string => rel.slice(rel.lastIndexOf('/') + 1);
const dirOf = (rel: string): string => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ROOT_DIR);
const isUnder = (dir: string, base: string): boolean => base === ROOT_DIR || dir === base || dir.startsWith(`${base}/`);
const unique = (values: readonly string[]): string[] => [...new Set(values)];

// One .NET project's stack, by the kind `dotnetProjects` gives it: a web, WPF, WinForms or service project, else an
// executable (console). A class library, a test project (an xunit v3 one is an Exe too) and any other project give nothing -
// a library is a surface of the app that references it, never its own stack.
function dotnetStackOf(project: DotnetProject): string | null
{
    if (project.kind === KIND.test) return null;
    if (project.kind === KIND.wpf) return STACK.wpf;
    if (project.kind === KIND.winforms) return STACK.winforms;
    if (project.kind === KIND.web) return STACK.aspnet;
    if (project.windowsService) return STACK.windowsService;
    return EXECUTABLE_KINDS.includes(project.kind) ? STACK.console : null;
}

// The folders of the EF Core markers: a project that references it, or the project folder above a `Migrations/` model snapshot.
function entityFrameworkDirs(facts: StackFacts): string[]
{
    // a test project's reference (InMemory, SQLite for tests) is how it tests, not a data layer of the repo
    const projects = facts.dotnet.filter((project) => project.efCore && project.kind !== KIND.test).map((project) => project.dir);
    if (facts.dotnet.length === 0) return projects;
    const snapshots = facts.files.filter((rel) => MODEL_SNAPSHOT.test(rel)).map((rel) => dirOf(dirOf(rel)));
    return unique([...projects, ...snapshots]);
}

// The folders of a browser extension's markers: a manifest with `manifest_version`, a wxt config, a package that names wxt or crxjs.
function extensionDirs(facts: StackFacts): string[]
{
    return unique([
        ...facts.manifests.filter((file) => baseName(file.rel) === EXTENSION_MANIFEST && MANIFEST_VERSION.test(file.text)).map((file) => dirOf(file.rel)),
        ...facts.files.filter((rel) => EXTENSION_CONFIG.test(baseName(rel))).map(dirOf),
        ...facts.packageJsons.filter((file) => EXTENSION_PACKAGE.test(file.text)).map((file) => dirOf(file.rel)),
    ]);
}

function hasJavaScriptSource(facts: StackFacts): boolean
{
    return facts.files.some((rel) => JS_SOURCE.test(rel) && !CONFIG_FILE.test(baseName(rel)));
}

// Every .NET project is a class library (test projects aside): the repo says no surface, so the user is asked.
function onlyLibraries(facts: StackFacts): boolean
{
    const own = facts.dotnet.filter((project) => project.kind !== KIND.test);
    return own.length > 0 && own.every((project) => LIBRARY_KINDS.includes(project.kind) && !project.windowsService);
}

// A TypeScript folder is a surface of its own where no framework folder sits at or below it and, for each framework folder above it,
// it holds a `package.json` of its own that names no framework package (a Firebase `functions/` folder, not an `e2e/` folder of the workspace).
function ownsTypescript(dir: string, frameworkDirs: readonly string[], facts: StackFacts): boolean
{
    if (frameworkDirs.some((framework) => isUnder(framework, dir))) return false;
    if (!frameworkDirs.some((framework) => isUnder(dir, framework))) return true;
    const own = facts.packageJsons.find((file) => file.rel === `${dir}/${PACKAGE_JSON}`);
    return own !== undefined && !FRAMEWORK_PACKAGE.test(own.text);
}

// The stacks a project's files show, each with the folders it was found in. A framework stack claims its own surface, so the
// language stacks stay out beside one - except a TypeScript config in a folder no framework app owns, which is a surface of its own;
// `typescript` covers JavaScript too.
export function detectStacks(facts: StackFacts): StackReport
{
    const found = new Map<string, string[]>();
    const add = (stack: string, dirs: readonly string[]): void =>
    {
        if (dirs.length > 0) found.set(stack, unique([...(found.get(stack) ?? []), ...dirs]));
    };
    const dirsOf = (wanted: (name: string) => boolean): string[] => unique(facts.files.filter((rel) => wanted(baseName(rel))).map(dirOf));
    for (const project of facts.dotnet)
    {
        const stack = dotnetStackOf(project);
        if (stack) add(stack, [project.dir]);
    }
    const dotnetLibrariesOnly = onlyLibraries(facts);
    add(STACK.data, entityFrameworkDirs(facts));

    const angularDirs = dirsOf((name) => name === ANGULAR_JSON);
    // An Ionic or Capacitor shell is ionic-angular only beside an Angular app at, above or below it: over React or Vue it is not.
    const ionicDirs = dirsOf((name) => name === IONIC_CONFIG || CAPACITOR_CONFIG.test(name))
        .filter((ionic) => angularDirs.some((dir) => isUnder(dir, ionic) || isUnder(ionic, dir)));
    add(STACK.ionic, ionicDirs);
    // An Ionic app matches `angular.json` too: an Angular app is its own only where no Ionic shell sits at, above or below its
    // folder - a shell below the one root `angular.json` is a project of that same workspace.
    add(STACK.angular, angularDirs.filter((dir) => !ionicDirs.some((ionic) => isUnder(dir, ionic) || isUnder(ionic, dir))));
    const extension = extensionDirs(facts);
    add(STACK.extension, extension);
    add(STACK.devops, [...dirsOf((name) => name === DOCKERFILE), ...(facts.files.some((rel) => rel.startsWith(WORKFLOWS_PREFIX)) ? [ROOT_DIR] : [])]);

    const tsDirs = dirsOf((name) => TS_CONFIGS.includes(name));
    if (!FRAMEWORK_STACKS.some((stack) => found.has(stack)))
    {
        if (tsDirs.length > 0) add(STACK.typescript, tsDirs);
        else if (facts.files.some((rel) => baseName(rel) === PACKAGE_JSON) && hasJavaScriptSource(facts)) add(STACK.javascript, dirsOf((name) => name === PACKAGE_JSON));
    }
    else
    {
        const owned = unique([...ionicDirs, ...angularDirs, ...extension]);
        add(STACK.typescript, tsDirs.filter((dir) => ownsTypescript(dir, owned, facts)));
    }
    return { stacks: [...found.keys()], dotnetLibrariesOnly, folders: Object.fromEntries(found) };
}

// The reports of several scanned roots (a project and its included children) as one: the stacks of each in order, once, each with
// every folder it was found in.
export function mergeReports(reports: readonly StackReport[]): StackReport
{
    const folders: Record<string, string[]> = {};
    for (const report of reports)
    {
        for (const [stack, dirs] of Object.entries(report.folders)) folders[stack] = unique([...(folders[stack] ?? []), ...dirs]);
    }
    const stacks = unique(reports.flatMap((report) => report.stacks));
    const dotnetLibrariesOnly = reports.some((report) => report.dotnetLibrariesOnly) && !stacks.some((stack) => DOTNET_STACKS.includes(stack));
    return { stacks, dotnetLibrariesOnly, folders };
}

// A report of a child folder read as its own root, with its folders named from the parent's root instead.
export function underFolder(report: StackReport, rel: string): StackReport
{
    const folders = Object.fromEntries(Object.entries(report.folders).map(([stack, dirs]) => [stack, dirs.map((dir) => (dir === ROOT_DIR ? rel : `${rel}/${dir}`))]));
    return { ...report, folders };
}

// The folders of one `stack at:` line: each as it is, or as a JSON string where it holds the separator or a quote.
export function folderList(folders: readonly string[]): string
{
    return folders.map((folder) => (FOLDER_NEEDS_QUOTES.test(folder) ? JSON.stringify(folder) : folder)).join(FOLDER_SEPARATOR);
}
