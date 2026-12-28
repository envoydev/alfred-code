// bundle-gate-line.mts - the call's flags, the growth the gate's own earlier readings show and the BUNDLE-GATE line.
import type { ContextReading, GateArgs } from './bundle-gate-types.mts';
import { BUNDLE_BOUND, READING, VALUE_FLAGS } from './bundle-gate-constants.mts';

// The call's flags, or null for one the usage line does not name; a --bundles folder is kept as it was typed.
export function parseArgs(argv: string[]): GateArgs | null
{
    const args: GateArgs = { bundles: [] };
    for (let i = 0; i < argv.length; i += 2)
    {
        const flag = argv[i] ?? '';
        const value = argv[i + 1];
        const name = Object.hasOwn(VALUE_FLAGS, flag) ? VALUE_FLAGS[flag] : undefined;
        if (value === undefined || (!name && flag !== '--bundles')) return null;
        if (name) { args[name] = value; continue; }
        const at = value.indexOf('=');
        if (at <= 0 || at === value.length - 1) return null;
        args.bundles.push({ rel: value.slice(0, at), dir: value.slice(at + 1) });
    }
    return args;
}

// The largest context growth between two bundle boundaries this run: this gate's own earlier `next` readings in the
// transcript (its tool results), then the context now. Why: the gate admitted a bundle 1,688 under the trigger after
// two bundles had grown the context 26.7k and 15.0k, and that bundle ended 15.1k past it (audit 2026-10-20 C40,
// 5e550138). Authors in seats shrank the main session's growth per bundle (a dispatch, a one-line return, this call,
// the spot check) but not to zero, so a margin under one bundle's growth still overshoots. A drop (a compaction) is no growth.
export function largestGrowth(transcript: string, context: number): number
{
    const readings = [...transcript.matchAll(READING)].map((m) => Number((m[1] ?? '').replace(/,/g, ''))).concat(context);
    return readings.reduce((max, reading, i) => (i === 0 ? max : Math.max(max, reading - (readings[i - 1] ?? 0))), 0);
}

const grouped = (count: number): string => count.toLocaleString('en-US');

// `read` is called only under the bound, where the context still decides.
export function gateLine(done: number, read: () => ContextReading): string
{
    if (done >= BUNDLE_BOUND) return `BUNDLE-GATE: CLOSE - ${done} of ${BUNDLE_BOUND} bundles, the batch bound - close the run: name every session left and the invocation that resumes it`;
    const tail = `${done} of ${BUNDLE_BOUND} bundles done`;
    const reading = read();
    if (reading.state === 'unread') return `BUNDLE-GATE: next - ${reading.why}, so only the ${BUNDLE_BOUND}-bundle bound applies; ${tail}`;
    if (reading.state === 'off') return `BUNDLE-GATE: next - the fresh-session trigger is off in this install; ${tail}`;
    const { trigger, context, growth } = reading;
    if (context > trigger) return `BUNDLE-GATE: CLOSE - context ${grouped(context)} is past the fresh-session trigger ${grouped(trigger)} (${done} bundle(s) done) - close the run here: name every session left and the invocation that resumes it from a fresh session`;
    if (growth > 0 && context + growth > trigger) return `BUNDLE-GATE: CLOSE - context ${grouped(context)} plus this run's largest growth between bundles, ${grouped(growth)}, passes the fresh-session trigger ${grouped(trigger)} (${done} bundle(s) done) - the next bundle would end past it: close the run here, name every session left and the invocation that resumes it from a fresh session`;
    return `BUNDLE-GATE: next - context ${grouped(context)} of the fresh-session trigger ${grouped(trigger)}; ${tail}`;
}
