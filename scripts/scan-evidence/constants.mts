// The named values of the evidence scan and of the first-look scan.
import { KIND } from '../scan-evidence-stacks/constants.mts';
import type { Layer } from './types.mts';

export const EXIT = { failed: 1, usage: 2 } as const;
export const FLAG = {
    root: '--root', catalog: '--catalog', out: '--out', role: '--role', judgment: '--judgment', orientation: '--orientation',
} as const;
export const ROOT_ROLE = 'root';

// `.alfred`, the data root's default (the stack's docs and its servers' data), holds no manifest of the project's.
export const SKIP_DIRS: ReadonlySet<string> = new Set(['node_modules', '.git', 'bin', 'obj', 'dist', 'out', '.serena', '.claude', '.alfred']);
export const MAX_DEPTH = 6;
export const GIT_LIST_BYTES = 256 * 1024 * 1024;

export const LAYERS: readonly Layer[] = ['skills', 'mcps', 'plugins'];
// Every signal kind an entry may carry, in the order the scan tries them - the lint rejects any other.
export const SIGNAL_KINDS = ['packages', 'files', 'csprojContent', 'content'];
// The other keys an entry may carry: `notFromTests` drops a package a test project (or a props file over test projects alone) declares.
export const ENTRY_FLAGS = ['notFromTests'];

export const PACKAGES_PROPS = 'Directory.Packages.props';
export const PACKAGE_SECTIONS = ['dependencies', 'devDependencies'];
// PackageReference ONLY - under central package management a Directory.Packages.props <PackageVersion> pin can exist for a
// package no project references, so a pin alone is never usage; the version-less PackageReference carries the name.
export const PACKAGE_REFERENCE = /<PackageReference\b[^>]*>/g;
export const INCLUDE_ATTR = /Include="([^"]+)"/;
export const VERSION_ATTR = /Version="([^"]+)"/;
export const REFERENCE_NAME = /<PackageReference\b[^>]*\bInclude="([^"]+)"/g;
export const ANY_FOLDER = /^\*\*\//;
export const REGEX_SIGNS = /[.*+?^${}()|[\]\\]/g;
export const FIRST_NUMBER = /\d+/;

export const TARGET_FRAMEWORKS = /<TargetFrameworks?>([^<]+)</;
export const EXE_OUTPUT = /<OutputType>\s*(Win)?Exe\s*</i;
export const TEST_PACKAGE = /^(Microsoft\.NET\.Test\.Sdk|xunit(\.v3)?|NUnit|MSTest(\.TestFramework)?|TUnit)$/i;
export const TEST_SDK = /^MSTest\.Sdk/i;
export const ASPIRE_SDK = /Aspire\.AppHost\.Sdk/;
export const WEB_SDK = /\.Sdk\.Web$/i;
export const WORKER_SDK = /\.Sdk\.Worker$/i;
export const BLAZOR_SDK = /\.Sdk\.BlazorWebAssembly$/i;
// The kinds that run without an `OutputType` of their own.
export const RUNNABLE_KINDS: readonly string[] = [KIND.aspire, KIND.web, KIND.worker, KIND.blazor];
export const DOTNET_ENTRIES = ['Program.cs', 'App.xaml'];
export const SOLUTION_FILE = /\.slnx?$/;

// What the docs engine (stack/hooks/docs-constants.mts, its PROVISIONAL pattern) keys on to treat the file as stale by definition.
export const PROVISIONAL = 'provisional - replaced by the architecture capture';
// The bytes every session pays for the block, and the row and module caps tried until it fits.
export const ORIENTATION_CAP = 4096;
export const ROW_CAPS: readonly (readonly [rows: number, modules: number])[] = [[4, 16], [3, 10], [2, 6], [1, 3], [1, 1]];

export const NPM_PLACEHOLDER_TEST = /no test specified/;
export const DECLARED_MANAGER = /^(npm|pnpm|yarn|bun)@/;
export const LOCKFILES: readonly (readonly [file: string, manager: string])[] = [
    ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['package-lock.json', 'npm'],
];
export const DEFAULT_MANAGER = 'npm';
// A framework package, the name its row shows, and whether the row carries the major version.
export const NODE_FRAMEWORKS: readonly (readonly [pkg: string, label: string, versioned: boolean])[] = [
    ['@angular/core', 'Angular', true], ['@ionic/angular', 'Ionic', false], ['next', 'Next.js', false], ['react', 'React', true],
    ['vue', 'Vue', false], ['@nestjs/core', 'NestJS', false], ['express', 'Express', false], ['electron', 'Electron', false],
];
export const RUN_SCRIPTS = ['start', 'dev', 'serve'];
export const TSCONFIG = 'tsconfig.json';
export const NX_CONFIG = 'nx.json';
export const NX_PROJECT = 'project.json';
export const NX_APPLICATION = 'application';
export const NX_RUNNERS: Readonly<Record<string, string>> = { npm: 'npx nx', pnpm: 'pnpm nx', yarn: 'yarn nx', bun: 'bunx nx' };
export const DEFAULT_NX_RUNNER = 'npx nx';
export const PROJECT_ROOT_TOKEN = /\{projectRoot\}/g;
export const WORKSPACE_ROOT_TOKEN = /\{workspaceRoot\}\/?/g;

// The name a .NET kind has in the stack row; a kind with none here is not named.
export const KIND_LABELS: Readonly<Record<string, string>> = {
    [KIND.web]: 'ASP.NET Core', [KIND.worker]: 'Worker service', [KIND.wpf]: 'WPF', [KIND.winforms]: 'WinForms', [KIND.blazor]: 'Blazor WebAssembly', [KIND.aspire]: 'Aspire',
};
export const NET_MODERN = /^net(\d{2,}|[5-9])\.\d/;
export const NET_CORE = /^netcoreapp(\d+\.\d+)/;
export const NET_STANDARD = /^netstandard(\d+\.\d+)/;
export const NET_FRAMEWORK = /^net(\d)(\d)(\d?)$/;

// The architecture capture's map at either home: awareness/ now, architecture/ before the move.
export const MAP_NAMES = ['ARCHITECTURE.md', 'ARCHITECTURE-AWARENESS.md'];  // the legacy name, then today's
export const MAP_HOMES: readonly (readonly string[])[] = [['awareness', 'ARCHITECTURE-AWARENESS.md'], ['architecture', 'ARCHITECTURE.md']];  // the legacy home is the second
