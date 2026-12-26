// The shapes of the run report (install/report.mts).
import type { EVENT } from './report-constants.mts';

export type EventName = (typeof EVENT)[keyof typeof EVENT];
