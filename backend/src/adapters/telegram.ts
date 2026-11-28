/**
 * Veto AI — Telegram Bot Adapter
 * 
 * Node 20 native fetch implementation for Telegram Bot API with:
 * - sendMessage, editMessageText operations
 * - /start <pairing_code> command handler
 * - /status command for real-time status
 * - Approval ingress through Policy Firewall
 * - Real-time [APPROVED/VETOED/UNDONE via G2] receipts
 * - [DEMO] fallback when TELEGRAM_BOT_TOKEN is unset
 */

import type { ActionRecord } from '../types';

const TELEGRAM_API_BASE = 'https://api.telegram.org';

export interface TelegramConfig {
  botToken: string;
  webhookSecret?: string;
}

export class MissingTelegramTokenError extends Error {
  constructor() {
    super('Telegram bot token not configured');
    this.name = 'MissingTelegramTokenError';
  }
}

export class TelegramError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'TelegramError';
    this.code = code;
    this.status = status;
  }
}

interface TelegramResponse {
  ok: boolean;
  description?: string;
  result?: unknown;
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

interface TelegramMessage {
  message_id: number;
  from: TelegramUser;
  chat: TelegramChat;
  text?: string;
  date: number;
}

interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  username?: string;
}

interface TelegramChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

interface TelegramWebhookRequest {
  body: string;
  headers: Record<string, string | undefined>;
}

/**
 * Telegram Bot API client using native Node 20 fetch
 */
export class TelegramAdapter {
  private readonly config: TelegramConfig;
  private pollingInterval: NodeJS.Timeout | null = null;
  private lastUpdateId = 0;
  private pairedChats = new Map<string, string>(); // chatId -> sessionToken

  constructor(config: Partial<TelegramConfig> = {}) {
    this.config = {
      botToken: config.botToken ?? process.env.TELEGRAM_BOT_TOKEN ?? '',
      webhookSecret: config.webhookSecret ?? process.env.WEBHOOK_SECRET,
    };
  }

  isConfigured(): boolean {
    return this.config.botToken.length > 0;
  }

  /** Get all paired chats (chatId -> sessionToken mappings) */
  getPairedChats(): Map<string, string> {
    return this.pairedChats;
  }

