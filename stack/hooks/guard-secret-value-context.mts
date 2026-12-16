// guard-secret-value-context.mts - the context of one main call of guard-secret-value-command.mts (Rule L of the file-splits plan, task H4).
// Types only: one field per local of main that a lifted part reads. main creates the object as its first statement, so it lives for one call.
export type SecretValueContext = {
  onCursor: boolean;
  MASK_BUDGET_MS: number;
  MASK_SLOW_MS: number;
  WELL_KNOWN: ReadonlyArray<{ at: string, rel: string, kind?: string }>;
  posted: boolean;
};
