// THE OLD-NAME HOLD (B4): the shapes of the scan.
export interface InstalledLists { hooks?: string[]; engines?: string[]; modules?: string[]; skills?: string[]; agents?: string[]; rules?: string[] }
export interface InstalledPaths { files: string[]; prefixes: string[] }
export interface OwnFiles { runBooks?: readonly string[]; installed?: InstalledPaths | undefined }
export interface FileText { path: string; text: string }
export interface ScanOptions { projectRoot: string; root: string; maxFiles?: number; maxBytes?: number; installed?: InstalledPaths | undefined }
export interface ScanResult { files: string[]; capped: boolean }
export interface ReadFile { text: string; bytes: number }
/** git's list of tracked files; `cut` where git was stopped before its end, so files it never named were not read. */
export interface TrackedList { files: string[]; cut: boolean }
