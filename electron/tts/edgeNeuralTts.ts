import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { TTSProvider, TTSSynthesizeOptions, TTSVoiceOption } from './types';

export const EDGE_VOICES: TTSVoiceOption[] = [
  { id: 'en-US-AriaNeural', label: 'Aria · 美式自然女声', accent: 'US', gender: 'Female' },
  { id: 'en-US-AndrewNeural', label: 'Andrew · 美式温润男声', accent: 'US', gender: 'Male' },
  { id: 'en-US-EmmaNeural', label: 'Emma · 美式清晰女声', accent: 'US', gender: 'Female' },
  { id: 'en-US-GuyNeural', label: 'Guy · 美式沉稳男声', accent: 'US', gender: 'Male' },
  { id: 'en-US-BrianNeural', label: 'Brian · 美式播音男声', accent: 'US', gender: 'Male' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia · 英式优雅女声', accent: 'UK', gender: 'Female' },
  { id: 'en-GB-RyanNeural', label: 'Ryan · 英式磁性质感男声', accent: 'UK', gender: 'Male' },
  { id: 'en-AU-NatashaNeural', label: 'Natasha · 澳式自然女声', accent: 'AU', gender: 'Female' },
];

export class EdgeNeuralTTSAdapter implements TTSProvider {
  readonly name = 'edge_neural';

  listVoices(): TTSVoiceOption[] {
    return EDGE_VOICES;
  }

  async synthesizeToBuffer(text: string, options: TTSSynthesizeOptions): Promise<Buffer> {
    const cleanText = text.trim();
    if (!cleanText) {
      throw new Error('TTS text cannot be empty');
    }

    const tts = new MsEdgeTTS();
    await tts.setMetadata(
      options.voice || 'en-US-AriaNeural',
      OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3
    );

    const rateNum = Math.max(-50, Math.min(50, Math.round(options.rate || 0)));
    const rateStr = `${rateNum >= 0 ? '+' : ''}${rateNum}%`;

    const streamResult: any = tts.toStream(cleanText, {
      rate: rateStr,
    });
    const audioStream: NodeJS.ReadableStream = streamResult?.audioStream || streamResult;

    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const timeout = setTimeout(() => {
        reject(new Error('Edge TTS synthesis timed out'));
      }, 15000);

      audioStream.on('data', (chunk: Buffer) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });

      audioStream.on('end', () => {
        clearTimeout(timeout);
        const buf = Buffer.concat(chunks);
        if (buf.length === 0) {
          reject(new Error('Edge TTS returned empty audio buffer'));
        } else {
          resolve(buf);
        }
      });

      audioStream.on('error', (err: Error) => {
        clearTimeout(timeout);
        reject(err);
      });
    });
  }
}
