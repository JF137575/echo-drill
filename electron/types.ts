import type { TTSProviderName, VoiceSettings } from './tts/voiceSettings';
export type { TTSProviderName, VoiceSelection, VoiceRole } from './tts/voiceSettings';

export type UnitType = 'word' | 'phrase';

export interface SemanticUnit {
  id: string;
  surface: string;
  normalized: string;
  unit_type: UnitType;
  pos: string;
  meaning: string;
  /** Individual glosses in surface word order, when this unit carries a phrase gloss. */
  wordMeanings?: string[];
  isPunctuation?: boolean;
  /** Shared across separated parts of a discontinuous phrase, e.g. "put ... in place" */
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
  playPause: string;      // Default "Space" (play / pause in all modes)
  playFromStart: string;  // Default "Tab" (interrupt previous playback & replay from 0:00)
  confirmNext: string;    // Default "Enter" (reveal & submit/next in Reading/Synthesis)
  rewind: string;         // Default "KeyR" (previous sentence in Reading; section rewind in Exam)
  replay: string;         // Default "Ctrl+KeyR" (global instant replay current sentence)
  skip: string;           // Default "KeyK" (skip section in Exam; Ctrl+skip skips single line)
}

export interface SoundSettings {
  enabled: boolean;
  volume: number;       // 0.0 - 1.0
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

export type ExamOptionKey = 'A' | 'B' | 'C';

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

export const DIFFICULTY_LEVELS = [
  'a1', 'a1_a2', 'a2', 'a2_b1', 'b1', 'b1_b2', 'b2', 'b2_c1', 'c1', 'c1_c2', 'c2', 'nether',
] as const;

export type DifficultyLevel = (typeof DIFFICULTY_LEVELS)[number];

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

export type KokoroStatus =
  | { state: 'not_installed' | 'partial' | 'installed' | 'starting' | 'uninstalling' }
  | { state: 'installing'; progress?: number; stage?: string; detail?: string }
  | { state: 'ready'; device: 'cpu' | 'cuda'; gpuFallback?: KokoroGpuFallback }
  | { state: 'error'; message: string; hasFiles?: boolean };

export interface RandomVoiceConfig {
  enabled: boolean;
  voicePool: string[];
}

export interface TTSSettings extends VoiceSettings {
  kokoroInstall: KokoroInstallSettings;
  rate: number;         // -30 to +30 (%)
  proxyUrl: string;     // optional e.g. http://127.0.0.1:7897
  examThinkPauseSec: number;    // Pause before section chime for thinking (default 3.5s)
  examReactPauseSec: number;    // Pause after section chime for reaction (default 1.2s)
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

export interface ExperimentalSettings {
  dictionaryLookup: boolean;
  dictionaryFallback: boolean;
  offlineDictionary: boolean;
  localReading: boolean;
  offlineTranslation: boolean;
}

export type OfflineResource = 'dictionary' | 'translation';
export interface OfflineDownloadProgress {
  downloaded: number;
  total: number;
  phase: 'downloading' | 'preparing';
}
export type OfflineResourceStatus = Record<OfflineResource, 'missing' | 'partial' | 'installing' | 'ready' | 'removing'> & {
  progress: Partial<Record<OfflineResource, OfflineDownloadProgress>>;
};
export type ContextSource = 'ollama' | 'cloud';

export type DictionaryLookupResult =
  | { status: 'found'; word: string; uk: string; us: string; meanings: string[]; source?: 'offline' }
  | { status: 'not_found' | 'unavailable' | 'invalid' | 'disabled' };

export type DictionaryAccent = 'uk' | 'us';

export type SynthesisDifficulty = 'adaptive' | DifficultyLevel;

export interface DifficultyPreferences {
  reading: DifficultyLevel;
  exam: DifficultyLevel;
  synthesis: SynthesisDifficulty;
}

export type AppSettingsPatch = Omit<Partial<AppSettings>, 'difficulties' | 'experimental'> & {
  difficulties?: Partial<DifficultyPreferences>;
  experimental?: Partial<ExperimentalSettings>;
};

export interface SynthesisSessionConfig {
  randomVoiceEnabled: boolean;
  voicePool: string[];
  difficulty?: SynthesisDifficulty;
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
  selectedUnitKeys: string[]; // normalized keys selected as missed/unknown
  selectedUnitsMeta: Array<{
    text: string;
    normalized: string;
    unit_type: UnitType;
  }>;
  targetNormalizedList?: string[];
}
