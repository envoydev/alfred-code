// The scan itself: the sentences of every file, matched by shared shingles and joined into findings. Pure.
import { COMMON_SHINGLE, DEFAULTS } from './constants.mts';
import { blocksOf, pinnedBlocks, sentencesOf, shinglesOf, wordsOf } from './text.mts';
import type { Block, Cluster, Edge, Finding, Pair, ScanInput, ScoredHome, Sentence } from './types.mts';

const blockKey = ({ file, block }: Sentence): string => `${file}\0${block}`;

function sentencesIn(blocksByFile: Map<string, Block[]>, minWords: number): Sentence[]
{
    const sentences: Sentence[] = [];
    for (const [file, blocks] of blocksByFile)
        for (const [at, block] of blocks.entries())
            for (const text of sentencesOf(block))
            {
                const words = wordsOf(text);
                if (words.length >= minWords) sentences.push({ file, block: at, line: block.line, text, shingles: shinglesOf(words) });
            }
    return sentences;
}

// Every two sentences of different files that share a shingle, with how many they share.
function sharedPairs(sentences: Sentence[]): Pair[]
{
    const index = new Map<string, number[]>();
    for (const [id, sentence] of sentences.entries())
        for (const shingle of sentence.shingles)
        {
            const ids = index.get(shingle);
            if (ids) ids.push(id);
            else index.set(shingle, [id]);
        }
    const shared = new Map<string, Pair>();
    for (const ids of index.values())
    {
        if (ids.length < 2 || ids.length > COMMON_SHINGLE) continue;
        for (const [at, x] of ids.entries())
            for (const y of ids.slice(at + 1))
            {
                if (sentences[x]?.file === sentences[y]?.file) continue;
                const key = `${x}:${y}`;
                const pair = shared.get(key);
                if (pair) pair.n += 1;
                else shared.set(key, { x, y, n: 1 });
            }
    }
    return [...shared.values()];
}

// The pairs at or over the threshold that no pin covers.
function unpinnedEdges(sentences: Sentence[], pins: Map<string, Set<string>>, threshold: number): Edge[]
{
    const edges: Edge[] = [];
    for (const { x, y, n } of sharedPairs(sentences))
    {
        const a = sentences[x];
        const b = sentences[y];
        if (!a || !b) continue;
        const score = n / (a.shingles.size + b.shingles.size - n);
        if (score < threshold) continue;
        const pinsA = pins.get(blockKey(a));
        const pinsB = pins.get(blockKey(b));
        if (pinsA && pinsB && [...pinsA].some((name) => pinsB.has(name))) continue;
        edges.push({ x, y, score });
    }
    return edges;
}

// Sentences joined by an unpinned match form one cluster - a sentence restated in five skills is one finding with
// five homes, not ten pairs. Clusters are built per SENTENCE, so two unrelated sentences sharing a paragraph never chain.
function clustersOf(edges: Edge[], size: number): Cluster[]
{
    const parent = Array.from({ length: size }, (_, id) => id);
    const root = (k: number): number =>
    {
        let at = k;
        for (let up = parent[at]; up !== undefined && up !== at; up = parent[at]) at = up;
        return at;
    };
    for (const { x, y } of edges) parent[root(x)] = root(y);
    const clusters = new Map<number, Cluster>();
    for (const { x, y, score } of edges)
    {
        const id = root(x);
        let cluster = clusters.get(id);
        if (!cluster)
        {
            cluster = { score: 0, pairs: 0, members: new Map() };
            clusters.set(id, cluster);
        }
        cluster.pairs += 1;
        cluster.score = Math.max(cluster.score, score);
        for (const m of [x, y]) cluster.members.set(m, Math.max(cluster.members.get(m) || 0, score));
    }
    return [...clusters.values()];
}

// The blocks a cluster stands in, each with its best-matching sentence.
function homesOf({ members }: Cluster, sentences: Sentence[]): Map<string, ScoredHome>
{
    const homes = new Map<string, ScoredHome>();
    for (const [m, score] of members)
    {
        const s = sentences[m];
        if (!s) continue;
        const have = homes.get(blockKey(s));
        if (!have || score > have.score) homes.set(blockKey(s), { file: s.file, line: s.line, text: s.text, score });
    }
    return homes;
}

const byPlace = (p: ScoredHome, q: ScoredHome): number => p.file.localeCompare(q.file) || p.line - q.line;
const byWeight = (p: Finding, q: Finding): number =>
    q.score - p.score || q.homes.length - p.homes.length || (p.homes[0]?.file ?? '').localeCompare(q.homes[0]?.file ?? '');

// files: [{ path, text }] with repo-relative paths; registry: the parsed meta/shared-rules.json. Returns one finding per
// cluster, best score first: { score, pairs, homes }, each home { file, line, text } - the block's line and its
// best-matching sentence. Clusters landing in the same set of blocks (a paragraph copied whole) are one finding.
export function findDuplicates({ files, registry, threshold = DEFAULTS.threshold, minWords = DEFAULTS.minWords }: ScanInput): Finding[]
{
    const blocksByFile = new Map(files.map((f) => [f.path, blocksOf(f.text)]));
    const sentences = sentencesIn(blocksByFile, minWords);
    const edges = unpinnedEdges(sentences, pinnedBlocks(registry, blocksByFile), threshold);
    const merged = new Map<string, { score: number; pairs: number; homes: Map<string, ScoredHome> }>();
    for (const cluster of clustersOf(edges, sentences.length))
    {
        const homes = homesOf(cluster, sentences);
        const blocks = [...homes.keys()].sort().join('\n');
        const have = merged.get(blocks);
        if (!have) merged.set(blocks, { score: cluster.score, pairs: cluster.pairs, homes });
        else
        {
            have.pairs += cluster.pairs;
            if (cluster.score > have.score) Object.assign(have, { score: cluster.score, homes });
        }
    }
    return [...merged.values()].map(({ score, pairs, homes }) => ({
        score, pairs, homes: [...homes.values()].sort(byPlace).map(({ file, line, text }) => ({ file, line, text })),
    })).sort(byWeight);
}
