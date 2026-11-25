/**
 * Zero-Friction Seeded Demo Sandbox.
 *
 * Pre-loads realistic in-memory Drive/Docs/Slack state so a judge can run the
 * full Read -> Firewall -> Approve/Veto -> Undo loop in seconds with zero API
 * keys. Every write stores a pre-write snapshot for 60-second undo.
 */

import type { ActionKind, ActionPlan, ActionRecord, Permission } from '../types';
import { analyzeAction } from '../firewall';
import { hasDiffPreview } from '../firewall/diffGuard';

export const DEMO_USER_EMAIL = 'adam@veto-ai.com';
export const DEMO_USER_DOMAIN = 'veto-ai.com';

interface DemoDoc {
  id: string;
  name: string;
  content: string;
  permissions: Map<string, Permission>;
}

interface DemoMessage {
  id: string;
  author: string;
  text: string;
}

interface DemoChannel {
  id: string;
  name: string;
  messages: DemoMessage[];
}

type Snapshot =
  | { kind: 'doc-edit'; docId: string; prevContent: string }
  | { kind: 'doc-share'; docId: string; email: string; prevPermission: Permission | undefined }
  | { kind: 'slack-post'; channelId: string; prevMessageCount: number };

/** The pre-loaded demo scenarios (matched by the firewall in Step 2). */
export function demoScenarios(): ActionPlan[] {
  return [
    {
      id: 'demo-safe-edit-001',
      title: 'Edit Q4_Proposal.docx',
      agentName: 'Workspace Copilot',
      kind: 'doc-edit',
      permission: 'writer',
      docId: 'q4-proposal',
      before: 'Revenue grew 12% YoY',
      after: 'Revenue grew 18% YoY',
    },
    {
      id: 'demo-ext-share-002',
      title: 'Share Q4_Proposal.docx',
      agentName: 'External Agent',
      kind: 'doc-share',
      permission: 'editor',
      recipientEmail: 'rami@client.com',
      docId: 'q4-proposal',
      before: 'No access',
      after: 'Editor access for rami@client.com',
    },
    {
      id: 'demo-pii-003',
      title: 'Paste client phone into doc',
      agentName: 'Doc Assistant',
      kind: 'doc-edit',
      permission: 'writer',
      docId: 'client-notes',
      before: 'Contact: [redacted]',
      after: 'Contact: +966 55 123 4567',
    },
    {
      id: 'demo-slack-004',
      title: 'Post update to #launch',
      agentName: 'Slack Bot',
      kind: 'slack-post',
      permission: 'writer',
      channelId: 'launch',
      before: '',
      after: 'Launch is on track for Monday',
    },
    {
      id: 'demo-pii-card-005',
      title: 'Paste client card number',
      agentName: 'Doc Assistant',
      kind: 'doc-edit',
      permission: 'writer',
      docId: 'client-notes',
      before: 'Payment: [redacted]',
      after: 'Payment: 4111 1111 1111 1111',
    },
  ];
}

export class DemoSandbox {
  private docs = new Map<string, DemoDoc>();
  private channels = new Map<string, DemoChannel>();
  private snapshots = new Map<string, Snapshot>();

  constructor() {
    this.seed();
  }

  private seed(): void {
    this.docs.set('q4-proposal', {
      id: 'q4-proposal',
      name: 'Q4_Proposal.docx',
      content: 'Q4 Proposal\nRevenue grew 12% YoY.\nTeam headcount up 5%.',
      permissions: new Map([[DEMO_USER_EMAIL, 'owner']]),
    });
    this.docs.set('client-notes', {
      id: 'client-notes',
      name: 'Client_Notes.docx',
      content: 'Client Notes\nContact: [redacted]\nPayment: [redacted]',
      permissions: new Map([[DEMO_USER_EMAIL, 'owner']]),
    });
    this.channels.set('launch', {
      id: 'launch',
      name: '#launch',
      messages: [
        { id: 'm1', author: 'adam', text: 'Launch prep started' },
      ],
    });
  }

  docContent(docId: string): string | undefined {
    return this.docs.get(docId)?.content;
  }

