// The checks over shipped prose and comments: capability claims, house voice, hidden characters, the deliberate-only roster, a cite
// of a machine-local file and a `!` command handed to the user (checks 29, 30, 32, 72 and 75). Pure.
import { hiddenChars } from '../../stack/hooks/hidden-chars.mts';
import { HIDDEN_ONLY_ROOTS, PROOF_REACH } from './constants.mts';
import { BANG_HANDOFF, CAP_NOUN, CAP_PROOF, CAP_VERB, SUPERPOWERS_CITE } from './constants-patterns.mts';
import type { SourceText, TextFile } from './types.mts';
import { errorMessage } from './values.mts';

export function lintCapabilityClaims(files: SourceText[]): string[]
{
    const out: string[] = [];
    for (const { path: rel, text } of files)
    {
        for (const m of text.matchAll(/[^.\n]{40,400}\./g))
        {
            const sentence = m[0];
            // a banner comment ('# INSTALL + UPDATE: ...') or a function header names the mechanism,
            // it does not assert anything about how the harness behaves
            if (/^\s*(#|\/\/)\s*[A-Z][A-Z +_-]{2,}:/.test(sentence)) continue;
            if (/^\s*\w[\w-]*\s*\(\)\s*\{/.test(sentence)) continue;
            if (/^\s*function\s+[\w-]+/.test(sentence)) continue;
            if (!CAP_NOUN.test(sentence) || !CAP_VERB.test(sentence)) continue;
            const ctx = text.slice(Math.max(0, m.index - PROOF_REACH), m.index + sentence.length + PROOF_REACH);
            if (CAP_PROOF.test(ctx)) continue;
            const line = text.slice(0, m.index).split('\n').length;
            out.push(`${rel}:${line} asserts a harness capability with no probe in its comment block - cite the measurement or do not claim it: '${sentence.trim().slice(0, 90)}'`);
        }
    }
    return out;
}

/** Check 32 over one file: its first em-dash as `<file>:<line>`, where the file ships, and a finding for every character nobody can see. */
export function voiceFindings(file: string, text: string): { dashed: string[]; hidden: string[] }
{
    const ships = !HIDDEN_ONLY_ROOTS.includes(file.split('/')[0] ?? '');
    const dash = ships ? text.split('\n').findIndex((line) => /[\u2014\u2015]/.test(line)) : -1;
    return {
        dashed: dash === -1 ? [] : [`${file}:${dash + 1}`],
        hidden: hiddenChars(text, file).map((h) => `hidden character U+${h.hex} at ${file}:${h.line} - write it as an escape`),
    };
}

// 29. Every DELIBERATE-ONLY skill must be in guard-fresh-session-start-command.mts's ORCHESTRATION list.
// `disable-model-invocation: true` is the skill saying it only ever starts because a person asked
// for it - which is exactly the run that must not start on another finished run's carried history.
// The list was hand-maintained and drifted: four such runs were missing from the live regex, so the
// fresh-session offer never fired for them. Generated from the roster instead of trusted.
export function lintOrchestrationRoster(deliberateSkills: string[], hookSrc: string): string[]
{
    const m = /^const ORCHESTRATION = (\/.*\/);$/m.exec(hookSrc);
    if (!m) return ['guard-fresh-session-start-command.mts: no `const ORCHESTRATION = /.../;` line to check the roster against'];
    let re: RegExp;
    try { re = new RegExp((m[1] ?? '').slice(1, (m[1] ?? '').lastIndexOf('/'))); }
    catch (err) { return [`guard-fresh-session-start-command.mts: ORCHESTRATION is not a usable regex (${errorMessage(err)})`]; }
    return deliberateSkills
        .filter((name) => !re.test(name))
        .map((name) => `${name} declares disable-model-invocation but is absent from guard-fresh-session-start-command.mts's ORCHESTRATION list - the fresh-session offer will never fire for it`);
}

// 72. A tracked comment never cites a spec, plan or ledger file under docs/superpowers/ (R167, burn-down 2026-11-04):
// that folder is git-ignored and machine-local, so the pointer leads nowhere for any other reader of a public repo. The
// comment states the rule it needs in place. Code comment lines only (a trimmed line opening with //, # or *) under
// scripts/, tests/, stack/ and setup-plugin/ - a string is a fixture, a folder named with no file points at no design, and a
// path inside another root (.alfred/docs/...) is not this repo's.
export function lintSuperpowersCites(files: TextFile[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
    {
        if (!/^(?:scripts|tests|stack|setup-plugin)\//.test(file) || /\.(?:md|json)$/i.test(file)) continue;
        String(text).split('\n').forEach((line, i) =>
        {
            if (/^\s*(?:\/\/|#|\*)/.test(line) && SUPERPOWERS_CITE.test(line))
                out.push(`${file}:${i + 1} cites a file under docs/superpowers/, which is git-ignored and machine-local - state the rule the comment needs in place (check 72)`);
        });
    }
    return out;
}

// 75. No shipped text hands the user a `!` command (the user's rule of 2026-12-22: they may be on a phone, where they
// cannot type one). Read: every shipped `.md`, and a hook's code lines, each alone and with the next. A prohibition and
// shell negation do not match.
export function lintBangHandoff(files: TextFile[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
    {
        const doc = /^(?:stack|setup-plugin)\/.*\.md$/.test(file);
        if (!doc && !/^(?:stack|setup-plugin)\/hooks\/.*\.(?:mts|js)$/.test(file)) continue;
        const lines = String(text).split('\n').map((line) => (doc || !/^\s*(?:\/\/|\*)/.test(line) ? line : ''));
        const hands = (line: string): boolean => BANG_HANDOFF.some((re) => re.test(line));
        lines.forEach((line, i) =>
        {
            const next = lines[i + 1] ?? '';
            if (hands(line) || (!hands(next) && hands(`${line} ${next}`)))
                out.push(`${file}:${i + 1} hands the user a \`!\` command - name the permission rule, or run the act again after their next message (check 75)`);
        });
    }
    return out;
}
