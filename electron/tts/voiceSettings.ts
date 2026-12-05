export const TTS_PROVIDERS = ['edge_neural', 'kokoro'] as const;
export type TTSProviderName = (typeof TTS_PROVIDERS)[number];
export type VoiceRole = 'default' | 'W' | 'M';

export interface VoiceSelection {
  provider: TTSProviderName;
  id: string;
}

export interface VoiceSettings {
  enabledProviders: TTSProviderName[];
  enabledVoices: Record<TTSProviderName, string[]>;
  roleVoices: Record<VoiceRole, VoiceSelection>;
}

export const TTS_PROVIDER_LABELS: Record<TTSProviderName, string> = {
  edge_neural: '微软神经语音',
  kokoro: 'Kokoro',
};

export function voiceKey(voice: VoiceSelection): string {
  return `${voice.provider}:${voice.id}`;
}

export function isVoiceEnabled(settings: VoiceSettings, voice: VoiceSelection): boolean {
  return settings.enabledProviders.includes(voice.provider) &&
    settings.enabledVoices[voice.provider].includes(voice.id);
}

export function getVoiceForSpeaker(settings: VoiceSettings, speaker: VoiceRole = 'default'): VoiceSelection | undefined {
  const preferred = settings.roleVoices[speaker];
  if (isVoiceEnabled(settings, preferred)) return preferred;

  const defaultVoice = settings.roleVoices.default;
  if (isVoiceEnabled(settings, defaultVoice)) return defaultVoice;

  for (const provider of settings.enabledProviders) {
    const id = settings.enabledVoices[provider][0];
    if (id) return { provider, id };
  }
  return undefined;
}
