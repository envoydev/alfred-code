#!/usr/bin/env node
// THE UNDELIBERATE-DUPLICATION SCAN - advisory, run by hand before a release, never in lint or CI.
//
// meta/shared-rules.json pins every rule that lives in more than one home ON PURPOSE, and lint check 24
// keeps those copies in sync. Nothing catches the other kind: a sentence restated in a second rule or
// skill body by someone who never looked for the first, which then drifts on its own. This compares
// every sentence of the rules (stack/rules/*.md) and the skill bodies (stack/skills/*/SKILL.md, the
// frontmatter and fenced code left out) against every sentence of every OTHER file, by overlap of
// five-word shingles, and prints the pairs at or over the threshold that no pin already covers.
//
// A pin covers a pair when both sentences sit in the block (a bullet, a numbered step or a paragraph)
// holding that pin's marker in their files - the unit a marker pins. Each finding is one cluster of
// sentences joined by an unpinned match: every home, the sentence that matched there, the best score.
// The call on a finding is a person's: pin a deliberate copy in meta/shared-rules.json, fold an
// accidental one into one home.
//
//   node scripts/find-duplicate-rules.mts [--threshold 0.5] [--min-words 8] [--limit 50] [--root <repo>]
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

interface Block { line: number; text: string }
interface PinCopy { file: string; marker?: unknown }
interface PinRule { owner?: PinCopy; sites?: PinCopy[] }
interface Registry { rules?: Record<string, PinRule> }
interface CorpusFile { path: string; text: string }
interface Sentence { file: string; block: number; line: number; text: string; shingles: Set<string> }
interface Home { file: string; line: number; text: string }
interface Finding { score: number; pairs: number; homes: Home[] }
interface Pair { x: number; y: number; n: number }
interface Cluster { score: number; pairs: number; members: Map<number, number> }
interface Options { threshold: number; minWords: number; limit: number; root: string }

const SHINGLE = 5;
const DEFAULTS = { threshold: 0.5, minWords: 8 };
// A shingle shared by this many sentences is boilerplate (a stock phrase), not a restated rule -
// skipping it keeps the pair count linear in practice.
const COMMON = 40;

const squash = (s: string) => s.replace(/\s+/g, ' ');

