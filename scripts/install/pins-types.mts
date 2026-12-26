// The shapes of --keep-pins (install/pins.mts).
export type Log = (line: string) => void;
export type PinSnapshot = Map<string, Record<string, string>>;
export interface PinFilesOptions { projectRoot: string; skillsDir: string; agentsDir?: string; agents?: readonly unknown[]; skills?: readonly unknown[] }
