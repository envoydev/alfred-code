// away-acts-tools.mts - the budget of one judgement and the git calls inside it.
// A flat hook module by contract (HOOK_MODULES).

import { spawnSync } from 'node:child_process';
import { AWAY_GIT_MS } from './away-acts-constants.mts';
import type { AwayTools } from './away-acts-types.mts';
import { gitSafe } from './hook-prelude-git.mts';

// The tools of one judgement that ends at `at`, on performance.now's clock.
export function toolsUntil(at: number): AwayTools
{
    const left = (): number => at - performance.now();
    return {
        left,
        git(cwd, argv)
        {
            const room = left();
            if (room <= 0) throw new Error('no time left for git');
            // A timeout must be a whole number. SIGKILL: a child that ignores the softer signal would hold this call past the budget.
            const [cmd, args, opts] = gitSafe(argv, { cwd, encoding: 'utf8', timeout: Math.max(1, Math.floor(Math.min(room, AWAY_GIT_MS))), killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] });
            // gitSafe sets windowsHide too; it is named here for the check that reads each process start.
            const run = spawnSync(cmd, args, { ...opts, windowsHide: true });
            // An empty output is git's answer: the judge that needs a line checks for it.
            if (run.error || run.status !== 0 || typeof run.stdout !== 'string')
                throw Object.assign(new Error(`git ${argv[0] ?? ''} gave no answer`), { status: run.error ? null : run.status });
            return run.stdout;
        },
    };
}

// Git exits 1 where a setting is unset or a word is no revision (`--verify --quiet`): its own 'no'. A timeout, a throw and each
// other code are no answer, and are thrown on.
export function saidNo(error: unknown): true
{
    if ((error as { status?: unknown } | null)?.status === 1) return true;
    throw error;
}
