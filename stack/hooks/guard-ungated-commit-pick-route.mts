// guard-ungated-commit-pick-route.mts - is a picked option a yes to the gate's act? It is read by the stop contract's own reader of a pick, loaded when one is read.
// What the hook is for: see guard-ungated-commit-command.mts.
import { createRequire } from 'node:module';
import { bareLabel, consentIn, madePrAsk } from './guard-ungated-commit-consent.mts';
import { PICK_ROUTE_FILE, PUSH_GATE } from './guard-ungated-commit-gate-constants.mts';

const require = createRequire(import.meta.url);

const pickRoute = () => require(`./${PICK_ROUTE_FILE}`) as typeof import('./guard-stop-contract-steps-4.mts');

export function pickRouteLoads(): boolean {
  try { return typeof pickRoute().commitConsentPick === 'function'; } catch { return false; }
}

// Is this pick a yes to the gate's act? Read as the ask's own route reads a pick (commitConsentPick): the label's own act
// words, or, for a confirm word ('Yes', 'OK', 'Do it'), the question's. A hold, or a label that names no act, is no yes.
// The route reads a commit consent, so for a push the same words must be a push consent too: the label's where the label
// names the act itself ('Commit only' stays none), else the question's. A reader that cannot load or run is no yes.
export function pickConsents(question: string, label: string, gate: string | undefined): boolean {
  // 'Make the PR' asks for the publish as a typed message does, by the same whole-message shape
  if (gate === PUSH_GATE && madePrAsk(bareLabel(label))) return true;
  try {
    const { commitConsentPick } = pickRoute();
    if (gate !== PUSH_GATE) return commitConsentPick(question, label);
    if (commitConsentPick('', label)) return consentIn(label, gate);
    return commitConsentPick(question, label) && consentIn(`${question} ${label}`, gate);
  } catch { return false; }
}
