import type { TTSProviderName, VoiceSelection, VoiceSettings } from '../../electron/tts/voiceSettings';
import type { AppSettingsPatch, ContextSource, DictionaryAccent, DictionaryLookupResult, DifficultyLevel, DifficultyPreferences, ExperimentalSettings, KokoroStatus, OfflineResource, OfflineResourceStatus, SynthesisSessionConfig } from '../../electron/types';
export type { AppSettingsPatch, ContextSource, DictionaryAccent, DictionaryLookupResult, ExperimentalSettings, OfflineDownloadProgress, OfflineResource, OfflineResourceStatus } from '../../electron/types';
export type { TTSProviderName, VoiceSelection, VoiceRole } from '../../electron/tts/voiceSettings';
export type { DifficultyLevel, DifficultyPreferences, SynthesisDifficulty, SynthesisSessionConfig } from '../../electron/types';

export type UnitType = 'word' | 'phrase';

export interface SemanticUnit {
  id: string;
  surface: string;
  normalized: string;
  unit_type: UnitType;
  pos: string;
  meaning: string;
  wordMeanings?: string[];
  isPunctuation?: boolean;
  group_id?: string;
}

export interface WeaknessItem {
  text: string;
  normalized: string;
  unit_type: UnitType;
  accuracy: number;
  consecutive_correct: number;
  total_seen: number;
  total_missed: number;
  last_practiced_at: string;
}

export interface CorpusSentence {
  id: string;
  text: string;
  units: SemanticUnit[];
  source: 'reading_mode' | 'synthesis_mode';
  created_at: string;
}

export interface KeyBindings {
  playPause: string;
  playFromStart: string;
  confirmNext: string;
  rewind: string;
  replay: string;
  skip: string;
}

export interface SoundSettings {
  enabled: boolean;
  volume: number;
}

export interface LLMSettings {
  provider: 'ollama' | 'openai_compatible';
  ollamaBaseUrl: string;
  ollamaModel: string;
  stopOllamaOnExit: boolean;
  apiBaseUrl: string;
  apiKey: string;
  apiModel: string;
}

export interface PromptSettings {
  readingGenerate: string;
  examGenerate: string;
  synthesis: string;
  parse: string;
  examFormat: string;
}

export type PromptKey = keyof PromptSettings;

export const EXAM_OPTION_KEYS = ['A', 'B', 'C'] as const;
export type ExamOptionKey = (typeof EXAM_OPTION_KEYS)[number];

export interface ExamQuestion {
  id: string;
  sectionIndex: number;
  number: number;
  question: string;
  options: [string, string, string];
  answer: ExamOptionKey;
  explanation: string;
  evidence?: string;
}

export interface MaterialGenerateRequest {
  mode: 'reading' | 'exam';
  topic?: string;
  difficulty: DifficultyLevel;
  count: number;
  style: 'sentences' | 'dialogue' | 'long_dialogue' | 'monologue' | 'mixed';
  includeWeaknesses?: boolean;
  includeQuestions?: boolean;
  extraInstruction?: string;
}

export interface MaterialGenerateResult {
  text: string;
  itemCount: number;
  usedWeaknesses: string[];
  questions?: ExamQuestion[];
}

export interface KokoroInstallSettings {
  packageSource: 'pypi' | 'tuna';
  modelSource: 'github' | 'huggingface' | 'custom';
  modelMirrorUrl: string;
  useProxy: boolean;
}

export interface KokoroGpuFallback {
  gpu: string;
  reason: 'unsupported_gpu' | 'unsupported_platform' | 'driver_unavailable' | 'cuda_provider_missing' | 'cuda_failed';
  detail?: string;
}

export type { KokoroStatus } from '../../electron/types';

export interface RandomVoiceConfig {
  enabled: boolean;
  voicePool: string[];
}

export interface TTSSettings extends VoiceSettings {
  kokoroInstall: KokoroInstallSettings;
  rate: number;
  proxyUrl: string;
  examThinkPauseSec: number;
  examReactPauseSec: number;
  synthesisRandomVoice: RandomVoiceConfig;
  examRandomVoice: RandomVoiceConfig;
}

export interface AppSettings {
  llm: LLMSettings;
  prompts: PromptSettings;
  tts: TTSSettings;
  keybindings: KeyBindings;
  sound: SoundSettings;
  display: { zoomPercent: number };
  difficulties: DifficultyPreferences;
  experimental: ExperimentalSettings;
}

