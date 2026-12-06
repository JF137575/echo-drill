import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { DEFAULT_PROMPTS } from './llm/prompts';
import { AppSettings, AppSettingsPatch, DIFFICULTY_LEVELS, DifficultyPreferences, ExperimentalSettings, PromptKey } from './types';
import { type VoiceSettings } from './tts/voiceSettings';
import { DEFAULT_ZOOM_PERCENT, normalizeZoomPercent } from './displayZoom';

interface LegacyVoiceSettings {
  provider?: string;
  voice?: string;
  voiceW?: string;
  voiceM?: string;
  kokoro?: { voice?: string; voiceW?: string; voiceM?: string };
}

function migrateVoiceSettings(legacy: LegacyVoiceSettings = {}): VoiceSettings {
  const edge = {
    default: legacy.voice || 'en-US-AriaNeural',
    W: legacy.voiceW || 'en-US-JennyNeural',
    M: legacy.voiceM || 'en-US-GuyNeural',
  };
  const kokoro = {
    default: legacy.kokoro?.voice || 'af_heart',
    W: legacy.kokoro?.voiceW || 'af_bella',
    M: legacy.kokoro?.voiceM || 'am_michael',
  };
  const provider = legacy.provider === 'kokoro' ? 'kokoro' : 'edge_neural';
  const selected = provider === 'kokoro' ? kokoro : edge;
  return {
    enabledProviders: [provider],
    enabledVoices: {
      edge_neural: [...new Set(Object.values(edge))],
      kokoro: [...new Set(Object.values(kokoro))],
    },
    roleVoices: {
      default: { provider, id: selected.default },
      W: { provider, id: selected.W },
      M: { provider, id: selected.M },
    },
  };
}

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
    ...migrateVoiceSettings(),
    kokoroInstall: { packageSource: 'pypi', modelSource: 'github', modelMirrorUrl: '', useProxy: false },
    rate: 0,
    proxyUrl: '',
    examThinkPauseSec: 3.5,
    examReactPauseSec: 1.2,
    synthesisRandomVoice: { enabled: false, voicePool: [] },
    examRandomVoice: { enabled: false, voicePool: [] },
  },
  keybindings: {
    playPause: 'Space',
    playFromStart: 'Tab',
    confirmNext: 'Enter',
    rewind: 'KeyR',
    replay: 'Ctrl+KeyR',
    skip: 'KeyK',
  },
  sound: {
    enabled: true,
    volume: 0.45,
  },
  display: { zoomPercent: DEFAULT_ZOOM_PERCENT },
  difficulties: { reading: 'b1_b2', exam: 'b1_b2', synthesis: 'adaptive' },
  experimental: { dictionaryLookup: false, dictionaryFallback: true, offlineDictionary: false, localReading: false, offlineTranslation: false },
};

function normalizeExperimental(settings: ExperimentalSettings): ExperimentalSettings {
  return {
    dictionaryLookup: settings.dictionaryLookup === true,
    dictionaryFallback: settings.dictionaryFallback !== false,
    offlineDictionary: settings.offlineDictionary === true,
    localReading: settings.localReading === true,
    offlineTranslation: settings.offlineTranslation === true,
  };
}

function normalizeDifficulties(difficulties: DifficultyPreferences): DifficultyPreferences {
  const defaults = DEFAULT_SETTINGS.difficulties;
  const { reading, exam, synthesis } = difficulties;
  return {
    reading: DIFFICULTY_LEVELS.includes(reading) ? reading : defaults.reading,
    exam: DIFFICULTY_LEVELS.includes(exam) ? exam : defaults.exam,
    synthesis: synthesis === 'adaptive' || DIFFICULTY_LEVELS.includes(synthesis) ? synthesis : defaults.synthesis,
  };
}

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
        merged.display = { zoomPercent: normalizeZoomPercent(merged.display.zoomPercent) };
        merged.difficulties = normalizeDifficulties(merged.difficulties);
        merged.experimental = normalizeExperimental(merged.experimental);
        let needsSave = false;
        const extraFlags: Record<string, unknown> = {};
        if (parsed._v3ExamQuizMigrated) extraFlags._v3ExamQuizMigrated = true;
        if (parsed._v4ExamDiverseMigrated) extraFlags._v4ExamDiverseMigrated = true;
        if (parsed._v4UnifiedKeysMigrated) extraFlags._v4UnifiedKeysMigrated = true;

        if (parsed.tts && !parsed.tts.roleVoices) {
          Object.assign(merged.tts, migrateVoiceSettings(parsed.tts));
          needsSave = true;
        }

        // Migrate legacy keybindings (v1/v2) to unified v4 keybindings across all modes
        if (!parsed._v4UnifiedKeysMigrated && !parsed?.keybindings?.playPause) {
          merged.keybindings = structuredClone(DEFAULT_SETTINGS.keybindings);
          extraFlags._v4UnifiedKeysMigrated = true;
          needsSave = true;
        }
        if (!parsed?.keybindings?.playFromStart) {
          merged.keybindings.playFromStart = DEFAULT_SETTINGS.keybindings.playFromStart;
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

  update(patch: AppSettingsPatch): AppSettings {
    const updated = deepMerge(this.cache, patch);
    if (patch.difficulties) {
      updated.difficulties = normalizeDifficulties(updated.difficulties);
    }
    if (patch.display) {
      updated.display.zoomPercent = normalizeZoomPercent(updated.display.zoomPercent);
    }
    if (patch.experimental) {
      updated.experimental = normalizeExperimental(updated.experimental);
    }
    try {
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(updated, null, 2), 'utf-8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.error('[Settings] Failed to save settings.json:', err);
      if (patch.difficulties) throw new Error('难度未能保存，请检查应用数据目录的写入权限。');
      if (patch.experimental) throw new Error('实验性功能设置未能保存。');
    }
    this.cache = updated;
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
