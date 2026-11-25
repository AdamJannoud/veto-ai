/**
 * PCM -> WAV encoder + secure buffer lifecycle.
 *
 * Encodes raw 16 kHz signed 16-bit LE mono PCM into a valid 44-byte RIFF/WAV
 * header + data chunk, per the Even Hub SDK audio contract (16 kHz / mono / s16 LE).
 * The WAV file is then POSTed to Groq Whisper for transcription.
 * After transcription the underlying PCM/WAV buffers are immediately zeroed and
 * discarded (Zero-Audio Retention).
 */

/** Minimal 44-byte WAV header builder. */
export function encodeWavHeader(sampleRate: number, bitsPerSample: number, numChannels: number, byteRate: number, blockAlign: number, dataSize: number): Buffer {
  const header = Buffer.alloc(44);

  // RIFF chunk descriptor
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4); // chunkSize
  header.write('WAVE', 8);

  // fmt sub-chunk
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // subchunk1Size = 16 for PCM
  header.writeUInt16LE(1, 20);  // audioFormat = 1 (PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);

  // data sub-chunk
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return header;
}

/** Defaults for G2 glasses audio: 16 kHz, 16-bit LE, mono. */
export const WAV_DEFAULTS = {
  sampleRate: 16_000,
  bitsPerSample: 16,
  numChannels: 1,
  byteRate: 16_000 * 1 * 2, // sampleRate * numChannels * bitsPerSample / 8
  blockAlign: (1 * 16) / 8,
} as const;

/** Wrap raw PCM bytes into a complete WAV file buffer. */
export function encodeWav(pcm: Buffer, opts: Partial<typeof WAV_DEFAULTS> = {}): Buffer {
  const sampleRate = opts.sampleRate ?? WAV_DEFAULTS.sampleRate;
  const bitsPerSample = opts.bitsPerSample ?? WAV_DEFAULTS.bitsPerSample;
  const numChannels = opts.numChannels ?? WAV_DEFAULTS.numChannels;
  const byteRate = opts.byteRate ?? WAV_DEFAULTS.byteRate;
  const blockAlign = opts.blockAlign ?? WAV_DEFAULTS.blockAlign;
  const dataSize = pcm.length;

  const header = encodeWavHeader(sampleRate, bitsPerSample, numChannels, byteRate, blockAlign, dataSize);
  const wav = Buffer.concat([header, pcm]);
  return wav;
}

/** Validate a WAV header (44 bytes, RIFF/WAVE/fmt/data, correct sizes). */
export function validateWavHeader(buf: Buffer): { valid: boolean; code?: string; message?: string } {
  if (buf.length < 44) {
    return { valid: false, code: 'WAV_TOO_SHORT', message: `WAV buffer smaller than 44 bytes: ${buf.length}` };
  }
  const chunkId = buf.toString('ascii', 0, 4);
  if (chunkId !== 'RIFF') {
    return { valid: false, code: 'WAV_BAD_RIFF', message: `expected RIFF chunk ID, got ${chunkId}` };
  }
  const format = buf.toString('ascii', 8, 12);
  if (format !== 'WAVE') {
    return { valid: false, code: 'WAV_BAD_FORMAT', message: `expected WAVE format, got ${format}` };
  }
  const subchunk1Id = buf.toString('ascii', 12, 16);
  if (subchunk1Id !== 'fmt ') {
    return { valid: false, code: 'WAV_BAD_FMT', message: `expected 'fmt ' sub-chunk, got ${subchunk1Id}` };
  }
  const audioFormat = buf.readUInt16LE(20);
  if (audioFormat !== 1) {
    return { valid: false, code: 'WAV_NOT_PCM', message: `audioFormat must be 1 (PCM), got ${audioFormat}` };
  }
  const numChannels = buf.readUInt16LE(22);
  const sampleRate = buf.readUInt32LE(24);
  const byteRate = buf.readUInt32LE(28);
  const blockAlign = buf.readUInt16LE(32);
  const bitsPerSample = buf.readUInt16LE(34);
  const subchunk2Id = buf.toString('ascii', 36, 40);
  if (subchunk2Id !== 'data') {
    return { valid: false, code: 'WAV_BAD_DATA', message: `expected 'data' sub-chunk, got ${subchunk2Id}` };
  }
  const dataSize = buf.readUInt32LE(40);
  const expectedSize = 44 + dataSize;

  if (sampleRate !== 16_000 || numChannels !== 1 || bitsPerSample !== 16) {
    return { valid: false, code: 'WAV_UNSUPPORTED_FORMAT', message: 'expected 16 kHz 16-bit mono PCM' };
  }
  if (byteRate !== sampleRate * numChannels * (bitsPerSample / 8)) {
    return { valid: false, code: 'WAV_BYTE_RATE_MISMATCH', message: 'byteRate mismatch' };
  }
  if (blockAlign !== numChannels * (bitsPerSample / 8)) {
    return { valid: false, code: 'WAV_BLOCK_ALIGN_MISMATCH', message: 'blockAlign mismatch' };
  }
  if (buf.length < expectedSize) {
    return { valid: false, code: 'WAV_TRUNCATED', message: `truncated: expected ${expectedSize} bytes, got ${buf.length}` };
  }
  return { valid: true };
}

/** Securely zero a buffer in place and overwrite references. */
export function zeroBuffer(buf: Buffer): void {
  buf.fill(0);
}

/** Generate mock 16 kHz PCM silence / tone for offline tests. */
export function mockPcmMs(durationMs: number, freqHz: number = 440): Buffer {
  const sampleCount = Math.round((WAV_DEFAULTS.sampleRate / 1000) * durationMs);
  const pcm = Buffer.alloc(sampleCount * 2); // 16-bit LE
  let view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let index = 0;
  for (let i = 0; i < sampleCount; i++) {
    const t = i / WAV_DEFAULTS.sampleRate;
    const sample = Math.sin(2 * Math.PI * freqHz * t) * 0.3;
    const intSample = Math.round(sample * 0x7fff);
    view.setInt16(index, intSample, true);
    index += 2;
  }
  return pcm;
}