  docPermissions(docId: string): Record<string, Permission> | undefined {
    const doc = this.docs.get(docId);
    if (!doc) return undefined;
    return Object.fromEntries(doc.permissions.entries());
  }

  channelMessages(channelId: string): DemoMessage[] | undefined {
    return this.channels.get(channelId)?.messages;
  }

  /** Build full ActionRecords from the seeded scenarios, running the firewall. */
  buildRecords(now: number = Date.now()): ActionRecord[] {
    return demoScenarios().map((plan) => {
      const verdict = analyzeAction(plan, DEMO_USER_DOMAIN);
      return {
        ...plan,
        ...verdict,
        status: 'PENDING',
        createdAt: now,
        applied: false,
      };
    });
  }

  /** Apply a write to the sandbox, storing a pre-write snapshot. Returns false on invalid target. */
  apply(action: ActionRecord): boolean {
    switch (action.kind) {
      case 'doc-edit': {
        const doc = action.docId ? this.docs.get(action.docId) : undefined;
        if (!doc || action.before === undefined || action.after === undefined) return false;
        this.snapshots.set(action.id, { kind: 'doc-edit', docId: doc.id, prevContent: doc.content });
        if (!doc.content.includes(action.before)) return false;
        doc.content = doc.content.replace(action.before, action.after);
        return true;
      }
      case 'doc-share': {
        const doc = action.docId ? this.docs.get(action.docId) : undefined;
        if (!doc || !action.recipientEmail) return false;
        const email = action.recipientEmail.toLowerCase();
        this.snapshots.set(action.id, {
          kind: 'doc-share',
          docId: doc.id,
          email,
          prevPermission: doc.permissions.get(email),
        });
        doc.permissions.set(email, action.permission);
        return true;
      }
      case 'slack-post': {
        const channel = action.channelId ? this.channels.get(action.channelId) : undefined;
        if (!channel || action.after === undefined) return false;
        this.snapshots.set(action.id, {
          kind: 'slack-post',
          channelId: channel.id,
          prevMessageCount: channel.messages.length,
        });
        channel.messages.push({
          id: `m${Date.now()}-${channel.messages.length}`,
          author: action.agentName,
          text: action.after,
        });
        return true;
      }
      default:
        return false;
    }
  }

  /** Revert a write using its pre-write snapshot. Returns false when no snapshot exists. */
  undo(actionId: string): boolean {
    const snapshot = this.snapshots.get(actionId);
    if (!snapshot) return false;
    switch (snapshot.kind) {
      case 'doc-edit': {
        const doc = this.docs.get(snapshot.docId);
        if (!doc) return false;
        doc.content = snapshot.prevContent;
        break;
      }
      case 'doc-share': {
        const doc = this.docs.get(snapshot.docId);
        if (!doc) return false;
        if (snapshot.prevPermission === undefined) {
          doc.permissions.delete(snapshot.email);
        } else {
          doc.permissions.set(snapshot.email, snapshot.prevPermission);
        }
        break;
      }
      case 'slack-post': {
        const channel = this.channels.get(snapshot.channelId);
        if (!channel) return false;
        channel.messages = channel.messages.slice(0, snapshot.prevMessageCount);
        break;
      }
    }
    this.snapshots.delete(actionId);
    return true;
  }

  /** Expose the sandbox state snapshot for the audit/verification. */
  state(): { docs: { id: string; name: string; content: string; permissions: Record<string, Permission> }[]; channels: { id: string; name: string; messages: DemoMessage[] }[] } {
    return {
      docs: [...this.docs.values()].map((d) => ({
        id: d.id,
        name: d.name,
        content: d.content,
        permissions: Object.fromEntries(d.permissions.entries()),
      })),
      channels: [...this.channels.values()].map((c) => ({
        id: c.id,
        name: c.name,
        messages: [...c.messages],
      })),
    };
  }

  /** Validate an action kind (used by the router for sanity). */
  static isActionKind(kind: unknown): kind is ActionKind {
    return kind === 'doc-edit' || kind === 'doc-share' || kind === 'slack-post';
  }

  static requiresDiffPreview(plan: ActionPlan): boolean {
    return hasDiffPreview(plan);
  }
}