export interface TTSVoiceOption extends VoiceSelection {
  label: string;
  accent: 'US' | 'UK' | 'AU';
  gender: 'Female' | 'Male';
}

export interface OllamaModelInfo {
  name: string;
  size: number;
  parameterSize?: string;
}

export interface DrillItem {
  id: string;
  text: string;
  units: SemanticUnit[];
  targetNormalizedList: string[];
  audioBase64?: string;
  ttsProvider?: TTSProviderName;
  voiceId?: string;
  speaker?: 'W' | 'M' | 'default';
  mode: 'reading' | 'synthesis';
}

export interface SubmitResultPayload {
  mode: 'reading' | 'synthesis';
  sentenceText: string;
  units: SemanticUnit[];
  selectedUnitKeys: string[];
  selectedUnitsMeta: Array<{
    text: string;
    normalized: string;
    unit_type: UnitType;
  }>;
  targetNormalizedList?: string[];
}

export interface EchoAPI {
  window: {
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<boolean>;
    close: () => Promise<void>;
    isMaximized: () => Promise<boolean>;
    onMaximizedChange: (cb: (maximized: boolean) => void) => () => void;
  };
  settings: {
    get: () => Promise<AppSettings>;
    update: (patch: AppSettingsPatch) => Promise<AppSettings>;
    resetKeybindings: () => Promise<AppSettings>;
    resetPrompts: (key?: PromptKey) => Promise<AppSettings>;
  };
  dictionary: {
    lookup: (word: string, online?: boolean) => Promise<DictionaryLookupResult>;
    pronounce: (word: string, accent: DictionaryAccent) => Promise<string | null>;
  };
  offline: {
    status: () => Promise<OfflineResourceStatus>;
    install: (resource: OfflineResource) => Promise<OfflineResourceStatus>;
    uninstall: (resource: OfflineResource) => Promise<{ status: OfflineResourceStatus; settings: AppSettings }>;
    parseReading: (sentence: string) => Promise<SemanticUnit[]>;
    translate: (sentence: string) => Promise<string>;
    explainWord: (word: string, sentence: string, source: ContextSource) => Promise<string>;
  };
  llm: {
    listOllamaModels: (baseUrl?: string) => Promise<{
      online: boolean;
      models: OllamaModelInfo[];
      error?: string;
    }>;
    startOllama: () => Promise<{ online: boolean; error?: string }>;
    stopOllama: () => Promise<{ ok: boolean }>;
    parseSentence: (sentence: string) => Promise<{
      units: SemanticUnit[];
      usedFallback: boolean;
      error?: string;
    }>;
    formatExamScript: (rawText: string) => Promise<{
      formatted: string;
      usedFallback: boolean;
      error?: string;
    }>;
    generateMaterial: (req: MaterialGenerateRequest) => Promise<MaterialGenerateResult>;
    generateExamQuestions: (scriptText: string, difficulty?: DifficultyLevel) => Promise<{ questions: ExamQuestion[] }>;
  };
  tts: {
    listVoices: () => Promise<TTSVoiceOption[]>;
    kokoroStatus: () => Promise<KokoroStatus>;
    installKokoro: () => Promise<KokoroStatus>;
    uninstallKokoro: () => Promise<{ status: KokoroStatus; settings: AppSettings }>;
    synthesize: (text: string, voice?: VoiceSelection) => Promise<string>;
    previewVoice: (voice: VoiceSelection) => Promise<string>;
  };
  db: {
    listWeaknesses: () => Promise<WeaknessItem[]>;
    deleteWeakness: (normalized: string) => Promise<{ ok: boolean }>;
    listCorpus: (limit?: number) => Promise<CorpusSentence[]>;
    deleteCorpus: (id: string) => Promise<{ ok: boolean }>;
    submitResult: (payload: SubmitResultPayload) => Promise<{ updatedWeaknesses: WeaknessItem[] }>;
  };
  synthesis: {
    configure: (config: SynthesisSessionConfig) => Promise<{ ok: boolean }>;
    next: () => Promise<DrillItem>;
    warmup: () => Promise<{ buffered: number; isRefilling: boolean }>;
    status: () => Promise<{ buffered: number; isRefilling: boolean }>;
    clear: () => Promise<{ ok: boolean }>;
  };
  onNativeMouseSideButton: (cb: (direction: 'back' | 'forward') => void) => () => void;
}

declare global {
  interface Window {
    echoAPI: EchoAPI;
  }
}
