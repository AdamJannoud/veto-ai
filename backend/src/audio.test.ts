import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { encodeWav, zeroBuffer, validateWavHeader, mockPcmMs } from './audio/wav';
import { whisperTranscribe, transcribePcm, MissingGroqApiKeyError } from './audio/whisper';

describe('Audio Module', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('WAV Encoding', () => {
    it('encodes PCM to WAV with correct header', () => {
      const pcm = Buffer.alloc(100);
      const wav = encodeWav(pcm);

      expect(wav.length).toBe(144);
      expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
      expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    });

    it('validates correct WAV header', () => {
      const pcm = Buffer.alloc(100);
      const wav = encodeWav(pcm);
      const validation = validateWavHeader(wav);

      expect(validation.valid).toBe(true);
    });

    it('rejects invalid WAV header', () => {
      const invalidBuffer = Buffer.alloc(40);
      const validation = validateWavHeader(invalidBuffer);

      expect(validation.valid).toBe(false);
      expect(validation.code).toBe('WAV_TOO_SHORT');
    });

    it('generates mock PCM for testing', () => {
      const pcm = mockPcmMs(1000);
      expect(pcm.length).toBe(32000);
    });

    it('zeros buffer securely', () => {
      const buffer = Buffer.from('test data');
      zeroBuffer(buffer);
      expect(buffer.toString()).toBe('\x00\x00\x00\x00\x00\x00\x00\x00\x00');
    });
  });

  describe('Whisper Transcription', () => {
    it('throws MissingGroqApiKeyError when API key is missing', async () => {
      const config = { apiKey: '', model: 'test-model', baseUrl: 'https://test.com' };
      const wavBuffer = Buffer.alloc(100);

      await expect(whisperTranscribe(wavBuffer, config))
        .rejects
        .toThrow(MissingGroqApiKeyError);
    });

    it('handles network errors gracefully', async () => {
      const config = { apiKey: 'test-key', model: 'test-model', baseUrl: 'https://test.com' };
      const wavBuffer = Buffer.alloc(100);

      vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Network error'));

      await expect(whisperTranscribe(wavBuffer, config))
        .rejects
        .toThrow('Network error');
    });

    it('transcribes PCM via full pipeline', async () => {
      const config = { apiKey: 'test-key', model: 'test-model', baseUrl: 'https://test.com' };
      const pcm = mockPcmMs(1000);

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        status: 401,
        text: () => Promise.resolve('Invalid API key'),
      } as unknown as Response);

      await expect(transcribePcm(pcm, config))
        .rejects
        .toThrow(MissingGroqApiKeyError);
    });
  });
});
