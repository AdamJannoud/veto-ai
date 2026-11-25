import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SlackAdapter, MissingSlackTokenError, SlackError } from './slack';

describe('SlackAdapter', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    delete process.env.SLACK_BOT_TOKEN;
  });

  describe('constructor and configuration', () => {
    it('should be unconfigured when no token provided', () => {
      const adapter = new SlackAdapter();
      expect(adapter.isConfigured()).toBe(false);
    });

    it('should be configured when token provided via constructor', () => {
      const adapter = new SlackAdapter({ botToken: 'test-token' });
      expect(adapter.isConfigured()).toBe(true);
    });

    it('should be configured when token provided via env', () => {
      process.env.SLACK_BOT_TOKEN = 'env-token';
      const adapter = new SlackAdapter();
      expect(adapter.isConfigured()).toBe(true);
    });
  });

  describe('fetchMentions', () => {
    it('should return demo data when unconfigured', async () => {
      const adapter = new SlackAdapter();
      const mentions = await adapter.fetchMentions('C123456');
      
      expect(mentions).toHaveLength(1);
      expect(mentions[0].channel).toBe('C123456');
      expect(mentions[0].text).toContain('Demo mention');
    });

    it('should make API call when configured', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          ok: true,
          messages: [
            { ts: '123.456', text: 'Hello <!here> everyone!', user: 'U123' },
            { ts: '124.457', text: 'Regular message', user: 'U124' }
          ]
        })
      });
      global.fetch = mockFetch;

      const adapter = new SlackAdapter({ botToken: 'test-token' });
      const mentions = await adapter.fetchMentions('C123456');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://slack.com/api/conversations.history',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Authorization': 'Bearer test-token'
          })
        })
      );
      expect(mentions).toHaveLength(1);
      expect(mentions[0].text).toBe('Hello <!here> everyone!');
    });

    it('should handle API errors gracefully', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        json: () => Promise.resolve({
          ok: false,
          error: 'rate_limited'
        })
      });
      global.fetch = mockFetch;

      const adapter = new SlackAdapter({ botToken: 'test-token' });
      
      await expect(adapter.fetchMentions('C123456')).rejects.toThrow(SlackError);
    });
  });

  describe('postThreadReply', () => {
    it('should return demo data when unconfigured', async () => {
      const adapter = new SlackAdapter();
      const result = await adapter.postThreadReply('C123456', '123.456', 'Test message');
      
      expect(result.ts).toMatch(/^\d+\.\d+$/);
    });

    it('should make API call when configured', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          ok: true,
          ts: '123.456789'
        })
      });
      global.fetch = mockFetch;

      const adapter = new SlackAdapter({ botToken: 'test-token' });
      const result = await adapter.postThreadReply('C123456', '123.456', 'Test message');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://slack.com/api/chat.postMessage',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            channel: 'C123456',
            thread_ts: '123.456',
            text: 'Test message'
          })
        })
      );
      expect(result.ts).toBe('123.456789');
    });
  });

  describe('deleteMessage', () => {
    it('should return demo data when unconfigured', async () => {
      const adapter = new SlackAdapter();
      const result = await adapter.deleteMessage('C123456', '123.456');
      
      expect(result.ok).toBe(true);
    });

    it('should make API call when configured', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          ok: true
        })
      });
      global.fetch = mockFetch;

      const adapter = new SlackAdapter({ botToken: 'test-token' });
      const result = await adapter.deleteMessage('C123456', '123.456');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://slack.com/api/chat.delete',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            channel: 'C123456',
            ts: '123.456'
          })
        })
      );
      expect(result.ok).toBe(true);
    });
  });

  describe('sendActionReceipt', () => {
    it('should send receipt without throwing errors', async () => {
      const mockPostThreadReply = vi.fn().mockResolvedValue({ ts: '123.456' });
      const adapter = new SlackAdapter({ botToken: 'test-token' });
      adapter.postThreadReply = mockPostThreadReply;

      const action = {
        title: 'Test Action',
        agentName: 'Test Agent',
        risk: 'HIGH',
        tags: ['EXT!'],
        recipientEmail: 'test@example.com',
        createdAt: 1234567890
      } as any;

      await expect(adapter.sendActionReceipt('C123456', action, 'APPROVED', 'G2')).resolves.not.toThrow();
      expect(mockPostThreadReply).toHaveBeenCalled();
    });

    it('should handle errors gracefully', async () => {
      const mockPostThreadReply = vi.fn().mockRejectedValue(new Error('API error'));
      const adapter = new SlackAdapter({ botToken: 'test-token' });
      adapter.postThreadReply = mockPostThreadReply;

      const action = {
        title: 'Test Action',
        agentName: 'Test Agent',
        risk: 'HIGH',
        tags: [],
        createdAt: 1234567890
      } as any;

      await expect(adapter.sendActionReceipt('C123456', action, 'APPROVED', 'G2')).resolves.not.toThrow();
    });
  });

  describe('error handling', () => {
    it('should throw MissingSlackTokenError for unconfigured requests', async () => {
      const adapter = new SlackAdapter();
      
      // Use the private method directly for testing
      await expect(adapter['slackRequest']('test.endpoint')).rejects.toThrow(MissingSlackTokenError);
    });

    it('should throw SlackError for network errors', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'));
      global.fetch = mockFetch;

      const adapter = new SlackAdapter({ botToken: 'test-token' });
      
      await expect(adapter['slackRequest']('test.endpoint')).rejects.toThrow(SlackError);
    });
  });
});