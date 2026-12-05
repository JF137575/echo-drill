import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { DEFAULT_PROMPTS } from './llm/prompts';
import { AppSettings, PromptKey } from './types';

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
  prompts: { ...DEFAULT_PROMPTS },
  tts: {
    provider: 'edge_neural',
    voice: 'en-US-AriaNeural',
    voiceW: 'en-US-JennyNeural',
    voiceM: 'en-US-GuyNeural',
    kokoro: { voice: 'af_heart', voiceW: 'af_bella', voiceM: 'am_michael' },
    kokoroInstall: { packageSource: 'pypi', modelSource: 'github', modelMirrorUrl: '', useProxy: false },
    rate: 0,
    proxyUrl: '',
    examThinkPauseSec: 3.5,
    examReactPauseSec: 1.2,
  },
  keybindings: {
    playPause: 'Space',
    confirmNext: 'Enter',
    rewind: 'KeyR',
    replay: 'Ctrl+KeyR',
    skip: 'KeyK',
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
        let needsSave = false;
        const extraFlags: Record<string, unknown> = {};
        if (parsed._v3ExamQuizMigrated) extraFlags._v3ExamQuizMigrated = true;
        if (parsed._v4ExamDiverseMigrated) extraFlags._v4ExamDiverseMigrated = true;
        if (parsed._v4UnifiedKeysMigrated) extraFlags._v4UnifiedKeysMigrated = true;

        // Migrate legacy keybindings (v1/v2) to unified v4 keybindings across all modes
        if (!parsed._v4UnifiedKeysMigrated && !parsed?.keybindings?.playPause) {
          merged.keybindings = structuredClone(DEFAULT_SETTINGS.keybindings);
          extraFlags._v4UnifiedKeysMigrated = true;
          needsSave = true;
        }

        // Upgrade previous built-in examGenerate prompt to unified multi-scenario script+questions schema
        if (
          !parsed._v4ExamDiverseMigrated &&
          typeof merged.prompts?.examGenerate === 'string' &&
          !merged.prompts.examGenerate.includes('SCENARIO DIVERSITY') &&
          (merged.prompts.examGenerate.includes('Do NOT include section headers') ||
            merged.prompts.examGenerate.includes('matching the topic, CEFR'))
        ) {
          merged.prompts.examGenerate = DEFAULT_PROMPTS.examGenerate;
          extraFlags._v3ExamQuizMigrated = true;
          extraFlags._v4ExamDiverseMigrated = true;
          needsSave = true;
        }

        if (needsSave) {
          fs.writeFileSync(
            this.filePath,
            JSON.stringify({ ...merged, ...extraFlags }, null, 2),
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

  resetPrompts(key?: PromptKey): AppSettings {
    if (key) {
      return this.update({
        prompts: { ...this.cache.prompts, [key]: DEFAULT_PROMPTS[key] },
      });
    }
    return this.update({ prompts: { ...DEFAULT_PROMPTS } });
  }
}
