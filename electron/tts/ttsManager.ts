import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { TTSSettings } from '../types';
import { CnBingTTSAdapter } from './cnBingTts';
import { EdgeNeuralTTSAdapter } from './edgeNeuralTts';
import { TTSProvider, TTSVoiceOption } from './types';

export class TTSManager {
  private providers = new Map<string, TTSProvider>();
  private cacheDir: string;
  private inflight = new Map<string, Promise<string>>();

  constructor() {
    this.cacheDir = path.join(app.getPath('userData'), 'tts-cache');
    fs.mkdirSync(this.cacheDir, { recursive: true });
    // Primary: CnBingTTS (ported from C:\X86\tinxie\cn_bing_tts.py)
    this.registerProvider(new CnBingTTSAdapter());
    // Secondary fallback: Edge WebSocket TTS
    this.registerProvider(new EdgeNeuralTTSAdapter());
  }

  registerProvider(provider: TTSProvider): void {
    this.providers.set(provider.name, provider);
  }

  getProvider(name: string): TTSProvider {
    return this.providers.get(name) || this.providers.get('cn_bing_tts')!;
  }

  listVoices(providerName = 'cn_bing_tts'): TTSVoiceOption[] {
    return this.getProvider(providerName).listVoices();
  }

  private getCacheKey(text: string, voice: string, rate: number): string {
    const raw = `cn_bing_tts|${voice}|${rate}|${text.trim()}`;
    return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
  }

  async synthesizeBase64(
    text: string,
    settings: TTSSettings,
    voiceOverride?: string
  ): Promise<string> {
    const activeVoice = voiceOverride || settings.voice || 'en-US-AriaNeural';
    const key = this.getCacheKey(text, activeVoice, settings.rate);
    const cacheFile = path.join(this.cacheDir, `${key}.mp3`);

    if (fs.existsSync(cacheFile)) {
      const buf = fs.readFileSync(cacheFile);
      return `data:audio/mpeg;base64,${buf.toString('base64')}`;
    }

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const job = (async () => {
      const primary = this.providers.get('cn_bing_tts')!;
      let buf: Buffer;
      try {
        buf = await primary.synthesizeToBuffer(text, {
          voice: activeVoice,
          rate: settings.rate,
          proxyUrl: settings.proxyUrl,
        });
      } catch (err) {
        console.warn('[TTS] CnBingTTS failed, trying EdgeNeural fallback:', err);
        const fallback = this.providers.get('edge_neural')!;
        buf = await fallback.synthesizeToBuffer(text, {
          voice: activeVoice,
          rate: settings.rate,
          proxyUrl: settings.proxyUrl,
        });
      }

      try {
        fs.writeFileSync(cacheFile, buf);
      } catch (err) {
        console.warn('[TTS] Cache write failed:', err);
      }
      return `data:audio/mpeg;base64,${buf.toString('base64')}`;
    })();

    this.inflight.set(key, job);
    try {
      return await job;
    } finally {
      this.inflight.delete(key);
    }
  }
}
