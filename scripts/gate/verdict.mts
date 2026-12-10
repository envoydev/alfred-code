// A leg's verdict, the node skew note and the pass stamp rules.
import fs from 'node:fs';
import { RESULT, runnerEnv } from '../gate-leg.mts';
import { compareVersions } from './versions.mts';
import type { Env, LegRun, Verdict } from './run-types.mts';
import { fmtMs } from './util.mts';

// The env a leg's PROCESS starts with: none of the caller's git plumbing (a hook runs with GIT_DIR set),
// npm's run-script variables or a Claude Code session's. gate-leg.mts scrubs again inside the leg.
export const cleanEnv = (env: Env) => runnerEnv(env);

export function legVerdict(leg: string, r: LegRun): Verdict
{
    if (r.reasons) return { leg, ok: false, reasons: r.reasons, note: r.note || '' };
    if (r.timedOut) return { leg, ok: false, reasons: [`the leg timed out after ${fmtMs(r.limitMs as number)} - the log ends where it was killed`], note: r.note || '' };
    if (!r.result) return { leg, ok: false, reasons: [`the leg printed no result (exit ${r.code})`], note: r.note || '' };
    const reasons = [...(r.result.reasons || [])];
    if (r.result.ok && r.code !== 0) reasons.push(`the leg exited ${r.code}`);
    return { leg, ok: reasons.length === 0 && Boolean(r.result.ok), reasons, result: r.result, note: r.note || '' };
}

// The linux leg's node:<major> image is the reference release of the pinned major. CI's setup-node takes the release
// of that major the runner image caches, unless check-latest is on (actions/setup-node README, 'check-latest'). A leg
// on an older release of that major can disagree with CI (22.16.0 truncates a piped write that 22.23 and 22.14 deliver
// whole - measured), so the summary names it.
export function nodeSkew(verdicts: Pick<Verdict, 'leg' | 'note' | 'result'>[], major: number | null): void
{
    const ref = verdicts.find(v => v.leg === 'linux')?.result?.node;
    if (!ref) return;
    for (const v of verdicts)
    {
        const mine = v.result?.node;
        if (v.leg === 'linux' || !mine || mine.split('.')[0] !== ref.split('.')[0] || compareVersions(mine, ref) >= 0) continue;
        v.note = [v.note, `node ${mine} here, older than the ${ref} in node:${major} - CI runs the latest ${ref.split('.')[0]}.x; update it here`].filter(Boolean).join('; ');
    }
}

export function summaryLine(v: Verdict): string
{
    const t = v.result?.tests;
    const counts = t ? `${t.tests} tests, ${t.fail} failed, ${t.skipped} skipped` : 'no test counts';
    const tail = v.result ? `  node ${v.result.node}  ${fmtMs(v.result.ms || 0)}` : '';
    return `  ${v.leg.padEnd(6)} ${v.ok ? 'PASS' : 'FAIL'}  ${v.result ? counts : v.reasons.join('; ')}${tail}`;
}

export function tail(file: string, n = 25): string
{
    try
    {
        const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(l => !l.startsWith(RESULT));
        return lines.slice(-n - 1).join('\n');
    }
    catch { return ''; }
}

// A pass stamp says the whole suite passed on the commit: a partial run neither reads nor writes one.
export const stampsPass = ({ ok, tests }: { ok?: unknown; tests?: unknown[] | null }) => !!ok && !(tests && tests.length);
export const skipsOnStamp = ({ force, tests }: { force?: unknown; tests?: unknown[] | null }) => !force && !(tests && tests.length);