// The file cut into blocks, each with the line it starts on. Frontmatter and fenced code are skipped;
// a bullet, a numbered step, a heading and a table row each open a block of their own, a blank line
// closes one, and a wrapped line continues it.
function blocksOf(text: string): Block[]
{
    const lines = text.split(/\r?\n/);
    const blocks: Block[] = [];
    let start = 0;
    if (/^---\s*$/.test(lines[0] || ''))
    {
        const end = lines.findIndex((l, k) => k > 0 && /^---\s*$/.test(l));
        if (end > 0) start = end + 1;
    }
    let cur: Block | null = null;
    let fence: string | null = null;
    const close = () => { if (cur) blocks.push(cur); cur = null; };
    for (const [i, line] of lines.entries())
    {
        if (i < start) continue;
        const f = /^\s*(```|~~~)/.exec(line);
        if (fence) { if (f && f[1] === fence) fence = null; continue; }
        if (f) { close(); fence = f[1] as string; continue; }
        if (!line.trim()) { close(); continue; }
        if (/^\s*([-*+]\s|\d+\.\s|#{1,6}\s|\|)/.test(line) || !cur) { close(); cur = { line: i + 1, text: line.trim() }; }
        else cur.text += ` ${line.trim()}`;
        if (/^\s*(#{1,6}\s|\|)/.test(line)) close();
    }
    close();
    return blocks;
}

// A block's sentences - split after . ! or ? when the next word opens a new sentence, never after 'e.g.' or 'i.e.'.
function sentencesOf(block: Block): string[]
{
    const body = block.text.replace(/^([-*+]|\d+\.)\s+/, '');
    return body.split(/(?<=[.!?])(?<!\b(?:e\.g|i\.e)\.)\s+(?=[A-Z`'*(_[])/).map((s) => s.trim()).filter(Boolean);
}

const wordsOf = (sentence: string) => sentence.toLowerCase().replace(/[^a-z0-9<>'\s-]/g, ' ').split(/\s+/).filter(Boolean);

function shinglesOf(words: string[]): Set<string>
{
    const out = new Set<string>();
    for (let i = 0; i + SHINGLE <= words.length; i += 1) out.add(words.slice(i, i + SHINGLE).join(' '));
    return out;
}

// `${file}\0${blockIndex}` -> the pin names whose marker sits in that block.
function pinnedBlocks(registry: Registry | null | undefined, blocksByFile: Map<string, Block[]>): Map<string, Set<string>>
{
    const pins = new Map<string, Set<string>>();
    for (const [name, rule] of Object.entries((registry && registry.rules) || {}))
    {
        for (const copy of [rule.owner, ...(rule.sites || [])].filter((copy): copy is PinCopy => Boolean(copy)))
        {
            const blocks = blocksByFile.get(copy.file);
            if (!blocks || typeof copy.marker !== 'string' || !copy.marker.trim()) continue;
            const marker = squash(copy.marker.trim());
            blocks.forEach((b, k) =>
            {
                if (!squash(b.text).includes(marker)) return;
                const key = `${copy.file}\0${k}`;
                const names = pins.get(key);
                if (names) names.add(name);
                else pins.set(key, new Set([name]));
            });
        }
    }
    return pins;
}

// files: [{ path, text }] with repo-relative paths; registry: the parsed meta/shared-rules.json.
// Returns one finding per cluster, best score first: { score, pairs, homes }, each home
// { file, line, text } - the block's line and its best-matching sentence.
export function findDuplicates({ files, registry, threshold = DEFAULTS.threshold, minWords = DEFAULTS.minWords }: { files: CorpusFile[]; registry: Registry | null | undefined; threshold?: number; minWords?: number }): Finding[]
{
    const blocksByFile = new Map(files.map((f) => [f.path, blocksOf(f.text)]));
    const pins = pinnedBlocks(registry, blocksByFile);

    const sentences: Sentence[] = [];
    for (const [file, blocks] of blocksByFile)
        blocks.forEach((block, k) =>
        {
            for (const text of sentencesOf(block))
            {
                const words = wordsOf(text);
                if (words.length < minWords) continue;
                sentences.push({ file, block: k, line: block.line, text, shingles: shinglesOf(words) });
            }
        });

    const index = new Map<string, number[]>();
    sentences.forEach((sentence, id) =>
    {
        for (const shingle of sentence.shingles)
        {
            const ids = index.get(shingle);
            if (ids) ids.push(id);
            else index.set(shingle, [id]);
        }
    });
    const shared = new Map<string, Pair>();
    for (const ids of index.values())
    {
        if (ids.length < 2 || ids.length > COMMON) continue;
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

    // Sentences joined by an unpinned match form one cluster - a sentence restated in five skills is
    // one finding with five homes, not ten pairs. Clusters are built per SENTENCE, so two unrelated
    // sentences sharing a paragraph never chain; clusters landing in the same set of blocks (a
    // paragraph copied whole) then merge back into one finding.
    const parent = sentences.map((_, id) => id);
    const root = (k: number): number =>
    {
        let at = k;
        for (let up = parent[at]; up !== undefined && up !== at; up = parent[at]) at = up;
        return at;
    };
    const edges: { x: number; y: number; score: number }[] = [];
    for (const { x, y, n } of shared.values())
    {
        const a = sentences[x];
        const b = sentences[y];
        if (!a || !b) continue;
        const score = n / (a.shingles.size + b.shingles.size - n);
        if (score < threshold) continue;
        const pinsA = pins.get(`${a.file}\0${a.block}`);
        const pinsB = pins.get(`${b.file}\0${b.block}`);
        if (pinsA && pinsB && [...pinsA].some((name) => pinsB.has(name))) continue;
        edges.push({ x, y, score });
        parent[root(x)] = root(y);
    }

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

    const findings = new Map<string, { score: number; pairs: number; homes: Map<string, Home & { score: number }> }>();
    for (const c of clusters.values())
    {
        const homes = new Map<string, Home & { score: number }>();
        for (const [m, score] of c.members)
        {
            const s = sentences[m];
            if (!s) continue;
            const k = `${s.file}\0${s.block}`;
            const have = homes.get(k);
            if (!have || score > have.score) homes.set(k, { file: s.file, line: s.line, text: s.text, score });
        }
        const blockSet = [...homes.keys()].sort().join('\n');
        const have = findings.get(blockSet);
        if (!have) findings.set(blockSet, { score: c.score, pairs: c.pairs, homes });
        else
        {
            have.pairs += c.pairs;
            if (c.score > have.score) Object.assign(have, { score: c.score, homes });
        }
    }
    return [...findings.values()]
        .map((f) => ({
            score: f.score,
            pairs: f.pairs,
            homes: [...f.homes.values()].map(({ file, line, text }) => ({ file, line, text }))
                .sort((p, q) => p.file.localeCompare(q.file) || p.line - q.line),
        }))
        .sort((p, q) => q.score - p.score || q.homes.length - p.homes.length || (p.homes[0]?.file ?? '').localeCompare(q.homes[0]?.file ?? ''));
}

// The corpus: every rule and every skill body under a repo root, as repo-relative forward-slash paths
// (the spelling meta/shared-rules.json uses).
function readCorpus(root: string): CorpusFile[]
{
    const files: string[] = [];
    const rulesDir = path.join(root, 'stack', 'rules');
    for (const name of fs.existsSync(rulesDir) ? fs.readdirSync(rulesDir).sort() : [])
        if (name.endsWith('.md')) files.push(`stack/rules/${name}`);
    const skillsDir = path.join(root, 'stack', 'skills');
    for (const name of fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir).sort() : [])
        if (fs.existsSync(path.join(skillsDir, name, 'SKILL.md'))) files.push(`stack/skills/${name}/SKILL.md`);
    return files.map((rel) => ({ path: rel, text: fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8') }));
}

function main(argv: string[]): number
{
    const opt: Options = { ...DEFAULTS, limit: 50, root: path.join(import.meta.dirname, '..') };
    for (let i = 0; i < argv.length; i += 1)
    {
        const flag = argv[i];
        const value = argv[i + 1];
        if (flag === '--threshold') opt.threshold = Number(value);
        else if (flag === '--min-words') opt.minWords = Number(value);
        else if (flag === '--limit') opt.limit = Number(value);
        else if (flag === '--root' && value !== undefined) opt.root = path.resolve(value);
        else if (flag === '--root') { process.stderr.write('find-duplicate-rules: --root takes a path\n'); return 2; }
        else { process.stderr.write(`find-duplicate-rules: unknown flag ${flag}\n`); return 2; }
        i += 1;
    }
    if (!(opt.threshold > 0 && opt.threshold <= 1) || !(opt.minWords >= SHINGLE) || !(opt.limit > 0))
    {
        process.stderr.write(`find-duplicate-rules: --threshold takes (0, 1], --min-words at least ${SHINGLE}, --limit at least 1\n`);
        return 2;
    }
    const files = readCorpus(opt.root);
    const registry = JSON.parse(fs.readFileSync(path.join(opt.root, 'meta', 'shared-rules.json'), 'utf8'));
    const found = findDuplicates({ files, registry, threshold: opt.threshold, minWords: opt.minWords });
    const cut = (s: string) => (s.length > 160 ? `${s.slice(0, 157)}...` : s);
    const lines = [`find-duplicate-rules: ${found.length} unpinned cluster(s) at >= ${opt.threshold} across ${files.length} file(s) - advisory: pin a deliberate copy in meta/shared-rules.json, fold an accidental one into one home`];
    for (const f of found.slice(0, opt.limit))
    {
        lines.push('', `${f.score.toFixed(2)}  ${f.homes.length} homes, ${f.pairs} matching sentence pair(s)`);
        // One shared wording prints once; differing wordings print beside each home.
        const first = f.homes[0];
        const same = f.homes.every((h) => h.text === first?.text);
        for (const h of f.homes) lines.push(`      ${h.file}:${h.line}${same ? '' : `  ${cut(h.text)}`}`);
        if (same && first) lines.push(`      text: ${cut(first.text)}`);
    }
    if (found.length > opt.limit) lines.push('', `... ${found.length - opt.limit} more - raise --limit to see them`);
    process.stdout.write(`${lines.join('\n')}\n`);
    return 0;
}

if (process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === import.meta.filename)
{
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exitCode = main(process.argv.slice(2));
}
