import * as judges from '../../stack/hooks/guard-data-class-command.mts';
import { TRACKED_BRANCHES } from './constants.mts';

interface Verdict { branch: string; [key: string]: unknown }
interface Facts { base: string; ext: string; bytes: number; tracked: boolean; head: string | undefined }
interface Found { [key: string]: unknown }

export function readVerdict(facts: Facts): Verdict | null {
  return judges.dumpVerdict(facts) || judges.documentVerdict({ ext: facts.ext, tracked: facts.tracked, listed: false });
}

export function needsTrackedCheck(verdict: Verdict | null): boolean {
  return verdict !== null && TRACKED_BRANCHES.includes(verdict.branch);
}

export function wantsHead(ext: unknown): boolean {
  return judges.TEXT_DATA_EXTS.includes(String(ext).toLowerCase());
}

export function planQuery(text: string): { paths: string[]; names: string[] } {
  const tokens = judges.tokensOf(text);
  return { paths: judges.pathCandidates(tokens), names: judges.nameCandidates(tokens) };
}

export function queryFindings(text: string, found: Found): unknown {
  return judges.egressFindings(text, found);
}
