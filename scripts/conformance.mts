// conformance.mts - the stack's claims graded over a real session. The transcript is parsed once (skill-comply's
// parseTranscript) and cut into the windows a skill or a turn opens; each window is graded by skill-comply's own graders
// (gradeRun), so no second grading language exists. analyze-usage.js prints the result as its machine-written Conformance
// section.
export { claimFixtures, lintConformance, loadBundle, loadClaims } from './conformance/effects.mts';
export { evidenceOf, gradeClaims, gradeSession, sliceRun, windowBundle } from './conformance/grading.mts';
export { windowsFor, windowsOf } from './conformance/windows.mts';
export type { Bundle, BundleState, Claim, ClaimResult, Expectation, GradedStep, GradeResult, Run, StateRow, Step, Window, WindowSpec } from './conformance/types.mts';
