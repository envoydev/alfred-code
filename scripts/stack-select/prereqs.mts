// The prerequisite check: a closed selection against what the machine has. Pure - the probe is in effects.mts.
import { HARD_PREREQS, SCOPED_PREREQS } from './constants.mts';
import type { Closure, Detected, Need, Picks, PrereqOptions, PrereqReport, When } from './types.mts';

export function evaluatePrereqs(selection: Pick<Picks, 'skills' | 'mcps' | 'plugins'>, env: Detected, options: PrereqOptions = {}): PrereqReport
{
    const bins = env.bins || {};
    const envs = env.envs || {};
    const skills = new Set(selection.skills || []);
    const mcps = new Set(selection.mcps || []);
    const plugins = new Set(selection.plugins || []);

    const matches = (when: When): boolean =>
    {
        if (when.optionIncludes && !((options[when.optionIncludes[0]] as string[] | undefined) || []).includes(when.optionIncludes[1])) return false;
        if (when.mcp) return mcps.has(when.mcp);
        if (when.plugin) return plugins.has(when.plugin);
        if (when.skillPrefix) return [...skills].some(s => s.startsWith(when.skillPrefix as string));
        if (when.option) return !!options[when.option];
        return false;
    };

    const blockers: Need[] = [];
    const warnings: Need[] = [];
    // `init: true` rows are what /alfred-code:init installs in the session after setup: with
    // options.deferInit (setup's own check) they are named as init's, never a blocker to fix first.
    const deferred: Need[] = [];
    const seen: Set<string> = new Set();
    const add = (bucket: Need[], p: Need) =>
    {
        const key = p.need;
        if (seen.has(key)) return;
        seen.add(key);
        bucket.push({ need: p.need, how: p.how, ...(p.because ? { because: p.because } : {}) });
    };

    for (const p of HARD_PREREQS)
    {
        if (!bins[p.bin]) add(p.init && options.deferInit ? deferred : blockers, p);
    }

    for (const p of SCOPED_PREREQS)
    {
        if (!matches(p.when)) continue;
        const present = p.env ? envs[p.env] : bins[p.bin];
        if (present) continue;
        add(p.init && options.deferInit ? deferred : p.severity === 'blocker' ? blockers : warnings, p);
    }

    // --forge-cli: the CLI the origin's forge needs (forge-session.js cliPlan), named only when the installer cannot put it
    // on PATH itself - no Homebrew on macOS, or another OS. No CLI known for the forge, or one already there: nothing.
    const plan = env.forgeCli;
    if (options.forgeCli && plan && plan.action === 'manual') add(warnings, { need: plan.need as string, how: plan.how as string });

    return { blockers, warnings, deferred, ok: blockers.length === 0 };
}

// The prerequisite report as `--check` prints it, one line each, and whether it is clean.
export function prereqLines(closure: Closure, detected: Detected, opts: { forgeCli?: boolean; deferInit?: boolean } = {}): { lines: string[]; blockers: Need[]; ok: boolean }
{
    const report = evaluatePrereqs(closure, detected, opts);
    const lines = [...report.blockers.map((b) => `BLOCKER: ${b.need} -> ${b.how}`), ...report.warnings.map((w) => `warning: ${w.need} -> ${w.how}`),
        ...report.deferred.map((d) => `init: ${d.need} -> /alfred-code:init installs it in the next session`)];
    const later = report.deferred.length ? `, ${report.deferred.length} left to /alfred-code:init` : '';
    // A clean check printed NOTHING, and silence is the one result a caller cannot tell from a call that never ran - the guided
    // walks report the prerequisite verdict to the user, and an empty tool result made them narrate 'no blockers' from the exit
    // code alone. Always name the verdict; the exit code stays the machine-readable half.
    lines.push(report.ok
        ? `prereqs: ok - ${report.blockers.length} blocker(s), ${report.warnings.length} warning(s)${later}`
        : `prereqs: BLOCKED - ${report.blockers.length} blocker(s), ${report.warnings.length} warning(s)${later}`);
    return { lines, blockers: report.blockers, ok: report.ok };
}
