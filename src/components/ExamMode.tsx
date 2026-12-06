import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Eye,
  EyeOff,
  ArrowRight,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  FilePlus2,
  Copy,
  Check,
  X,
  Loader2,
  ListChecks,
  Subtitles,
} from 'lucide-react';
import { DifficultyLevel, ExamQuestion, KeyBindings, RandomVoiceConfig, TTSSettings, TTSVoiceOption } from '../types';
import { formatKeyCode, formatPlaybackShortcut, matchesKeyBinding, matchesPlaybackShortcut } from '../utils/keymatch';
import { soundEngine } from '../utils/sound';
import { getVoiceForSpeaker, isVoiceEnabled, TTS_PROVIDER_LABELS, voiceKey } from '../utils/tts';
import { MaterialGeneratorModal } from './MaterialGeneratorModal';
import { ExamQuizStage } from './ExamQuizStage';
import { ExamQuestionEditor } from './ExamQuestionEditor';
import { formatExamQuestions, parseExamQuestionText } from '../utils/examQuestionText';
import { AudioRhythmOrb } from './AudioRhythmOrb';
import { LiveSubtitle } from './LiveSubtitle';
import type { DictionaryLookupHandler } from './DictionaryLookup';

export type SpeakerRole = 'W' | 'M' | 'default';

export interface ExamLine {
  id: string;
  sectionIndex: number;
  speaker: SpeakerRole;
  spokenText: string;
  rawLine: string;
}

export interface ExamSection {
  index: number;
  lines: ExamLine[];
}

export type ExamPhase =
  | 'ready'
  | 'intro_wait'
  | 'section_chime_wait'
  | 'playing'
  | 'line_gap'
  | 'think_pause'
  | 'finished';

interface ExamModeProps {
  difficulty: DifficultyLevel;
  onDifficultyChange: (difficulty: DifficultyLevel) => void;
  ttsSettings: TTSSettings;
  keybindings: KeyBindings;
  isActive: boolean;
  isModalOpen: boolean;
  onDictionaryLookup?: DictionaryLookupHandler;
  weaknessCount: number;
  resetSignal?: number;
  onOpenPromptSettings: () => void;
  onRandomVoiceChange?: (config: RandomVoiceConfig) => void;
}

const SAMPLE_EXAM_TEXT = [
  'W: Hey Jim, are you still heading upstate to visit your uncle this weekend?',
  'M: Actually, that fell through—he got called away on an urgent business trip. I was supposed to catch up with an old high school friend instead, but she had to push it to next month. So I ended up grabbing a last-minute ticket for the international robotics expo downtown.',
  '$',
  'W: Excuse me, does this train stop at Central Station?',
  "M: No, this is the express line. You'll need to get off at Platform No.4 and transfer to the local train.",
  '$',
  'Attention all passengers. The flight to Seattle has been moved to Gate 18 due to a minor schedule adjustment.',
].join('\n');

const SAMPLE_EXAM_QUESTIONS: ExamQuestion[] = [
  {
    id: 'sample_q1',
    sectionIndex: 0,
    number: 1,
    question: 'What will the man probably do this weekend?',
    options: [
      'Visit his uncle upstate.',
      'Catch up with an old friend.',
      'Go to a robotics expo downtown.',
    ],
    answer: 'C',
    explanation: '男士原本计划看望叔叔或见高中老友，但两者都因故取消，最后买了市中心国际机器人展的门票。',
    evidence:
      'So I ended up grabbing a last-minute ticket for the international robotics expo downtown.',
  },
  {
    id: 'sample_q2',
    sectionIndex: 1,
    number: 2,
    question: 'Where should the woman get off to transfer?',
    options: ['At Central Station.', 'At Platform No.4.', 'At the express terminal.'],
    answer: 'B',
    explanation: '男士表示这是不停中央车站的快车，女士需要在4号站台下车换乘慢车。',
    evidence: "You'll need to get off at Platform No.4 and transfer to the local train.",
  },
  {
    id: 'sample_q3',
    sectionIndex: 2,
    number: 3,
    question: 'What is the announcement mainly about?',
    options: [
      'A boarding gate change.',
      'A flight cancellation.',
      'A luggage claim notice.',
    ],
    answer: 'A',
    explanation: '广播通知飞往西雅图的航班因时刻微调改至18号登机口。',
    evidence: 'The flight to Seattle has been moved to Gate 18 due to a minor schedule adjustment.',
  },
];

const LINE_GAP_MS = 450;

export function parseExamScript(raw: string): ExamSection[] {
  const sections: ExamSection[] = [];
  let currentLines: ExamLine[] = [];
  let seq = 1;

  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (trimmed === '$') {
      if (currentLines.length > 0) {
        sections.push({ index: sections.length, lines: currentLines });
        currentLines = [];
      }
      continue;
    }

    const speakerMatch = trimmed.match(/^([WwMm])\s*[:：]\s*(.+)$/);
    let speaker: SpeakerRole = 'default';
    let spokenText = trimmed;

    if (speakerMatch) {
      speaker = speakerMatch[1].toUpperCase() === 'W' ? 'W' : 'M';
      spokenText = speakerMatch[2].trim();
    }

    if (!spokenText) continue;
    currentLines.push({
      id: `ex_${seq++}`,
      sectionIndex: sections.length,
      speaker,
      spokenText,
      rawLine: trimmed,
    });
  }

  if (currentLines.length > 0) {
    sections.push({ index: sections.length, lines: currentLines });
  }

  return sections;
}

