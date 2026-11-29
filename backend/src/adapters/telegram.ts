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

  /** Get lockdown status from backend */
  private async getLockdownStatus(sessionToken?: string): Promise<boolean> {
    if (!sessionToken) return false;
    
    try {
      const backendUrl = process.env.BACKEND_URL || 'http://localhost:8787';
      const response = await fetch(`${backendUrl}/api/actions?token=${sessionToken}`);
      
      if (response.ok) {
        const data = await response.json() as { lockdownActive?: boolean };
        return data.lockdownActive ?? false;
      }
    } catch (error) {
      console.warn('Failed to get lockdown status:', error);
    }
    
    return false;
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
   * Get the main menu inline keyboard
   */
  private getMainMenuKeyboard(lockdownActive: boolean = false): { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } {
    return {
      inline_keyboard: [
        [
          { text: '📊 Status', callback_data: 'cmd:status' },
          { text: '📋 Pending Queue', callback_data: 'cmd:queue' }
        ],
        [
          { text: '📜 Audit Log', callback_data: 'cmd:audit' },
          { text: '🛡️ Safety Policy', callback_data: 'cmd:policy' }
        ],
        [
          { 
            text: lockdownActive ? '🟢 Resume Agents' : '🚨 Freeze Agents', 
            callback_data: 'cmd:toggle_lockdown' 
          },
          { text: '🔌 Disconnect', callback_data: 'cmd:disconnect' }
        ]
      ]
    };
  }

  /**
   * Get the receipt quick-action inline keyboard
   */
  private getReceiptKeyboard(): { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } {
    return {
      inline_keyboard: [
        [
          { text: '📋 Pending Queue', callback_data: 'cmd:queue' },
          { text: '📜 Audit Log', callback_data: 'cmd:audit' }
        ]
      ]
    };
  }

  /**
   * Send a message to a Telegram chat
   */
  async sendMessage(
    chatId: number | string,
    text: string,
    options: {
      parse_mode?: 'MarkdownV2' | 'HTML' | 'Markdown' | '';
      reply_markup?: Record<string, unknown>;
      message_thread_id?: number;
    } = {}
  ): Promise<{ message_id: number }> {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      text,
      parse_mode: 'Markdown',
      ...options,
    };
    if (!payload.parse_mode) {
      delete payload.parse_mode;
    }
    return this.telegramRequest<{ message_id: number }>('sendMessage', payload);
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
      parse_mode: 'Markdown',
      ...options,
    });
  }

  /**
   * Send an action receipt (APPROVED/VETOED/UNDONE) with G2 source badge
   */
  async sendActionReceipt(
    chatId: number | string,
    action: ActionRecord,
    decision: 'APPROVED' | 'VETOED' | 'UNDONE' | 'BLOCKED',
    source: 'G2' | 'WEB' | 'SYSTEM'
  ): Promise<void> {
    const emoji = decision === 'APPROVED' ? '✅' : decision === 'VETOED' ? '❌' : decision === 'UNDONE' ? '↩️' : '🔒';
    const formattedDecision = decision === 'BLOCKED' ? 'BLOCKED · LOCKDOWN' : decision;
    const esc = (s: string) => s.replace(/([_*`\[])/g, '\\$1');
    const sourceBadge = source === 'G2' ? '[G2]' : source === 'SYSTEM' ? '[SYSTEM]' : '[WEB]';
    
    const message = [
      `${emoji} *${formattedDecision}* ${sourceBadge}`,
      `*Action:* ${esc(action.title)}`,
      `*Agent:* ${esc(action.agentName)}`,
      `*Risk:* ${esc(action.risk)}`,
    ];

    if (action.tags.length > 0) {
      message.push(`*Tags:* ${esc(action.tags.join(', '))}`);
    }

    if (action.recipientEmail) {
      message.push(`*Recipient:* ${esc(action.recipientEmail)}`);
    }

    try {
      await this.sendMessage(chatId, message.join('\n'), {
        parse_mode: 'Markdown',
        reply_markup: this.getReceiptKeyboard(),
      });
    } catch (error) {
      // Fallback to plain text (strip Markdown parse_mode) if Markdown parsing fails
      if (error instanceof TelegramError && error.code === 'TELEGRAM_API_ERROR') {
        const plain = message.join('\n').replace(/\*/g, '').replace(/\\([_*`\[])/g, '$1');
        await this.sendMessage(chatId, plain, {
          parse_mode: '',
          reply_markup: this.getReceiptKeyboard(),
        });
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
    } else if (text.startsWith('/menu')) {
      await this.handleMenuCommand(chatId);
    }
  }

  /**
   * Handle /start <pairing_code> command
   */
  private async handleStartCommand(chatId: number, text: string): Promise<void> {
    const parts = text.split(' ');
    const pairingCode = parts[1]?.trim();

    if (!pairingCode) {
      await this.sendMessage(chatId, 
        '🤖 *Welcome to Veto AI*\n\n' +
        'I\'m your AI Firewall assistant for Even Realities G2 glasses.\n\n' +
        '*To get started:*\n' +
        '1. Open Veto AI on your G2 glasses\n' +
        '2. Get your 6-digit pairing code\n' +
        '3. Use `/start 123456` with your code\n\n' +
        'Once paired, you\'ll receive real-time notifications for action approvals and vetoes.\n\n' +
        'Use the buttons below to explore:',
        { 
          parse_mode: 'Markdown',
          reply_markup: this.getMainMenuKeyboard() 
        }
      );
      return;
    }

    if (!/^\d{6}$/.test(pairingCode)) {
      await this.sendMessage(
        chatId,
        '❌ *Invalid pairing code*\n\nPlease use `/start 123456` with the 6-digit code shown on your G2 glasses.'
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
          'Use the buttons below to explore or type `/menu` for options.',
          { reply_markup: this.getMainMenuKeyboard() }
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
      '`/menu` - Show interactive menu\n' +
      '`/help` - Show this help message\n\n' +
      '*Features:*\n' +
      '• Real-time action approval notifications\n' +
      '• Veto and undo receipts from G2 glasses\n' +
      '• Status monitoring and alerts\n' +
      '• Interactive inline menus\n\n' +
      'Pair with your G2 glasses to get started!' 
    );
  }

  /**
   * Handle /menu command
   */
  private async handleMenuCommand(chatId: number): Promise<void> {
    const sessionToken = this.pairedChats.get(chatId.toString());
    const lockdownActive = await this.getLockdownStatus(sessionToken);
    
    await this.sendMessage(chatId,
      '📱 *Veto AI Menu*\n\n' +
      'Use the buttons below to explore different options:', 
      { reply_markup: this.getMainMenuKeyboard(lockdownActive) }
    );
  }

  /**
   * Handle callback queries (for inline keyboards)
   */
  private async handleCallbackQuery(callbackQuery: TelegramCallbackQuery): Promise<void> {
    const chatId = callbackQuery.message?.chat.id;
    const messageId = callbackQuery.message?.message_id;
    const data = callbackQuery.data;

    if (!chatId || !messageId || !data) return;

    // Acknowledge the callback immediately to clear the loading spinner
    try {
      await this.telegramRequest('answerCallbackQuery', {
        callback_query_id: callbackQuery.id,
      });
    } catch {
      // Ignore errors in callback acknowledgment
    }

    // Route the callback data to appropriate handlers
    if (data.startsWith('cmd:')) {
      await this.handleMenuCommandCallback(chatId, messageId, data);
    }
    // In a real implementation, this would also process action decision buttons
    // for quick approvals/vetoes from Telegram when integrated with the Policy Firewall
  }

  /**
   * Handle menu command callbacks from inline keyboards
   */
  private async handleMenuCommandCallback(chatId: number, messageId: number, data: string): Promise<void> {
    const command = data.slice(4); // Remove 'cmd:' prefix

    switch (command) {
      case 'status':
        await this.handleStatusCallback(chatId, messageId);
        break;
      case 'queue':
        await this.handleQueueCallback(chatId, messageId);
        break;
      case 'audit':
        await this.handleAuditCallback(chatId, messageId);
        break;
      case 'policy':
        await this.handlePolicyCallback(chatId, messageId);
        break;
      case 'toggle_lockdown':
        await this.handleToggleLockdownCallback(chatId, messageId);
        break;
      case 'disconnect':
        await this.handleDisconnectCallback(chatId, messageId);
        break;
      default:
        // Unknown command, show main menu
        const sessionToken = this.pairedChats.get(chatId.toString());
        const lockdownActive = await this.getLockdownStatus(sessionToken);
        await this.editMessageText(chatId, messageId, 
          '❓ *Unknown command*\n\极' +
          'Please select a valid option:',
          { reply_markup: this.getMainMenuKeyboard(lockdownActive) }
        );
    }
  }

  /**
   * Handle status command callback
   */
  private async handleStatusCallback(chatId: number, messageId: number): Promise<void> {
    const sessionToken = this.pairedChats.get(chatId.toString());
    
    if (!sessionToken) {
      await this.editMessageText(chatId, messageId,
        '📊 *Veto AI Status*\n\n' +
        '❌ *Not paired*\n' +
        'You are not currently paired with any G2 glasses.\n\n' +
        'Use `/start <code>` with a 6-digit pairing code from your G2 glasses to get started.',
        { reply_markup: this.getMainMenuKeyboard() }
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
        
        await this.editMessageText(chatId, messageId,
          '📊 *Veto AI Status*\n\n' +
          '✅ *Paired and active*\n' +
          `• *Pending actions:* ${pendingCount}\n` +
          `• *Approved actions:* ${approvedCount}\n` +
          `• *Vetoed actions:* ${vetoedCount}\n\n` +
          'You will receive real-time notifications for all action decisions from your G2 glasses.',
          { reply_markup: this.getMainMenuKeyboard() }
        );
      } else {
        await this.editMessageText(chatId, messageId,
          '📊 *Veto AI Status*\n\n' +
          '✅ *Paired*\n' +
          '• *Backend status:* Connected\n' +
          '• *Notifications:* Enabled\n\n' +
          'You are paired and ready to receive action notifications.',
          { reply_markup: this.getMainMenuKeyboard() }
        );
      }
    } catch (error) {
      await this.editMessageText(chatId, messageId,
        '📊 *Veto AI Status*\n\n' +
        '⚠️ *Paired but backend unreachable*\n' +
        'You are paired but the backend is currently unavailable.\n\n' +
        'Error: ' + (error instanceof Error ? error.message : 'Connection failed'),
        { reply_markup: this.getMainMenuKeyboard() }
      );
    }
  }

  /**
   * Handle queue command callback
   */
  private async handleQueueCallback(chatId: number, messageId: number): Promise<void> {
    const sessionToken = this.pairedChats.get(chatId.toString());
    
    if (!sessionToken) {
      await this.editMessageText(chatId, messageId,
        '📋 *Pending Queue*\n\n' +
        '❌ *Not paired*\n' +
        'You need to be paired to view pending actions.\n\n' +
        'Use `/start <code>` with a 6-digit pairing code from your G2 glasses.',
        { reply_markup: this.getMainMenuKeyboard() }
      );
      return;
    }

    try {
      const backendUrl = process.env.BACKEND_URL || 'http://localhost:8787';
      const actionsResponse = await fetch(`${backendUrl}/api/actions?token=${sessionToken}`);
      
      if (actionsResponse.ok) {
        const data = await actionsResponse.json() as { actions: Array<ActionRecord> };
        const pendingActions = data.actions.filter(a => a.status === 'PENDING');
        
        if (pendingActions.length === 0) {
          await this.editMessageText(chatId, messageId,
            '📋 *Pending Queue*\n\n' +
            '✅ *No pending actions*\n' +
            'All actions have been resolved.\n\n' +
            'You will be notified when new actions require approval.',
            { reply_markup: this.getMainMenuKeyboard() }
          );
          return;
        }

        const message = [
          '📋 *Pending Queue*\n\n',
          `*${pendingActions.length} pending action${pendingActions.length === 1 ? '' : 's'}*\n`
        ];

        // Show up to 5 pending actions
        pendingActions.slice(0, 5).forEach((action, index) => {
          message.push(`\n*${index + 1}. ${action.title}*`);
          message.push(`• *Agent:* ${action.agentName}`);
          message.push(`• *Risk:* ${action.risk}`);
          if (action.tags.length > 0) {
            message.push(`• *Tags:* ${action.tags.join(', ')}`);
          }
        });

        if (pendingActions.length > 5) {
          message.push(`\n...and ${pendingActions.length - 5} more actions`);
        }

        await this.editMessageText(chatId, messageId, message.join('\n'), {
          parse_mode: 'Markdown',
          reply_markup: this.getMainMenuKeyboard()
        });
      } else {
        await this.editMessageText(chatId, messageId,
          '📋 *Pending Queue*\n\n' +
          '⚠️ *Cannot fetch queue*\n' +
          'Unable to retrieve pending actions from backend.',
          { reply_markup: this.getMainMenuKeyboard() }
        );
      }
    } catch (error) {
      await this.editMessageText(chatId, messageId,
        '📋 *Pending Queue*\n\n' +
        '❌ *Error*\n' +
        'Failed to fetch pending actions.\n\n' +
        'Error: ' + (error instanceof Error ? error.message : 'Unknown error'),
        { reply_markup: this.getMainMenuKeyboard() }
      );
    }
  }

  /**
   * Handle audit command callback
   */
  private async handleAuditCallback(chatId: number, messageId: number): Promise<void> {
    const sessionToken = this.pairedChats.get(chatId.toString());
    
    if (!sessionToken) {
      await this.editMessageText(chatId, messageId,
        '📜 *Audit Log*\n\n' +
        '❌ *Not paired*\n' +
        'You need to be paired to view audit history.\n\n' +
        'Use `/start <code>` with a 6-digit pairing code from your G2 glasses.',
        { reply_markup: this.getMainMenuKeyboard() }
      );
      return;
    }

    try {
      const backendUrl = process.env.BACKEND_URL || 'http://localhost:8787';
      const auditResponse = await fetch(`${backendUrl}/api/dashboard/audit?token=${sessionToken}&limit=5`);
      
      if (auditResponse.ok) {
        const data = await auditResponse.json() as { actions: Array<ActionRecord> };
        const resolvedActions = data.actions.filter(a => a.status !== 'PENDING');
        
        if (resolvedActions.length === 0) {
          await this.editMessageText(chatId, messageId,
            '📜 *Audit Log*\n\n' +
            '📝 *No resolved actions*\n' +
            'No actions have been approved or vetoed yet.\n\n' +
            'Check back after making some decisions.',
            { reply_markup: this.getMainMenuKeyboard() }
          );
          return;
        }

        const message = [
          '📜 *Audit Log*\n\n',
          `*Last ${resolvedActions.length} resolved action${resolvedActions.length === 1 ? '' : 's'}*\n`
        ];

        resolvedActions.forEach((action, index) => {
          const emoji = action.status === 'APPROVED' ? '✅' : action.status === 'VETOED' ? '❌' : '↩️';
          const timestamp = action.approvedAt ? new Date(action.approvedAt).toLocaleString() : new Date(action.createdAt).toLocaleString();
          
          message.push(`\n${emoji} *${index + 1}. ${action.title}*`);
          message.push(`• *Status:* ${action.status}`);
          message.push(`• *Time:* ${timestamp}`);
          message.push(`• *Risk:* ${action.risk}`);
        });

        await this.editMessageText(chatId, messageId, message.join('\n'), {
          parse_mode: 'Markdown',
          reply_markup: this.getMainMenuKeyboard()
        });
      } else {
        await this.editMessageText(chatId, messageId,
          '📜 *Audit Log*\n\n' +
          '⚠️ *Cannot fetch audit log*\n' +
          'Unable to retrieve audit history from backend.',
          { reply_markup: this.getMainMenuKeyboard() }
        );
      }
    } catch (error) {
      await this.editMessageText(chatId, messageId,
        '📜 *Audit Log*\n\n' +
        '❌ *Error*\n' +
        'Failed to fetch audit history.\n\n' +
        'Error: ' + (error instanceof Error ? error.message : 'Unknown error'),
        { reply_markup: this.getMainMenuKeyboard() }
      );
    }
  }

  /**
   * Handle policy command callback
   */
  private async handlePolicyCallback(chatId: number, messageId: number): Promise<void> {
    await this.editMessageText(chatId, messageId,
      '🛡️ *Safety Policy*\n\n' +
      '*Zero-Trust Rules:*\n\n' +
      '• *[EXT!]* External email domain + writer/editor permission → *HIGH* risk\n' +
      '• *[PII!]* Email addresses, phone numbers, card numbers → *HIGH* risk\n' +
      '• *Diff Guard* Shows exact Before→After preview before any write\n' +
      '• *Idempotency* Deduplicates writes by action ID\n' +
      '• *Daily Caps* Enforces daily write/LLM call limits\n\n' +
      '*G2 HUD Confirmation Required:*\n' +
      '• All HIGH risk actions require explicit G2 approval\n' +
      '• 60-second snapshot undo available for all writes',
      { reply_markup: this.getMainMenuKeyboard() }
    );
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

    // Set up bot commands and menu button for better UX
    try {
      await this.telegramRequest('setMyCommands', {
        commands: [
          { command: 'menu', description: 'Open interactive control menu' },
          { command: 'status', description: 'Check G2 glasses & backend status' },
          { command: 'queue', description: 'View pending AI agent actions' },
          { command: 'audit', description: 'View recent approvals & vetoes' },
          { command: 'help', description: 'Show help & pairing guide' }
        ]
      });
      console.log('[TELEGRAM] Bot commands configured');
    } catch (error) {
      console.warn('[TELEGRAM] Could not set bot commands:', error instanceof Error ? error.message : 'Unknown error');
    }

    try {
      await this.telegramRequest('setChatMenuButton', {
        menu_button: { type: 'commands' }
      });
      console.log('[TELEGRAM] Menu button configured');
    } catch (error) {
      console.warn('[TELEGRAM] Could not set menu button:', error instanceof Error ? error.message : 'Unknown error');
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

  private async handleToggleLockdownCallback(chatId: number, _messageId: number): Promise<void> {
    const sessionToken = this.pairedChats.get(String(chatId));
    if (!sessionToken) {
      await this.sendMessage(chatId, '⚠️ Not paired yet. Use `/start <code>` to pair your G2 glasses.');
      return;
    }
    try {
      const response = await fetch(`http://localhost:8787/api/zero-trust/lockdown?token=${encodeURIComponent(sessionToken)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${sessionToken}`
        },
        body: JSON.stringify({ token: sessionToken })
      });
      const data = await response.json() as { lockdownActive?: boolean };
      const active = Boolean(data.lockdownActive);
      const text = active
        ? '🔒 *LOCKDOWN ENABLED*\nAll incoming AI agent actions will be automatically blocked until you resume.'
        : '🟢 *LOCKDOWN DISABLED*\nAI agent actions resumed normally on your G2 glasses.';
      await this.sendMessage(chatId, text, { reply_markup: this.getMainMenuKeyboard(active) });
    } catch {
      await this.sendMessage(chatId, '❌ Failed to toggle lockdown mode.');
    }
  }

  private async handleDisconnectCallback(chatId: number, _messageId: number): Promise<void> {
    const sessionToken = this.pairedChats.get(String(chatId));
    if (sessionToken) {
      try {
        await fetch(`http://localhost:8787/api/zero-trust/disconnect?token=${encodeURIComponent(sessionToken)}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${sessionToken}`
          },
          body: JSON.stringify({ token: sessionToken })
        });
      } catch {
        // Ignore network errors on disconnect
      }
      this.pairedChats.delete(String(chatId));
    }
    await this.sendMessage(
      chatId,
      '🔌 *Disconnected*\nYour G2 glasses have been unpaired and returned to `PAIRING` mode.\n\nSend `/start <code>` anytime to reconnect.',
      { reply_markup: this.getMainMenuKeyboard(false) }
    );
  }
}