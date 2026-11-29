/**
 * Veto AI — Telegram adapter unit tests
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TelegramAdapter, MissingTelegramTokenError, TelegramError } from './telegram';
import type { ActionRecord } from '../types';

// Mock global fetch
const mockFetch = vi.fn();
global.fetch = mockFetch;

const mockAction: ActionRecord = {
  id: 'test-action-123',
  title: 'Test Document Share',
  agentName: 'Test Agent',
  kind: 'doc-share',
  permission: 'writer',
  recipientEmail: 'test@example.com',
  risk: 'HIGH',
  externalWrite: true,
  tags: ['EXT!', 'PII!'],
  piiTypes: ['email'],
  hasDiff: false,
  reasons: ['External recipient with write access'],
  status: 'PENDING',
  createdAt: Date.now(),
  applied: false,
};

describe('TelegramAdapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockReset();
    process.env.TELEGRAM_BOT_TOKEN = 'test-bot-token';
  });

  describe('constructor', () => {
    it('should initialize with environment token', () => {
      const adapter = new TelegramAdapter();
      expect(adapter.isConfigured()).toBe(true);
    });

    it('should initialize with provided token', () => {
      const adapter = new TelegramAdapter({ botToken: 'custom-token' });
      expect(adapter.isConfigured()).toBe(true);
    });

    it('should not be configured without token', () => {
      delete process.env.TELEGRAM_BOT_TOKEN;
      const adapter = new TelegramAdapter();
      expect(adapter.isConfigured()).toBe(false);
    });
  });

  describe('sendMessage', () => {
    it('should send message successfully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, result: { message_id: 123 } }),
      });

      const adapter = new TelegramAdapter();
      const result = await adapter.sendMessage(456, 'Test message');

      expect(result.message_id).toBe(123);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.telegram.org/bottest-bot-token/sendMessage',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: 456, text: 'Test message', parse_mode: 'Markdown' }),
        })
      );
    });

    it('should throw MissingTelegramTokenError when not configured', async () => {
      delete process.env.TELEGRAM_BOT_TOKEN;
      const adapter = new TelegramAdapter();

      await expect(adapter.sendMessage(456, 'Test')).rejects.toThrow(MissingTelegramTokenError);
    });

    it('should throw TelegramError on API failure', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ ok: false, description: 'Bad Request' }),
      });

      const adapter = new TelegramAdapter();
      await expect(adapter.sendMessage(456, 'Test')).rejects.toThrow(TelegramError);
    });
  });

  describe('editMessageText', () => {
    it('should edit message successfully', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, result: { message_id: 123 } }),
      });

      const adapter = new TelegramAdapter();
      const result = await adapter.editMessageText(456, 123, 'Updated message');

      expect(result.message_id).toBe(123);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.telegram.org/bottest-bot-token/editMessageText',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: 456, message_id: 123, text: 'Updated message', parse_mode: 'Markdown' }),
        })
      );
    });
  });

  describe('sendActionReceipt', () => {
    it('should send approval receipt with Markdown', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, result: { message_id: 123 } }),
      });

      const adapter = new TelegramAdapter();
      await adapter.sendActionReceipt(456, mockAction, 'APPROVED', 'G2');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.telegram.org/bottest-bot-token/sendMessage',
        expect.objectContaining({
          body: expect.stringContaining('✅ *APPROVED* [G2]'),
        })
      );
    });

    it('should fallback to plain text on Markdown error', async () => {
      // First call fails with Markdown
      mockFetch.mockRejectedValueOnce(
        new TelegramError('TELEGRAM_API_ERROR', 'Markdown parse error', 400)
      );
      // Second call succeeds with plain text
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, result: { message_id: 123 } }),
      });

    });

  describe('handleWebhookUpdate', () => {
    it('should handle valid webhook with secret', async () => {
      const adapter = new TelegramAdapter({ webhookSecret: 'test-secret' });
      
      // Mock the handleMessage method
      vi.spyOn(adapter as any, 'handleMessage').mockResolvedValue(undefined);

      await adapter.handleWebhookUpdate({
        body: JSON.stringify({
          update_id: 1,
          message: {
            message_id: 123,
            from: { id: 456, is_bot: false, first_name: 'Test' },
            chat: { id: 789, type: 'private' },
            text: '/start 123456',
            date: Date.now(),
          },
        }),
        headers: { 'x-telegram-bot-api-secret-token': 'test-secret' },
      });

      expect(adapter['handleMessage']).toHaveBeenCalled();
    });

    it('should reject webhook with invalid secret', async () => {
      const adapter = new TelegramAdapter({ webhookSecret: 'test-secret' });

      await expect(
        adapter.handleWebhookUpdate({
          body: JSON.stringify({ update_id: 1 }),
          headers: { 'x-telegram-bot-api-secret-token': 'wrong-secret' },
        })
      ).rejects.toThrow(TelegramError);
    });

    it('should reject invalid JSON body', async () => {
      const adapter = new TelegramAdapter();

      await expect(
        adapter.handleWebhookUpdate({
          body: 'invalid-json',
          headers: {},
        })
      ).rejects.toThrow(TelegramError);
    });
  });

  describe('demo mode', () => {
    it('should use demo mode when not configured', async () => {
      delete process.env.TELEGRAM_BOT_TOKEN;
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const adapter = new TelegramAdapter();
      const result = await adapter.demoSendMessage(456, 'Test demo message');

      expect(consoleSpy).toHaveBeenCalledWith(
        '[TELEGRAM DEMO] Message to',
        456,
        ':',
        'Test demo message'
      );
      expect(result.message_id).toBeGreaterThan(0);

      consoleSpy.mockRestore();
    });

    it('should use real API when configured in demo mode', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, result: { message_id: 123 } }),
      });

      const adapter = new TelegramAdapter();
      const result = await adapter.demoSendMessage(456, 'Test message');

      expect(result.message_id).toBe(123);
    });
  });

  describe('command handlers', () => {
    it('should handle /start command with valid code', async () => {
      const adapter = new TelegramAdapter();
      const sendSpy = vi.spyOn(adapter, 'sendMessage').mockResolvedValue({ message_id: 123 });
      
      // Mock the fetch call to POST /api/pair/verify
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ sessionToken: 'test-session-token' }),
      });

      await (adapter as any).handleStartCommand(456, '/start 123456');

      expect(sendSpy).toHaveBeenCalledWith(
        456,
        expect.stringContaining('✅ *Pairing successful!*'),
        expect.objectContaining({ reply_markup: expect.any(Object) })
      );
      
      // Verify the POST request was made
      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/pair/verify',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: '123456' }),
        })
      );
    });

    it('should handle /start command with invalid code', async () => {
      const adapter = new TelegramAdapter();
      const sendSpy = vi.spyOn(adapter, 'sendMessage').mockResolvedValue({ message_id: 123 });

      await (adapter as any).handleStartCommand(456, '/start invalid');

      expect(sendSpy).toHaveBeenCalledWith(
        456,
        expect.stringContaining('❌ *Invalid pairing code*')
      );
    });

    it('should handle /status command', async () => {
      const adapter = new TelegramAdapter();
      const sendSpy = vi.spyOn(adapter, 'sendMessage').mockResolvedValue({ message_id: 123 });

      await (adapter as any).handleStatusCommand(456);

      expect(sendSpy).toHaveBeenCalledWith(
        456,
        expect.stringContaining('📊 *Veto AI Status*')
      );
    });

    it('should handle /help command', async () => {
      const adapter = new TelegramAdapter();
      const sendSpy = vi.spyOn(adapter, 'sendMessage').mockResolvedValue({ message_id: 123 });

      await (adapter as any).handleHelpCommand(456);

      expect(sendSpy).toHaveBeenCalledWith(
        456,
        expect.stringContaining('🤖 *Veto AI Telegram Bot Help*')
      );
    });
  });
});});
