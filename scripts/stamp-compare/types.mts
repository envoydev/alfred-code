/** What a stamp or a RELEASE-SOURCE file records. */
export interface Stamp
{
    sha: string | undefined;
    version: string | undefined;
}
/** One changed file as the compare API prints it. */
export interface CompareFile
{
    status: string;
    filename: string;
    previous_filename?: string;
}
export interface Compare
{
    files?: CompareFile[];
}
/** A changed path, as the summary counts it. */
export interface Change { filename: string }
