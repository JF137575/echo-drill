import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { AppSettings } from './types';

export const DEFAULT_SETTINGS: AppSettings = {
  llm: {
    provider: 'ollama',
    ollamaBaseUrl: 'http://127.0.0.1:11434',
    ollamaModel: 'qwen2.5:7b',
    stopOllamaOnExit: true,
    apiBaseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    apiModel: 'gpt-4o-mini',
  },
  tts: {
    provider: 'edge_neural',
    voice: 'en-US-AriaNeural',
    voiceW: 'en-US-JennyNeural',
    voiceM: 'en-US-GuyNeural',
    kokoro: { voice: 'af_heart', voiceW: 'af_bella', voiceM: 'am_michael' },
    rate: 0,
    proxyUrl: '',
    examThinkPauseSec: 3.5,
    examReactPauseSec: 1.2,
  },
  keybindings: {
    replay: 'Tab',
    reveal: 'Space',
    submit: 'Space',
    mouseSideSubmit: false,
    mouseSideButton: 'any',
  },
  sound: {
    enabled: true,
    volume: 0.45,
  },
};

function deepMerge<T extends Record<string, any>>(base: T, override: any): T {
  const result: any = { ...base };
  if (!override || typeof override !== 'object') return result;
  for (const key of Object.keys(base)) {
    if (override[key] !== undefined) {
      if (
        typeof base[key] === 'object' &&
        base[key] !== null &&
        !Array.isArray(base[key])
      ) {
        result[key] = deepMerge(base[key], override[key]);
      } else {
        result[key] = override[key];
      }
    }
  }
  return result;
}

export class SettingsStore {
  private filePath: string;
  private cache: AppSettings;

  constructor() {
    const userDir = app.getPath('userData');
    fs.mkdirSync(userDir, { recursive: true });
    this.filePath = path.join(userDir, 'settings.json');
    this.cache = this.loadFromDisk();
  }

  private loadFromDisk(): AppSettings {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        const merged = deepMerge(DEFAULT_SETTINGS, parsed);
        // Migrate v1 default (Enter + mouseSideSubmit) to v2 default (Space for both reveal & next)
        if (!parsed._v2Migrated && parsed?.keybindings?.submit === 'Enter') {
          merged.keybindings.submit = 'Space';
          merged.keybindings.mouseSideSubmit = false;
          fs.writeFileSync(
            this.filePath,
            JSON.stringify({ ...merged, _v2Migrated: true }, null, 2),
            'utf-8'
          );
        }
        return merged;
      }
    } catch (err) {
      console.error('[Settings] Failed to read settings.json:', err);
    }
    return structuredClone(DEFAULT_SETTINGS);
  }

  get(): AppSettings {
    return structuredClone(this.cache);
  }

  update(patch: Partial<AppSettings>): AppSettings {
    this.cache = deepMerge(this.cache, patch);
    try {
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.cache, null, 2), 'utf-8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.error('[Settings] Failed to save settings.json:', err);
    }
    return this.get();
  }

  resetKeybindings(): AppSettings {
    return this.update({ keybindings: structuredClone(DEFAULT_SETTINGS.keybindings) });
  }
}
