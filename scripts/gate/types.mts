// What runAfterOthers takes: the leg that waits, the legs it waits for, how to wait for them, how to start the leg and
// where to say that it waits. `T` is what the leg's run resolves to.
export interface AfterOthers<T>
{
    leg: string;
    others: string[];
    finished: () => Promise<unknown>;
    start: () => Promise<T>;
    say: (line: string) => void;
}