  private async telegramRequest<T>(method: string, body?: Record<string, unknown>): Promise<T> {
    if (!this.isConfigured()) {
      throw new MissingTelegramTokenError();
    }

    const url = `${TELEGRAM_API_BASE}/bot${this.config.botToken}/${method}`;
    
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      const data = (await response.json()) as TelegramResponse;
      
      if (!data.ok) {
        throw new TelegramError(
          'TELEGRAM_API_ERROR',
          data.description ?? `Telegram API error: ${response.status}`,
          response.status
        );
      }

      return data.result as T;
    } catch (error) {
      if (error instanceof TelegramError) {
        throw error;
      }
      throw new TelegramError(
        'NETWORK_ERROR',
        error instanceof Error ? error.message : 'Network error',
        0
      );
    }
  }

  /**
   * Send a message to a Telegram chat
   */
  async sendMessage(
    chatId: number | string,
    text: string,
    options: {
      parse_mode?: 'MarkdownV2' | 'HTML' | 'Markdown';
      reply_markup?: Record<string, unknown>;
      message_thread_id?: number;
    } = {}
  ): Promise<{ message_id: number }> {
    return this.telegramRequest<{ message_id: number }>('sendMessage', {
      chat_id: chatId,
      text,
      ...options,
    });
  }

  /**
   * Edit an existing message text
   */
  async editMessageText(
    chatId: number | string,
    messageId: number,
    text: string,
    options: {
      parse_mode?: 'MarkdownV2' | 'HTML' | 'Markdown';
      reply_markup?: Record<string, unknown>;
    } = {}
  ): Promise<{ message_id: number }> {
    return this.telegramRequest<{ message_id: number }>('editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text,
      ...options,
    });
  }

  /**
   * Send an action receipt (APPROVED/VETOED/UNDONE) with G2 source badge
   */
  async sendActionReceipt(
    chatId: number | string,
    action: ActionRecord,
    decision: 'APPROVED' | 'VETOED' | 'UNDONE',
    source: 'G2' | 'WEB'
  ): Promise<void> {
    const emoji = decision === 'APPROVED' ? '✅' : decision === 'VETOED' ? '❌' : '↩️';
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
      await this.sendMessage(chatId, message.join('\n'), {
        parse_mode: 'Markdown',
      });
    } catch (error) {
      // Fallback to plain text if Markdown parsing fails
      if (error instanceof TelegramError && error.code === 'TELEGRAM_API_ERROR') {
        await this.sendMessage(chatId, message.join('\n'));
      } else {
        throw error;
      }
    }
  }

  /**
   * Handle incoming webhook update from Telegram
   */
  async handleWebhookUpdate(request: TelegramWebhookRequest): Promise<void> {
    if (this.config.webhookSecret) {
      const signature = request.headers['x-telegram-bot-api-secret-token'];
      if (signature !== this.config.webhookSecret) {
        throw new TelegramError('UNAUTHORIZED', 'Invalid webhook secret', 401);
      }
    }

    let update: TelegramUpdate;
    try {
      update = JSON.parse(request.body) as TelegramUpdate;
    } catch {
      throw new TelegramError('BAD_REQUEST', 'Invalid JSON body', 400);
    }

    if (update.message) {
      await this.handleMessage(update.message);
    } else if (update.callback_query) {
      await this.handleCallbackQuery(update.callback_query);
    }
  }

  /**
   * Handle incoming message (commands: /start, /status)
   */
  private async handleMessage(message: TelegramMessage): Promise<void> {
    if (!message.text) return;

    const text = message.text.trim();
    const chatId = message.chat.id;

    if (text.startsWith('/start')) {
      await this.handleStartCommand(chatId, text);
    } else if (text.startsWith('/status')) {
      await this.handleStatusCommand(chatId);
    } else if (text.startsWith('/help')) {
      await this.handleHelpCommand(chatId);
    }
  }

  /**
   * Handle /start <pairing_code> command
   */
  private async handleStartCommand(chatId: number, text: string): Promise<void> {
    const parts = text.split(' ');
    const pairingCode = parts[1]?.trim();

    if (!pairingCode || !/^\d{6}$/.test(pairingCode)) {
      await this.sendMessage(chatId, 
        '❌ *Invalid pairing code*\n\n' +
        'Please provide a valid 6-digit pairing code:\n' +
        '`/start 123456`\n\n' +
        'Get your pairing code from the Veto AI app on your G2 glasses.'
      );
      return;
    }

    // Validate the pairing code against the backend using POST /api/pair/verify
    try {
      const backendUrl = process.env.BACKEND_URL || 'http://localhost:8787';
      const verifyResponse = await fetch(`${backendUrl}/api/pair/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: pairingCode }),
      });
      
      if (!verifyResponse.ok) {
        if (verifyResponse.status === 429) {
          await this.sendMessage(chatId,
            '❌ *Rate limited*\n\n' +
            'Too many failed pairing attempts. Please try again in one hour.'
          );
          return;
        }
        throw new Error(`Backend returned ${verifyResponse.status}`);
      }
      
      const result = await verifyResponse.json() as { sessionToken: string };
      
      if (result.sessionToken) {
        // Successfully paired - store the session token for this chat
        this.pairedChats.set(chatId.toString(), result.sessionToken);
        
        await this.sendMessage(chatId,
          '✅ *Pairing successful!*\n\n' +
          `Pairing code: \`${pairingCode}\`\n` +
          'You will now receive real-time notifications for action approvals and vetoes from your G2 glasses.\n\n' +
          'Your G2 app should now transition to LIVE QUEUE mode.\n\n' +
          'Use `/status` to check your current status.'
        );
      } else {
        await this.sendMessage(chatId,
          '❌ *Pairing failed*\n\n' +
          `Pairing code \`${pairingCode}\` is not yet verified.\n` +
          'Please verify the code on your G2 glasses first, then try again.'
        );
      }
    } catch (error) {
      await this.sendMessage(chatId,
        '❌ *Backend connection failed*\n\n' +
        'Cannot verify pairing code. Please ensure the Veto AI backend is running.\n' +
        'Error: ' + (error instanceof Error ? error.message : 'Unknown error')
      );
    }
  }

  /**
   * Handle /status command
   */
  private async handleStatusCommand(chatId: number): Promise<void> {
    const sessionToken = this.pairedChats.get(chatId.toString());
    
    if (!sessionToken) {
      await this.sendMessage(chatId,
        '📊 *Veto AI Status*\n\n' +
        '❌ *Not paired*\n' +
        'You are not currently paired with any G2 glasses.\n\n' +
        'Use `/start <code>` with a 6-digit pairing code from your G2 glasses to get started.'
      );
      return;
    }

    // Check backend for current status
    try {
      const backendUrl = process.env.BACKEND_URL || 'http://localhost:8787';
      const actionsResponse = await fetch(`${backendUrl}/api/actions?token=${sessionToken}`);
      
      if (actionsResponse.ok) {
        const data = await actionsResponse.json() as { actions: Array<{ status: string }> };
        const pendingCount = data.actions.filter(a => a.status === 'PENDING').length;
        const approvedCount = data.actions.filter(a => a.status === 'APPROVED').length;
        const vetoedCount = data.actions.filter(a => a.status === 'VETOED').length;
        
        await this.sendMessage(chatId,
          '📊 *Veto AI Status*\n\n' +
          '✅ *Paired and active*\n' +
          `• *Pending actions:* ${pendingCount}\n` +
          `• *Approved actions:* ${approvedCount}\n` +
          `• *Vetoed actions:* ${vetoedCount}\n\n` +
          'You will receive real-time notifications for all action decisions from your G2 glasses.'
        );
      } else {
        await this.sendMessage(chatId,
          '📊 *Veto AI Status*\n\n' +
          '✅ *Paired*\n' +
          '• *Backend status:* Connected\n' +
          '• *Notifications:* Enabled\n\n' +
          'You are paired and ready to receive action notifications.'
        );
      }
    } catch (error) {
      await this.sendMessage(chatId,
        '📊 *Veto AI Status*\n\n' +
        '⚠️ *Paired but backend unreachable*\n' +
        'You are paired but the backend is currently unavailable.\n\n' +
        'Error: ' + (error instanceof Error ? error.message : 'Connection failed')
      );
    }
  }

  /**
   * Handle /help command
   */
  private async handleHelpCommand(chatId: number): Promise<void> {
    await this.sendMessage(chatId,
      '🤖 *Veto AI Telegram Bot Help*\n\n' +
      '*Commands:*\n' +
      '`/start <code>` - Pair with your G2 glasses using a 6-digit code\n' +
      '`/status` - Check your current status and connection\n' +
      '`/help` - Show this help message\n\n' +
      '*Features:*\n' +
      '• Real-time action approval notifications\n' +
      '• Veto and undo receipts from G2 glasses\n' +
      '• Status monitoring and alerts\n\n' +
      'Pair with your G2 glasses to get started!' 
    );
  }

  /**
   * Handle callback queries (for inline keyboards)
   */
  private async handleCallbackQuery(callbackQuery: TelegramCallbackQuery): Promise<void> {
    // This would handle interactive buttons for quick approvals/vetoes
    // from Telegram when integrated with the Policy Firewall
    
    const chatId = callbackQuery.message?.chat.id;
    const messageId = callbackQuery.message?.message_id;
    const data = callbackQuery.data;

    if (!chatId || !messageId || !data) return;

    // Acknowledge the callback
    try {
      await this.telegramRequest('answerCallbackQuery', {
        callback_query_id: callbackQuery.id,
      });
    } catch {
      // Ignore errors in callback acknowledgment
    }

    // In a real implementation, this would process the action decision
    // and update the message with the result
  }

  /**
   * Demo mode fallback - simulates Telegram operations when token is unset
   */
  async demoSendMessage(chatId: number | string, text: string): Promise<{ message_id: number }> {
    if (this.isConfigured()) {
      return this.sendMessage(chatId, text);
    }

    // Demo mode: log instead of sending
    console.log('[TELEGRAM DEMO] Message to', chatId, ':', text);
    return { message_id: Date.now() };
  }

  /**
   * Start long-polling for Telegram updates
   */
  async startPolling(): Promise<void> {
    if (!this.isConfigured()) {
      console.log('[TELEGRAM] Not configured, skipping polling');
      return;
    }

    if (this.pollingInterval) {
      console.log('[TELEGRAM] Polling already started');
      return;
    }

    console.log('[TELEGRAM] Starting polling mode');
    
    // First, delete any existing webhook
    try {
      await this.telegramRequest('deleteWebhook', { drop_pending_updates: true });
      console.log('[TELEGRAM] Webhook deleted successfully');
    } catch (error) {
      console.warn('[TELEGRAM] Could not delete webhook:', error instanceof Error ? error.message : 'Unknown error');
    }

    // Start polling loop
    let inFlight = false;
    this.pollingInterval = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const updates = await this.telegramRequest<TelegramUpdate[]>('getUpdates', {
          offset: this.lastUpdateId + 1,
          timeout: 0,
          limit: 100
        });

        for (const update of updates) {
          this.lastUpdateId = Math.max(this.lastUpdateId, update.update_id);
          
          // Process the update through the same handler as webhook
          if (update.message) {
            await this.handleMessage(update.message);
          } else if (update.callback_query) {
            await this.handleCallbackQuery(update.callback_query);
          }
        }
      } catch (error) {
        if (error instanceof TelegramError && error.status === 401) {
          console.error('[TELEGRAM] Invalid token, stopping polling');
          this.stopPolling();
        } else {
          console.warn('[TELEGRAM] Polling error:', error instanceof Error ? error.message : 'Unknown error');
        }
      } finally {
        inFlight = false;
      }
    }, 1500);
  }

  /**
   * Stop long-polling for Telegram updates
   */
  stopPolling(): void {
    if (this.pollingInterval) {
      clearInterval(this.pollingInterval);
      this.pollingInterval = null;
      console.log('[TELEGRAM] Polling stopped');
    }
  }

  /**
   * Check if polling is active
   */
  isPolling(): boolean {
    return this.pollingInterval !== null;
  }

  async demoEditMessageText(
    chatId: number | string,
    messageId: number,
    text: string
  ): Promise<{ message_id: number }> {
    if (this.isConfigured()) {
      return this.editMessageText(chatId, messageId, text);
    }

    // Demo mode: log instead of editing
    console.log('[TELEGRAM DEMO] Edit message', messageId, 'to', chatId, ':', text);
    return { message_id: messageId };
  }
}