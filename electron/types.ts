export type UnitType = 'word' | 'phrase';

export interface SemanticUnit {
  id: string;
  surface: string;
  normalized: string;
  unit_type: UnitType;
  pos: string;
  meaning: string;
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
  playPause: string;    // Default "Space" (play / pause in all modes)
  confirmNext: string;  // Default "Enter" (reveal & submit/next in Reading/Synthesis)
  rewind: string;       // Default "KeyR" (previous sentence in Reading; section rewind in Exam)
  replay: string;       // Default "Ctrl+KeyR" (instant replay current sentence in all modes)
  skip: string;         // Default "KeyK" (skip section in Exam; Ctrl+skip skips single line)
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

export interface MaterialGenerateRequest {
  mode: 'reading' | 'exam';
  topic?: string;
  difficulty: 'a1_a2' | 'b1' | 'b1_b2' | 'b2';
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

export type TTSProviderName = 'edge_neural' | 'kokoro';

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
  | { state: 'not_installed' | 'installed' | 'starting' }
  | { state: 'installing'; progress?: number; stage?: string; detail?: string }
  | { state: 'ready'; device: 'cpu' | 'cuda'; gpuFallback?: KokoroGpuFallback }
  | { state: 'error'; message: string };

export interface TTSSettings {
  provider: TTSProviderName;
  voice: string;        // Default voice (used when no speaker prefix, and by Reading/Synthesis modes)
  voiceW: string;       // Exam mode W: voice (default en-US-JennyNeural)
  voiceM: string;       // Exam mode M: voice (default en-US-GuyNeural)
  kokoro: { voice: string; voiceW: string; voiceM: string };
  kokoroInstall: KokoroInstallSettings;
  rate: number;         // -30 to +30 (%)
  proxyUrl: string;     // optional e.g. http://127.0.0.1:7897
  examThinkPauseSec: number;    // Pause before section chime for thinking (default 3.5s)
  examReactPauseSec: number;    // Pause after section chime for reaction (default 1.2s)
}

export interface AppSettings {
  llm: LLMSettings;
  prompts: PromptSettings;
  tts: TTSSettings;
  keybindings: KeyBindings;
  sound: SoundSettings;
}

export interface SynthesisSessionConfig {
  randomVoiceEnabled: boolean;
  voicePool: string[];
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
