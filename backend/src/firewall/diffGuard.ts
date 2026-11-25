/**
 * Diff Guard — require an explicit `Before -> After` or `quotedFileContent`
 * preview before any write can be approved. Deterministic, zero AI.
 */

export interface Diffable {
  before?: string;
  after?: string;
  quotedFileContent?: string;
}

export function hasDiffPreview(action: Diffable): boolean {
  const beforeAfter = action.before !== undefined && action.after !== undefined;
  const quoted = action.quotedFileContent !== undefined && action.quotedFileContent.length > 0;
  return beforeAfter || quoted;
}
