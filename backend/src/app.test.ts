import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Backend, defaultConfig } from './app';


// Mock the planner and audio modules
vi.mock('./planner', () => ({
  planActions: vi.fn(),
  DailyLlmLimiter: vi.fn().mockImplementation(() => ({
    tryConsume: vi.fn().mockReturnValue({ allowed: true, used: 1, limit: 200 }),
  })),
}));

vi.mock('./audio', () => ({
  transcribePcm: vi.fn(),
  MissingGroqApiKeyError: class MissingGroqApiKeyError extends Error {},
}));

describe('Backend Integration', () => {
  let backend: Backend;
  let mockRes: any;
  let mockReq: any;

  beforeEach(() => {
    backend = new Backend(defaultConfig());
    
    mockRes = {
      writeHead: vi.fn(),
      end: vi.fn(),
      setHeader: vi.fn(),
      headersSent: false,
    };

    mockReq = {
      method: 'POST',
      url: '/api/audio/transcribe',
      headers: {
        authorization: 'Bearer test-token',
      },
      on: vi.fn((event, callback) => {
        if (event === 'data') {
          callback(Buffer.from(JSON.stringify({ pcm: 'test-base64-data' })));
        } else if (event === 'end') {
          callback();
        }
      }),
    };

    // Mock pairing session
    backend.pairing.registerSession('test-token', 'demo');
    vi.clearAllMocks();
  });

  describe('Audio Transcription Route', () => {
    it('returns 401 for unauthorized requests', async () => {
      mockReq.headers.authorization = '';
      
      await backend.handle(mockReq as any, mockRes as any);
      
      expect(mockRes.writeHead).toHaveBeenCalledWith(401, expect.objectContaining({ 'Content-Type': expect.stringContaining('application/json') }));
      expect(mockRes.end).toHaveBeenCalledWith(expect.stringContaining('UNAUTHORIZED'));
    });

    it('returns 501 when GROQ_API_KEY is missing', async () => {
      const { transcribePcm, MissingGroqApiKeyError } = await import('./audio');
      (transcribePcm as any).mockRejectedValue(new MissingGroqApiKeyError());
      
      await backend.handle(mockReq as any, mockRes as any);
      
      expect(mockRes.writeHead).toHaveBeenCalledWith(501, expect.objectContaining({ 'Content-Type': expect.stringContaining('application/json') }));
      expect(mockRes.end).toHaveBeenCalledWith(expect.stringContaining('NOT_IMPLEMENTED'));
    });

    it('returns 200 for successful transcription', async () => {
      const { transcribePcm } = await import('./audio');
      (transcribePcm as any).mockResolvedValue({ text: 'test transcription', model: 'whisper-large' });
      
      await backend.handle(mockReq as any, mockRes as any);
      
      expect(mockRes.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'Content-Type': expect.stringContaining('application/json') }));
      expect(mockRes.end).toHaveBeenCalledWith(expect.stringContaining('test transcription'));
    });
  });

  describe('Planner Route', () => {
    beforeEach(() => {
      mockReq.url = '/api/planner/plan';
      mockReq.on = vi.fn((event, callback) => {
        if (event === 'data') {
          callback(Buffer.from(JSON.stringify({ transcript: 'test input' })));
        } else if (event === 'end') {
          callback();
        }
      });
    });

    it('returns 401 for unauthorized requests', async () => {
      mockReq.headers.authorization = '';
      
      await backend.handle(mockReq as any, mockRes as any);
      
      expect(mockRes.writeHead).toHaveBeenCalledWith(401, expect.objectContaining({ 'Content-Type': expect.stringContaining('application/json') }));
      expect(mockRes.end).toHaveBeenCalledWith(expect.stringContaining('UNAUTHORIZED'));
    });

    it('returns 200 for successful planning', async () => {
      const { planActions } = await import('./planner');
      (planActions as any).mockResolvedValue({
        mode: 'LIVE',
        plans: [],
      });
      
      await backend.handle(mockReq as any, mockRes as any);
      
      expect(mockRes.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'Content-Type': expect.stringContaining('application/json') }));
      expect(mockRes.end).toHaveBeenCalledWith(expect.stringContaining('LIVE'));
    });

    it('returns 500 for planner failures', async () => {
      const { planActions } = await import('./planner');
      (planActions as any).mockRejectedValue(new Error('Planner error'));
      
      await backend.handle(mockReq as any, mockRes as any);
      
      expect(mockRes.writeHead).toHaveBeenCalledWith(500, expect.objectContaining({ 'Content-Type': expect.stringContaining('application/json') }));
      expect(mockRes.end).toHaveBeenCalledWith(expect.stringContaining('PLANNER_FAILED'));
    });
  });

  describe('Rule Mode Fallback', () => {
    it('falls back to RULE-MODE when OpenRouter is unavailable', async () => {
      const { planActions } = await import('./planner');
      (planActions as any).mockResolvedValue({
        mode: 'RULE-MODE',
        plans: [{ id: '1', title: 'Fallback Action', status: 'PENDING' }],
        reason: 'NO_OPENROUTER_API_KEY',
      });
      
      mockReq.url = '/api/planner/plan';
      mockReq.on = vi.fn((event, callback) => {
        if (event === 'data') {
          callback(Buffer.from(JSON.stringify({ transcript: 'test' })));
        } else if (event === 'end') {
          callback();
        }
      });
      
      await backend.handle(mockReq as any, mockRes as any);
      
      expect(mockRes.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'Content-Type': expect.stringContaining('application/json') }));
      const response = JSON.parse(mockRes.end.mock.calls[0][0]);
      expect(response.mode).toBe('RULE-MODE');
      expect(response.plans).toHaveLength(1);
    });
  });
});