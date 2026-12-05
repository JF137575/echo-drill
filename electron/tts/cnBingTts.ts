import { TTSProvider, TTSSynthesizeOptions, TTSVoiceOption } from './types';

export const BING_VOICES: TTSVoiceOption[] = [
  { id: 'en-US-AriaNeural', label: 'Aria · 美式自然女声', accent: 'US', gender: 'Female' },
  { id: 'en-US-AndrewNeural', label: 'Andrew · 美式温润男声', accent: 'US', gender: 'Male' },
  { id: 'en-US-EmmaNeural', label: 'Emma · 美式清晰女声', accent: 'US', gender: 'Female' },
  { id: 'en-US-GuyNeural', label: 'Guy · 美式沉稳男声', accent: 'US', gender: 'Male' },
  { id: 'en-US-JennyNeural', label: 'Jenny · 美式亲切女声', accent: 'US', gender: 'Female' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia · 英式优雅女声', accent: 'UK', gender: 'Female' },
  { id: 'en-GB-RyanNeural', label: 'Ryan · 英式磁性质感男声', accent: 'UK', gender: 'Male' },
  { id: 'en-AU-NatashaNeural', label: 'Natasha · 澳式自然女声', accent: 'AU', gender: 'Female' },
];

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function extractLangFromVoice(voice: string): string {
  const parts = voice.split('-');
  if (parts.length >= 2) return `${parts[0]}-${parts[1]}`;
  return 'en-US';
}

/**
 * Ported directly from C:\X86\tinxie\cn_bing_tts.py (CnBingTTS).
 * Uses cn.bing.com/translator IG/token/key + /tfettts SSML endpoint.
 */
export class CnBingTTSAdapter implements TTSProvider {
  readonly name = 'cn_bing_tts';

  private ig = '';
  private token = '';
  private key = '';
  private cookie = '';
  private lastUpdate = 0;
  private iidSeq = 1;
  private tokenPromise: Promise<boolean> | null = null;

  private readonly ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

  listVoices(): TTSVoiceOption[] {
    return BING_VOICES;
  }

  private getNextIid(): string {
    return `translator.5024.${this.iidSeq++}`;
  }

  private async updateTokens(force = false): Promise<boolean> {
    if (!force && this.ig && this.token && this.key && Date.now() - this.lastUpdate < 300_000) {
      return true;
    }
    if (this.tokenPromise) return this.tokenPromise;

    this.tokenPromise = (async () => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10_000);
        const res = await fetch('https://cn.bing.com/translator', {
          method: 'GET',
          headers: {
            'User-Agent': this.ua,
            Referer: 'https://cn.bing.com/translator',
          },
          signal: controller.signal,
        });
        clearTimeout(timer);

        // Capture session cookies if provided
        const setCookies =
          typeof (res.headers as any).getSetCookie === 'function'
            ? (res.headers as any).getSetCookie()
            : [];
        if (Array.isArray(setCookies) && setCookies.length > 0) {
          this.cookie = setCookies.map((c: string) => c.split(';')[0]).join('; ');
        }

        const html = await res.text();
        const igMatch = html.match(/,IG:"([A-Za-z0-9]+)"/);
        const tokenMatch = html.match(/var params_AbusePreventionHelper\s*=\s*\[([^\]]+)\]/s);

        if (igMatch && tokenMatch) {
          this.ig = igMatch[1];
          const params = tokenMatch[1].split(',');
          this.key = params[0].trim().replace(/^["']|["']$/g, '');
          this.token = params[1].trim().replace(/^["']|["']$/g, '');
          this.lastUpdate = Date.now();
          return true;
        }
      } catch (err) {
        console.warn('[CnBingTTS] Token fetch failed:', err);
      }
      return false;
    })();

    try {
      return await this.tokenPromise;
    } finally {
      this.tokenPromise = null;
    }
  }

  private async requestAudio(
    text: string,
    voice: string,
    rateStr: string
  ): Promise<{ ok: boolean; status: number; buffer?: Buffer }> {
    const lang = extractLangFromVoice(voice);
    const ssml =
      `<speak version='1.0' xml:lang='${lang}'>` +
      `<voice xml:lang='${lang}' name='${voice}'>` +
      `<prosody rate='${rateStr}' pitch='+0Hz'>${escapeXml(text)}</prosody>` +
      `</voice></speak>`;

    const url = `https://cn.bing.com/tfettts?isVertical=1&&IG=${this.ig}&IID=${this.getNextIid()}`;
    const body = new URLSearchParams({
      ssml,
      token: this.token,
      key: this.key,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'User-Agent': this.ua,
        Referer: 'https://cn.bing.com/translator',
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(this.cookie ? { Cookie: this.cookie } : {}),
      },
      body: body.toString(),
      signal: controller.signal,
    });
    clearTimeout(timer);

    const contentType = res.headers.get('content-type') || '';
    if (res.status === 200 && contentType.includes('audio')) {
      const ab = await res.arrayBuffer();
      const buf = Buffer.from(ab);
      if (buf.length > 0) {
        return { ok: true, status: 200, buffer: buf };
      }
    }
    return { ok: false, status: res.status };
  }

  async synthesizeToBuffer(text: string, options: TTSSynthesizeOptions): Promise<Buffer> {
    const cleanText = text.trim();
    if (!cleanText) throw new Error('TTS text cannot be empty');

    const voice = options.voice || 'en-US-AriaNeural';
    const rateNum = Math.max(-50, Math.min(50, Math.round(options.rate || 0)));
    const rateStr = `${rateNum >= 0 ? '+' : ''}${rateNum}%`;

    const hasToken = await this.updateTokens(false);
    if (!hasToken) {
      throw new Error('Failed to get cn.bing.com tokens');
    }

    let attempt = await this.requestAudio(cleanText, voice, rateStr);
    if (!attempt.ok) {
      // Force refresh tokens and retry once
      const refreshed = await this.updateTokens(true);
      if (refreshed) {
        attempt = await this.requestAudio(cleanText, voice, rateStr);
      }
    }

    if (!attempt.ok || !attempt.buffer) {
      throw new Error(`CnBingTTS failed: HTTP ${attempt.status}`);
    }
    return attempt.buffer;
  }
}
