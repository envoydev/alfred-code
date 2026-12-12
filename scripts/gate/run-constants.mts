// The gate's named values: the legs, the hook folder, the VM folders and the wake and restore actions.
import { LEG_TIMEOUT_MS } from './constants.mts';

// Every leg the gate knows: the legs with a time limit, in the order they are listed there.
export const LEGS: string[] = Object.keys(LEG_TIMEOUT_MS);
export const HOOKS_PATH = 'scripts/git-hooks';
export const ZERO_SHA = /^0+$/;
export const VM_READY_MS = 5 * 60 * 1000;
export const KEEP_LOG_RUNS = 10;
export const KEEP_PASS_STAMPS = 50;
// The Windows VM rule (.claude/rules/windows-vm.md): a run's files live under C:\Claude-MacOs\<repo>\<run>\ on the
// guest's own disk, and what crosses the host share under <share>\Claude-MacOs\<repo>\. The gate's runs share one
// parent, so its sweep of dead runs never reaches another run's folder or the repo's shared\ one.
export const VM_ROOT = 'Claude-MacOs';
export const VM_REPO = 'alfred-code';
export const VM_GATE_DIR = `C:\\${VM_ROOT}\\${VM_REPO}\\gate`;
export const VM_ID_CHARS = 8; // Windows paths stop at 260 characters, and node_modules nests deep under the work dir

// How to bring a VM up for the run, and how to put it back the way it was found.
export const WAKE: Readonly<Record<string, string>> = { stopped: 'start', suspended: 'resume', paused: 'resume' };
export const RESTORE: Readonly<Record<string, string>> = { stopped: 'stop', suspended: 'suspend', paused: 'pause' };
