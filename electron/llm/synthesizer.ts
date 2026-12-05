import { LocalDatabase } from '../db';
import { TTSManager } from '../tts/ttsManager';
import { getVoiceForSpeaker, isVoiceEnabled, voiceKey, type VoiceSelection } from '../tts/voiceSettings';
import { AppSettings, DrillItem, SemanticUnit, SynthesisDifficulty, SynthesisSessionConfig, WeaknessItem } from '../types';
import { alignUnitsToSentence, fallbackParseSentence, sanitizeOverMergedUnits } from './parser';
import { DEFAULT_PROMPTS, resolvePrompt } from './prompts';
import { callLLMJson } from './provider';

const DIFFICULTY_PROFILES: Record<
  Exclude<SynthesisDifficulty, 'adaptive'>,
  { instruction: string; fallback: (target: string) => string[] }
> = {
  a1_a2: {
    instruction: 'CEFR A1–A2. Aim for 8–12 words, common everyday vocabulary, and one simple clause.',
    fallback: (target) => [
      `Can you say “${target}” one more time for me?`,
      `We heard “${target}” on the radio this morning.`,
    ],
  },
  b1: {
    instruction: 'CEFR B1. Aim for 10–16 words, familiar spoken vocabulary, and at most one straightforward subordinate clause.',
    fallback: (target) => [
      `I heard her say “${target}” while we were waiting for the bus.`,
      `I wrote down “${target}” because I wanted to ask you about it later.`,
    ],
  },
  b1_b2: {
    instruction: 'CEFR B1–B2. Aim for 12–18 words, natural conversational phrasing, and varied clause structures or common idioms.',
    fallback: (target) => [
      `When he said “${target}” in the meeting, I thought he was talking about next week's plans.`,
      `I was about to leave when I heard someone say “${target}” and stopped to listen.`,
    ],
  },
  b2: {
    instruction: 'CEFR B2. Aim for 14–22 words, nuanced spoken vocabulary, and naturally embedded clauses or idiomatic expressions.',
    fallback: (target) => [
      `Although I'd heard “${target}” several times before, I didn't realize what it meant until she described the whole situation.`,
      `The moment she brought up “${target}”, I realized I'd been taking her earlier remarks a little too literally.`,
    ],
  },
};

export class SynthesisEngine {
  private queue: DrillItem[] = [];
  private queueRevision = 0;
  private refillingRevision: number | undefined;
  private recentTargets: string[] = [];
  private recentGeneratedSentences: string[] = [];
  private sessionConfig: Required<SynthesisSessionConfig> = {
    difficulty: 'adaptive',
    randomVoiceEnabled: false,
    voicePool: [],
  };
  private readonly TARGET_QUEUE_SIZE = 3;

  constructor(
    private db: LocalDatabase,
    private tts: TTSManager,
    private getSettings: () => AppSettings
  ) {}

  configure(config: SynthesisSessionConfig): void {
    this.sessionConfig = {
      difficulty: config.difficulty && Object.hasOwn(DIFFICULTY_PROFILES, config.difficulty)
        ? config.difficulty
        : 'adaptive',
      randomVoiceEnabled: Boolean(config.randomVoiceEnabled),
      voicePool: Array.isArray(config.voicePool) ? config.voicePool.filter(Boolean) : [],
    };
    this.clearQueue();
  }

  private pickVoice(settings: AppSettings, config: SynthesisSessionConfig): VoiceSelection | undefined {
    const { tts } = settings;
    if (config.randomVoiceEnabled) {
      const keys = new Set(config.voicePool);
      const pool = this.tts.listVoices().filter((voice) =>
        isVoiceEnabled(tts, voice) && (keys.has(voiceKey(voice)) || keys.has(voice.id))
      );
      if (pool.length > 0) return pool[Math.floor(Math.random() * pool.length)];
    }
    return getVoiceForSpeaker(tts);
  }

  clearQueue(): void {
    this.queueRevision++;
    this.queue = [];
    this.recentTargets = [];
  }

  getQueueStatus(): { buffered: number; isRefilling: boolean } {
    return { buffered: this.queue.length, isRefilling: this.refillingRevision === this.queueRevision };
  }

  /**
   * Weighted Weakness Scheduler:
   * - Lower accuracy => exponentially higher weight: (100 - accuracy)^1.5 * cooldown
   * - If all items are 100%, falls back to pure uniform random.
   */
  pickNextTarget(items: WeaknessItem[]): WeaknessItem | null {
    if (items.length === 0) return null;
    if (items.length === 1) return items[0];

    const allMastered = items.every((it) => it.accuracy >= 100);
    if (allMastered) {
      // Pure uniform random (slightly avoid immediate repeat if > 1 item)
      const candidates = items.filter((it) => it.normalized !== this.recentTargets[0]);
      const pool = candidates.length > 0 ? candidates : items;
      return pool[Math.floor(Math.random() * pool.length)];
    }

    const weights = items.map((it) => {
      const deficit = Math.max(1, 100 - it.accuracy);
      let w = Math.pow(deficit, 1.5);
      // Cooldown for recently practiced targets so we don't repeat back-to-back
      const recentIdx = this.recentTargets.indexOf(it.normalized);
      if (recentIdx === 0) w *= 0.15;
      else if (recentIdx === 1) w *= 0.45;
      else if (recentIdx === 2) w *= 0.75;
      return Math.max(0.1, w);
    });

    const total = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let i = 0; i < items.length; i++) {
      r -= weights[i];
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }

