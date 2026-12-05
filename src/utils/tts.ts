import { DrillItem, TTSSettings } from '../types';

export function getVoiceForSpeaker(settings: TTSSettings, speaker?: DrillItem['speaker']): string {
  const voices = settings.provider === 'kokoro' ? settings.kokoro : settings;
  if (speaker === 'W') return voices.voiceW || 'en-US-JennyNeural';
  if (speaker === 'M') return voices.voiceM || 'en-US-GuyNeural';
  return voices.voice || 'en-US-AriaNeural';
}
