// quality-state-constants.mts - the named values of quality-state-command.mts: the three docs, the flags, the settings files and git's limits.
import type { Part } from './quality-state-types.mts';

export const PARTS: readonly Part[] = [
    { name: 'architecture-quality', file: 'ARCHITECTURE-ASSESSMENT.md', label: 'As of' },
    { name: 'code-quality', file: 'CODE-ASSESSMENT.md', label: 'As of' },
    { name: 'test-coverage-quality', file: 'COVERAGE-QUALITY.md', label: 'Captured' },
];
export const QUALITY_DIR = 'quality';
export const FLAG = { root: '--root', without: '--without' } as const;
// The project's settings files, the one that wins first.
export const SETTINGS_FILES = ['settings.local.json', 'settings.json'] as const;
export const GIT_TIMEOUT_MS = 10000;
export const SHOWN_SHA_CHARS = 7;
