// The gate's named values: the legs and their limits, the hook folder, the pass stamps, and what the VM holds and is told.
// scripts/run-tests.mts takes TEST_FILE from here and its test copies this file alone, so it imports nothing.

// Where the win leg looks for node.exe in the VM, past SYSTEM's own PATH: the installer's folder, each signed-in
// user's nvm for Windows (NVM_HOME in that user's hive), and the default nvm homes in every profile folder - a VM the
// gate started has nobody signed in, so no user hive is loaded. Each nvm home in its `installs\v<x>` layout and its
// older `v<x>` one.
export const WIN_NODE = Object.freeze({
    programFiles: 'C:\\Program Files\\nodejs\\node.exe',
    nvmHomeKey: 'NVM_HOME',
    nvmLayouts: Object.freeze(['installs\\v*\\node.exe', 'v*\\node.exe']),
    profileList: 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList',
    profilePathKey: 'ProfileImagePath',
    profileNvmHomes: Object.freeze(['AppData\\Local\\Author Software\\nvm', 'AppData\\Roaming\\nvm']),
    // The override: a node.exe path for a VM the probe cannot read.
    config: 'gate.windowsNode',
    env: 'GATE_WINDOWS_NODE',
    // One probe line: `<path>|<version>`.
    separator: '|',
});

// The two files every leg travels with, beside the spawn helper.
export const LEG_FILES = Object.freeze({ legScript: 'gate-leg.mts', bundle: 'repo.bundle' });

// The leg folder under the run's work dir, and the files the gate copies there from the share.
export const WIN_STAGE = Object.freeze({ folder: 'leg', config: 'win.json', ...LEG_FILES });

// A test file `--tests` may name: the suite's own `*.test.mts`, or a `*.test.js` not yet converted (`npm test`, scripts/run-tests.mts, reads it too).
export const TEST_FILE = /\.test\.(js|mts)$/;

// How long one leg's process runs before the gate kills it. The win leg runs the whole suite alone in a VM after the
// other legs, and took 36 minutes on a warm VM and over 45 after a fresh boot (2026-11-26), then 57 minutes on a busy
// host and past 60 the next morning (2026-12-17).
export const LEG_TIMEOUT_MS = Object.freeze({ mac: 45 * 60 * 1000, linux: 45 * 60 * 1000, win: 90 * 60 * 1000 });

// `2026-11-26T16:25:06` - the part of an ISO boot time up to the second.
export const BOOT_SECOND_LENGTH = 19;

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
export const SETTLED = ['running', 'stopped', 'suspended', 'paused'];
// The state each restore action ends in.
export const TARGET: Readonly<Record<string, string>> = { stop: 'stopped', suspend: 'suspended', pause: 'paused' };
export const VM_POLL_MS = 3000;
// How long one in-guest shutdown is given before it is sent again.
export const VM_STOP_WAIT_MS = 90 * 1000;
// How long one short prlctl call, a ready probe, a wake and a restore are given.
export const PRL_MS = Object.freeze({ command: 60000, ready: 30000, wake: 180000, restore: 300000 });
export const RESTORE_MS = 5 * 60 * 1000;
export const DOCKER_INFO_MS = 20000;
// The branch a commit with no branch of its own is checked out as.
export const NO_BRANCH = 'alfred-gate';
export const LOG_TAIL_LINES = 25;
export const EXIT = Object.freeze({ clean: 0, failed: 1, error: 2, interrupted: 130 });
