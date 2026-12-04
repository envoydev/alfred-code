import { ASK_BRANCHES, QUERY_GROUP, SAMPLE_CHARS, FOUND_STATE } from './constants.mts';

type QueryGroup = (typeof QUERY_GROUP)[keyof typeof QUERY_GROUP];
interface Tally
{
  transcripts: number;
  reads: number;
  asks: Record<string, number>;
  queries: Record<QueryGroup, number>;
  denies: number;
  judgedWithRepo: number;
  judgedShapeOnly: number;
  unjudged: number;
  noText: number;
  unreadable: number;
}
interface Outcome { state: string; denied?: boolean }
interface Findings { paths: unknown[]; names: unknown[]; codeLines?: number }

export function createTally(): Tally {
  const asks: Record<string, number> = {};
  for (const branch of ASK_BRANCHES) asks[branch] = 0;
  const queries = {} as Record<QueryGroup, number>;
  for (const group of Object.values(QUERY_GROUP)) queries[group] = 0;
  return { transcripts: 0, reads: 0, asks, queries, denies: 0, judgedWithRepo: 0, judgedShapeOnly: 0, unjudged: 0, noText: 0, unreadable: 0 };
}

export function noteQuery(tally: Tally, group: QueryGroup, outcome: Outcome): void {
  tally.queries[group] += 1;
  if (outcome.state === FOUND_STATE.none) tally.judgedShapeOnly += 1;
  else if (outcome.state === FOUND_STATE.failed) tally.unjudged += 1;
  else if (outcome.state === FOUND_STATE.noText) tally.noText += 1;
  else tally.judgedWithRepo += 1;
  if (outcome.denied) tally.denies += 1;
}

export function reportOf(tally: Tally): Tally {
  return {
    transcripts: tally.transcripts,
    reads: tally.reads,
    asks: tally.asks,
    queries: tally.queries,
    denies: tally.denies,
    judgedWithRepo: tally.judgedWithRepo,
    judgedShapeOnly: tally.judgedShapeOnly,
    unjudged: tally.unjudged,
    noText: tally.noText,
    unreadable: tally.unreadable,
  };
}

function findingKinds(findings: Findings): string {
  const parts: string[] = [];
  if (findings.paths.length) parts.push(`paths=${findings.paths.length}`);
  if (findings.names.length) parts.push(`names=${findings.names.length}`);
  if (findings.codeLines) parts.push(`codeLines=${findings.codeLines}`);
  return parts.join(',');
}

export function denySampleLine(tool: string, findings: Findings, text: unknown): string {
  const shown = String(text).replace(/\s+/g, ' ').slice(0, SAMPLE_CHARS);
  return `${tool}\t${findingKinds(findings)}\t${shown}`;
}

export function askSampleLine(branch: string, ext: string | undefined, bytes: number): string {
  return `Read\t${branch}\t${ext || '(no ext)'} ${bytes} bytes`;
}

export function evenlySpaced(lines: string[], limit: number): string[] {
  if (limit <= 0) return [];
  if (lines.length <= limit) return lines.slice();
  const picked: string[] = [];
  for (let i = 0; i < limit; i++) picked.push(lines[Math.floor((i * lines.length) / limit)] as string);
  return picked;
}

