export interface TTSVoiceOption {
  id: string;
  label: string;
  accent: 'US' | 'UK' | 'AU';
  gender: 'Female' | 'Male';
}

export interface TTSSynthesizeOptions {
  voice: string;
  rate: number; // -30 to +30 (%)
  proxyUrl?: string;
}

/**
 * Adapter interface for pluggable TTS engines.
 * Future providers (ElevenLabs, OpenAI TTS, Kokoro local, etc.) simply implement this interface.
 */
export interface TTSProvider {
  readonly name: string;
  listVoices(): TTSVoiceOption[];
  synthesizeToBuffer(text: string, options: TTSSynthesizeOptions): Promise<Buffer>;
}
