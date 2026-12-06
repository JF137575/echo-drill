import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { TTSSettings } from '../types';
import { CnBingTTSAdapter } from './cnBingTts';
import { EdgeNeuralTTSAdapter } from './edgeNeuralTts';
import { KokoroTTSAdapter } from './kokoroTts';
import { TTSProvider, TTSVoiceOption } from './types';
import { TTS_PROVIDERS, type VoiceSelection } from './voiceSettings';

export class TTSManager {
  private providers = new Map<string, TTSProvider>();
  private cacheDir: string;
  private inflight = new Map<string, Promise<string>>();
  readonly kokoro: KokoroTTSAdapter;

  constructor() {
    this.cacheDir = path.join(app.getPath('userData'), 'tts-cache');
    fs.mkdirSync(this.cacheDir, { recursive: true });
    // Primary: CnBingTTS (ported from C:\X86\tinxie\cn_bing_tts.py)
    this.registerProvider(new CnBingTTSAdapter());
    // Secondary fallback: Edge WebSocket TTS
    this.registerProvider(new EdgeNeuralTTSAdapter());
    this.kokoro = new KokoroTTSAdapter(path.join(app.getPath('userData'), 'kokoro'));
    this.registerProvider(this.kokoro);
  }

  registerProvider(provider: TTSProvider): void {
    this.providers.set(provider.name, provider);
  }

  getProvider(name: string): TTSProvider {
    return this.providers.get(name) || this.providers.get('cn_bing_tts')!;
  }

  listVoices(): Array<TTSVoiceOption & VoiceSelection> {
    return TTS_PROVIDERS.flatMap((provider) =>
      this.getProvider(provider === 'kokoro' ? 'kokoro' : 'cn_bing_tts')
        .listVoices()
        .map((voice) => ({ ...voice, provider }))
    );
  }

  async uninstallKokoro(): Promise<void> {
    await this.kokoro.uninstall();
    const files = await fs.promises.readdir(this.cacheDir);
    await Promise.all(files.filter((file) => /^[a-f0-9]{24}\.wav$/.test(file))
      .map((file) => fs.promises.rm(path.join(this.cacheDir, file), { force: true })));
  }

  private getCacheKey(provider: string, text: string, voice: string, rate: number): string {
    const raw = `${provider}|${voice}|${rate}|${text.trim()}`;
    return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
  }

  async synthesizeBase64(
    text: string,
    settings: TTSSettings,
    voice: VoiceSelection
  ): Promise<string> {
    const isKokoro = voice.provider === 'kokoro';
    if (isKokoro && !this.kokoro.isInstalled()) throw new Error('请先在语音设置中安装 Kokoro');
    const activeVoice = voice.id;
    const primary = this.getProvider(isKokoro ? 'kokoro' : 'cn_bing_tts');
    const key = this.getCacheKey(isKokoro ? 'kokoro-v1.0' : primary.name, text, activeVoice, settings.rate);
    const cacheFile = path.join(this.cacheDir, `${key}.${isKokoro ? 'wav' : 'mp3'}`);
    const dataUrl = (buf: Buffer) => `data:audio/${isKokoro ? 'wav' : 'mpeg'};base64,${buf.toString('base64')}`;

    if (fs.existsSync(cacheFile)) {
      const buf = fs.readFileSync(cacheFile);
      return dataUrl(buf);
    }

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const job = (async () => {
      let buf: Buffer;
      const options = { voice: activeVoice, rate: settings.rate, proxyUrl: settings.proxyUrl };
      try {
        buf = await primary.synthesizeToBuffer(text, options);
      } catch (err) {
        if (isKokoro) throw err;
        console.warn('[TTS] CnBingTTS failed, trying EdgeNeural fallback:', err);
        buf = await this.getProvider('edge_neural').synthesizeToBuffer(text, options);
      }

      try {
        fs.writeFileSync(cacheFile, buf);
      } catch (err) {
        console.warn('[TTS] Cache write failed:', err);
      }
      return dataUrl(buf);
    })();

    this.inflight.set(key, job);
    try {
      return await job;
    } finally {
      this.inflight.delete(key);
    }
  }
}
