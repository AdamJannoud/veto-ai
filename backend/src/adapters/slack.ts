/**
 * Veto AI — Slack Adapter
 * 
 * Node 20 native fetch implementation for Slack Web API with:
 * - fetchMentions (conversations.history)
 * - postThreadReply (chat.postMessage) — called on G2 APPROVE
 * - deleteMessage (chat.delete) — called on 60s UNDO
 * - [DEMO] fallback when SLACK_BOT_TOKEN is unset
 */

import type { ActionRecord } from '../types';

const SLACK_API_BASE = 'https://slack.com/api';

export interface SlackConfig {
  botToken: string;
}

export class MissingSlackTokenError extends Error {
  constructor() {
    super('Slack bot token not configured');
    this.name = 'MissingSlackTokenError';
  }
}

export class SlackError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'SlackError';
    this.code = code;
    this.status = status;
  }
}

interface SlackResponse {
  ok: boolean;
  error?: string;
  messages?: SlackMessage[];
  channel?: string;
  ts?: string;
}

interface SlackMessage {
  type: string;
  ts: string;
  user?: string;
  text?: string;
  thread_ts?: string;
}

interface SlackMention {
  ts: string;
  text: string;
  user: string;
  channel: string;
}

/**
 * Slack Web API client using native Node 20 fetch
 */
export class SlackAdapter {
  private readonly config: SlackConfig;

  constructor(config: Partial<SlackConfig> = {}) {
    this.config = {
      botToken: config.botToken ?? process.env.SLACK_BOT_TOKEN ?? '',
    };
  }

  isConfigured(): boolean {
    return this.config.botToken.length > 0;
  }

  private async slackRequest<T>(endpoint: string, body?: Record<string, unknown>): Promise<T> {
    if (!this.isConfigured()) {
      throw new MissingSlackTokenError();
    }

    const url = `${SLACK_API_BASE}/${endpoint}`;
    
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.config.botToken}`,
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      const data = (await response.json()) as SlackResponse;
      
      if (!data.ok) {
        throw new SlackError(
          'SLACK_API_ERROR',
          data.error ?? `Slack API error: ${response.status}`,
          response.status
        );
      }

      return data as T;
    } catch (error) {
      if (error instanceof SlackError) {
        throw error;
      }
      throw new SlackError(
        'NETWORK_ERROR',
        error instanceof Error ? error.message : 'Network error',
        0
      );
    }
  }

  /**
   * Fetch mentions from a channel (conversations.history)
   */
  async fetchMentions(channelId: string): Promise<SlackMention[]> {
    if (!this.isConfigured()) {
      return this.demoFetchMentions(channelId);
    }

    try {
      const response = await this.slackRequest<{ messages?: SlackMessage[] }>('conversations.history', {
        channel: channelId,
        limit: 50,
      });

      const mentions: SlackMention[] = [];
      for (const message of response.messages || []) {
        if (message.text?.includes('<!here>') || message.text?.includes('<!channel>')) {
          mentions.push({
            ts: message.ts,
            text: message.text || '',
            user: message.user || 'unknown',
            channel: channelId,
          });
        }
      }

      return mentions;
    } catch (error) {
      if (error instanceof MissingSlackTokenError) {
        return this.demoFetchMentions(channelId);
      }
      throw error;
    }
  }

  /**
   * Post a thread reply (chat.postMessage)
   */
  async postThreadReply(channel: string, threadTs: string, text: string): Promise<{ ts: string }> {
    if (!this.isConfigured()) {
      return this.demoPostThreadReply(channel, threadTs, text);
    }

    try {
      const response = await this.slackRequest<{ ts: string }>('chat.postMessage', {
        channel,
        thread_ts: threadTs,
        text,
      });

      return response;
    } catch (error) {
      if (error instanceof MissingSlackTokenError) {
        return this.demoPostThreadReply(channel, threadTs, text);
      }
      throw error;
    }
  }

  /**
   * Delete a message (chat.delete)
   */
  async deleteMessage(channel: string, ts: string): Promise<{ ok: boolean }> {
    if (!this.isConfigured()) {
      return this.demoDeleteMessage(channel, ts);
    }

    try {
      return await this.slackRequest<{ ok: boolean }>('chat.delete', {
        channel,
        ts,
      });
    } catch (error) {
      if (error instanceof MissingSlackTokenError) {
        return this.demoDeleteMessage(channel, ts);
      }
      throw error;
    }
  }

  /**
   * Send an action receipt with G2 source badge
   */
  async sendActionReceipt(
    channel: string,
    action: ActionRecord,
    decision: 'APPROVED' | 'VETOED' | 'UNDONE',
    source: 'G2' | 'WEB'
  ): Promise<void> {
    const emoji = decision === 'APPROVED' ? ':white_check_mark:' : decision === 'VETOED' ? ':x:' : ':leftwards_arrow_with_hook:';
    const sourceBadge = source === 'G2' ? '[G2]' : '[WEB]';
    
    const message = [
      `${emoji} *${decision}* ${sourceBadge}`,
      `*Action:* ${action.title}`,
      `*Agent:* ${action.agentName}`,
      `*Risk:* ${action.risk}`,
    ];

    if (action.tags.length > 0) {
      message.push(`*Tags:* ${action.tags.join(', ')}`);
    }

    if (action.recipientEmail) {
      message.push(`*Recipient:* ${action.recipientEmail}`);
    }

    try {
      // Post to a dedicated channel for receipts
      await this.postThreadReply(channel, action.createdAt.toString(), message.join('\n'));
    } catch (error) {
      // Log but don't fail the operation
      console.warn('Failed to send Slack receipt:', error);
    }
  }

  // -- Demo mode fallbacks --------------------------------------------------

  private async demoFetchMentions(channelId: string): Promise<SlackMention[]> {
    console.log('[SLACK DEMO] Fetching mentions from channel:', channelId);
    return [
      {
        ts: '1234567890.123456',
        text: `<!here> Demo mention in ${channelId} - please review this document`,
        user: 'U12345678',
        channel: channelId,
      }
    ];
  }

  private async demoPostThreadReply(channel: string, threadTs: string, text: string): Promise<{ ts: string }> {
    console.log('[SLACK DEMO] Posting reply to thread:', { channel, threadTs, text });
    return { ts: Date.now().toString() + '.' + Math.random().toString().slice(2, 8) };
  }

  private async demoDeleteMessage(channel: string, ts: string): Promise<{ ok: boolean }> {
    console.log('[SLACK DEMO] Deleting message:', { channel, ts });
    return { ok: true };
  }
}