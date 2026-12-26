/** One project file the detection reads the text of: its path from the project root, in posix form. */
export type TextFile = { rel: string; text: string };

/** One .NET project: `kind` is `dotnetProjects`' word for it, the two flags are read from its own files. */
export type DotnetProject = { rel: string; dir: string; kind: string; efCore: boolean; windowsService: boolean };

/** What `dotnetProjects` (scan-evidence/dotnet-projects.mts) says of a csproj; the stack facts add the marker flags. */
export type DotnetRow = { rel: string; dir: string; kind: string };

/**
 * What the detection reads of a project - plain data, so the rules in `detect.mts` touch no file.
 * `files` is every path the walk found; the other lists hold what the files whose content decides a stack say.
 */
export type StackFacts = {
    files: readonly string[];
    dotnet: readonly DotnetProject[];
    manifests: readonly TextFile[];
    packageJsons: readonly TextFile[];
};

/**
 * The detected stacks, whether every .NET project is a class library (so no .NET stack could be told), and the folders each
 * stack was found in, as posix paths from the scanned root (`.` for the root itself).
 */
export type StackReport = { stacks: string[]; dotnetLibrariesOnly: boolean; folders: Record<string, string[]> };
