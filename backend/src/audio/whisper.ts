/**
 * Groq Whisper STT client — PCM in -> WAV out -> audio transcription out.
 * Returns HTTP 501 when GROQ_API_KEY is missing (honest fallback).
 */

import { encodeWav, zeroBuffer } from './wav';

/** Error thrown when the Groq API key is absent. */
export class MissingGroqApiKeyError extends Error {
  constructor(message = 'GROQ_API_KEY is not configured') {
    super(message);
    this.name = 'MissingGroqApiKeyError';
  }
}

export interface WhisperConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
}

export interface WhisperResult {
  text: string;
  model: string;
  language?: string;
}

export interface WhisperDeps {
  fetchImpl?: typeof globalThis.fetch;
}

/** POST the WAV bytes to Groq Whisper and return the transcription text. */
export async function whisperTranscribe(
  wavBuffer: Buffer,
  config: WhisperConfig,
  deps: WhisperDeps = {},
): Promise<WhisperResult> {
  const { fetchImpl = globalThis.fetch } = deps;
  const GROQ_BASE = config.baseUrl || 'https://api.groq.com/openai/v1';

  if (!config.apiKey) {
    throw new MissingGroqApiKeyError();
  }

  const filename = `audio-${Date.now()}.wav`;
  const form = new globalThis.FormData();
  form.append('file', new globalThis.Blob([new Uint8Array(wavBuffer)], { type: 'audio/wav' }), filename);
  form.append('model', config.model);
  form.append('response_format', 'json');

  let response: Response;
  try {
    response = await fetchImpl(`${GROQ_BASE}/audio/transcriptions`, {
      method: 'POST',
      body: form,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
      },
    });
  } catch (err) {
    // Zero the WAV buffer even on network failure.
    zeroBuffer(wavBuffer);
    throw err;
  }

  const responseText = await response.text();

  if (response.status === 401) {
    zeroBuffer(wavBuffer);
    throw new MissingGroqApiKeyError('Invalid GROQ_API_KEY');
  }

  if (!response.ok) {
    zeroBuffer(wavBuffer);
    throw new Error(`Whisper transcription failed with HTTP ${response.status}: ${responseText}`);
  }

  const parsed = JSON.parse(responseText) as { text?: string };
  if (!parsed.text) {
    zeroBuffer(wavBuffer);
    throw new Error('Whisper returned empty text');
  }

  // Zero the WAV buffer before returning success (Zero-Audio Retention).
  zeroBuffer(wavBuffer);
  return { text: parsed.text, model: config.model };
}

/** Orchestration: PCM -> WAV -> Whisper -> zero buffers. Returns transcription text. */
export async function transcribePcm(
  pcm: Buffer,
  config: WhisperConfig,
): Promise<WhisperResult> {
  const wavBuffer = encodeWav(pcm);
  const result = await whisperTranscribe(wavBuffer, config);
  // Zero/discard the PCM buffer immediately (Zero-Audio Retention).
  zeroBuffer(pcm);
  return result;
}

