/**
 * Veto AI backend — shared domain types.
 *
 * The `ActionRecord` public projection (everything except the internal fields
 * `kind`, `docId`, `channelId`, `applied`, `undoDeadlineMs`) is the wire
 * contract consumed by `g2-app` as its `QueueItem`. Keep the two in sync.
 */

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';
export type Permission = 'reader' | 'commenter' | 'writer' | 'editor' | 'owner';
export type ActionStatus = 'PENDING' | 'APPROVED' | 'VETOED' | 'UNDONE' | 'BLOCKED';

/** What kind of real write the action represents (demo sandbox + Step 4 adapters). */
export type ActionKind = 'doc-edit' | 'doc-share' | 'slack-post';

/** Raw action proposal before the firewall runs. */
export interface ActionPlan {
  id: string;
  title: string;
  agentName: string;
  kind: ActionKind;
  /** Permission requested for a share (drives [EXT!] detection). */
  permission: Permission;
  /** Recipient for a share; external domain + writer/editor => [EXT!]. */
  recipientEmail?: string;
  /** Target document id (doc-edit / doc-share). */
  docId?: string;
  /** Target channel id (slack-post). */
  channelId?: string;
  /** Diff Guard: before / after / quoted preview. */
  before?: string;
  after?: string;
  quotedFileContent?: string;
}

/** A firewall verdict. */
export interface FirewallVerdict {
  risk: RiskLevel;
  /** True when external recipient + writer/editor => VETO default + View-Only. */
  externalWrite: boolean;
  /** Tags rendered on the lens, e.g. ['EXT!'], ['PII!']. */
  tags: string[];
  /** Detected PII categories (for audit). */
  piiTypes: string[];
  /** Whether a Before->After or quoted preview is present (Diff Guard). */
  hasDiff: boolean;
  /** Human-readable reasons (for audit). */
  reasons: string[];
}

/** Stored action = plan + verdict + lifecycle state. */
export interface ActionRecord extends ActionPlan, FirewallVerdict {
  status: ActionStatus;
  createdAt: number;
  approvedAt?: number;
  /** Epoch ms when the undo window closes. */
  undoDeadlineMs?: number;
  /** Epoch ms when action expires (for auto-veto) */
  expiresAt?: number;
  /** Idempotency: whether the write has already been applied. */
  applied: boolean;
  /** Callback URL for webhook actions */
  callbackUrl?: string;
  /** Webhook secret for signing callbacks */
  webhookSecret?: string;
  /** Concise 1-line risk reason for display */
  riskReason?: string;
}

export interface SessionInfo {
  token: string;
  createdAt: number;
  /** 'demo' for zero-friction sandbox sessions, 'pair' for paired devices. */
  origin: 'demo' | 'pair';
}
