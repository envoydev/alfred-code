// The named values of init's plan.
import type { Capture, Modes } from './types.mts';

export const HUD_ITEM = 'claude-hud status line + compact layout';
export const CSHARP = { plugin: 'csharp-lsp', server: 'csharp-ls' } as const;
export const TYPESCRIPT = { plugin: 'typescript-lsp', server: 'typescript-language-server' } as const;

export const MACHINE = { present: 'present', missing: 'missing', refresh: 'refresh', blocked: 'blocked', skip: 'skip' } as const;
export const CAPTURE = { run: 'run', done: 'done', skip: 'skip' } as const;

/**
 * The machine states whose command replaces something already there: claude-hud's own status line in a stale shape, after a backup.
 * A `missing` one only adds. setup-plugin/references/init-bootstrap.md defines the word.
 */
export const DESTRUCTIVE_MACHINE: readonly string[] = [MACHINE.refresh];

/**
 * One row per capture-awareness part, in the order they run. A part with no seat runs wherever the skill is installed and decides
 * from disk whether it has work. The agents part is last, so that its inventory holds what every part above wrote.
 */
export const CAPTURES: Capture[] = [
    { skill: 'capture-awareness', topic: 'architecture', seat: 'architecture-analyzer', output: (docs) => `${docs}/awareness/ARCHITECTURE-AWARENESS.md` },
    { skill: 'capture-awareness', topic: 'project-code-style', seat: 'code-style-analyzer', output: (docs) => `${docs}/preferences/PROJECT-CODE-PREFERENCES.md` },
    { skill: 'capture-awareness', topic: 'project', seat: null, output: null },
    { skill: 'capture-awareness', topic: 'related-projects', seat: null, output: null },
    { skill: 'capture-awareness', topic: 'agents', seat: null, output: null },
];

/** What an unattended run answers from where the modes cannot be read. */
export const DEFAULT_MODES: Modes = { memory: 'default', ownNavigation: false, docsWritable: false, copyCount: 0, docsCommitted: true };
/** The lines tools-command.mts `memoryPlanLines` prints. */
export const MEMORY_COPY = /^memory-copy: (\d+) memory files at /;
export const MEMORY_DOCS_WRITABLE = 'memory-docs: can be written';
export const MEMORY_DOCS_OUT_OF_GIT = /^memory-docs: can be written - .*, kept out of git$/;

/** A folder in no repository is a workspace root from this many child repositories on. */
export const WORKSPACE_CHILDREN = 2;
export const NO_LEFTOVERS = 'none';

export const FLAG = { mode: '--mode', installed: '--installed', root: '--root', pluginRoot: '--plugin-root' } as const;
export const EXIT = { ok: 0, usage: 2 } as const;
