
// Mock audio pipeline implementation for benchmarking
export class AudioPipeline {
  static PCM_TO_WAV_HEADER = new Uint8Array([
    // RIFF header
    0x52, 0x49, 0x46, 0x46, // "RIFF"
    0x00, 0x00, 0x00, 0x00, // file size (placeholder)
    0x57, 0x41, 0x56, 0x45, // "WAVE"
    
    // fmt chunk
    0x66, 0x6D, 0x74, 0x20, // "fmt "
    0x10, 0x00, 0x00, 0x00, // chunk size
    0x01, 0x00, // audio format (PCM)
    0x01, 0x00, // channels (mono)
    0x80, 0x3E, 0x00, 0x00, // sample rate (16000)
    0x00, 0x7D, 0x00, 0x00, // byte rate (32000)
    0x02, 0x00, // block align
    0x10, 0x00, // bits per sample (16)
    
    // data chunk
    0x64, 0x61, 0x74, 0x61, // "data"
    0x00, 0x00, 0x00, 0x00  // data size (placeholder)
  ]);
  
  static encodePCMToWAV(pcmData: Int16Array): ArrayBuffer {
    const dataSize = pcmData.length * 2; // 16-bit = 2 bytes per sample
    const fileSize = 36 + dataSize;
    
    const wavBuffer = new ArrayBuffer(44 + pcmData.byteLength);
    const view = new DataView(wavBuffer);
    
    // Copy header template
    const headerBytes = new Uint8Array(wavBuffer, 0, 44);
    headerBytes.set(this.PCM_TO_WAV_HEADER);
    
    // Update file size in header
    view.setUint32(4, fileSize - 8, true);
    
    // Update data size in header
    view.setUint32(40, dataSize, true);
    
    // Copy PCM data
    const dataView = new Int16Array(wavBuffer, 44);
    dataView.set(pcmData);
    
    return wavBuffer;
  }
  
  static zeroAudioBuffer(buffer: ArrayBuffer): void {
    const view = new Uint8Array(buffer);
    view.fill(0);
  }
}

if (process.argv.includes('bench')) {
  const { bench, describe } = await import('vitest');
  describe('Audio Pipeline Benchmarks', () => {
  // Generate 1 second of 16kHz audio (16000 samples)
  const pcmData = new Int16Array(16000);
  for (let i = 0; i < pcmData.length; i++) {
    pcmData[i] = Math.sin(i * 0.1) * 32767; // Sine wave
  }
  
  AudioPipeline.encodePCMToWAV(pcmData);

  bench('PCM to WAV encoding (1 second audio)', () => {
    AudioPipeline.encodePCMToWAV(pcmData);
  });

  bench('Audio buffer zeroing verification', () => {
    const testBuffer = new ArrayBuffer(1024);
    const testView = new Uint8Array(testBuffer);
    testView.fill(0xFF); // Fill with non-zero values
    
    AudioPipeline.zeroAudioBuffer(testBuffer);
    
    // Verify zeroing
    const zeroView = new Uint8Array(testBuffer);
    void zeroView.every(byte => byte === 0);
  });
});
}