export const ExamMode: React.FC<ExamModeProps> = ({
  difficulty,
  onDifficultyChange,
  ttsSettings,
  keybindings,
  isActive,
  isModalOpen,
  onDictionaryLookup,
  weaknessCount,
  resetSignal = 0,
  onOpenPromptSettings,
  onRandomVoiceChange,
}) => {
  const [rawText, setRawText] = useState('');
  const [questionText, setQuestionText] = useState('');
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [generatingQuestions, setGeneratingQuestions] = useState(false);
  const [questionGenError, setQuestionGenError] = useState<string | null>(null);
  const [abandonOpen, setAbandonOpen] = useState(false);
  const [previewLineId, setPreviewLineId] = useState<string | null>(null);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [scriptCopied, setScriptCopied] = useState(false);
  const [sections, setSections] = useState<ExamSection[] | null>(null);
  const [sectionIdx, setSectionIdx] = useState(0);
  const [lineIdx, setLineIdx] = useState(0);
  const [phase, setPhase] = useState<ExamPhase>('ready');
  const [isPaused, setIsPaused] = useState(false);
  const [showSubtitle, setShowSubtitle] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [countdownLabel, setCountdownLabel] = useState<string>('');
  const [countdownProgress, setCountdownProgress] = useState<number | null>(null);
  const [isSpeakingAudio, setIsSpeakingAudio] = useState(false);
  const [voiceCatalog, setVoiceCatalog] = useState<TTSVoiceOption[]>([]);
  const [randomVoiceEnabled, setRandomVoiceEnabled] = useState<boolean>(
    ttsSettings.examRandomVoice?.enabled ?? false
  );
  const [voicePool, setVoicePool] = useState<string[]>(ttsSettings.examRandomVoice?.voicePool ?? []);
  const playbackShortcut = formatPlaybackShortcut(keybindings.playPause);
  const rewindShortcut = formatKeyCode(keybindings.rewind);
  const hasExamVoice = Boolean(getVoiceForSpeaker(ttsSettings));

  const voices = useMemo(
    () => voiceCatalog.filter((v) => isVoiceEnabled(ttsSettings, v)),
    [voiceCatalog, ttsSettings]
  );
  const selectedPool = useMemo(
    () => voicePool.filter((key) => voices.some((v) => voiceKey(v) === key)),
    [voicePool, voices]
  );
  const activePool = useMemo(
    () => (selectedPool.length > 0 ? selectedPool : voices.slice(0, 3).map(voiceKey)),
    [selectedPool, voices]
  );

  useEffect(() => {
    let active = true;
    void window.echoAPI.tts
      .listVoices()
      .then((list) => {
        if (active) setVoiceCatalog(list);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // AI Format Converter mini-tool state
  const [formatterOpen, setFormatterOpen] = useState(false);
  const [formatterInput, setFormatterInput] = useState('');
  const [formatterOutput, setFormatterOutput] = useState('');
  const [formatterBusy, setFormatterBusy] = useState(false);
  const [formatterCopied, setFormatterCopied] = useState(false);
  const [formatterHint, setFormatterHint] = useState('');

  // Refs for rock-solid async playback & cancellation
  const runIdRef = useRef(0);
  const previewRequestRef = useRef(0);
  const questionRequestRef = useRef(0);
  const abandonDialogRef = useRef<HTMLDialogElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const ttsSettingsRef = useRef(ttsSettings);
  const activeSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const previewSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const audioCacheRef = useRef<Map<string, string>>(new Map());
  const sectionVoiceMapRef = useRef<Map<number, Partial<Record<SpeakerRole, { provider: TTSVoiceOption['provider']; id: string }>>>>(new Map());
  const randomVoiceEnabledRef = useRef(randomVoiceEnabled);
  randomVoiceEnabledRef.current = randomVoiceEnabled;
  const phaseRef = useRef<ExamPhase>('ready');
  const sectionIdxRef = useRef(0);
  const lineIdxRef = useRef(0);
  const isPausedRef = useRef(false);
  const pauseResumeResolverRef = useRef<(() => void) | null>(null);

  phaseRef.current = phase;
  sectionIdxRef.current = sectionIdx;
  lineIdxRef.current = lineIdx;
  isPausedRef.current = isPaused;
  ttsSettingsRef.current = ttsSettings;

  const assignSectionVoices = useCallback(
    (targetSections: ExamSection[]) => {
      const nextMap = new Map<number, Partial<Record<SpeakerRole, { provider: TTSVoiceOption['provider']; id: string }>>>();
      if (!randomVoiceEnabled || activePool.length === 0) {
        sectionVoiceMapRef.current = nextMap;
        return;
      }

      const poolSet = new Set(activePool);
      const poolVoices = voices.filter((v) => poolSet.has(voiceKey(v)));
      if (poolVoices.length === 0) {
        sectionVoiceMapRef.current = nextMap;
        return;
      }

      const femalePool = poolVoices.filter((v) => v.gender === 'Female');
      const malePool = poolVoices.filter((v) => v.gender === 'Male');
      const pickRandom = (candidates: TTSVoiceOption[], avoidKey?: string): TTSVoiceOption => {
        const filtered =
          avoidKey && candidates.length > 1
            ? candidates.filter((c) => voiceKey(c) !== avoidKey)
            : candidates;
        return filtered[Math.floor(Math.random() * filtered.length)];
      };

      let prevW: string | undefined;
      let prevM: string | undefined;
      let prevDefault: string | undefined;

      for (const sec of targetSections) {
        const wCand = femalePool.length > 0 ? femalePool : poolVoices;
        const wPick = pickRandom(wCand, prevW);
        prevW = voiceKey(wPick);

        const mCand = malePool.length > 0 ? malePool : poolVoices;
        const mPick = pickRandom(mCand, prevM);
        prevM = voiceKey(mPick);

        const dPick = pickRandom(poolVoices, prevDefault);
        prevDefault = voiceKey(dPick);

        nextMap.set(sec.index, {
          W: { provider: wPick.provider, id: wPick.id },
          M: { provider: mPick.provider, id: mPick.id },
          default: { provider: dPick.provider, id: dPick.id },
        });
      }

      sectionVoiceMapRef.current = nextMap;
    },
    [randomVoiceEnabled, activePool, voices]
  );

  const toggleExamPoolVoice = (key: string) => {
    let nextPool = activePool;
    if (activePool.includes(key)) {
      if (activePool.length > 1) {
        nextPool = activePool.filter((v) => v !== key);
      } else {
        return;
      }
    } else {
      nextPool = [...activePool, key];
    }
    setVoicePool(nextPool);
    onRandomVoiceChange?.({ enabled: randomVoiceEnabled, voicePool: nextPool });
  };

  const handleToggleExamRandomVoice = () => {
    const nextEnabled = !randomVoiceEnabled;
    setRandomVoiceEnabled(nextEnabled);
    onRandomVoiceChange?.({ enabled: nextEnabled, voicePool: activePool });
  };

  const handleSelectAllExamVoices = () => {
    const nextPool = voices.map(voiceKey);
    setVoicePool(nextPool);
    onRandomVoiceChange?.({ enabled: randomVoiceEnabled, voicePool: nextPool });
  };

  const fetchAudioForLine = useCallback(
    async (line: ExamLine): Promise<string | undefined> => {
      const settings = ttsSettingsRef.current;
      const sectionAssigned = randomVoiceEnabledRef.current
        ? sectionVoiceMapRef.current.get(line.sectionIndex)?.[line.speaker]
        : undefined;
      const voice = sectionAssigned ?? getVoiceForSpeaker(settings, line.speaker);
      if (!voice) return undefined;
      const key = `${voice.provider}|${voice.id}|${settings.rate}|${line.spokenText}`;
      const cached = audioCacheRef.current.get(key);
      if (cached) return cached;
      const base64 = await window.echoAPI.tts.synthesize(line.spokenText, voice);
      audioCacheRef.current.set(key, base64);
      return base64;
    },
    []
  );

  const attachAnalyser = useCallback(
    (audio: HTMLAudioElement): MediaElementAudioSourceNode | null => {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return null;
        if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
          audioCtxRef.current = new AudioCtx();
          analyserRef.current = null;
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          void ctx.resume();
        }
        if (!analyserRef.current) {
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 128;
          analyser.smoothingTimeConstant = 0.72;
          analyser.connect(ctx.destination);
          analyserRef.current = analyser;
        }
        const source = ctx.createMediaElementSource(audio);
        source.connect(analyserRef.current);
        return source;
      } catch {
        return null;
      }
    },
    []
  );

  // Stop any ongoing audio/timers cleanly
  const stopPreviewAudio = useCallback(() => {
    previewRequestRef.current++;
    if (previewSourceRef.current) {
      try {
        previewSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      previewSourceRef.current = null;
    }
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.onended = null;
      previewAudioRef.current.onerror = null;
      previewAudioRef.current = null;
    }
    setPreviewLineId(null);
  }, []);

  const abortPlayback = useCallback(() => {
    runIdRef.current++;
    if (activeSourceRef.current) {
      try {
        activeSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      activeSourceRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current = null;
    }
    stopPreviewAudio();
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeakingAudio(false);
    setCountdownLabel('');
    setCountdownProgress(null);
    if (pauseResumeResolverRef.current) {
      const res = pauseResumeResolverRef.current;
      pauseResumeResolverRef.current = null;
      res();
    }
  }, [stopPreviewAudio]);

  const handleResetToIntake = useCallback(() => {
    questionRequestRef.current++;
    setGeneratingQuestions(false);
    setQuestionGenError(null);
    setAbandonOpen(false);
    abortPlayback();
    setSections(null);
    setSectionIdx(0);
    setLineIdx(0);
    setPhase('ready');
    setIsPaused(false);
    setShowTranscript(false);
  }, [abortPlayback]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      abortPlayback();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
      }
      audioCtxRef.current = null;
      analyserRef.current = null;
    };
  }, [abortPlayback]);

  // Background prefetch all lines in upcoming sections
  useEffect(() => {
    if (!sections || sections.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const sec of sections) {
        for (const line of sec.lines) {
          if (cancelled) return;
          try {
            await fetchAudioForLine(line);
          } catch {
            // ignore prefetch error; will retry on playback
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sections, fetchAudioForLine]);

  /** Pausable sleep with smooth countdown label support */
  const pausableWait = useCallback(
    async (totalMs: number, runId: number, labelPrefix?: string): Promise<boolean> => {
      let remaining = Math.max(0, totalMs);
      const step = 50;

      while (remaining > 0) {
        if (runIdRef.current !== runId) return false;

        if (isPausedRef.current) {
          if (labelPrefix) {
            setCountdownLabel(`${labelPrefix}（已暂停 ${(remaining / 1000).toFixed(1)}s）`);
          }
          await new Promise<void>((resolve) => {
            pauseResumeResolverRef.current = resolve;
          });
          if (runIdRef.current !== runId) return false;
          continue;
        }

        if (labelPrefix) {
          setCountdownLabel(`${labelPrefix} ${(remaining / 1000).toFixed(1)}s`);
          setCountdownProgress(totalMs > 0 ? Math.max(0, Math.min(1, remaining / totalMs)) : 0);
        }

        const chunk = Math.min(step, remaining);
        await new Promise((r) => setTimeout(r, chunk));
        if (!isPausedRef.current) {
          remaining -= chunk;
        }
      }
      if (runIdRef.current !== runId) return false;
      setCountdownLabel('');
      setCountdownProgress(null);
      return true;
    },
    []
  );

  /** Play one line's TTS audio with pause/resume support */
  const playLineAudio = useCallback(
    async (line: ExamLine, runId: number): Promise<boolean> => {
      try {
        const src = await fetchAudioForLine(line);
        if (runIdRef.current !== runId) return false;
        if (!src) return true;

        return await new Promise<boolean>((resolve) => {
          const audio = new Audio(src);
          audioRef.current = audio;
          const source = attachAnalyser(audio);
          activeSourceRef.current = source;

          const finish = (ok: boolean) => {
            if (activeSourceRef.current === source) {
              try {
                source?.disconnect();
              } catch {
                // ignore
              }
              activeSourceRef.current = null;
            }
            if (audioRef.current === audio) audioRef.current = null;
            if (runIdRef.current === runId) setIsSpeakingAudio(false);
            resolve(ok && runIdRef.current === runId);
          };

          audio.onended = () => finish(true);
          audio.onerror = () => finish(true);

          // If paused right before starting, wait for resume
          const startPlay = async () => {
            while (isPausedRef.current) {
              if (runIdRef.current !== runId) return finish(false);
              await new Promise<void>((res) => {
                pauseResumeResolverRef.current = res;
              });
            }
            if (runIdRef.current !== runId) return finish(false);
            setIsSpeakingAudio(true);
            try {
              await audio.play();
            } catch {
              finish(true);
            }
          };

          void startPlay();
        });
      } catch {
        // Fallback Web Speech API if network TTS fails
        if (runIdRef.current !== runId) return false;
        if (!getVoiceForSpeaker(ttsSettingsRef.current, line.speaker)) return true;
        return await new Promise<boolean>((resolve) => {
          if (!('speechSynthesis' in window)) return resolve(true);
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(line.spokenText);
          utter.lang = 'en-US';
          utter.onstart = () => {
            if (runIdRef.current === runId) setIsSpeakingAudio(true);
          };
          const finish = () => {
            const active = runIdRef.current === runId;
            if (active) setIsSpeakingAudio(false);
            resolve(active);
          };
          utter.onend = finish;
          utter.onerror = finish;
          window.speechSynthesis.speak(utter);
        });
      }
    },
    [fetchAudioForLine, attachAnalyser]
  );

  /**
   * Master continuous playback runner starting from `(startSectionIdx, startLineIdx)`.
   * - `entryCue === 'double_intro'`: plays the 2-pulse start cue + 3s prep wait before section 0
   * - `entryCue === 'section_chime'`: plays the single section chime + reaction pause (used on R rewind / K skip)
   * - `entryCue === 'none'`: zero-delay immediate playback of the target single line (used on Ctrl+R)
   */
  const runFromSection = useCallback(
    async (
      targetSections: ExamSection[],
      startSectionIdx: number,
      entryCue: 'double_intro' | 'section_chime' | 'none',
      startLineIdx = 0
    ) => {
      if (!getVoiceForSpeaker(ttsSettingsRef.current)) return;
      abortPlayback();
      const runId = ++runIdRef.current;
      setIsPaused(false);
      isPausedRef.current = false;

      const thinkMs = Math.round((ttsSettings.examThinkPauseSec ?? 3.5) * 1000);
      const reactMs = Math.round((ttsSettings.examReactPauseSec ?? 1.2) * 1000);
      const waitAfterChime = async (label: string) => {
        const chimeMs = soundEngine.playSectionChime();
        if (!(await pausableWait(chimeMs, runId))) return false;
        return pausableWait(reactMs, runId, label);
      };

      for (let sIdx = startSectionIdx; sIdx < targetSections.length; sIdx++) {
        if (runIdRef.current !== runId) return;
        const sec = targetSections[sIdx];
        setSectionIdx(sIdx);
        sectionIdxRef.current = sIdx;

        const firstLine = sIdx === startSectionIdx ? Math.min(startLineIdx, sec.lines.length - 1) : 0;
        setLineIdx(firstLine);
        lineIdxRef.current = firstLine;

        // Play entry cue on first section of this run (skipped when entryCue === 'none')
        if (sIdx === startSectionIdx && entryCue !== 'none') {
          if (entryCue === 'double_intro') {
            setPhase('intro_wait');
            soundEngine.playExamStartDoubleTone();
            const ok = await pausableWait(3000, runId, '请准备试卷，即将开始');
            if (!ok) return;
          } else {
            setPhase('section_chime_wait');
            const ok = await waitAfterChime('准备进入本段');
            if (!ok) return;
          }
        }

        // Play each dialogue line inside the section
        for (let lIdx = firstLine; lIdx < sec.lines.length; lIdx++) {
          if (runIdRef.current !== runId) return;
          setLineIdx(lIdx);
          lineIdxRef.current = lIdx;
          setPhase('playing');
          const ok = await playLineAudio(sec.lines[lIdx], runId);
          if (!ok) return;

          // Natural brief pause between lines in the same section
          if (lIdx < sec.lines.length - 1) {
            setPhase('line_gap');
            const gapOk = await pausableWait(LINE_GAP_MS, runId);
            if (!gapOk) return;
          }
        }

        // End of section: if there is a next section, perform Think Pause -> Chime -> Reaction Pause
        if (sIdx < targetSections.length - 1) {
          setPhase('think_pause');
          const thinkOk = await pausableWait(thinkMs, runId, '思考时间');
          if (!thinkOk) return;

          // Advance section index as the chime rings for the upcoming section
          const nextIdx = sIdx + 1;
          setSectionIdx(nextIdx);
          sectionIdxRef.current = nextIdx;
          setLineIdx(0);
          lineIdxRef.current = 0;
          setPhase('section_chime_wait');
          const reactOk = await waitAfterChime('下一段即将开始');
          if (!reactOk) return;
        }
      }

      if (runIdRef.current !== runId) return;
      setPhase('finished');
      soundEngine.playComplete();
    },
    [
      abortPlayback,
      pausableWait,
      playLineAudio,
      ttsSettings.examThinkPauseSec,
      ttsSettings.examReactPauseSec,
    ]
  );

  const handleTogglePlayPause = useCallback(() => {
    if (!sections || sections.length === 0) return;

    if (phaseRef.current === 'ready' || phaseRef.current === 'finished') {
      void runFromSection(sections, 0, 'double_intro');
      return;
    }

    if (!isPausedRef.current) {
      // Pause
      isPausedRef.current = true;
      setIsPaused(true);
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
        setIsSpeakingAudio(false);
      }
    } else {
      // Resume
      isPausedRef.current = false;
      setIsPaused(false);
      if (audioRef.current && audioRef.current.paused && !audioRef.current.ended) {
        setIsSpeakingAudio(true);
        void audioRef.current.play();
      }
      if (pauseResumeResolverRef.current) {
        const res = pauseResumeResolverRef.current;
        pauseResumeResolverRef.current = null;
        res();
      }
    }
  }, [sections, runFromSection]);

  /**
   * Smart R rewind:
   * - If pressed during the reaction wait right after a section chime (`section_chime_wait`),
   *   steps back to the PREVIOUS section's chime (if sectionIdx > 0).
   * - Otherwise rewinds to the CURRENT section's chime.
   */
  const handleRewindR = useCallback(() => {
    if (!sections || sections.length === 0) return;
    if (phaseRef.current === 'ready') return;

    let targetIdx = sectionIdxRef.current;
    if (
      (phaseRef.current === 'section_chime_wait' || phaseRef.current === 'intro_wait') &&
      targetIdx > 0
    ) {
      targetIdx = targetIdx - 1;
    }
    void runFromSection(sections, targetIdx, 'section_chime');
  }, [sections, runFromSection]);

  /** K key: skip the current section and jump directly to the next section's chime */
  const handleSkipSectionK = useCallback(() => {
    if (!sections || sections.length === 0) return;
    if (phaseRef.current === 'ready' || phaseRef.current === 'finished') return;

    const nextIdx = sectionIdxRef.current + 1;
    if (nextIdx < sections.length) {
      void runFromSection(sections, nextIdx, 'section_chime');
    } else {
      abortPlayback();
      setPhase('finished');
      soundEngine.playComplete();
    }
  }, [sections, runFromSection, abortPlayback]);

  /** Ctrl+K: skip ONLY the current single line immediately (no chime/wait inside the same section) */
  const handleSkipLineCtrlK = useCallback(() => {
    if (!sections || sections.length === 0) return;
    if (phaseRef.current === 'ready' || phaseRef.current === 'finished') return;

    const sIdx = sectionIdxRef.current;
    const sec = sections[sIdx];
    const nextLineIdx = lineIdxRef.current + 1;

    if (sec && nextLineIdx < sec.lines.length) {
      void runFromSection(sections, sIdx, 'none', nextLineIdx);
    } else if (sIdx + 1 < sections.length) {
      void runFromSection(sections, sIdx + 1, 'section_chime', 0);
    } else {
      abortPlayback();
      setPhase('finished');
      soundEngine.playComplete();
    }
  }, [sections, runFromSection, abortPlayback]);

  /** Ctrl+R: instant zero-delay replay of ONLY the current single line (never steps back on rapid press) */
  const handleReplayLineCtrlR = useCallback(() => {
    if (!sections || sections.length === 0) return;
    if (phaseRef.current === 'ready') return;
    const sIdx = Math.min(sectionIdxRef.current, sections.length - 1);
    const lIdx = Math.min(lineIdxRef.current, sections[sIdx].lines.length - 1);
    void runFromSection(sections, sIdx, 'none', lIdx);
  }, [sections, runFromSection]);

  const handlePauseAudio = useCallback(() => {
    if (phaseRef.current === 'ready' || phaseRef.current === 'finished') return;
    if (!isPausedRef.current) {
      isPausedRef.current = true;
      setIsPaused(true);
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
        setIsSpeakingAudio(false);
      }
    }
  }, []);

  const lookupSubtitleWord: DictionaryLookupHandler | undefined = onDictionaryLookup && ((word) => {
    handlePauseAudio();
    onDictionaryLookup(word);
  });

  const handlePlaySection = useCallback(
    (targetIdx: number) => {
      if (!sections || sections.length === 0) return;
      const clamped = Math.max(0, Math.min(sections.length - 1, targetIdx));
      void runFromSection(sections, clamped, 'section_chime', 0);
    },
    [sections, runFromSection]
  );

  const handlePlaySingleLine = useCallback(
    async (line: ExamLine) => {
      handlePauseAudio();
      stopPreviewAudio();
      const requestId = previewRequestRef.current;
      setPreviewLineId(line.id);
      try {
        const src = await fetchAudioForLine(line);
        if (requestId !== previewRequestRef.current) return;
        if (!src) {
          stopPreviewAudio();
          return;
        }
        const audio = new Audio(src);
        previewAudioRef.current = audio;
        const source = attachAnalyser(audio);
        previewSourceRef.current = source;
        const cleanupPreview = () => {
          if (previewSourceRef.current === source) {
            try {
              source?.disconnect();
            } catch {
              // ignore
            }
            previewSourceRef.current = null;
          }
          if (previewAudioRef.current === audio) {
            previewAudioRef.current = null;
            setPreviewLineId(null);
          }
        };
        audio.onended = cleanupPreview;
        audio.onerror = cleanupPreview;
        await audio.play();
      } catch {
        if (requestId === previewRequestRef.current) stopPreviewAudio();
      }
    },
    [fetchAudioForLine, handlePauseAudio, stopPreviewAudio, attachAnalyser]
  );

  const isAnyModalOpen = isModalOpen || generatorOpen || formatterOpen || abandonOpen;

  useEffect(() => {
    if (abandonOpen) abandonDialogRef.current?.showModal();
  }, [abandonOpen]);

  const dismissAbandonDialog = () => {
    abandonDialogRef.current?.close();
    setAbandonOpen(false);
  };

  // Soft-reset back to intake screen (preserving rawText & questions!) when double-clicking top Exam tab
  useEffect(() => {
    if (resetSignal === 0) return;
    handleResetToIntake();
  }, [resetSignal, handleResetToIntake]);

  // Auto-pause (without losing script, sections, or quiz answers) when switching away to another tab
  useEffect(() => {
    if (!isActive) {
      stopPreviewAudio();
      if (phaseRef.current !== 'ready' && phaseRef.current !== 'finished' && !isPausedRef.current) {
        isPausedRef.current = true;
        setIsPaused(true);
        if (audioRef.current && !audioRef.current.paused) {
          audioRef.current.pause();
          setIsSpeakingAudio(false);
        }
      }
    }
  }, [isActive, stopPreviewAudio]);

  // Local keyboard shortcuts in Exam Mode
  useEffect(() => {
    if (!isActive || isAnyModalOpen || !sections) return;

    const skipCode = keybindings.skip.split('+').pop() || 'KeyK';
    const onKeyDown = (event: KeyboardEvent) => {
      if (!document.hasFocus() || event.isComposing) return;
      const target = event.target;
      if (target instanceof HTMLElement &&
          (target.isContentEditable || target.closest('input, textarea, select'))) return;

      let action: (() => void) | undefined;
      if (
        matchesKeyBinding(event, keybindings.replay) ||
        matchesKeyBinding(event, keybindings.playFromStart)
      ) {
        action = handleReplayLineCtrlR;
      } else if (matchesKeyBinding(event, keybindings.rewind)) {
        action = handleRewindR;
      } else if (matchesPlaybackShortcut(event, keybindings.playPause)) {
        action = handleTogglePlayPause;
      } else if (event.code === skipCode) {
        action = event.ctrlKey || event.metaKey ? handleSkipLineCtrlK : handleSkipSectionK;
      }
      if (!action) return;

      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) action();
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    isActive,
    isAnyModalOpen,
    sections,
    keybindings.playPause,
    keybindings.playFromStart,
    keybindings.replay,
    keybindings.rewind,
    keybindings.skip,
    handleReplayLineCtrlR,
    handleRewindR,
    handleTogglePlayPause,
    handleSkipSectionK,
    handleSkipLineCtrlK,
  ]);

  const previewParsed = useMemo(() => parseExamScript(rawText), [rawText]);

  const questionDraft = useMemo(() => {
    try {
      const parsed = parseExamQuestionText(questionText);
      const invalid = parsed.find((question) => question.sectionIndex >= previewParsed.length);
      return {
        questions: parsed,
        error: invalid ? `第 ${invalid.number} 题指定的第 ${invalid.sectionIndex + 1} 段不在当前听力稿中。` : undefined,
      };
    } catch (error) {
      return { questions: [], error: error instanceof Error ? error.message : '试题格式有误。' };
    }
  }, [questionText, previewParsed.length]);

  const handleLoadScript = () => {
    if (previewParsed.length === 0 || questionDraft.error) return;
    abortPlayback();
    assignSectionVoices(previewParsed);
    setQuestions(questionDraft.questions);
    setSections(previewParsed);
    setSectionIdx(0);
    setLineIdx(0);
    setPhase('ready');
    setIsPaused(false);
    setShowTranscript(false);
  };

  const handleResetPlayback = useCallback(() => {
    abortPlayback();
    setSectionIdx(0);
    setLineIdx(0);
    setPhase('ready');
    setIsPaused(false);
    setShowTranscript(false);
  }, [abortPlayback]);

  const handleGenerateQuestionsForCurrent = async () => {
    const targetText = rawText.trim();
    if (!targetText || generatingQuestions) return;
    const requestId = ++questionRequestRef.current;
    setGeneratingQuestions(true);
    setQuestionGenError(null);
    try {
      const res = await window.echoAPI.llm.generateExamQuestions(targetText, difficulty);
      if (requestId !== questionRequestRef.current) return;
      if (!res.questions.length) throw new Error('没有生成可用的题目，请重试。');
      setQuestionText(formatExamQuestions(res.questions));
      soundEngine.playSubmit();
      if (sections) handleResetToIntake();
    } catch (err: any) {
      if (requestId === questionRequestRef.current) {
        setQuestionGenError(err?.message || '配题失败，请检查模型连接');
      }
    } finally {
      if (requestId === questionRequestRef.current) setGeneratingQuestions(false);
    }
  };

  const handleRunFormatter = async () => {
    if (!formatterInput.trim() || formatterBusy) return;
    setFormatterBusy(true);
    setFormatterCopied(false);
    setFormatterHint('');
    try {
      const res = await window.echoAPI.llm.formatExamScript(formatterInput);
      setFormatterOutput(res.formatted);
      setFormatterHint(
        res.usedFallback ? '已通过智能规则无损转换完成' : '已通过本地 AI 转换完成'
      );
      soundEngine.playSelect();
    } catch {
      setFormatterHint('转换失败，请检查输入内容');
    } finally {
      setFormatterBusy(false);
    }
  };

  const handleCopyFormatted = async () => {
    if (!formatterOutput.trim()) return;
    try {
      await navigator.clipboard.writeText(formatterOutput);
      setFormatterCopied(true);
      soundEngine.playSelect();
      setTimeout(() => setFormatterCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleApplyFormatted = () => {
    if (!formatterOutput.trim()) return;
    setRawText(formatterOutput);
    setQuestionGenError(null);
    setFormatterOpen(false);
    soundEngine.playSubmit();
  };

  const handleMaterialGenerated = (text: string, generatedQuestions?: ExamQuestion[]) => {
    handleResetToIntake();
    setRawText(text);
    setQuestionText(formatExamQuestions(generatedQuestions ?? []));
    setQuestionGenError(null);
  };

  const handleCopyScript = async () => {
    if (!rawText.trim()) return;
    try {
      await navigator.clipboard.writeText(rawText);
      setScriptCopied(true);
      soundEngine.playSelect();
      setTimeout(() => setScriptCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const generatorModal = (
    <MaterialGeneratorModal
      open={generatorOpen}
      mode="exam"
      difficulty={difficulty}
      onDifficultyChange={onDifficultyChange}
      weaknessCount={weaknessCount}
      onClose={() => setGeneratorOpen(false)}
      onGenerated={handleMaterialGenerated}
      onOpenPromptSettings={onOpenPromptSettings}
    />
  );

  // 1. Intake View
  if (!sections) {
    const totalLines = previewParsed.reduce((sum, s) => sum + s.lines.length, 0);
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-4">
        <div className="m-auto w-full max-w-2xl shrink-0 rounded-xl bg-[#14161B] border border-white/[0.08] p-6">
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <h2 className="text-[16px] font-semibold text-zinc-100 tracking-tight">
                实战听力导入
              </h2>
              <p className="text-[12.5px] text-zinc-400 mt-1">
                <code className="text-emerald-300/90 font-mono">W:</code> 女声、
                <code className="text-sky-300/90 font-mono">M:</code> 男声，单独一行{' '}
                <code className="text-amber-300/90 font-mono">$</code> 分段并响起提示音。
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={generatingQuestions}
                onClick={() => setGeneratorOpen(true)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/18 border border-emerald-500/25 text-[12px] text-emerald-300 transition-colors cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                生成材料与题目
              </button>
              <button
                type="button"
                disabled={generatingQuestions}
                onClick={() => {
                  setFormatterOpen(true);
                  setFormatterCopied(false);
                  setFormatterHint('');
                }}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12px] text-zinc-300 transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-400" />
                格式整理
              </button>
              <button
                type="button"
                disabled={generatingQuestions}
                onClick={() => {
                  setRawText(SAMPLE_EXAM_TEXT);
                  setQuestionText(formatExamQuestions(SAMPLE_EXAM_QUESTIONS));
                  setQuestionGenError(null);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12px] text-zinc-300 transition-colors cursor-pointer"
              >
                填入示例
              </button>
            </div>
          </div>

          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-zinc-200">材料</span>
            <button
              type="button"
              onClick={() => void handleCopyScript()}
              disabled={!rawText.trim() || generatingQuestions}
              className="flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {scriptCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {scriptCopied ? '已复制' : '复制材料'}
            </button>
          </div>
          <textarea
            aria-label="听力原稿"
            disabled={generatingQuestions}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={`W: Hey Jim, are you still heading upstate?\nM: Actually, that fell through...\n$\nW: Next dialogue section...`}
            rows={9}
            className="w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] focus:border-emerald-500/50 focus:outline-none px-3.5 py-3 text-[13.5px] leading-relaxed text-zinc-100 placeholder:text-zinc-600 resize-none font-mono select-text transition-colors"
          />

          {questionGenError && (
            <p role="alert" className="mt-2.5 text-[12px] text-amber-300">
              {questionGenError}
            </p>
          )}

          <ExamQuestionEditor
            text={questionText}
            error={questionDraft.error}
            disabled={generatingQuestions}
            onChange={setQuestionText}
          />

          {/* Per-section Random Speaker Pool */}
          <div className="mt-3.5 rounded-lg border border-white/[0.07] bg-[#0D0E11] px-4 py-3 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div id="exam-random-voice-label" className="text-[12.5px] font-medium text-zinc-200">
                  分段随机发言人
                </div>
                <div className="text-[11px] text-zinc-500 mt-0.5">
                  {voices.length === 0
                    ? '请先在语音设置中启用音色'
                    : randomVoiceEnabled
                      ? `已选 ${activePool.length} 位发音人，同段对话保持一致，切换下一段时随机换人`
                      : '关闭时固定使用语音设置中的默认 W / M 发音人'}
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-labelledby="exam-random-voice-label"
                aria-checked={randomVoiceEnabled}
                disabled={voices.length === 0 || generatingQuestions}
                onClick={handleToggleExamRandomVoice}
                className={`w-10 h-5.5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 disabled:opacity-50 ${
                  randomVoiceEnabled ? 'bg-emerald-500' : 'bg-zinc-700'
                }`}
              >
                <div
                  className={`w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                    randomVoiceEnabled ? 'translate-x-4.5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {randomVoiceEnabled && voices.length > 0 && (
              <div className="pt-2.5 border-t border-white/[0.06] space-y-2">
                <div className="flex items-center justify-between text-[11px] text-zinc-500">
                  <span>选择参与抽选的发音人（男女声将按 W/M 自动匹配）</span>
                  <button
                    type="button"
                    onClick={handleSelectAllExamVoices}
                    className="text-emerald-400 hover:text-emerald-300 cursor-pointer"
                  >
                    全选
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto pr-1">
                  {voices.map((v) => {
                    const key = voiceKey(v);
                    const active = activePool.includes(key);
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => toggleExamPoolVoice(key)}
                        className={`flex items-center justify-between px-2.5 py-1.5 rounded-md border text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-emerald-500/10 border-emerald-500/40 text-zinc-100'
                            : 'bg-[#14161B] border-white/[0.07] text-zinc-400 hover:border-white/[0.14] hover:text-zinc-200'
                        }`}
                      >
                        <div className="min-w-0 pr-2">
                          <div className="text-[11.5px] font-medium truncate">{v.label}</div>
                          <div className="text-[10px] font-mono text-zinc-500">
                            {TTS_PROVIDER_LABELS[v.provider]} · {v.accent} · {v.gender === 'Female' ? '女声' : '男声'}
                          </div>
                        </div>
                        <span
                          className={`w-3.5 h-3.5 rounded-[4px] flex items-center justify-center border shrink-0 ${
                            active
                              ? 'bg-emerald-500 border-emerald-400 text-[#07130E]'
                              : 'border-white/[0.15]'
                          }`}
                        >
                          {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-2 text-[12px] text-zinc-500 tabular-nums">
              <span>
                已识别{' '}
                <span className="text-zinc-300 font-mono">{previewParsed.length}</span> 段 ·{' '}
                <span className="text-zinc-300 font-mono">{totalLines}</span> 句
              </span>
              {questionText.trim() && (
                <>
                  {!questionDraft.error && (
                    <span className="text-emerald-400/90">
                      已识别 <span className="font-mono">{questionDraft.questions.length}</span> 题
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setQuestionText('')}
                    className="text-[11px] text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
                  >
                    清除题目
                  </button>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              {previewParsed.length > 0 && !questionText.trim() && (
                <button
                  type="button"
                  disabled={generatingQuestions}
                  onClick={() => void handleGenerateQuestionsForCurrent()}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] disabled:opacity-50 border border-white/[0.09] text-[12.5px] text-zinc-200 transition-colors cursor-pointer disabled:cursor-wait"
                >
                  {generatingQuestions ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                      <span>正在配题…</span>
                    </>
                  ) : (
                    <>
                      <ListChecks className="w-3.5 h-3.5 text-emerald-400" />
                      <span>AI 配题</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={handleLoadScript}
                disabled={previewParsed.length === 0 || Boolean(questionDraft.error) || generatingQuestions}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-[#07130E] font-medium text-[13px] transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <span>{questionText.trim() ? '进入沉浸答题' : '进入实战台'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Exam Transcript Format Converter Modal */}
        {formatterOpen && (
          <div
            onClick={() => setFormatterOpen(false)}
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-6"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl max-h-[86vh] rounded-xl bg-[#14161B] border border-white/[0.09] shadow-[0_20px_60px_rgba(0,0,0,0.6)] flex flex-col overflow-hidden"
            >
              <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
                <div>
                  <div className="text-[14px] font-semibold text-zinc-100">
                    听力文本格式整理
                  </div>
                  <div className="text-[11.5px] text-zinc-500 mt-0.5">
                    去除 Text 1 / Text 2 等标题噪声，自动插入 $ 分段并规范 W:/M: 前缀
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setFormatterOpen(false)}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[12px] text-zinc-400">原始文本</label>
                  <textarea
                    value={formatterInput}
                    onChange={(e) => setFormatterInput(e.target.value)}
                    placeholder={`直接粘贴原始文本，例如：\nText 1\nW: Hey Jim...\nM: Actually...\n\nText 2\nW: Dad, it's already Thursday...`}
                    rows={12}
                    className="flex-1 w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] focus:border-emerald-500/50 focus:outline-none px-3.5 py-3 text-[13px] leading-relaxed text-zinc-200 placeholder:text-zinc-600 resize-none font-mono select-text"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[12px] text-zinc-400">整理结果（可直接微调）</label>
                    {formatterHint && (
                      <span className="text-[11px] text-emerald-400/90">{formatterHint}</span>
                    )}
                  </div>
                  <textarea
                    value={formatterOutput}
                    onChange={(e) => setFormatterOutput(e.target.value)}
                    placeholder="点击下方「开始整理」后，标准 W: / M: / $ 格式将显示在此处…"
                    rows={12}
                    className="flex-1 w-full rounded-lg bg-[#0D0E11] border border-white/[0.08] focus:border-emerald-500/50 focus:outline-none px-3.5 py-3 text-[13px] leading-relaxed text-emerald-100/90 placeholder:text-zinc-600 resize-none font-mono select-text"
                  />
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-white/[0.07] flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => void handleRunFormatter()}
                  disabled={!formatterInput.trim() || formatterBusy}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] disabled:opacity-40 border border-white/[0.1] text-[12.5px] font-medium text-zinc-100 transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  {formatterBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                  ) : (
                    <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  <span>{formatterBusy ? '正在整理…' : '开始整理'}</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyFormatted()}
                    disabled={!formatterOutput.trim()}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-40 border border-white/[0.08] text-[12.5px] text-zinc-200 transition-colors cursor-pointer disabled:cursor-not-allowed"
                  >
                    {formatterCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-300">已复制</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-zinc-400" />
                        <span>复制</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleApplyFormatted}
                    disabled={!formatterOutput.trim()}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-[#07130E] font-medium text-[12.5px] transition-colors cursor-pointer disabled:cursor-not-allowed"
                  >
                    <span>直接填入</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
        {generatorModal}
      </div>
    );
  }

  // 2A. Immersive Answering & Grading Stage (when questions are available)
  if (questions.length > 0) {
    return (
      <>
        <ExamQuizStage
          sections={sections}
          questions={questions}
          sectionIdx={sectionIdx}
          lineIdx={lineIdx}
          phase={phase}
          isPaused={isPaused}
          isSpeakingAudio={isSpeakingAudio}
          countdownLabel={countdownLabel}
          countdownProgress={countdownProgress}
          playbackShortcut={playbackShortcut}
          hasExamVoice={hasExamVoice}
          rewindShortcut={rewindShortcut}
          analyserRef={analyserRef}
          audioRef={audioRef}
          showTranscript={showTranscript}
          isInputBlocked={!isActive || isAnyModalOpen}
          onDictionaryLookup={lookupSubtitleWord}
          previewLineId={previewLineId}
          onToggleTranscript={() => setShowTranscript((v) => !v)}
          onTogglePlayPause={handleTogglePlayPause}
          onSkipSectionK={handleSkipSectionK}
          onPlaySection={handlePlaySection}
          onPlaySingleLine={(ln) => void handlePlaySingleLine(ln)}
          onPauseAudio={handlePauseAudio}
          onResetPlayback={handleResetPlayback}
          onBackToEdit={handleResetToIntake}
          onAbandon={() => setAbandonOpen(true)}
          onOpenGenerator={() => setGeneratorOpen(true)}
        />
        {abandonOpen && (
          <dialog
            ref={abandonDialogRef}
            aria-labelledby="abandon-exam-title"
            aria-describedby="abandon-exam-description"
            onCancel={(event) => {
              event.preventDefault();
              dismissAbandonDialog();
            }}
            className="m-auto w-full max-w-sm rounded-xl border border-white/[0.1] bg-[#14161B] p-5 text-zinc-100 backdrop:bg-black/65"
          >
            <h2 id="abandon-exam-title" className="text-[15px] font-semibold">放弃本次试题？</h2>
            <p id="abandon-exam-description" className="mt-2 text-[13px] text-zinc-400">
              本次答案会清空，听力稿和题目会保留。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={dismissAbandonDialog}
                className="cursor-pointer rounded-lg border border-white/[0.08] px-3 py-1.5 text-[12px] text-zinc-300 hover:bg-white/[0.06]"
              >
                继续答题
              </button>
              <button
                type="button"
                onClick={handleResetToIntake}
                className="cursor-pointer rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[12px] text-rose-300 hover:bg-rose-500/20"
              >
                确认放弃
              </button>
            </div>
          </dialog>
        )}
        {generatorModal}
      </>
    );
  }

  // 2B. Classic Audio-Only Exam Stage View
  const currentSection = sections[sectionIdx] || sections[0];
  const currentLine = currentSection?.lines[lineIdx];
  const progressPct = Math.round(((sectionIdx + (phase === 'finished' ? 1 : 0)) / sections.length) * 100);

  const statusText = (() => {
    if (!hasExamVoice) return '请先在设置中启用音色';
    if (phase === 'ready') return '就绪 · 请手动开始（开始前会有两下提示音）';
    if (phase === 'finished') return '全部段落已播放完成';
    if (isPaused) return countdownLabel || '已暂停';
    if (countdownLabel) return countdownLabel;
    if (phase === 'playing') {
      if (currentLine?.speaker === 'W') return 'W · 女声朗读中';
      if (currentLine?.speaker === 'M') return 'M · 男声朗读中';
      return '默认音色朗读中';
    }
    return '播放中';
  })();

  return (
    <div className="flex-1 flex flex-col items-center justify-between px-8 pb-5 pt-4 overflow-hidden">
      {/* Top Progress & Controls Bar */}
      <div className="w-full max-w-4xl flex flex-col gap-2.5">
        <div className="flex items-center justify-between text-[12px] text-zinc-500">
          <div className="flex items-center gap-2.5">
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-[11px] font-medium">
              实战模式
            </span>
            <span className="font-mono text-zinc-400 tabular-nums">
              第 {Math.min(sectionIdx + 1, sections.length)} / {sections.length} 段
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={generatingQuestions}
              onClick={() => void handleGenerateQuestionsForCurrent()}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 hover:bg-emerald-500/18 disabled:opacity-50 border border-emerald-500/25 text-emerald-300 transition-colors cursor-pointer disabled:cursor-wait"
            >
              {generatingQuestions ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ListChecks className="w-3.5 h-3.5" />
              )}
              <span>{generatingQuestions ? '正在配题…' : 'AI 配题'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSubtitle((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border transition-colors cursor-pointer ${
                showSubtitle
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-[#14161B] hover:bg-[#1B1E25] border-white/[0.08] text-zinc-300'
              }`}
            >
              <Subtitles className="w-3.5 h-3.5" />
              <span>{showSubtitle ? '隐藏字幕' : '实时字幕'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowTranscript((v) => !v)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#14161B] hover:bg-[#1B1E25] border border-white/[0.08] text-zinc-300 transition-colors cursor-pointer"
            >
              {showTranscript ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showTranscript ? '隐藏原稿' : '查看原稿'}</span>
            </button>
            <button
              type="button"
              onClick={handleResetToIntake}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>重新导入</span>
            </button>
          </div>
        </div>

        {/* Slim Section Progress Bar */}
        <div className="h-[3px] rounded-full bg-white/[0.06] overflow-hidden">
          <div
            className="h-full rounded-full bg-emerald-500/85 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        {questionGenError && <p role="alert" className="text-[12px] text-amber-300">{questionGenError}</p>}
      </div>

      {/* Main Center Stage */}
      <div className="relative flex-1 w-full max-w-4xl flex flex-col items-center justify-center gap-4 my-4 overflow-hidden">
        <div className="w-full max-w-xl rounded-xl bg-[#14161B] border border-white/[0.08] px-8 py-8 flex flex-col items-center gap-6">
          {/* Speaker & Phase Indicator */}
          <div className="flex items-center gap-2">
            {phase === 'playing' && currentLine && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono border ${
                  currentLine.speaker === 'W'
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                    : currentLine.speaker === 'M'
                    ? 'bg-sky-500/10 border-sky-500/25 text-sky-300'
                    : 'bg-white/[0.05] border-white/[0.1] text-zinc-300'
                }`}
              >
                {currentLine.speaker === 'default' ? 'DEFAULT' : currentLine.speaker}
              </span>
            )}
            <span className="text-[13px] text-zinc-400 tabular-nums">{statusText}</span>
          </div>

          {/* Audio Rhythm Orb / Finished Mark */}
          {phase === 'finished' ? (
            <div className="w-11 h-11 rounded-lg bg-emerald-500/12 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Check className="w-5 h-5" />
            </div>
          ) : (
            <AudioRhythmOrb
              analyserRef={analyserRef}
              isSpeaking={isSpeakingAudio && !isPaused}
              isPaused={isPaused}
              phase={phase}
              speaker={currentLine?.speaker ?? 'default'}
              countdownProgress={countdownProgress}
              playbackShortcut={playbackShortcut}
              onClick={handleTogglePlayPause}
            />
          )}

          {/* Primary Controls */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleTogglePlayPause}
              className="flex items-center gap-2 px-5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07130E] font-medium text-[13px] transition-colors cursor-pointer"
            >
              {phase === 'ready' ? (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>开始播放</span>
                </>
              ) : phase === 'finished' ? (
                <>
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>重新播放</span>
                </>
              ) : isPaused ? (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>继续播放</span>
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5 fill-current" />
                  <span>暂停</span>
                </>
              )}
            </button>

            {phase !== 'ready' && (
              <>
                <button
                  type="button"
                  onClick={handleRewindR}
                  title={`按 ${rewindShortcut} 回到本段响铃，等待期内再按一次退到上一段`}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12.5px] text-zinc-200 transition-colors cursor-pointer"
                >
                  <SkipBack className="w-3.5 h-3.5 text-zinc-400" />
                  <span>回退段首 ({rewindShortcut})</span>
                </button>
                {phase !== 'finished' && (
                  <button
                    type="button"
                    onClick={handleSkipSectionK}
                    title="跳过当前段，直接进入下一段"
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[12.5px] text-zinc-200 transition-colors cursor-pointer"
                  >
                    <span>跳过本段 ({formatKeyCode(keybindings.skip)})</span>
                    <SkipForward className="w-3.5 h-3.5 text-zinc-400" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Optional Collapsible Transcript Drawer */}
        {showTranscript && (
          <div className="w-full max-w-xl max-h-[220px] overflow-y-auto rounded-xl bg-[#14161B] border border-white/[0.08] divide-y divide-white/[0.06] select-text">
            {sections.map((sec) => (
              <div
                key={sec.index}
                className={`px-4 py-3 transition-colors ${
                  sec.index === sectionIdx ? 'bg-emerald-500/[0.05]' : ''
                }`}
              >
                <div className="text-[10px] font-mono text-zinc-500 mb-1.5">
                  SECTION {sec.index + 1}
                </div>
                <div className="space-y-1.5">
                  {sec.lines.map((ln, idx) => {
                    const isCurrent = sec.index === sectionIdx && idx === lineIdx && phase === 'playing';
                    return (
                      <p
                        key={ln.id}
                        className={`text-[13px] leading-relaxed ${
                          isCurrent ? 'text-emerald-300' : 'text-zinc-300'
                        }`}
                      >
                        {ln.speaker !== 'default' && (
                          <span
                            className={`inline-block mr-2 px-1.5 py-0.5 rounded text-[10px] font-mono ${
                              ln.speaker === 'W'
                                ? 'bg-emerald-500/12 text-emerald-300'
                                : 'bg-sky-500/12 text-sky-300'
                            }`}
                          >
                            {ln.speaker}:
                          </span>
                        )}
                        {ln.spokenText}
                      </p>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
        {/* Cinema-style floating live subtitle at bottom of classic stage */}
        <LiveSubtitle
          visible={showSubtitle}
          phase={phase}
          isPaused={isPaused}
          currentLine={currentLine}
          audioRef={audioRef}
          onDictionaryLookup={lookupSubtitleWord}
        />
      </div>

      {/* Bottom Hint Bar */}
      <footer className="w-full max-w-4xl flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-zinc-500">
        <span>
          <kbd className="font-mono text-zinc-400">{playbackShortcut}</kbd> 播放 / 暂停
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">{rewindShortcut}</kbd> 回退段首
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">{formatKeyCode(keybindings.replay)}</kbd> 重播单句
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">{formatKeyCode(keybindings.skip)}</kbd> 跳过本段
        </span>
        <span className="text-zinc-700">·</span>
        <span>
          <kbd className="font-mono text-zinc-400">Ctrl+{formatKeyCode(keybindings.skip)}</kbd> 跳过单句
        </span>
      </footer>
      {generatorModal}
    </div>
  );
};