  async generateOne(): Promise<DrillItem> {
    const config = this.sessionConfig;
    const profile = config.difficulty === 'adaptive' ? undefined : DIFFICULTY_PROFILES[config.difficulty];
    const weaknesses = this.db.listWeaknesses();
    const target = this.pickNextTarget(weaknesses);
    if (!target) {
      throw new Error('NO_WEAKNESS_ITEMS');
    }

    this.recentTargets.unshift(target.normalized);
    if (this.recentTargets.length > 5) this.recentTargets.pop();

    const settings = this.getSettings();
    const corpus = this.db.listCorpus(30);

    let systemPrompt = resolvePrompt(settings.prompts?.synthesis, DEFAULT_PROMPTS.synthesis);
    let preferredLength = '';
    if (profile) {
      systemPrompt += `\n\nUse this difficulty profile in place of any earlier guidance on length, vocabulary, or syntax: ${profile.instruction} Apply it to the surrounding sentence while retaining the required target.`;
    } else {
      const avgWords = corpus.length > 0
        ? Math.round(corpus.reduce((sum, s) => sum + s.text.split(/\s+/).length, 0) / corpus.length)
        : 13;
      preferredLength = `Preferred length: around ${Math.max(8, Math.min(20, avgWords))} words.`;
    }

    // Negative examples: sentences where this target already appeared + recently generated sentences
    const avoidSentences = [
      ...corpus
        .filter((s) => s.text.toLowerCase().includes(target.normalized.replace(/\.\.\./g, '').trim()))
        .slice(0, 3)
        .map((s) => s.text),
      ...this.recentGeneratedSentences.slice(0, 4),
    ];

    const userPrompt = [
      `Target ${target.unit_type}: "${target.text}" (normalized: "${target.normalized}")`,
      preferredLength,
      avoidSentences.length > 0
        ? `Do NOT reuse or resemble these previous sentences:\n${avoidSentences.map((s) => `- ${s}`).join('\n')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    let sentence = '';
    let units: SemanticUnit[] = [];

    try {
      const resp = await callLLMJson<{ sentence?: string; units?: any[] }>(
        settings.llm,
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        { temperature: 0.8, timeoutMs: 60000 }
      );

      sentence = (resp?.sentence || '').trim();
      if (!sentence) throw new Error('Empty generated sentence');

      this.recentGeneratedSentences.unshift(sentence);
      if (this.recentGeneratedSentences.length > 12) this.recentGeneratedSentences.pop();

      if (Array.isArray(resp.units) && resp.units.length > 0) {
        units = await sanitizeOverMergedUnits(alignUnitsToSentence(sentence, resp.units));
      } else {
        units = await fallbackParseSentence(sentence);
      }
    } catch (err: any) {
      console.warn('[Synthesis] LLM generation failed, using varied fallback:', err?.message);
      const templates = profile?.fallback(target.text) ?? [
        `I honestly didn't expect ${target.text} to come up during today's meeting.`,
        `Could you explain ${target.text} again before we wrap up this section?`,
        `People rarely notice ${target.text} until the deadline is right around the corner.`,
        `She mentioned ${target.text} casually while we were walking back to the station.`,
      ];
      sentence = templates[Math.floor(Math.random() * templates.length)];
      units = await fallbackParseSentence(sentence);
    }

    // Pre-synthesize TTS audio using selected voice (or random voice from session voicePool)
    const speechSettings = this.getSettings();
    const chosenVoice = this.pickVoice(speechSettings, config);
    let audioBase64: string | undefined;
    try {
      if (chosenVoice) audioBase64 = await this.tts.synthesizeBase64(sentence, speechSettings.tts, chosenVoice);
    } catch (err) {
      console.warn('[Synthesis] TTS prefetch failed (will retry on demand):', err);
    }

    return {
      id: `drill_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      text: sentence,
      units,
      targetNormalizedList: [target.normalized],
      audioBase64,
      ttsProvider: chosenVoice?.provider,
      voiceId: chosenVoice?.id,
      mode: 'synthesis',
    };
  }

  async nextDrill(): Promise<DrillItem> {
    const revision = this.queueRevision;
    let item: DrillItem;
    if (this.queue.length > 0) {
      item = this.queue.shift()!;
    } else {
      item = await this.generateOne();
    }
    // Kick off async background refill without blocking
    if (revision === this.queueRevision) void this.refillQueue();
    return item;
  }

  async refillQueue(): Promise<void> {
    const revision = this.queueRevision;
    if (this.refillingRevision === revision) return;
    if (this.db.listWeaknesses().length === 0) return;

    this.refillingRevision = revision;
    try {
      while (this.queue.length < this.TARGET_QUEUE_SIZE) {
        if (this.db.listWeaknesses().length === 0) break;
        const item = await this.generateOne();
        if (revision !== this.queueRevision) return;
        this.queue.push(item);
      }
    } catch (err) {
      console.warn('[Synthesis] Prefetch stopped:', err);
    } finally {
      if (this.refillingRevision === revision) this.refillingRevision = undefined;
    }
  }
}
