/** The file reads the search makes, handed in so a test can answer them. */
export interface TsServerSeams
{
    realpath: (file: string) => string;
    readName: (file: string) => string;
    exists: (file: string) => boolean;
    resolveFrom: (name: string, dir: string) => string;
}
