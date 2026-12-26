// The shapes of the AGENTS.md check (scripts/agents-md-check/).
import type { WHY } from './constants.mts';

export type FindingKind = keyof typeof WHY;

// `col` only orders the rows of one line.
export interface Finding
{
    file: string;
    line: number;
    col: number;
    kind: FindingKind;
    what: string;
    why: string;
}
export type ReportedFinding = Omit<Finding, 'col'>;

// Every file and folder of the project, as '/' paths from its root.
export interface TreeIndex
{
    files: string[];
    dirs: string[];
}

export interface Span
{
    text: string;
    col: number;
}

// `anchored` is read from the file's own bases only. `needsFirstSegment` is a path a slash alone suggests: a claim only where
// its first segment exists.
export interface PathRead
{
    path: string;
    anchored: boolean;
    needsFirstSegment: boolean;
}

// An `@path` import and the column its line holds it at.
export interface ImportRef
{
    target: string;
    col: number;
}

export interface Fence
{
    mark: string;
    lang: string;
}

// A command of a shell block and a line of prose, each with the line number it starts at.
export interface ShellLine
{
    number: number;
    command: string;
}
export interface ProseLine
{
    number: number;
    text: string;
    heading: string;
}

// A `## Rules` section: its heading's line and its last line.
export interface RulesSection
{
    line: number;
    end: number;
}

// What the check asks of the disk, git and the machine. effects.mts answers it for a real project.
export interface ProjectTree
{
    exists: (file: string) => boolean;
    isFile: (file: string) => boolean;
    index: () => TreeIndex;
    programs: () => Set<string>;
    packages: () => Set<string>;
    isIgnored: (rel: string) => boolean;
    locate: (command: string) => unknown;
}

// One instruction file as read. `template` is null where it could not be read, `seedTemplate` the one a seed is told by.
export interface FileToCheck
{
    root: string;
    file: string;
    text: string;
    template: string | null;
    seedTemplate: string | null;
    docsRoot: string;
    legacyDocsRoot: string;
}

export interface CheckInput
{
    root: string;
    file: string;
    text: string;
    template?: string | null;
    docsRoot?: string;
    tree?: ProjectTree;
    locate?: (command: string) => unknown;
    isIgnored?: (rel: string) => boolean;
}

// A word of a paragraph, its trailing punctuation dropped in `key`.
export interface Word
{
    text: string;
    key: string;
    line: number;
}

export interface TemplateRun
{
    line: number;
    text: string;
}

export interface OutlineSection
{
    number: number;
    title: string;
}

export interface SectionHeading
{
    line: number;
    text: string;
    stems: string[];
}

export interface Arguments
{
    mode: 'check' | 'list' | 'outline';
    root: string;
    files: string[];
    templateFile: string | null;
}

type Writer = (text: string) => unknown;
export interface Output
{
    out: Writer;
    err: Writer;
}
