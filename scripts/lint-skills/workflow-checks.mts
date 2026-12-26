// Check 55 over our own GitHub workflows. Pure.
import * as yaml from 'js-yaml';
import { WORKFLOW_EVENT_SPLICE } from './constants-patterns.mts';
import type { TextFile } from './types.mts';
import { errorMessage } from './values.mts';
import { isObjectOrArray } from '../core/values.mts';

// 55. Our own workflows are checked the way a PR reviewer would not bother to: an event field
// spliced into a `run` script is shell the PR author writes (a title of `"; curl ... | sh #` runs);
// a third-party action on a tag runs whatever that tag points at tomorrow; `pull_request_target`
// checking out the PR head hands a fork's code the base repo's secrets. GitHub-owned actions
// (`actions/`, `github/`) and local ones (`./`) may float; everything else pins a 40-hex commit.
export function lintWorkflows(files: TextFile[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
    {
        let doc: unknown;
        try { doc = yaml.load(text); }
        catch (err) { out.push(`workflow ${file}: not parseable YAML - ${errorMessage(err).split('\n')[0]}`); continue; }
        if (!isObjectOrArray(doc)) continue;
        const on = doc.on === undefined ? doc.true : doc.on;
        const triggers: unknown[] = typeof on === 'string' ? [on] : Array.isArray(on) ? on : Object.keys(on || {});
        const prTarget = triggers.includes('pull_request_target');
        for (const [jobName, job] of Object.entries(isObjectOrArray(doc.jobs) ? doc.jobs : {}))
        {
            const steps: unknown[] = (isObjectOrArray(job) && Array.isArray(job.steps)) ? job.steps : [];
            steps.forEach((step, i) =>
            {
                if (!isObjectOrArray(step)) return;
                const where = `workflow ${file}: job ${jobName} step ${i + 1}`;
                if (typeof step.run === 'string')
                {
                    const m = WORKFLOW_EVENT_SPLICE.exec(step.run);
                    if (m) out.push(`${where}: \`${m[0]}\` is spliced into run - pass it through env: and read "$VAR"`);
                }
                if (typeof step.uses === 'string')
                {
                    const u = step.uses.trim();
                    const owned = /^(actions|github)\//.test(u) || u.startsWith('./');
                    const pinned = /@[0-9a-f]{40}$/.test(u) || /^docker:\/\/.+@sha256:[0-9a-f]{64}$/.test(u);
                    if (!owned && !pinned) out.push(`${where}: \`${u}\` floats on a tag - pin the 40-hex commit, the tag as a trailing comment`);
                }
                const ref = isObjectOrArray(step.with) && typeof step.with.ref === 'string' ? step.with.ref : '';
                if (prTarget && /github\.(event\.pull_request\.head|head_ref)/.test(ref))
                    out.push(`${where}: pull_request_target checks out the PR head (\`${ref}\`) - fork code with the base repo's secrets`);
            });
        }
    }
    return out;
}
