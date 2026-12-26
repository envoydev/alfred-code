// The named values of remove-nested (install/nested.mts and nested-guard.mts).

// Every path below the nested folder a removal step reads, writes or deletes through: a link at one, or one that resolves
// outside the folder, refuses the verb. The stamp's own file and the tool-ignore files its record names are added at the call.
export const GUARDED_PATHS = Object.freeze([
    '.claude', '.claude/skills', '.claude/agents', '.claude/rules', '.claude/hooks', '.claude/settings.json', '.claude/settings.local.json',
    '.alfred', '.alfred/stack', '.alfred/stack/skills', '.alfred/stack/agents', '.alfred/stack/rules', '.mcp.json',
]);

export const OUTSIDE_WHY = 'outside this folder';

export const PREFIX = 'remove-nested';
export const STACK_FOLDERS = Object.freeze(['skills', 'agents', 'hooks', 'rules']);
export const KEEP_INSTRUCTION_FILE = 'keep';
// The lines the installer's own steps log, told apart so a kept file, a removal and a problem are each reported once.
export const LINE = Object.freeze({
    copyKept: /^\s+(\S+) (.+?): kept - (.+)$/,
    pathKept: /^\s+(\S+): kept(?: on your answer)? - (.+)$/,
    generatedKept: /^\s+kept: (\S+) - (.+)$/,
    linkKept: /^\s+\S+ kept: (\S+) - (.+)$/,
    markerKept: /^\s+hooks marker kept: (\S+) - (.+)$/,
    settingsKept: /^\s+(settings(?:\.local)?\.json)(?: env)?: (\S+) kept - (.+)$/,
    removed: /^\s+(?:skill|agent|rule|file|hook|mcp) removed: /,
    cursorRemoved: /^\s*cursor rule removed: /,
    cursorKept: /^\s*cursor rule kept: (\S+) - (.+)$/,
    // A developer's own agents value left on purpose (no literal, or a file that is not the run's to write) is kept, never an unfinished step.
    ownValueKept: /^\s+!! (settings\.local\.json) env: (ALFRED_CODE_AGENTS) kept - (.+)$/,
    problem: /^\s+!! /,
});

// At most this many leftover files are named one by one.
export const LEFTOVER_CAP = 20;
export const LEFTOVER_WHY = 'not in the stamp, or edited since - yours';
export const DATA_ROOT_WHY = 'the data root stays: its docs, state and your own files';

export const SETTINGS_FILE = { project: 'settings.json', local: 'settings.local.json' } as const;
